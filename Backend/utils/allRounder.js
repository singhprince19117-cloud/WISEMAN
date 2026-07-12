import Groq from 'groq-sdk';
import { GoogleGenAI } from '@google/genai';
import { OpenAI } from 'openai';
import 'dotenv/config';

const GROQ_API_KEY = process.env.GROQ_API_KEY;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY; // OpenRouter Key
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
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

const getAllRounderResponse = async (history) => {

    const AIModels = [
        "qwen/qwen3.6-27b",
        "google/gemma-4-26b-a4b-it:free",
        "gemini-3.5-flash",
        "meta-llama/llama-3.3-70b-instruct:free",
        "openai/gpt-oss-120b"
    ];

    for (let i = 0; i < AIModels.length; i++) {
        const currentModel = AIModels[i];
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
                model: currentModel === "google/gemma-4-26b-a4b-it:free" ? "gemma-4-26b-a4b-it" : currentModel,
                messages: [
                    { role: "system", content: SYSTEM_PROMPT },
                    ...history
                ]
            })
        };

        try {
            switch (currentModel) {
                case "qwen/qwen3.6-27b": {

                    let response = await fetch("https://api.groq.com/openai/v1/chat/completions", option_2);


                    if (!response.ok) {
                        console.warn("Groq Qwen limits hot, shifting to OpenRouter proxy pool...");
                        response = await fetch("https://openrouter.ai/api/v1/chat/completions", option_3);
                    }

                    const data = await response.json();
                    if (response.ok) {
                        replyText = data.choices?.[0]?.message?.content;
                    } else {
                        console.error(`Qwen routing failed downstream:`, data);
                    }
                    break;
                }

                case "google/gemma-4-26b-a4b-it:free":
                case "meta-llama/llama-3.3-70b-instruct:free": {
                    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", option_3);
                    const data = await response.json();

                    if (!response.ok) {
                        console.warn(`OpenRouter error tracking ${currentModel}:`, data);
                        break;
                    }
                    replyText = data.choices?.[0]?.message?.content;
                    break;
                }

                case "openai/gpt-oss-120b": {

                    console.log("hello 1");
                    let response = await fetch("https://api.cerebras.ai/v1/chat/completions", option_4);

                    if (!response.ok) {

                        response = await fetch("https://api.groq.com/openai/v1/chat/completions", option_2);
                    }

                    const data = await response.json();
                    if (response.ok) {
                        replyText = data.choices?.[0]?.message?.content;
                    }
                    else {
                        console.log("i failed")
                    }
                    break;
                }

                case "gemini-3.5-flash": {
                    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent", option_1);
                    const data = await response.json();

                    if (!response.ok) {
                        console.error("Google AI Studio Flash Error:", data);
                        break;
                    }
                    replyText = data.candidates?.[0]?.content?.parts?.[0]?.text;
                    break;
                }

                default:
                    console.warn(`Unconfigured route mapping hit for: ${currentModel}`);
                    break;
            }


            if (replyText) {
                return replyText;
            }

        } catch (err) {
            console.error(`Execution trap warning on ${currentModel}: ${err.message}`);
        }
    }

    return "All balanced utility-thinking fallback lines failed to secure a stable token stream.";
};

export default getAllRounderResponse;