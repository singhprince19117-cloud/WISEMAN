import os
import logging

from dotenv import load_dotenv

load_dotenv()

logger = logging.getLogger("Config")


class Config:
    HOST = os.getenv("HOST", "0.0.0.0")
    PORT = int(os.getenv("PORT", 3030))

    DEEPGRAM_API_KEY = os.getenv("DEEPGRAM_API_KEY")
    CEREBRAS_API_KEY = os.getenv("CEREBRAS_API_KEY")
    GROQ_API_KEY = os.getenv("GROQ_API_KEY")

    # Standalone Supertonic TTS microservice — unchanged, still runs as its
    # own process (uvicorn api:app --port 8000), not loaded in-process here.
    TTS_URL = os.getenv("TTS_URL", "http://127.0.0.1:8000/generate")

    VOICE_NAME = os.getenv("VOICE_NAME", "F4")

    SAMPLE_RATE = 44100        # TTS output sample rate (Supertonic — confirmed via its response headers)
    INPUT_SAMPLE_RATE = 48000  # fallback if the client doesn't send its own sampleRate
    CHANNELS = 1
    BIT_DEPTH = 16


def validate():
    missing = []
    if not Config.DEEPGRAM_API_KEY:
        missing.append("DEEPGRAM_API_KEY")
    if not Config.CEREBRAS_API_KEY and not Config.GROQ_API_KEY:
        missing.append("CEREBRAS_API_KEY or GROQ_API_KEY (at least one)")

    if missing:
        logger.warning(
            "Missing required env vars: %s — the pipeline WILL fail without these.",
            ", ".join(missing),
        )


validate()