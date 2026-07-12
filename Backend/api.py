import os
import asyncio
import numpy as np
import onnxruntime as ort
from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from scipy.signal import resample_poly
from kokoro_onnx import Kokoro

# --- Windows CUDA Dependency Environment Setup ---
try:
    os.add_dll_directory(r"C:\tools\cudnn-9\bin")
except Exception:
    pass

try:
    import torch
    torch_lib_path = os.path.join(os.path.dirname(torch.__file__), 'lib')
    os.add_dll_directory(torch_lib_path)
except Exception:
    pass
# -------------------------------------------------

app = FastAPI(title="Kokoro Production Multilingual TTS Server")

# Global engine instance holder
kokoro_engine = None

@app.on_event("startup")
async def initialize_engine():
    global kokoro_engine
    try:
        print("Initializing Kokoro ONNX Inference Pipeline...")
        
        # Prioritize GPU processing, automatically falling back to CPU if unavailable
        execution_providers = ['CUDAExecutionProvider', 'CPUExecutionProvider']
        
        session_options = ort.SessionOptions()
        session_options.log_severity_level = 3  # Suppress graph warning noise
        
        # Load the V1.0 Multilingual Models
        session = ort.InferenceSession(
            "kokoro-v1.0.onnx", 
            providers=execution_providers, 
            sess_options=session_options
        )
        
        print(f"Active Execution Providers: {session.get_providers()}")
        kokoro_engine = Kokoro.from_session(session, "voices-v1.0.bin")
        print("Kokoro Engine successfully loaded on target hardware architecture.")
        
    except Exception as e:
        print(f"CRITICAL ERROR: Failed to instantiate Kokoro engine session: {e}")

class TTSPayload(BaseModel):
    text: str
    voice: str = "am_michael"
    speed: float = 1.0
    lang: str = "en"

def chunk_pcm_stream(audio_samples: np.ndarray, buffer_size: int = 32768):
    """
    Normalizes the output, transforms it into 16-bit linear PCM, 
    and segments it into healthy network chunks to prevent stream starvation.
    """
    # 1. Sanitize the DSP array to catch any hardware math anomalies
    np.nan_to_num(audio_samples, copy=False)
    
    # Safeguard scaling boundaries
    clamped_samples = np.clip(audio_samples, -1.0, 1.0)
    pcm_array = (clamped_samples * 32767).astype(np.int16)
    raw_bytes = pcm_array.tobytes()
    
    # 2. Transmit in larger 32KB blocks (approx. 340ms of audio)
    for offset in range(0, len(raw_bytes), buffer_size):
        chunk = raw_bytes[offset:offset + buffer_size]
        
        # 3. Zero-Pad the final chunk to align with exact hardware frame boundaries
        if len(chunk) < buffer_size:
            chunk += b'\x00' * (buffer_size - len(chunk))
            
        yield chunk

@app.post("/generate")
async def generate_audio_stream(payload: TTSPayload):
    if not kokoro_engine:
        raise HTTPException(status_code=500, detail="Inference engine is uninitialized.")
    
    if not payload.text.strip():
        raise HTTPException(status_code=400, detail="Audio generation payload text cannot be empty.")

    # Strict map translating generic frontend ISO markers to espeak-ng locale dialects
    dialect_locale_map = {
        "en-us": "en-us",
        "en-gb": "en-gb",
        "es": "es",
        "fr": "fr-fr",
        "hi": "hi",
        "it": "it",
        "pt": "pt-br",
        "ja": "ja",
        "zh": "cmn"
    }
    
    target_dialect = dialect_locale_map.get(payload.lang.lower(), "en-us")

    try:
        execution_loop = asyncio.get_running_loop()
        
        # Run inference in worker threads to prevent event loop blockages
        native_samples, native_rate = await execution_loop.run_in_executor(
            None,
            kokoro_engine.create,
            payload.text,
            payload.voice,
            payload.speed,
            target_dialect
        )
        
        # --- FIX: Upsample 24kHz to 48kHz ---
        # Kokoro models output 24kHz. Upsampling matches standard 48kHz audio context, 
        # correcting the 2x speed acceleration and stabilizing high pitch shifts.
        resampled_samples = resample_poly(native_samples, 2, 1)
        
        return StreamingResponse(
            chunk_pcm_stream(resampled_samples),
            media_type="audio/pcm"
        )
        
    except Exception as error:
        print(f"Execution Inference Exception: {str(error)}")
        raise HTTPException(status_code=500, detail=f"Inference failure: {str(error)}")

@app.get("/health")
async def infrastructure_health():
    return {
        "engine_active": kokoro_engine is not None,
        "native_sample_rate_hz": 24000,
        "output_sample_rate_hz": 48000
    }