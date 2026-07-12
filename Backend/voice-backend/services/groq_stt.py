import os
import io
import time
import logging
import numpy as np
import soundfile as sf
from openai import AsyncOpenAI

logger = logging.getLogger("GroqSTT")

TARGET_SAMPLE_RATE = 16000
REQUEST_TIMEOUT_SECONDS = 10.0
TARGET_PEAK_RATIO = 0.9
MAX_GAIN = 12.0
MIN_PEAK_FOR_GAIN = 150

SILENCE_THRESHOLD = 400
TRIM_PADDING_MS = 150


class GroqSTTService:
    def __init__(self):
        self.client = AsyncOpenAI(
            base_url="https://api.groq.com/openai/v1",
            api_key=os.environ.get("GROQ_API_KEY"),
            timeout=REQUEST_TIMEOUT_SECONDS,
        )
        self.model = "whisper-large-v3-turbo"

    def _trim_silence(self, samples: np.ndarray, sample_rate: int) -> np.ndarray:
        if len(samples) == 0:
            return samples

        loud = np.abs(samples) >= SILENCE_THRESHOLD
        if not loud.any():
            return samples

        first = np.argmax(loud)
        last = len(loud) - np.argmax(loud[::-1])

        pad = int(sample_rate * TRIM_PADDING_MS / 1000)
        start = max(0, first - pad)
        end = min(len(samples), last + pad)
        return samples[start:end]

    async def _encode_and_upload(self, resampled: np.ndarray, sample_rate: int) -> str:
        flac_io = io.BytesIO()
        sf.write(flac_io, resampled, sample_rate, format="FLAC")
        flac_io.seek(0)

        transcription = await self.client.audio.transcriptions.create(
            file=("audio.flac", flac_io.read()),
            model=self.model,
            response_format="text",
            language="en",
        )
        text = transcription if isinstance(transcription, str) else getattr(
            transcription, "text", str(transcription)
        )
        return text.strip()

    async def transcribe(self, pcm_bytes: bytearray, sample_rate: int) -> str:
        if not pcm_bytes:
            return ""

        t_start = time.perf_counter()
        try:
            samples = np.frombuffer(pcm_bytes, dtype=np.int16)

            if sample_rate != TARGET_SAMPLE_RATE:
                if sample_rate % TARGET_SAMPLE_RATE == 0:
                    step = sample_rate // TARGET_SAMPLE_RATE
                    resampled = samples[::step]
                else:
                    indices = np.arange(0, len(samples), sample_rate / TARGET_SAMPLE_RATE).astype(int)
                    resampled = samples[indices]
            else:
                resampled = samples

            peak = np.max(np.abs(resampled)) if len(resampled) else 0
            if peak >= MIN_PEAK_FOR_GAIN:
                target_peak = int(32767 * TARGET_PEAK_RATIO)
                gain = min(target_peak / peak, MAX_GAIN)
                if gain > 1.0:
                    resampled = np.clip(resampled * gain, -32768, 32767).astype(np.int16)

            pre_trim_len = len(resampled)
            resampled = self._trim_silence(resampled, TARGET_SAMPLE_RATE)

            if len(resampled) == 0:
                return ""

            audio_seconds = len(resampled) / TARGET_SAMPLE_RATE
            t_prep_done = time.perf_counter()

            text = await self._encode_and_upload(resampled, TARGET_SAMPLE_RATE)

            t_end = time.perf_counter()
            logger.info(
                f"STT timing — prep: {t_prep_done - t_start:.2f}s, "
                f"api: {t_end - t_prep_done:.2f}s, "
                f"audio: {audio_seconds:.1f}s "
                f"(trimmed {(pre_trim_len - len(resampled)) / TARGET_SAMPLE_RATE:.1f}s of silence)"
            )

            return text
        except Exception as e:
            logger.error(f"Groq Transcription Error: {e}")
            return ""

    async def warm_up(self):
        """Pre-establish DNS, TLS, and HTTP connection pools before the user's first turn."""
        try:
            silence = np.zeros(TARGET_SAMPLE_RATE // 2, dtype=np.int16)  # 0.5s
            await self._encode_and_upload(silence, TARGET_SAMPLE_RATE)
            logger.info("Groq STT connection pool warmed up.")
        except Exception as e:
            logger.warning(f"Groq STT warm-up failed (non-fatal): {e}")


groq_stt = GroqSTTService()






# import os
# import io
# import wave
# import logging
# import numpy as np
# from scipy.signal import resample_poly
# from openai import AsyncOpenAI, APIConnectionError, RateLimitError, InternalServerError
# from tenacity import retry, stop_after_attempt, wait_exponential, retry_if_exception_type

# logger = logging.getLogger("GroqSTT")

# TARGET_SAMPLE_RATE = 16000
# REQUEST_TIMEOUT_SECONDS = 4.0 

# # Target RMS for clear speech (approx -24 dBFS)
# TARGET_RMS = 2000.0  
# MAX_GAIN = 10.0
# # Minimum RMS energy to even consider as speech (ignores background hiss)
# SILENCE_DISCARD_RMS = 150.0  

# class GroqSTTService:
#     def __init__(self):
#         self.client = AsyncOpenAI(
#             base_url="https://api.groq.com/openai/v1",
#             api_key=os.environ.get("GROQ_API_KEY"),
#             timeout=REQUEST_TIMEOUT_SECONDS,
#             max_retries=0, # Handled manually by Tenacity
#         )
#         self.model = "whisper-large-v3"

#     # Exponential backoff for transient 50x and 429 API errors
#     @retry(
#         retry=retry_if_exception_type((APIConnectionError, RateLimitError, InternalServerError)),
#         wait=wait_exponential(multiplier=0.3, min=0.3, max=2.0),
#         stop=stop_after_attempt(3),
#         reraise=True
#     )
#     async def _upload_with_retry(self, wav_io: io.BytesIO) -> str:
#         # Pass the BytesIO object directly (zero memory duplication)
#         transcription = await self.client.audio.transcriptions.create(
#             file=("audio.wav", wav_io),
#             model=self.model,
#             response_format="text",
#             language="en",
#         )
#         text = transcription if isinstance(transcription, str) else transcription.text
#         return text.strip()

#     async def transcribe(self, pcm_bytes: bytearray, sample_rate: int) -> str:
#         if not pcm_bytes:
#             return ""

#         try:
#             # 1. Zero-copy ingest
#             samples = np.frombuffer(pcm_bytes, dtype=np.int16)
#             if samples.size == 0:
#                 return ""

#             # 2. Proper Polyphase Resampling (Anti-aliased)
#             if sample_rate != TARGET_SAMPLE_RATE:
#                 resampled_float = resample_poly(samples.astype(np.float32), TARGET_SAMPLE_RATE, sample_rate)
#             else:
#                 resampled_float = samples.astype(np.float32)

#             # 3. RMS-based VAD (Silence Detection)
#             rms = np.sqrt(np.mean(resampled_float**2))
#             if rms < SILENCE_DISCARD_RMS:
#                 return ""

#             # 4. RMS Gain Normalization
#             gain = min(TARGET_RMS / (rms + 1e-9), MAX_GAIN)
#             if gain > 1.0:
#                 resampled_float = resampled_float * gain
                
#             # Clip safely to PCM 16-bit boundaries
#             resampled = np.clip(resampled_float, -32768, 32767).astype(np.int16)

#             # 5. In-Memory WAV (Zero encoding overhead for < 1s clips)
#             wav_io = io.BytesIO()
#             with wave.open(wav_io, "wb") as wav_file:
#                 wav_file.setnchannels(1)
#                 wav_file.setsampwidth(2)
#                 wav_file.setframerate(TARGET_SAMPLE_RATE)
#                 wav_file.writeframes(resampled.tobytes())
#             wav_io.seek(0)

#             # 6. Upload with resilient retry logic
#             return await self._upload_with_retry(wav_io)

#         except Exception as e:
#             logger.error(f"Groq Transcription Error: {e}")
#             return ""

#     async def warm_up(self):
#         """Pre-establish DNS, TLS, and HTTP connection pools."""
#         try:
#             silence = np.zeros(TARGET_SAMPLE_RATE // 2, dtype=np.int16)  
#             wav_io = io.BytesIO()
#             with wave.open(wav_io, "wb") as wav_file:
#                 wav_file.setnchannels(1)
#                 wav_file.setsampwidth(2)
#                 wav_file.setframerate(TARGET_SAMPLE_RATE)
#                 wav_file.writeframes(silence.tobytes())
#             wav_io.seek(0)
            
#             await self._upload_with_retry(wav_io)
#             logger.info("Groq STT connection pool warmed up.")
#         except Exception as e:
#             logger.warning(f"Groq STT warm-up failed (non-fatal): {e}")

# groq_stt = GroqSTTService()