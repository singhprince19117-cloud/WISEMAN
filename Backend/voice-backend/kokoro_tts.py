import os
import httpx
import logging
import asyncio
import numpy as np
from kokoro_onnx import Kokoro
from concurrent.futures import ThreadPoolExecutor
from scipy.signal import resample_poly  # <-- Added for 48kHz upsampling

logger = logging.getLogger("KokoroTTS")

MODEL_URL = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx"
VOICES_URL = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin"

class KokoroONNXService:
    def __init__(self):
        self.kokoro = None
        
        # Target Sample Rate: LiveKit/Frontend expects 48kHz.
        self.sample_rate = 48000
        
        # Set to the mature, professional voice profile
        self.default_voice = "af_heart" 
        
        # Race condition protection for initialization
        self.init_lock = asyncio.Lock()
        
        # Dedicated executor to prevent CUDA context contention in the default thread pool
        self.executor = ThreadPoolExecutor(max_workers=1)

    async def _download_file(self, client: httpx.AsyncClient, url: str, filename: str):
        if os.path.exists(filename):
            return
            
        part_filename = f"{filename}.part"
        logger.info(f"Downloading {filename}...")
        
        async with client.stream("GET", url) as response:
            response.raise_for_status()
            with open(part_filename, "wb") as f:
                async for chunk in response.aiter_bytes(chunk_size=8192 * 4):
                    f.write(chunk)
                    
        # Atomic rename guarantees the file is 100% complete before the system sees it
        os.replace(part_filename, filename)
        logger.info(f"Successfully verified and downloaded {filename}.")

    async def initialize(self):
        async with self.init_lock:
            if self.kokoro is not None:
                return

            # Connection Pooling for initialization HTTP requests
            async with httpx.AsyncClient(follow_redirects=True) as client:
                await self._download_file(client, MODEL_URL, "kokoro-v1.0.onnx")
                await self._download_file(client, VOICES_URL, "voices-v1.0.bin")
            
            logger.info("Loading Kokoro ONNX Engine...")
            self.kokoro = Kokoro("kokoro-v1.0.onnx", "voices-v1.0.bin")

            active_providers = self._get_active_session_providers()
            logger.info(f"Active ONNX Providers (session): {active_providers}")

            if not active_providers or active_providers[0] == 'CPUExecutionProvider':
                logger.warning("GPU acceleration failed to load. Kokoro is running on the CPU.")
            else:
                logger.info(f"SUCCESS: Kokoro is running on {active_providers[0]}.")

    def _get_active_session_providers(self):
        import onnxruntime as ort

        for attr_path in ("sess", "session", "model.sess", "model.session"):
            obj = self.kokoro
            try:
                for part in attr_path.split("."):
                    obj = getattr(obj, part)
                if hasattr(obj, "get_providers"):
                    return obj.get_providers()
            except AttributeError:
                continue

        for name, val in vars(self.kokoro).items():
            if isinstance(val, ort.InferenceSession):
                return val.get_providers()

        logger.warning(
            "Could not locate Kokoro's InferenceSession to verify active "
            "providers (kokoro_onnx internals may have changed). "
            f"Inspected attrs: {list(vars(self.kokoro).keys())}"
        )
        return []

    # Exposed language parameter for explicit dialect control
    async def generate(self, text: str, voice: str = None, lang: str = "en-us") -> tuple[bytes, int]:
        if not self.kokoro:
            await self.initialize()

        target_voice = voice or self.default_voice
        loop = asyncio.get_running_loop()
        
        audio_array = await loop.run_in_executor(
            self.executor, 
            self._generate_sync, 
            text, 
            target_voice,
            lang
        )
        
        if audio_array is None or len(audio_array) == 0:
            return b"", self.sample_rate

        # Safe DSP conversion: sanitize NaN/Inf tensor artifacts before integer casting
        np.nan_to_num(audio_array, copy=False)
        pcm_16 = np.clip(audio_array * 32767.0, -32768, 32767).astype(np.int16)
        
        return pcm_16.tobytes(), self.sample_rate

    def _generate_sync(self, text: str, voice: str, lang: str) -> np.ndarray:
        try:
            # 1. Native inference at 24kHz
            native_array, _ = self.kokoro.create(text, voice=voice, speed=1.0, lang=lang)
            
            if native_array is None:
                return None
                
            # 2. Upsample by a factor of 2 (24kHz -> 48kHz) to fix the pitch/speed bug
            resampled_array = resample_poly(native_array, 2, 1)
            
            return resampled_array
        except Exception as e:
            logger.error(f"Kokoro ONNX generation error: {e}")
            return None

kokoro_tts = KokoroONNXService()