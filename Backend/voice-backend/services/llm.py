import os
import logging
from openai import AsyncOpenAI

logger = logging.getLogger("LLMService")

class LLMService:
    def __init__(self):
        # We use a short timeout. If Cerebras hangs, we drop it fast.
        self.cerebras_client = AsyncOpenAI(
            base_url="https://api.cerebras.ai/v1",
            api_key=os.environ.get("CEREBRAS_API_KEY"),
            timeout=4.0,
        )
        self.groq_client = AsyncOpenAI(
            base_url="https://api.groq.com/openai/v1",
            api_key=os.environ.get("GROQ_API_KEY"),
        )
        self.cerebras_model = "gpt-oss-120b"
        self.groq_model = "llama-3.1-8b-instant"

    async def generate_stream(self, messages: list):
        got_token = False
        try:
            # stream=True MUST be set here, and it must be iterated asynchronously
            response = await self.cerebras_client.chat.completions.create(
                model=self.cerebras_model,
                messages=messages,
                stream=True
            )
            async for chunk in response:
                content = chunk.choices[0].delta.content
                if content is not None:
                    got_token = True
                    yield content

            if got_token:
                return
            logger.warning("Cerebras returned no tokens. Falling back to Groq...")

        except Exception as e_cerebras:
            if got_token:
                # If we fail mid-sentence, stop immediately to prevent repeating audio
                return
            logger.warning(f"Cerebras failed ({e_cerebras}). Falling back to Groq...")

        # --- FALLBACK: GROQ ---
        try:
            response = await self.groq_client.chat.completions.create(
                model=self.groq_model,
                messages=messages,
                stream=True
            )
            async for chunk in response:
                if chunk.choices[0].delta.content is not None:
                    yield chunk.choices[0].delta.content
        except Exception as e_groq:
            logger.error(f"Groq fallback failed: {e_groq}")
            yield "I am sorry, my neural network is offline."

llm = LLMService()