"""Make speaker-separated splits. Only keep selected, transcribed Hindi speech."""

import argparse
import hashlib
import json
import re
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

import pyarrow.parquet as pq

from fetch import HOME, SHARDS, verify

# Reviewed by transcript before any decoding. These are conversational retail
# exchanges, not proof of a speaker's profession or of an in-store recording.
RETAIL_TEST = {
    0: {123, 736, 738, 827, 1060, 1532, 1550, 2376, 2453, 2844, 3364, 4573},
    1: {1186, 1517, 1739, 2328, 2615, 2809, 3477, 3669, 3869, 4154, 4252, 4934},
    3: {74, 178, 236, 376, 860, 1729, 2275, 2308, 2314, 2426, 2921, 4617},
}
DOMAIN = re.compile(
    r"रुप[यएै]|कीमत|किलो(?!मीटर)|दूध|शक्कर|चीनी|चावल|सब्ज|दाल |आटा|पैकेट|पैसा|पैसे|"
    r"उधार|हिसाब|खाते|स्टॉक|कैश|ख़?र्च|भुगतान|दुकान|खरीद|बेच|गल्ला|लीटर|ऑर्डर|किराना|"
    r"पाँच सौ|साढ़े|डेढ़|ढाई|टमाटर|आलू|cash|payment|price|order|amount|rupee", re.I
)


def clean(text):
    text = unicodedata.normalize("NFC", text).strip()
    text = re.sub(r"^<hi(?:-en)?>\s*", "", text)
    text = re.sub(r"\{[^{}]*\}|\[[^\]]*\]|</?(?:noise|breathing|static_noise)>", " ", text)
    if re.search(r"[<>{}\[\]@]|unintelligible|\d{5}", text, re.I):
        return ""
    if not re.search(r"[\u0900-\u097f]", text):
        return ""
    text = re.sub(r"[,!।?|…]+", " ", text)
    if re.search(r"[^a-zA-Z0-9\u0900-\u097f\s.'’\-]", text):
        return ""
    return " ".join(text.split()).strip(". ")


def key(value):
    return hashlib.sha256(value.encode()).hexdigest()


def candidates(shard, records):
    for index, row in enumerate(records):
        source = row["source"]
        if source not in {"indicvoices_hi", "kathbath_hi", "hinglish", "lahaja", "vaani_hi"}:
            continue
        # Avoid a second copy of Kathbath in the composite "hinglish" source.
        mixed = source == "hinglish" and row["text"].startswith("<hi-en>")
        if source == "hinglish" and (not mixed or "kathbath" in row["speaker"]):
            continue
        text = clean(row["text"])
        if not text or not row["speaker"] or not 1 <= row["duration"] <= 18:
            continue
        if not 2 <= len(text.split()) <= 46 or len(text) > 243:
            continue
        if mixed and not re.search("[a-zA-Z]{2}", text):
            continue
        if source == "vaani_hi" and not re.search(r"\{[a-zA-Z]{2,}\}", row["text"]):
            continue
        retail = index in RETAIL_TEST.get(shard, set())
        if retail:
            assert source == "indicvoices_hi" and row["scenario"] == "Conversation"
        yield {
            "id": f"{shard:02d}-{index:04d}", "source": source, "speaker": key(row["speaker"])[:20],
            "text": text, "seconds": round(row["duration"], 3), "domain": bool(DOMAIN.search(text)),
            "group": "retail" if retail else "hinglish" if mixed else "hindi",
        }


def split(rows):
    # Pin the entire speaker to one side of the split even across shards.
    retail_speakers = {r["speaker"] for r in rows if r["group"] == "retail"}
    result = defaultdict(list)
    seen_text = set()
    for row in sorted(rows, key=lambda r: (r["group"] != "retail", key(r["id"]))):
        speaker, group = row["speaker"], row["group"]
        source = row["source"]
        bucket = int(speaker[:8], 16) % 100
        if group == "retail":
            name = "test-retail"
        elif speaker in retail_speakers:
            continue
        elif source == "lahaja":
            # Always evaluation-only, regardless of the split in the composite dataset.
            if not row["domain"]:
                continue
            name = "test-shopping"
        elif bucket < (20 if group == "hinglish" else 6):
            if source != "indicvoices_hi" and group != "hinglish":
                continue
            name = f"test-{group}"
        elif bucket < (32 if group == "hinglish" else 12):
            name = "validation"
        else:
            name = "train"
        folded = row["text"].casefold()
        if folded in seen_text:
            continue
        seen_text.add(folded)
        result[name].append(row)
    limits = {"test-hindi": 96, "test-hinglish": 64, "test-shopping": 64, "validation": 144}
    for name, limit in limits.items():
        result[name] = result[name][:limit]
    # Use more conversations than read news, and keep all in-domain examples.
    counts = Counter()
    train = []
    for row in result["train"]:
        source = row["source"]
        if not row["domain"] and counts[source] >= {"kathbath_hi": 600, "vaani_hi": 450}.get(source, 10000):
            continue
        counts[source] += 1
        train.append(row)
    result["train"] = train
    return result


