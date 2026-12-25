"""Score local CTranslate2 models on fixed, disjoint audio. Raw outputs stay private."""

import argparse
import json
import re
import sys
import time
import unicodedata
from pathlib import Path

import jiwer
import numpy as np
from faster_whisper import WhisperModel

from fetch import HOME
from prepare import audit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from recognition import decode_clip, recognize


def normalize(text):
    # Keep Devanagari combining marks. Do not romanize, remove words, or collapse
    # English and Hindi spellings. Map the two digit alphabets to one.
    text = unicodedata.normalize("NFC", text).casefold()
    text = text.translate(str.maketrans("०१२३४५६७८९", "0123456789"))
    return " ".join(re.sub(r"[^a-z0-9\u0900-\u0963\u0970-\u097f]+", " ", text).split())


def metrics(rows):
    refs = [normalize(r["text"]) for r in rows]
    preds = [normalize(r["prediction"]) for r in rows]
    return {
        "clips": len(rows),
        "speakers": len({r["speaker"] for r in rows}),
        "words": sum(len(s.split()) for s in refs),
        "wer": round(jiwer.wer(refs, preds), 5),
        "cer": round(jiwer.cer(refs, preds), 5),
        "exact": sum(x == y for x, y in zip(refs, preds, strict=True)),
        "empty": sum(not s for s in preds),
        "flagged": sum(r["review"] for r in rows),
        "median_seconds": round(float(np.median([r["latency"] for r in rows])), 3),
    }


def evaluate(args):
    splits = {f.stem: json.loads(f.read_text(encoding="utf8")) for f in args.data.glob("*.json")
              if f.stem in {"train", "validation"} or f.stem.startswith("test-")}
    audit(splits)
    groups = args.groups or sorted(n for n in splits if n.startswith("test-"))
    if "train" in groups:
        raise ValueError("Training examples are not a valid benchmark")
    args.output.mkdir(parents=True, exist_ok=True)
    model = None if args.rescore else WhisperModel(str(args.model), device=args.device, compute_type=args.compute,
                                                   cpu_threads=args.threads, local_files_only=True)
    profile = json.loads((args.model / "profile.json").read_text(encoding="utf8"))
    report = {"profile": profile, "without_timestamps": not args.timestamps, "device": args.device,
              "compute": args.compute, "groups": {}}
    all_rows = []
    for group in groups:
        rows = []
        if not splits[group]:
            continue
        if args.rescore:
            rows = json.loads((args.output / f"{group}.json").read_text(encoding="utf8"))
            if len(rows) != len(splits[group]) or any(
                any(r[k] != source[k] for k in ("id", "text", "audio_hash"))
                for r, source in zip(rows, splits[group], strict=True)
            ):
                raise ValueError("Predictions do not match the evaluation split")
        for row in ([] if args.rescore else splits[group]):
            audio = decode_clip((args.data / "clips" / (row["id"] + ".flac")).read_bytes())
            start = time.monotonic()
            result = recognize(model, audio, "hi", adapted=not args.timestamps)
            rows.append({**row, "prediction": result.text, "review": result.review,
                         "latency": round(time.monotonic() - start, 4)})
        report["groups"][group] = metrics(rows)
        print(group, report["groups"][group], flush=True)
        if not args.rescore:
            (args.output / f"{group}.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf8")
        all_rows.extend(rows)
    report["total"] = metrics(all_rows)
    if "test-counter" in groups and len(groups) > 1:
        extra_ids = {r["id"] for r in splits["test-counter"]}
        report["without_counter"] = metrics([r for r in all_rows if r["id"] not in extra_ids])
        print("Without new counter clips", report["without_counter"])
    print("Combined", report["total"])
    (args.output / "metrics.json").write_text(json.dumps(report, indent=2), encoding="utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, default=HOME / "data")
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--compute", default="int8")
    parser.add_argument("--threads", type=int, default=6)
    parser.add_argument("--groups", nargs="+")
    parser.add_argument("--timestamps", action="store_true", help="Compare timestamp decoding separately")
    parser.add_argument("--rescore", action="store_true", help="Recompute aggregate metrics from saved predictions")
    evaluate(parser.parse_args())
