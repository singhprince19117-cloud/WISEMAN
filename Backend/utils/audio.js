import 'dotenv/config';

const GROQ_API_KEY = process.env.GROQ_API_KEY;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const CEREBRAS_API_KEY = process.env.CEREBRAS_API_KEY;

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

/**
 * Wraps raw PCM data in a standard 44-byte WAV header so browsers can play it.
 */
const addWavHeader = (pcmBuffer, sampleRate = 24000, channels = 1, bitDepth = 16) => {
    const blockAlign = channels * (bitDepth / 8);
    const byteRate = sampleRate * blockAlign;

    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(pcmBuffer.length + 36, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);          // fmt chunk size
    header.writeUInt16LE(1, 20);           // audio format: 1 = PCM
    header.writeUInt16LE(channels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(bitDepth, 34);
    header.write('data', 36);
    header.writeUInt32LE(pcmBuffer.length, 40);

    return Buffer.concat([header, pcmBuffer]);
};

/**
 * Calls the local Python Supertonic microservice, wraps the returned raw PCM
 * stream in a WAV header, and returns a playable base64 data URI.
 */
const generateAudioAndReturn = async (text, targetLang = "en") => {
    try {
        console.log(`Requesting audio from local Python Microservice (Lang: ${targetLang})...`);

        console.time("fetch-to-first-byte");
        const response = await fetch("http://127.0.0.1:8000/generate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: text, lang: targetLang }) // Forwarded targetLang
        });
        console.timeEnd("fetch-to-first-byte");

        if (!response.ok) {
            throw new Error(`Python API crashed with status: ${response.status}`);
        }

        const sampleRate = parseInt(response.headers.get("x-sample-rate") || "24000", 10);
        const channels = parseInt(response.headers.get("x-channels") || "1", 10);
        const bitDepth = parseInt(response.headers.get("x-bit-depth") || "16", 10);

        console.time("full-stream-buffered");
        const arrayBuffer = await response.arrayBuffer();
        console.timeEnd("full-stream-buffered");

        const pcmBuffer = Buffer.from(arrayBuffer);

        if (pcmBuffer.length === 0) {
            console.warn("Python service returned an empty audio stream.");
            return JSON.stringify({ text: text, audio: null });
        }

        const wavBuffer = addWavHeader(pcmBuffer, sampleRate, channels, bitDepth);
        const base64Audio = wavBuffer.toString('base64');
        const audioDataURI = `data:audio/wav;base64,${base64Audio}`;

        return JSON.stringify({ text: text, audio: audioDataURI });

    } catch (err) {
        console.error("Microservice connection failed:", err.message);
        return JSON.stringify({ text: text, audio: null });
    }
};

/**
 * Main export: Fetches text from the LLM fallback loop, then synthesizes audio.
 */
const getAudioResponse = async (history, targetLang = "en") => {
    const AIModels = [
        "zai-glm-4.7",
        "gpt-oss-120b",
        "llama-3.1-8b-instant",
        "gemini-3.5-flash",
        "gemini-3-flash-preview",
        "openai/gpt-oss-20b"
    ];

    // Standardized history for OpenAI-compatible endpoints
    const openAiHistory = [
        { role: "system", content: SYSTEM_PROMPT },
        ...history
    ];

    for (let i = 0; i < AIModels.length; i++) {
        const currentModel = AIModels[i];
        let replyText = null;

        try {
            switch (currentModel) {
                case "zai-glm-4.7":
                case "gpt-oss-120b": {
                    const response = await fetch("https://api.cerebras.ai/v1/chat/completions", {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "Authorization": `Bearer ${CEREBRAS_API_KEY}`
                        },
                        body: JSON.stringify({ model: currentModel, messages: openAiHistory })
                    });

                    const data = await response.json();
                    if (!response.ok) {
                        console.error(`Cerebras API Error for ${currentModel}:`, data);
                        break;
                    }
                    replyText = data.choices?.[0]?.message?.content;
                    break;
                }

                case "llama-3.1-8b-instant": {
                    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "Authorization": `Bearer ${GROQ_API_KEY}`
                        },
                        body: JSON.stringify({ model: currentModel, messages: openAiHistory })
                    });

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
                    // Convert history to Gemini's expected 'user'/'model' structure
                    const geminiContents = history.map(chat => ({
                        role: chat.role === 'user' ? 'user' : 'model',
                        parts: [{ text: chat.content }]
                    }));

                    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${currentModel}:generateContent`, {
                        method: "POST",
                        headers: {
                            'Content-Type': 'application/json',
                            'x-goog-api-key': GEMINI_API_KEY
                        },
                        body: JSON.stringify({
                            system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
                            contents: geminiContents
                        })
                    });

                    const data = await response.json();
                    if (!response.ok) {
                        console.error(`Gemini API Error for ${currentModel}:`, data);
                        break;
                    }
                    replyText = data.candidates?.[0]?.content?.parts?.[0]?.text;
                    break;
                }

                case "openai/gpt-oss-20b": {
                    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "Authorization": `Bearer ${OPENAI_API_KEY}`,
                            "HTTP-Referer": "http://localhost:3030",
                            "X-Title": "Local Test"
                        },
                        body: JSON.stringify({ model: currentModel, messages: openAiHistory })
                    });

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

            // If a response was successfully generated, synthesize audio and return immediately
            if (replyText) {
                return await generateAudioAndReturn(replyText, targetLang);
            }

        } catch (err) {
            console.error(`Execution failure handling ${currentModel}: ${err.message}`);
        }
    }

    return JSON.stringify({ text: "All 'Speed' fallback models failed to respond.", audio: null });
};

export default getAudioResponse;