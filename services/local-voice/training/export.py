"""Merge a local Whisper adapter, then produce a self-contained faster-whisper directory."""

import argparse
import gc
import json
import shutil
import tempfile
from pathlib import Path

import torch
from ctranslate2.converters import TransformersConverter
from peft import PeftModel
from transformers import WhisperForConditionalGeneration

from fetch import HOME, MODEL, MODEL_HASH, MODEL_REV, verify


def export(dest, run):
    if dest.exists():
        raise ValueError(f"Refusing to overwrite {dest}. Choose a new export directory.")
    verify(HOME / "base/model.safetensors", MODEL_HASH)
    torch.set_num_threads(4)
    dest.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        src = HOME / "base"
        output = Path(tmp) / "ct2"
        metadata = {"base": MODEL, "revision": MODEL_REV, "language": "multilingual"}
        if run:
            log = json.loads((run / "run.json").read_text(encoding="utf8"))
            if log["revision"] != MODEL_REV or log["arguments"]["smoke"] or "selected_epoch" not in log:
                raise ValueError("Expected a validated adapter for the pinned base model")
            base = WhisperForConditionalGeneration.from_pretrained(src, use_safetensors=True, local_files_only=True)
            merged = PeftModel.from_pretrained(base, run / "adapter", local_files_only=True).merge_and_unload(
                safe_merge=True
            )
            src = Path(tmp) / "merged"
            merged.save_pretrained(src, safe_serialization=True)
            for path in (HOME / "base").iterdir():
                if path.suffix in (".json", ".txt") and path.name != "config.json":
                    shutil.copyfile(path, src / path.name)
            del merged, base
            gc.collect()
            metadata.update(language="hi", selected_epoch=log["selected_epoch"],
                            training_examples=log["train"], profile="hindi-hinglish")
        converter = TransformersConverter(str(src), copy_files=["tokenizer.json", "preprocessor_config.json"])
        converter.convert(str(output), quantization="int8")
        (output / "profile.json").write_text(json.dumps(metadata, indent=2), encoding="utf8")
        output.rename(dest)
    print(f"Exported {dest}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", type=Path, help="Training run directory. Omit to export the baseline.")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    export(args.output, args.run)
