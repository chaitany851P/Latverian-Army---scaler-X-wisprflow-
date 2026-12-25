"""Download pinned public source files, resuming interrupted transfers."""

import argparse
import hashlib
import time
import urllib.request
from pathlib import Path

HOME = Path(__file__).resolve().parents[3] / ".cache/speech"
MODEL = "openai/whisper-small"
MODEL_REV = "973afd24965f72e36ca33b3055d56a652f456b4d"
DATA = "fhai50032/asr-en-hi-400h"
DATA_REV = "e12d58a52b019f73eb04c18fa45f160020da216b"
MODEL_HASH = "1d7734884874f1a1513ed9aa760a4f8e97aaa02fd6d93a3a85d27b2ae9ca596b"
SHARDS = {
    0: "86347057eab43311f85c1da5c2bf4d8f0e414a6ae40c93ec25d2e2ee0d214bdf",
    1: "0377bdf5cb970993741a2d6e7aa3dad612b850ff69ae46c598f84f10ea77a22e",
    2: "29c5fa5913af82c7347f91c441ede93683b0fa3dde605a71dcaa0385916af5f8",
    3: "bc6b1129cb58f86f5a6b550b37057e0a4a52d053541986f31a708d95c8865eea",
    4: "051f0c8a46d009471a93f18ef3dcd832956daf39f755f3c2768fe547e964d237",
}


def verify(path, expected):
    if expected:
        with path.open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != expected:
                raise ValueError(f"Hash mismatch for {path}. Move the damaged copy aside and fetch again.")


def fetch(url, dest, expected=None):
    dest.parent.mkdir(exist_ok=True, parents=True)
    if dest.is_file():
        verify(dest, expected)
        return
    part = dest.with_suffix(dest.suffix + ".part")
    for attempt in range(8):
        offset = part.stat().st_size if part.exists() else 0
        print(f"Fetching {dest.name} from {offset} bytes", flush=True)
        req = urllib.request.Request(url, headers={"Range": f"bytes={offset}-"} if offset else {})
        try:
            with urllib.request.urlopen(req, timeout=120) as response:
                if response.status == 200:
                    offset = 0
                elif not response.headers.get("Content-Range", "").startswith(f"bytes {offset}-"):
                    raise OSError("Unexpected range")
                remaining = int(response.headers.get("Content-Length", 0))
                with part.open("ab" if offset else "wb") as writer:
                    while block := response.read(1024 * 1024):
                        writer.write(block)
                if remaining and part.stat().st_size != offset + remaining:
                    raise OSError("Incomplete transfer")
            verify(part, expected)
            part.replace(dest)
            return
        except (OSError, TimeoutError) as exc:
            if attempt == 7:
                raise
            print(f"Interrupted ({type(exc).__name__}), resuming.", flush=True)
            time.sleep(min(60, 2**attempt))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--skip-model", action="store_true")
    parser.add_argument("--shards", type=int, choices=SHARDS, nargs="*", default=[0])
    args = parser.parse_args()
    if not args.skip_model:
        for filename in (
            "config.json", "preprocessor_config.json", "tokenizer.json", "merges.txt",
            "vocab.json", "normalizer.json", "special_tokens_map.json", "added_tokens.json",
            "tokenizer_config.json", "generation_config.json", "model.safetensors",
        ):
            fetch(f"https://huggingface.co/{MODEL}/resolve/{MODEL_REV}/{filename}",
                  HOME / "base" / filename, MODEL_HASH if filename == "model.safetensors" else None)
    for index in args.shards:
        fetch(f"https://huggingface.co/datasets/{DATA}/resolve/{DATA_REV}/data/train-{index:05d}-of-00040.parquet",
              HOME / "source" / f"{index:02d}.parquet", SHARDS[index])
