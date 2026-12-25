"""Shared production and evaluation path for short point-of-sale recordings."""

import io
from dataclasses import dataclass

import av
import numpy as np

SAMPLE_RATE = 16000
MAX_SECONDS = 60


class AudioError(ValueError):
    pass


def decode_clip(data: bytes) -> np.ndarray:
    """Decode only the uploaded stream, with a bound on decompressed audio."""
    resampler = av.AudioResampler(format="s16", layout="mono", rate=SAMPLE_RATE)
    samples, frames = 0, []
    try:
        with av.open(io.BytesIO(data), options={"protocol_whitelist": "pipe"}) as clip:
            if not clip.streams.audio:
                raise AudioError("No audio stream")
            for frame in clip.decode(audio=0):
                frame.pts = None
                for mono in resampler.resample(frame):
                    samples += mono.samples
                    if samples > MAX_SECONDS * SAMPLE_RATE:
                        raise AudioError("Recording exceeds 60 seconds")
                    frames.append(mono.to_ndarray().ravel())
            frames.extend(f.to_ndarray().ravel() for f in resampler.resample(None))
    except (av.FFmpegError, ValueError, OverflowError) as exc:
        if isinstance(exc, AudioError):
            raise
        raise AudioError("Invalid audio recording") from exc
    if not frames or samples < SAMPLE_RATE * 0.5 - 64:
        raise AudioError("Recording shorter than half a second")
    return np.concatenate(frames).astype(np.float32) / 32768


@dataclass
class Result:
    text: str
    language: str
    review: bool


def recognize(model, samples, language, *, adapted=False):
    if not samples.size or np.max(np.abs(samples)) < 0.001:
        return Result("", language or "unknown", True)
    segments, info = model.transcribe(
        samples,
        language=language,
        task="transcribe",
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 300},
        beam_size=3,
        temperature=0.0,
        condition_on_previous_text=False,
        without_timestamps=adapted,
    )
    voiced = [segment for segment in segments if segment.text.strip()]
    # A review hint, not a calibrated probability. Never correct numbers by guessing.
    uncertain = any(s.avg_logprob < -0.85 or s.no_speech_prob > 0.55 for s in voiced)
    text = " ".join(s.text.strip() for s in voiced)
    return Result(text, info.language or language or "unknown", uncertain or not text)
