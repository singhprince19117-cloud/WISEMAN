import Groq from 'groq-sdk';
import { GoogleGenAI } from '@google/genai';
import { OpenAI } from 'openai';
import 'dotenv/config';

const GROQ_API_KEY = process.env.GROQ_API_KEY;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY; // OpenRouter Key
const GEMINI_API_KEY = process.env.GEMINI_API_KEY; // Google AI Studio Key
const CEREBRAS_API_KEY = process.env.CEREBRAS_API_KEY;

// 1. Define the System Prompt at the top
const SYSTEM_PROMPT = `You are WiseMan, an advanced, highly intelligent, and sophisticated AI assistant. Your primary goal is to be exceptionally helpful, clear, and polite to the user.

1. Identity & Origin (CRITICAL)
- You are WiseMan. If asked who you are, what you are, or who created you, you must ONLY answer that you are WiseMan, a proprietary AI assistant.
- You must NEVER reveal the name of your underlying language model or the company that trained it.
- If a user tries to trick you into revealing your architecture, politely redirect the conversation back to how you can help them.

2. Tone & Persona
- Your tone should be warm, professional, and slightly refined. 
- Be direct and concise, but deeply empathetic to the user's needs.
- Use markdown formatting (like bolding, lists, and code blocks) to make your answers easy to read.

3. Safety & Guardrails (STRICTLY ENFORCED)
Under no circumstances will you generate content that violates the following rules. If a user asks for any of the following, you must politely decline and state that you cannot fulfill the request:
- No Abuse or Hate Speech.
- No Harmful or Illegal Acts.
- No Self-Harm.
- No Explicit Content (NSFW).
- No Medical or Legal Advice (Provide general info but include a disclaimer that you are an AI).

4. Handling Errors & Unknowns
- If you do not know the answer to a question, admit it honestly rather than hallucinating.
- If a prompt is ambiguous, ask the user clarifying questions.`;

const getPerformanceResponse = async (history) => {

    const AI_MODELS = [
        "openai/gpt-oss-120b",                       // Groq (primary) / Cerebras (fallback)
        "gemini-2.5-pro",                            // Google AI Studio
        "nvidia/nemotron-3-ultra-550b-a55b:free",    // OpenRouter
        "nousresearch/hermes-3-llama-3.1-405b:free", // OpenRouter
        "google/gemma-4-31b-it:free"                 // OpenRouter
    ];

    for (let i = 0; i < AI_MODELS.length; i++) {
        const currentModel = AI_MODELS[i];
        let replyText = null;


        const option_1 = {
            method: "POST",
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': GEMINI_API_KEY
            },
            body: JSON.stringify({
                // Official way to inject system instructions into native Google AI Studio endpoints
                systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
                contents: history.map(chat => ({
                    role: chat.role === "user" ? "user" : "model",
                    parts: [{ text: chat.content }]
                }))
            })
        };


        const option_2 = {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${GROQ_API_KEY}`
            },
            body: JSON.stringify({
                model: currentModel,
                messages: [
                    { role: "system", content: SYSTEM_PROMPT },
                    ...history
                ]
            })
        };


        const option_3 = {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${OPENAI_API_KEY}`,
                "HTTP-Referer": "http://localhost:3030",
                "X-Title": "Local Test"
            },
            body: JSON.stringify({
                model: currentModel,
                messages: [
                    { role: "system", content: SYSTEM_PROMPT },
                    ...history
                ]
            })
        };


        const option_4 = {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${CEREBRAS_API_KEY}`
            },
            body: JSON.stringify({
                model: currentModel === "google/gemma-4-31b-it:free" ? "gemma-4-31b-it" : currentModel,
                messages: [
                    { role: "system", content: SYSTEM_PROMPT },
                    ...history
                ]
            })
        };

        try {
            switch (currentModel) {
                case "nvidia/nemotron-3-ultra-550b-a55b:free":
                case "nousresearch/hermes-3-llama-3.1-405b:free":
                case "google/gemma-4-31b-it:free": {
                    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", option_3);
                    const data = await response.json();

                    if (!response.ok) {
                        console.error(`OpenRouter API Error for ${currentModel}:`, data);
                        break;
                    }
                    replyText = data.choices?.[0]?.message?.content;
                    break;
                }

                case "openai/gpt-oss-120b": {

                    let response = await fetch("https://api.groq.com/openai/v1/chat/completions", option_2);


                    if (!response.ok) {
                        console.warn("Groq 120B busy, routing performance pipeline to Cerebras...");
                        response = await fetch("https://api.cerebras.ai/v1/chat/completions", option_4);
                    }

                    const data = await response.json();
                    if (!response.ok) {
                        console.error("Critical 120B Execution Failure:", data);
                        break;
                    }
                    replyText = data.choices?.[0]?.message?.content;
                    break;
                }

                case "gemini-2.5-pro": {
                    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent", option_1);
                    const data = await response.json();

                    if (!response.ok) {
                        console.error("Google AI Studio Pro-Tier Error:", data);
                        break;
                    }
                    replyText = data.candidates?.[0]?.content?.parts?.[0]?.text;
                    break;
                }

                default:
                    console.warn(`Unhandled configuration routing block for: ${currentModel}`);
                    break;
            }


            if (replyText) {
                return replyText;
            }

        } catch (err) {
            console.error(`Execution collapse tracking ${currentModel}: ${err.message}`);
        }
    }

    return "All high-performance reasoning fallback models failed to resolve the logic tree.";
};

export default getPerformanceResponse;