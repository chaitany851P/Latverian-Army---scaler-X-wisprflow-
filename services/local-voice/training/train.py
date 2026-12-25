"""Fine-tune Whisper attention projections from paired local audio and text."""

import argparse
import json
import math
import random
import re
import time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from peft import LoraConfig, get_peft_model
from transformers import WhisperForConditionalGeneration, WhisperProcessor, get_cosine_schedule_with_warmup

from fetch import HOME, MODEL, MODEL_REV
from prepare import audit

AMOUNT = re.compile(r"रुप[एेयै]|रूप[एेयै]|किलो(?!मीटर)|लीटर|(?:^| )ग्राम |पाव |ढाई|डेढ़|आध[ाी]|साढ़े|सौ |हज़?ार|\b(?:cash|rupees?|kilos?|kg|litres?|upi)\b", re.I)


def read_splits(data):
    splits = {path.stem: json.loads(path.read_text(encoding="utf8")) for path in data.glob("*.json")
              if path.stem in {"train", "validation"} or path.stem.startswith("test-")}
    audit(splits)
    if not splits["train"] or not splits["validation"]:
        raise ValueError("Both training and validation clips are required")
    return splits["train"], splits["validation"]


def load_processor():
    processor = WhisperProcessor.from_pretrained(HOME / "base", local_files_only=True)
    processor.tokenizer.set_prefix_tokens(language="hi", task="transcribe", predict_timestamps=False)
    if processor.tokenizer.prefix_tokens != [50258, 50276, 50359, 50363]:
        raise ValueError("Expected Whisper small Hindi transcription prefix")
    return processor


def features(processor, records, data):
    cache = data / "mel"
    cache.mkdir(exist_ok=True)
    missing = [r for r in records if not (cache / (r["audio_hash"] + ".npy")).is_file()]
    for offset in range(0, len(missing), 8):
        batch = missing[offset:offset + 8]
        clips = []
        for row in batch:
            audio, sr = sf.read(data / "clips" / (row["id"] + ".flac"), dtype="float32")
            if sr != 16000 or audio.ndim != 1 or not 0 < len(audio) <= 30 * sr or not np.isfinite(audio).all():
                raise ValueError(f'Invalid 16 kHz mono input for {row["id"]}')
            clips.append(audio)
        inputs = processor.feature_extractor(clips, sampling_rate=16000, return_tensors="np").input_features
        for row, mel in zip(batch, inputs, strict=True):
            target = cache / (row["audio_hash"] + ".npy")
            temp = target.with_suffix(".pending.npy")
            np.save(temp, mel.astype(np.float16))
            temp.replace(target)
        if offset % 400 == 0:
            print(f"Mel features {offset}/{len(missing)}", flush=True)


def collate(processor, batch, data, device):
    tokenizer = processor.tokenizer
    prefix = tokenizer.prefix_tokens
    text_tokens = tokenizer([" " + row["text"] for row in batch], add_special_tokens=False).input_ids
    # Predict only the words and EOS. Never score the language/task prompt or right padding.
    n = len(prefix) + max(map(len, text_tokens))
    if n >= 448:
        raise ValueError("A label exceeds the model's decoder context")
    inputs = torch.full((len(batch), n), tokenizer.pad_token_id, dtype=torch.long)
    labels = torch.full_like(inputs, -100)
    for i, tokens in enumerate(text_tokens):
        end = len(prefix) + len(tokens)
        inputs[i, :end] = torch.tensor(prefix + tokens)
        labels[i, len(prefix) - 1:end] = torch.tensor(tokens + [tokenizer.eos_token_id])
    mel = np.stack([np.load(data / "mel" / (row["audio_hash"] + ".npy")) for row in batch])
    return {
        "input_features": torch.from_numpy(mel).to(device=device, dtype=torch.float32),
        "decoder_input_ids": inputs.to(device), "labels": labels.to(device),
    }