def audit(splits):
    known = {}
    for name, rows in splits.items():
        for row in rows:
            for field in ["speaker", "audio_hash", "id", "text"]:
                value = field, row[field].casefold()
                # A speaker may have another conversation in a different test subset.
                partition = "test" if field == "speaker" and name.startswith("test-") else name
                if known.setdefault(value, partition) != partition:
                    raise ValueError(f"{field} overlap between {known[value]} and {name}")
            if row["source"] == "lahaja" and not name.startswith("test-"):
                raise ValueError("Evaluation clip in training")


def extend(rows, original):
    """Keep the original evaluation fixed and reserve additional counter conversations."""
    splits = {f.stem: json.loads(f.read_text(encoding="utf8")) for f in original.glob("*.json")
              if f.stem in {"train", "validation"} or f.stem.startswith("test-")}
    audit(splits)
    held = {r["speaker"] for name, items in splits.items() if name != "train" for r in items}
    trained = {r["speaker"] for r in splits["train"] + splits["validation"]}
    seen = {r["text"].casefold() for items in splits.values() for r in items}
    reserve = {"02-1910", "02-3044", "02-2425", "02-3065", "02-3159",
               "04-0264", "04-0268", "04-4982"}
    splits["test-counter"] = []
    for r in rows:
        if r["id"] in reserve:
            if r["speaker"] in trained or r["text"].casefold() in seen:
                raise ValueError(f"Counter overlap: {r['id']}")
            splits["test-counter"].append(r)
            held.add(r["speaker"])
            seen.add(r["text"].casefold())
    for r in rows:
        if r["source"] == "lahaja" or r["speaker"] in held or r["text"].casefold() in seen:
            continue
        if r["domain"] or r["group"] == "hinglish" or re.search("रूप[यए]|लीटर| ग्राम |पाव |हज़?ार|सौ ", r["text"]):
            splits["train"].append(r)
            seen.add(r["text"].casefold())
    return splits


def prepare(shards, output, original=None):
    output.mkdir(exist_ok=True, parents=True)
    columns = ["source", "text", "duration", "scenario", "speaker"]
    rows = []
    for shard in shards:
        path = HOME / "source" / f"{shard:02d}.parquet"
        verify(path, SHARDS[shard])
        rows.extend(candidates(shard, pq.read_table(path, columns=columns).to_pylist()))
    splits = extend(rows, original) if original else split(rows)
    selected = {r["id"]: r for group in splits.values() for r in group}
    (output / "clips").mkdir(exist_ok=True)
    if original:
        for folder in ("clips", "mel"):
            (output / folder).mkdir(exist_ok=True)
            for src in (original / folder).glob("*"):
                dest = output / folder / src.name
                if not dest.exists():
                    dest.hardlink_to(src)
    for shard in shards:
        src = pq.ParquetFile(HOME / "source" / f"{shard:02d}.parquet")
        index = 0
        for batch in src.iter_batches(batch_size=32, columns=["audio"]):
            for data in batch.column(0):
                uid = f"{shard:02d}-{index:04d}"
                index += 1
                if uid in selected:
                    audio = data.as_py()["bytes"]
                    selected[uid]["audio_hash"] = hashlib.sha256(audio).hexdigest()
                    (output / "clips" / f"{uid}.flac").write_bytes(audio)
    audit(splits)
    for name, items in splits.items():
        print(name, len(items), round(sum(r["seconds"] for r in items) / 3600, 3), "hours",
              len({r["speaker"] for r in items}), "speaker labels", Counter(r["source"] for r in items))
        (output / f"{name}.json").write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--shards", type=int, choices=SHARDS, nargs="+", default=[0, 1, 3])
    parser.add_argument("--output", type=Path, default=HOME / "data")
    parser.add_argument("--extend", type=Path)
    args = parser.parse_args()
    if args.extend and (args.extend.resolve() == args.output.resolve() or set(args.shards) != {2, 4}):
        parser.error("Use --shards 2 4 and a separate output directory for the extension")
    prepare(args.shards, args.output, args.extend)
