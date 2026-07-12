import edge_tts
import asyncio
import io
import logging
from pydub import AudioSegment

logger = logging.getLogger("HindiTTS")

class HindiTTSService:
    def __init__(self):
        self.sample_rate = 24000
        self.voice = "hi-IN-SwaraNeural"  # Premium neural female Hindi voice

    async def generate(self, text: str) -> tuple[bytes, int]:
        try:
            communicate = edge_tts.Communicate(text, self.voice)
            audio_data = bytearray()
            
            # Stream the audio chunks into memory
            async for chunk in communicate.stream():
                if chunk["type"] == "audio":
                    audio_data.extend(chunk["data"])

            if not audio_data:
                return b"", self.sample_rate

            # Offload heavy MP3 decoding to a thread pool to protect the event loop
            loop = asyncio.get_running_loop()
            pcm_bytes = await loop.run_in_executor(None, self._decode_mp3_to_pcm, audio_data)
            
            return pcm_bytes, self.sample_rate
            
        except Exception as e:
            logger.error(f"Hindi TTS generation error: {e}")
            return b"", self.sample_rate

    def _decode_mp3_to_pcm(self, audio_data: bytearray) -> bytes:
        # Load the raw MP3 bytes and resample them down to LiveKit's expected format
        audio_segment = AudioSegment.from_file(io.BytesIO(audio_data), format="mp3")
        audio_segment = audio_segment.set_frame_rate(24000).set_channels(1).set_sample_width(2)
        return audio_segment.raw_data

hindi_tts = HindiTTSService()