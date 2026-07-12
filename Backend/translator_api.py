from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from deep_translator import GoogleTranslator
import logging
import uvicorn

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("translation-service")

app = FastAPI(title="WiseMan Translation Microservice")

# IMPROVEMENT: Let Pydantic enforce rules (no empty strings, max 5000 chars)
class TranslationRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=5000, description="Text to translate")
    target_lang: str = Field(..., min_length=2, max_length=10, description="Target language code (e.g., 'es', 'fr')")

@app.post("/translate")
def translate_text(request: TranslationRequest):
    # Pydantic already guarantees these strings are valid and not empty
    text_content = request.text.strip()
    target = request.target_lang.strip().lower()

    try:
        logger.info(f"Incoming translation request for target language: {target}")
        
        # 'auto' automatically detects the input language
        translated_result = GoogleTranslator(source='auto', target=target).translate(text_content)
        
        logger.info("Translation completed successfully.")
        return {
            "status": "success",
            "original_text": text_content,
            "translated_text": translated_result,
            "target_lang": target
        }
    except Exception as e:
        logger.error(f"Translation engine encountered an error: {e}")
        # Note: If deep_translator fails (e.g., rate limit), it will be caught here
        raise HTTPException(status_code=500, detail=f"Translation failed: {str(e)}")

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=5000)