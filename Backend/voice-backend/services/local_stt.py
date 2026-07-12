import io
import wave
import logging
import asyncio
from faster_whisper import WhisperModel

logger = logging.getLogger("LocalSTT")

class FasterWhisperService:
    def __init__(self):
        logger.info("Booting up Faster-Whisper Large-v3 on GPU...")
        
        # Load the model once when the server starts. 
        # - device="cuda" forces it onto the GPU.
        # - compute_type="float16" gives maximum speed on modern GPUs. 
        #   (Change to "int8_float16" if you run out of VRAM!)
        self.model = WhisperModel(
            model_size_or_path="large-v3", 
            device="cuda", 
            compute_type="float16" 
        )
        logger.info("Local Whisper model loaded and ready!")

    async def transcribe(self, pcm_bytes: bytearray, sample_rate: int) -> str:
        if not pcm_bytes:
            return ""

        try:
            # 1. Convert raw PCM bytes to WAV in memory
            wav_io = io.BytesIO()
            with wave.open(wav_io, 'wb') as wav_file:
                wav_file.setnchannels(1)
                wav_file.setsampwidth(2)
                wav_file.setframerate(sample_rate)
                wav_file.writeframes(pcm_bytes)
            
            wav_io.seek(0)

            # 2. Offload the heavy GPU math to a background thread 
            # so the FastAPI event loop doesn't freeze.
            transcript = await asyncio.to_thread(self._sync_transcribe, wav_io)
            return transcript
            
        except Exception as e:
            logger.error(f"Local Whisper Error: {e}")
            return ""

    def _sync_transcribe(self, audio_file) -> str:
        """The actual synchronous transcription task"""
        # beam_size=5 is the standard for Whisper accuracy. 
        # Lowering it to 1 makes it slightly faster but less accurate.
        segments, info = self.model.transcribe(audio_file, beam_size=5, language="en")
        
        # Combine all spoken segments into one string
        text = "".join([segment.text for segment in segments])
        return text.strip()

local_stt = FasterWhisperService()