def train(args):
    torch.set_num_threads(min(6, torch.get_num_threads()))
    torch.manual_seed(args.seed)
    rng = random.Random(args.seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    use_bf16 = device == "cuda" and torch.cuda.is_bf16_supported()
    print("Device", torch.cuda.get_device_name(0) if device == "cuda" else device, "bf16", use_bf16)
    training, validation = read_splits(args.data)
    if args.focus:
        training = [r for r in training if r["domain"] or r["group"] == "hinglish"
                    or AMOUNT.search(r["text"]) or rng.random() < 0.15]
    if args.smoke:
        training, validation = training[:4], validation[:2]
    processor = load_processor()
    features(processor, training + validation, args.data)
    if args.features_only:
        return
    model = WhisperForConditionalGeneration.from_pretrained(
        HOME / "base", use_safetensors=True, local_files_only=True, attn_implementation="sdpa"
    )
    model.config.use_cache = False
    projections = r".*decoder\.layers\.\d+\.(self_attn|encoder_attn)\.(q_proj|v_proj)"
    if args.encoder:
        projections = r"(" + projections + r"|.*encoder\.layers\.(8|9|10|11)\.self_attn\.(q_proj|v_proj))"
    model = get_peft_model(model, LoraConfig(
        r=args.rank, lora_alpha=args.rank * 2, lora_dropout=0.05, target_modules=projections, bias="none"
    )).to(device)
    if args.resume:
        from peft import set_peft_model_state_dict
        from safetensors.torch import load_file
        previous = json.loads((args.resume / "run.json").read_text(encoding="utf8"))
        if previous["revision"] != MODEL_REV or previous["arguments"]["smoke"]:
            raise ValueError("Incompatible parent adapter")
        weights = load_file(args.resume / "adapter/adapter_model.safetensors")
        result = set_peft_model_state_dict(model, weights)
        if result.unexpected_keys or any("decoder" in k and "lora_" in k for k in result.missing_keys):
            raise ValueError("Incomplete parent adapter")
    model.print_trainable_parameters()
    optimizer = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad], lr=args.lr, weight_decay=0.01)
    # Counter vocabulary and real code-switching are rare among general speech.
    examples = training + [row for row in training if row["domain"] or row["group"] == "hinglish"] * args.extra
    if args.focus:
        amounts = [row for row in training if AMOUNT.search(row["text"])]
        examples += amounts * 3
        print("Amount or quantity clips", len(amounts), "of", len(training))
    if args.smoke:
        examples = training
    epochs = 1 if args.smoke else args.epochs
    effective = args.batch * args.accumulate
    steps = math.ceil(len(examples) / effective)
    schedule = get_cosine_schedule_with_warmup(optimizer, 0 if args.smoke else max(1, steps * epochs // 12), steps * epochs)
    output = args.output
    output.mkdir(parents=True, exist_ok=True)
    if (output / "run.json").exists():
        raise ValueError("Use a new output directory for each run")
    log = {"base": MODEL, "revision": MODEL_REV, "device": device,
           "arguments": {k: str(v) if isinstance(v, Path) else v for k, v in vars(args).items()},
           "train": len(training), "validation": len(validation), "effective_examples": len(examples),
           "parameters": model.get_nb_trainable_parameters()[0], "history": []}

    @torch.no_grad()
    def evaluate():
        model.eval()
        losses, total = 0, 0
        for i in range(0, len(validation), args.batch):
            batch = collate(processor, validation[i:i + args.batch], args.data, device)
            with torch.autocast(device, enabled=use_bf16, dtype=torch.bfloat16):
                loss = model(**batch).loss
            valid_tokens = (batch["labels"] != -100).sum().item()
            losses += loss.item() * valid_tokens
            total += valid_tokens
        return losses / total

    log["base_loss"] = best = evaluate()
    print("Base validation loss", best, flush=True)
    start = time.monotonic()
    for epoch in range(1, epochs + 1):
        model.train()
        rng.shuffle(examples)
        running = 0
        for step, offset in enumerate(range(0, len(examples), effective), 1):
            optimizer.zero_grad(set_to_none=True)
            group = examples[offset:offset + effective]
            count = math.ceil(len(group) / args.batch)
            for j in range(0, len(group), args.batch):
                batch = collate(processor, group[j:j + args.batch], args.data, device)
                with torch.autocast(device, enabled=use_bf16, dtype=torch.bfloat16):
                    loss = model(**batch).loss / count
                loss.backward()
                running += loss.detach().item()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0, error_if_nonfinite=True)
            optimizer.step()
            schedule.step()
            if step == 1 or step % 25 == 0:
                print(f"Epoch {epoch}, step {step}/{steps}, loss {running / step:.4f}, "
                      f"{time.monotonic() - start:.1f}s", flush=True)
        val = evaluate()
        print(f"Epoch {epoch}, validation {val:.5f}", flush=True)
        log["history"].append({"epoch": epoch, "validation_loss": val, "train_loss": running / steps})
        if val < best or args.smoke:
            best = val
            log["selected_epoch"] = epoch
            model.peft_config["default"].base_model_name_or_path = MODEL
            model.save_pretrained(output / "adapter", safe_serialization=True, save_embedding_layers=False)
        log["elapsed_seconds"] = round(time.monotonic() - start, 2)
        (output / "run.json").write_text(json.dumps(log, indent=2), encoding="utf8")
    if "selected_epoch" not in log:
        raise RuntimeError("No adapter improved validation loss, keeping the original recognizer")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, default=HOME / "data")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--batch", type=int, default=2)
    parser.add_argument("--accumulate", type=int, default=8)
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--seed", type=int, default=31415)
    parser.add_argument("--lr", type=float, default=0.0002)
    parser.add_argument("--rank", type=int, default=8)
    parser.add_argument("--extra", type=int, default=2)
    parser.add_argument("--encoder", action="store_true", help="Also adapt the final four encoder layers")
    parser.add_argument("--resume", type=Path, help="Initialize from a validated adapter")
    parser.add_argument("--focus", action="store_true", help="Emphasize amounts, units and code switching")
    parser.add_argument("--smoke", action="store_true", help="Exercise one step on four training clips")
    parser.add_argument("--features-only", action="store_true")
    train(parser.parse_args())
