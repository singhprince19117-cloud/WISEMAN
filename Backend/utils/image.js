import 'dotenv/config';

const GROQ_API_KEY = process.env.GROQ_API_KEY;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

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

const getImageResponse = async (history) => {

    // 1. Detect if the incoming history contains an image payload
    const hasImage = history.some(chat => Array.isArray(chat.content));

    if (hasImage) {
        console.log("Image detected! Attempting Native Gemini...");
        try {
            const geminiContents = history.map(chat => {
                if (Array.isArray(chat.content)) {
                    const textPart = chat.content.find(c => c.type === "text")?.text || "";
                    const imagePart = chat.content.find(c => c.type === "image_url")?.image_url?.url || "";

                    const [prefix, base64] = imagePart.split(',');
                    const mimeType = prefix.split(':')[1].split(';')[0];

                    return {
                        role: chat.role === "user" ? "user" : "model",
                        parts: [
                            { text: textPart },
                            { inlineData: { data: base64, mimeType: mimeType } }
                        ]
                    };
                } else {
                    return {
                        role: chat.role === "user" ? "user" : "model",
                        parts: [{ text: chat.content }]
                    };
                }
            });

            const option_vision = {
                method: "POST",
                headers: {
                    'Content-Type': 'application/json',
                    'x-goog-api-key': GEMINI_API_KEY
                },
                body: JSON.stringify({
                    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
                    contents: geminiContents,
                })
            };

            const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent", option_vision);
            const data = await response.json();

            if (response.ok) {
                return data.candidates?.[0]?.content?.parts?.[0]?.text; // Success! Exit entirely.
            } else {
                // If it fails, log the warning but DO NOT RETURN. Let it fall down to PATH B.
                console.warn("Native Gemini Vision Error:", data.error?.message);
                console.log("Gemini failed. Pushing image payload to fallback models...");
            }
        } catch (err) {
            console.error("Gemini Vision Catch Error:", err.message);
            console.log("Gemini crashed. Pushing image payload to fallback models...");
        }
    } else {
        console.log("Text only detected. Skipping Gemini...");
    }


    const AIModels = [
        {
            name: "Qwen 3.6 27B",
            groqId: "qwen-3.6-27b",
            openRouterId: "qwen/qwen3.6-27b"
        },
        {
            name: "Gemma 4 26B",
            groqId: "gemma-4-26b-it",
            openRouterId: "google/gemma-4-26b-a4b-it:free"
        }
    ];

    for (let i = 0; i < AIModels.length; i++) {
        const currentModel = AIModels[i];
        let replyText = null;
        console.log(`Trying ${currentModel.name}...`);

        try {
            // 1. Try Groq
            const option_groq = {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${GROQ_API_KEY}`
                },
                body: JSON.stringify({
                    model: currentModel.groqId,
                    messages: [{ role: "system", content: SYSTEM_PROMPT }, ...history],
                })
            };

            let response = await fetch("https://api.groq.com/openai/v1/chat/completions", option_groq);

            // 2. Fallback to OpenRouter
            if (!response.ok) {
                console.warn(`Groq failed for ${currentModel.name}, shifting to OpenRouter proxy pool...`);

                const option_or = {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${OPENAI_API_KEY}`,
                        "HTTP-Referer": "http://localhost:3030",
                        "X-Title": "WiseMan Chat"
                    },
                    body: JSON.stringify({
                        model: currentModel.openRouterId,
                        messages: [{ role: "system", content: SYSTEM_PROMPT }, ...history],
                    })
                };

                response = await fetch("https://openrouter.ai/api/v1/chat/completions", option_or);
            }

            // 3. Check Success
            const data = await response.json();

            if (response.ok) {
                replyText = data.choices?.[0]?.message?.content;
                if (replyText) return replyText; // Exit immediately if successful
            } else {
                console.warn(`OpenRouter also failed for ${currentModel.name}:`, data.error?.message || "Unknown error");
            }

        } catch (err) {
            console.error(`Execution trap warning on ${currentModel.name}: ${err.message}`);
        }
    }

    return "I'm sorry, but all of my text and vision servers are currently busy or offline. Please try again in a moment.";
};

export default getImageResponse;