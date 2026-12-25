import asyncio
import os
from contextlib import asynccontextmanager
from functools import lru_cache
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from faster_whisper import WhisperModel
from starlette.concurrency import run_in_threadpool

from recognition import AudioError, decode_clip, recognize

ROOT = Path(__file__).resolve().parent.parent.parent
MODELS = ROOT / ".cache/speech/models"
DEFAULT_BASE = str(MODELS / "base") if (MODELS / "base/model.bin").is_file() else "small"
MODEL_SIZE = os.getenv("WHISPER_MODEL", DEFAULT_BASE)
DEFAULT_HI = next((str(MODELS / name) for name in ("counter", "hi")
                   if (MODELS / name / "profile.json").is_file() and (MODELS / name / "model.bin").is_file()), "")
HINDI_MODEL = os.getenv("WHISPER_HI_MODEL", DEFAULT_HI)
DEVICE = os.getenv("WHISPER_DEVICE", "auto")
COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
MAX_AUDIO_BYTES = 15 * 1024 * 1024


@lru_cache(maxsize=2)
def get_model(path: str) -> WhisperModel:
    device = DEVICE
    if device == "auto":
        # Windows can have a CUDA driver without the cuDNN/cuBLAS runtime.
        import ctranslate2

        device = "cuda" if os.name != "nt" and ctranslate2.get_cuda_device_count() else "cpu"
    return WhisperModel(path, device=device, compute_type=COMPUTE_TYPE)


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.inference = asyncio.Semaphore(1)
    if HINDI_MODEL:
        if not (Path(HINDI_MODEL) / "model.bin").is_file():
            raise RuntimeError("WHISPER_HI_MODEL must point at a local CTranslate2 model directory")
        await run_in_threadpool(get_model, HINDI_MODEL)
    await run_in_threadpool(get_model, MODEL_SIZE)
    yield
    get_model.cache_clear()


app = FastAPI(title="MunimJi Local ASR (faster-whisper)", version="0.2.0", lifespan=lifespan)


def language_id(code: Optional[str]) -> Optional[str]:
    tag = (code or "").strip().lower().replace("_", "-").split("-")[0]
    if tag in {"hinglish", "hi"}:
        return "hi"
    return tag if tag and tag not in {"auto", "unknown"} else None


def _run_whisper_sync(data: bytes, language: Optional[str]):
    samples = decode_clip(data)
    adapted = bool(language == "hi" and HINDI_MODEL)
    model = get_model(HINDI_MODEL if adapted else MODEL_SIZE)
    result = recognize(model, samples, language, adapted=adapted)
    return {
        "transcript": result.text,
        "language_code": result.language,
        "provider": "faster-whisper",
        "profile": "hindi-hinglish" if adapted else "multilingual",
        "needs_review": result.review,
    }


@app.get("/health")
def health():
    return {
        "status": "ok", "engine": "SYSTRAN/faster-whisper", "model": Path(MODEL_SIZE).name,
        "hindi_profile": bool(HINDI_MODEL),
        "hindi_model": Path(HINDI_MODEL).name if HINDI_MODEL else None,
    }


@app.post("/transcribe")
async def transcribe(file: UploadFile = File(...), language_code: Optional[str] = Form(default=None)):
    data = await file.read(MAX_AUDIO_BYTES + 1)
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio clip exceeds 15MB limit")
    if len(data) < 256:
        raise HTTPException(status_code=400, detail="Audio buffer too short")
    async with app.state.inference:
        try:
            return await run_in_threadpool(_run_whisper_sync, data, language_id(language_code))
        except AudioError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Unsupported language or audio") from exc
