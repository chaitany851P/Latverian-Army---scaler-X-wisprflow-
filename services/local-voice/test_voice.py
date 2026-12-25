import io
import unittest
import wave
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np
from fastapi.testclient import TestClient

import server
from recognition import AudioError, SAMPLE_RATE, decode_clip, recognize


def silence(seconds):
    out = io.BytesIO()
    with wave.open(out, "wb") as stream:
        stream.setparams((1, 2, SAMPLE_RATE, 0, "NONE", "NONE"))
        stream.writeframes(bytes(int(SAMPLE_RATE * seconds) * 2))
    return out.getvalue()


class LocalVoiceTests(unittest.TestCase):
    def test_audio_limits_and_silence(self):
        with self.assertRaises(AudioError):
            decode_clip(silence(0.4))
        with self.assertRaises(AudioError):
            decode_clip(silence(61))
        with self.assertRaises(AudioError):
            decode_clip(b"corrupt" * 100)
        model = Mock()
        result = recognize(model, decode_clip(silence(1)), "hi")
        self.assertEqual(result.text, "")
        self.assertTrue(result.review)
        model.transcribe.assert_not_called()

    def test_routes_hindi_only_and_flags_uncertain_words(self):
        fake = Mock()
        fake.transcribe.return_value = (
            [SimpleNamespace(text=" दो किलो आटा ", avg_logprob=-1.2, no_speech_prob=0.35)],
            SimpleNamespace(language="hi")
        )
        with (patch.object(server, "HINDI_MODEL", "shop"),
              patch.object(server, "MODEL_SIZE", "general"),
              patch.object(server, "get_model", return_value=fake) as get,
              patch.object(server, "decode_clip", return_value=np.ones(SAMPLE_RATE))):
            for code in ["hi-IN", "hi", "hi_en", "hinglish"]:
                result = server._run_whisper_sync(b"", server.language_id(code))
                self.assertTrue(result["needs_review"])
                self.assertEqual(result["transcript"], "दो किलो आटा")
                self.assertEqual(result["profile"], "hindi-hinglish")
                self.assertEqual(fake.transcribe.call_args.kwargs["language"], "hi")
                get.assert_called_with("shop")
            for code in ["en-IN", "ta-IN", "unknown"]:
                result = server._run_whisper_sync(b"", server.language_id(code))
                get.assert_called_with("general")
                self.assertEqual(result["profile"], "multilingual")

    def test_legacy_startup_and_invalid_request(self):
        with (patch.object(server, "HINDI_MODEL", ""),
              patch.object(server, "get_model") as get, TestClient(server.app) as client):
            self.assertFalse(client.get("/health").json()["hindi_profile"])
            bad = client.post("/transcribe", files={"file": ("test.wav", b"xx", "audio/wav")})
            self.assertEqual(bad.status_code, 400)
            silent = client.post("/transcribe", files={"file": ("test.wav", silence(1), "audio/wav")})
            self.assertEqual(silent.status_code, 200)
            self.assertEqual(silent.json()["transcript"], "")
            get.return_value.transcribe.assert_not_called()


if __name__ == "__main__":
    unittest.main()
