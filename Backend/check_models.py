import os
from openai import OpenAI
from dotenv import load_dotenv

# Load your .env file so it finds CEREBRAS_API_KEY
load_dotenv()

client = OpenAI(
    base_url="https://api.cerebras.ai/v1",
    api_key=os.getenv("CEREBRAS_API_KEY"),
)

print("Models currently authorized for your API key:")
for model in client.models.list():
    print(f"* {model.id}")