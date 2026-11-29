import os
import subprocess
import tempfile
from contextlib import asynccontextmanager
from functools import lru_cache
from typing import Optional

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from faster_whisper import WhisperModel
from starlette.concurrency import run_in_threadpool

MODEL_SIZE = os.getenv("WHISPER_MODEL", "small")
DEVICE = os.getenv("WHISPER_DEVICE", "auto")
COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
MAX_AUDIO_BYTES = 15 * 1024 * 1024
SAMPLE_RATE = 16000


@lru_cache(maxsize=1)
def get_model() -> WhisperModel:
    resolved_device = DEVICE
    if resolved_device == "auto":
        try:
            import ctranslate2

            resolved_device = "cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu"
        except Exception:
            resolved_device = "cpu"
    return WhisperModel(MODEL_SIZE, device=resolved_device, compute_type=COMPUTE_TYPE)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await run_in_threadpool(get_model)
    yield


app = FastAPI(title="VoiceKhata Local ASR (faster-whisper)", version="0.1.0", lifespan=lifespan)


def _decode_audio_ffmpeg(file_path: str) -> np.ndarray:
    proc = subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-threads",
            "0",
            "-i",
            file_path,
            "-f",
            "f32le",
            "-acodec",
            "pcm_f32le",
            "-ac",
            "1",
            "-ar",
            str(SAMPLE_RATE),
            "pipe:1",
        ],
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg decode failed: {proc.stderr.decode('utf-8', errors='ignore')[:200]}")
    return np.frombuffer(proc.stdout, dtype=np.float32)


def _run_whisper_sync(tmp_path: str, lang: Optional[str]) -> tuple[str, str]:
    audio_np = _decode_audio_ffmpeg(tmp_path)
    if audio_np.size == 0:
        return "", (lang or "unknown")
    model = get_model()
    segments, info = model.transcribe(
        audio_np,
        language=lang,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 300},
        beam_size=3,
    )
    transcript = " ".join(seg.text.strip() for seg in segments if seg.text.strip()).strip()
    return transcript, (info.language or lang or "unknown")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "engine": "SYSTRAN/faster-whisper", "model": MODEL_SIZE}


@app.post("/transcribe")
async def transcribe(
    file: UploadFile = File(...),
    language_code: Optional[str] = Form(default=None),
) -> dict[str, str]:
    raw_bytes = await file.read(MAX_AUDIO_BYTES + 1)
    if len(raw_bytes) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio clip exceeds 15MB limit")
    if len(raw_bytes) < 256:
        raise HTTPException(status_code=400, detail="Audio buffer too short")

    lang = None
    if language_code and language_code != "unknown":
        lang = language_code.split("-")[0].strip().lower() or None

    suffix = os.path.splitext(file.filename or "speech.webm")[1] or ".webm"
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp_path = tmp.name
            tmp.write(raw_bytes)
        transcript, detected_lang = await run_in_threadpool(_run_whisper_sync, tmp_path, lang)
    finally:
        if tmp_path and os.path.exists(tmp_path):
            os.unlink(tmp_path)

    return {
        "transcript": transcript,
        "language_code": detected_lang,
        "provider": "faster-whisper",
    }
