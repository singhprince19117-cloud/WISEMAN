import Groq from 'groq-sdk';
import { GoogleGenAI } from '@google/genai';
import { OpenAI } from 'openai';
import 'dotenv/config';

const GROQ_API_KEY = process.env.GROQ_API_KEY;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const CEREBRAS_API_KEY = process.env.CEREBRAS_API_KEY;

// 1. Define the System Prompt here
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

const getSpeedResponse = async (history) => {
    const AIModels = [
        "zai-glm-4.7",
        "gpt-oss-120b",
        "llama-3.1-8b-instant",
        "gemini-3.5-flash",
        "gemini-3-flash-preview",
        "openai/gpt-oss-20b"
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
                model: currentModel,
                // For this specific Gemini endpoint format, prepend the system prompt to the user input
                input: `${SYSTEM_PROMPT}\n\nChat History:\n${history.map(chat => `${chat.role === 'user' ? 'User' : 'WiseMan'}: ${chat.content}`).join('\n')}`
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
                // Add System Prompt as the first object in the messages array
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
                // Add System Prompt here as well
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
                model: currentModel,
                // And add System Prompt here
                messages: [
                    { role: "system", content: SYSTEM_PROMPT },
                    ...history
                ]
            })
        };

        try {
            switch (currentModel) {
                case "zai-glm-4.7":
                case "gpt-oss-120b": {
                    const response = await fetch("https://api.cerebras.ai/v1/chat/completions", option_4);
                    const data = await response.json();

                    if (!response.ok) {
                        console.error(`Cerebras API Error for ${currentModel}:`, data);
                        break;
                    }
                    replyText = data.choices?.[0]?.message?.content;
                    break;
                }

                case "llama-3.1-8b-instant": {
                    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", option_2);
                    const data = await response.json();

                    if (!response.ok) {
                        console.error("Groq API Error:", data);
                        break;
                    }
                    replyText = data.choices?.[0]?.message?.content;
                    break;
                }

                case "gemini-3.5-flash":
                case "gemini-3-flash-preview": {
                    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", option_1);
                    const data = await response.json();

                    if (!response.ok) {
                        console.error(`Gemini API Error for ${currentModel}:`, data);
                        break;
                    }
                    const modelOutputStep = data.steps?.find(step => step.type === "model_output");
                    replyText = modelOutputStep?.content?.[0]?.text;
                    break;
                }

                case "openai/gpt-oss-20b": {
                    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", option_3);
                    const data = await response.json();

                    if (!response.ok) {
                        console.error("OpenRouter API Error:", data);
                        break;
                    }
                    replyText = data.choices?.[0]?.message?.content;
                    break;
                }

                default:
                    console.warn(`Unhandled model variant encountered: ${currentModel}`);
                    break;
            }

            if (replyText) {
                return replyText;
            }

        } catch (err) {
            console.error(`Execution failure handling ${currentModel}: ${err.message}`);
        }
    }

    return "All 'Speed' fallback models failed to respond.";
};

export default getSpeedResponse;