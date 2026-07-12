import express from "express";
import Thread from "../models/thread.js";
import getSpeedResponse from "../utils/speed.js";
import getPerformanceResponse from "../utils/performance.js";
import getAllRounderResponse from "../utils/allRounder.js";
import multer from "multer";
import getImageResponse from "../utils/image.js";
import getAudioResponse from "../utils/audio.js";
import axios from 'axios';
import translate from 'translate';

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });
translate.engine = 'libre';

// Both "en-us" and "en-gb" are English dialects — skip translation for
// either, but keep the dialect distinct downstream for voice selection.
const isEnglish = (lang) => lang === "en-us" || lang === "en-gb";

router.get("/thread", async (req, res) => {
    try {
        const threads = await Thread.find({}).sort({ updatedAt: -1 });
        res.json(threads);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: "Failed to fetch threads" });
    }
});

router.get("/thread/:threadId", async (req, res) => {
    const { threadId } = req.params;
    try {
        const thread = await Thread.findOne({ threadId });
        if (!thread) return res.status(404).json({ error: "Thread not found" });
        res.json(thread.messages);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: "Failed to fetch thread" });
    }
});

router.delete("/thread/:threadId", async (req, res) => {
    const { threadId } = req.params;
    try {
        const thread = await Thread.findOneAndDelete({ threadId });
        if (!thread) return res.status(404).json({ error: "Thread not found" });
        res.status(200).json({ message: "Thread deleted successfully" });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: "Failed to delete thread" });
    }
});

router.post("/chat/ttt", async (req, res) => {
    const { threadId, message, model } = req.body;

    if (!threadId || !message) {
        return res.status(400).json({ error: "missing required fields" });
    }

    try {

        let thread = await Thread.findOne({ threadId });

        let savedMessage = message.length > 15000
            ? message.slice(0, 15000) + "\n\n[... Text truncated locally ...]"
            : message;

        if (!thread) {

            thread = new Thread({
                threadId,
                title: message.substring(0, 30),
                messages: [{ role: "user", content: savedMessage }]
            });
        }
        else {
            thread.messages.push({ role: "user", content: savedMessage })
        }

        let TOKEN_WINDOW = 10;
        let history = thread.messages.slice(-TOKEN_WINDOW).map(msg => ({ role: msg.role, content: msg.content }));;

        let assistantReply;
        switch (model.toLowerCase()) {
            case "speed":
                assistantReply = await getSpeedResponse(history);
                break;
            case "performance":
                assistantReply = await getPerformanceResponse(history);
                break;
            case "allrounder":
                assistantReply = await getAllRounderResponse(history);
                break;
            default:
                return res.status(400).json({ error: "Select a valid model." });
        }

        thread.messages.push({ role: "assistant", content: assistantReply });
        thread.updatedAt = new Date();
        await thread.save();

        res.json({ reply: assistantReply });

    } catch (e) {
        console.error(e);
        res.status(500).json({ error: `something went wrong: ${e}` });
    }
});

router.post("/chat/translate", async (req, res) => {
    const { threadId, message, model, targetLang } = req.body;

    if (!threadId || !message) {
        return res.status(400).json({ error: "missing required fields" });
    }

    try {

        let thread = await Thread.findOne({ threadId });

        let savedMessage = message.length > 15000
            ? message.slice(0, 15000) + "\n\n[... Text truncated locally ...]"
            : message;

        if (!thread) {

            thread = new Thread({
                threadId,
                title: message.substring(0, 30),
                messages: [{ role: "user", content: savedMessage }]
            });
        }
        else {
            thread.messages.push({ role: "user", content: savedMessage })
        }

        let TOKEN_WINDOW = 10;
        let history = thread.messages.slice(-TOKEN_WINDOW).map(msg => ({ role: msg.role, content: msg.content }));;

        let assistantReply;
        switch (model.toLowerCase()) {
            case "speed":
                assistantReply = await getSpeedResponse(history);
                break;
            case "performance":
                assistantReply = await getPerformanceResponse(history);
                break;
            case "allrounder":
                assistantReply = await getAllRounderResponse(history);
                break;
            default:
                return res.status(400).json({ error: "Select a valid model." });
        }

        let translated_text;

        if (!isEnglish(targetLang)) {
            const translationResponse = await axios.post('http://127.0.0.1:5000/translate', {
                text: assistantReply,
                target_lang: targetLang
            });
            translated_text = translationResponse.data.translated_text;
        }

        translated_text = translated_text ? translated_text : assistantReply;

        thread.messages.push({ role: "assistant", content: translated_text });
        thread.updatedAt = new Date();
        await thread.save();

        res.json({ reply: translated_text });

    } catch (e) {
        console.error(e);
        res.status(500).json({ error: `something went wrong: ${e}` });
    }
});

router.post("/chat/image", upload.single('image'), async (req, res) => {
    const { threadId, message, targetLang = "en-us" } = req.body;

    if (!threadId || (!message && !req.file)) {
        return res.status(400).json({ error: "missing required fields" });
    }


    const imageFile = req.file;
    let apiMessageContent = message;

    if (imageFile) {
        const base64Image = imageFile.buffer.toString('base64');
        const mimeType = imageFile.mimetype;
        const dataURI = `data:${mimeType};base64,${base64Image}`;

        apiMessageContent = [
            { type: "text", text: message || "what is in this image?" },
            { type: "image_url", image_url: { url: dataURI } }
        ];
    }

    try {
        let thread = await Thread.findOne({ threadId });

        let savedUserContent = message;
        if (savedUserContent && savedUserContent.length > 15000) {
            savedUserContent = savedUserContent.slice(0, 15000) + "\n\n[... Text truncated locally ...]";
        }

        if (!thread) {
            thread = new Thread({
                threadId,
                title: message ? message.substring(0, 30) : "Image Query",
                messages: [{ role: "user", content: savedUserContent }]
            });
        } else {
            thread.messages.push({ role: "user", content: savedUserContent });
            await thread.save();
        }

        const TOKEN_LIMIT_WINDOW = 10;
        const history = thread.messages
            .slice(-TOKEN_LIMIT_WINDOW)
            .map(msg => ({ role: msg.role, content: msg.content }));

        if (history.length > 0 && imageFile) {
            history[history.length - 1].content = apiMessageContent;
        }

        let aiModel = "image";
        let assistantReply;

        switch (aiModel) {
            case "image":
                assistantReply = await getImageResponse(history);
                break;
            default:
                return res.status(400).json({ error: "Select a valid model." });
        }

        let translated_text;

        if (!isEnglish(targetLang)) {
            const translationResponse = await axios.post('http://127.0.0.1:5000/translate', {
                text: assistantReply,
                target_lang: targetLang
            });
            translated_text = translationResponse.data.translated_text;
        }

        translated_text = translated_text ? translated_text : assistantReply;

        thread.messages.push({ role: "assistant", content: translated_text });
        thread.updatedAt = new Date();
        await thread.save();

        res.json({ reply: translated_text });

    } catch (err) {
        console.error(err);
        res.status(500).json({ error: `Something went wrong: ${err.message}` });
    }
});

router.post("/chat/tts", async (req, res) => {
    const { threadId, message, targetLang = "en-us" } = req.body;

    if (!threadId || !message) {
        return res.status(400).json({ error: "missing required fields" });
    }

    try {
        let savedMessage = message.length > 15000
            ? message.slice(0, 15000) + "\n\n[... Text truncated locally ...]"
            : message;

        let thread = await Thread.findOne({ threadId });

        if (!thread) {
            thread = new Thread({
                threadId,
                title: message.substring(0, 30),
                messages: [{ role: "user", content: savedMessage }]
            });
        } else {
            thread.messages.push({ role: "user", content: savedMessage });
        }

        await thread.save();

        const TOKEN_LIMIT_WINDOW = 10;
        const history = thread.messages
            .slice(-TOKEN_LIMIT_WINDOW)
            .map(msg => ({ role: msg.role, content: msg.content }));

        let assistantReplyText = await getSpeedResponse(history);

        let translated_text = assistantReplyText;

        if (!isEnglish(targetLang)) {
            const translationResponse = await axios.post('http://127.0.0.1:5000/translate', {
                text: assistantReplyText,
                target_lang: targetLang
            });
            translated_text = translationResponse.data.translated_text;
        }

        req.socket.setNoDelay(true); // Disable Nagle's algorithm

        res.set({
            'Content-Type': 'audio/pcm',
            'Transfer-Encoding': 'chunked',
            'Cache-Control': 'no-cache',
            'Connection': 'keep-alive',
            'X-AI-Response': encodeURIComponent(translated_text)
        });
        res.flushHeaders();

        thread.messages.push({ role: "assistant", content: translated_text });
        thread.updatedAt = new Date();
        await thread.save();

        const pythonResponse = await axios.post('http://127.0.0.1:8000/generate', {
            text: translated_text,
            lang: targetLang
        }, {
            responseType: 'stream'
        });

        pythonResponse.data.pipe(res);

        pythonResponse.data.on('error', (streamErr) => {
            console.error("Python stream error:", streamErr);
            if (!res.writableEnded) res.end();
        });

    } catch (err) {
        console.error("Route Error:", err);

        if (res.headersSent) {
            if (!res.writableEnded) res.end();
        } else {
            res.status(500).json({ error: `Something went wrong: ${err.message}` });
        }
    }
});

router.post("/chat/multilingual-tts", async (req, res) => {
    const { threadId, message, model, targetLang, wantAudio } = req.body;

    try {

        if (!threadId || !message || !model || !targetLang || !wantAudio) {
            return res.status(400).json({ error: "missing required fields" });
        }

        let thread = await Thread.findOne({ threadId });

        let savedMessage = message.length > 15000
            ? message.slice(0, 15000) + "\n\n[... Text truncated locally ...]"
            : message;

        if (!thread) {

            thread = new Thread({
                threadId,
                title: message.substring(0, 30),
                messages: [{ role: "user", content: savedMessage }]
            });
        }
        else {
            thread.messages.push({ role: "user", content: savedMessage })
        }

        let TOKEN_WINDOW = 10;
        let history = thread.messages.slice(-TOKEN_WINDOW).map(msg => ({ role: msg.role, content: msg.content }));;

        let assistantReply;
        switch (model.toLowerCase()) {
            case "speed":
                assistantReply = await getSpeedResponse(history);
                break;
            case "performance":
                assistantReply = await getPerformanceResponse(history);
                break;
            case "allrounder":
                assistantReply = await getAllRounderResponse(history);
                break;
            default:
                return res.status(400).json({ error: "Select a valid model." });
        }

        thread.messages.push({ role: "assistant", content: assistantReply });
        thread.updatedAt = new Date();
        await thread.save();

        const cleanTtsText = assistantReply
            .replace(/[*#_~`]/g, '')        // Strip inline markdown (bold, italic, etc.)
            .replace(/^[-+]\s+/gm, '')      // Strip leading list dashes on multiline text
            .trim();

        // Tokenize text into separate sentences to keep translation & inference contexts tight
        const sentences = cleanTtsText.match(/[^.!?]+[.!?]*/g) || [cleanTtsText];

        // Establish PCM audio stream streaming headers immediately
        res.setHeader('Content-Type', 'audio/pcm');
        res.setHeader('Transfer-Encoding', 'chunked');
        res.flushHeaders();

        // Map dialect-aware language codes to Kokoro Voice IDs.
        // Throws on an unmapped language instead of silently defaulting to
        // English, so unsupported/mistyped codes fail loudly, not quietly.
        const getKokoroVoice = (lang) => {
            const voiceMap = {
                'en-us': 'af_sarah',   // American English
                'en-gb': 'bf_isabella', // British English
                'es': 'ef_dora',       // Spanish
                'fr': 'ff_siwis',      // French
                'hi': 'hf_beta',       // Hindi
                'ja': 'jf_alpha',      // Japanese
                'zh': 'zf_xiaoxiao',   // Mandarin Chinese
                'it': 'if_sara',       // Italian
                'pt': 'pf_dora'        // Portuguese (Brazilian)
            };
            const voice = voiceMap[lang?.toLowerCase()];
            if (!voice) {
                throw new Error(`No Kokoro voice mapped for language: ${lang}`);
            }
            return voice;
        };

        const selectedVoice = getKokoroVoice(targetLang);

        // Process each sentence sequentially, framing text + audio together
        // so the client can sync word reveal to actual playback timing.
        const writeFrame = (type, payloadBuffer) => {
            const header = Buffer.alloc(5);
            header.writeUInt32BE(payloadBuffer.length, 0);
            header.writeUInt8(type, 4);
            res.write(Buffer.concat([header, payloadBuffer]));
        };

        for (const sentence of sentences) {
            if (!sentence.trim()) continue;

            let translatedSentence = sentence;

            if (!isEnglish(targetLang)) {
                const translationResponse = await axios.post('http://127.0.0.1:5000/translate', {
                    text: sentence,
                    target_lang: targetLang
                });
                translatedSentence = translationResponse.data.translated_text;
            }

            // TEXT frame — sent just before its matching audio, so the client can
            // pair "this sentence" with "this chunk of PCM" unambiguously.
            writeFrame(0x01, Buffer.from(JSON.stringify({ text: translatedSentence }), 'utf-8'));

            // Buffer the whole sentence's audio (instead of piping it live) so we
            // know its exact byte length up front and can frame it correctly.
            const audioResponse = await axios({
                method: 'post',
                url: 'http://127.0.0.1:8000/generate',
                data: {
                    text: translatedSentence,
                    voice: selectedVoice,
                    speed: 1.0,
                    lang: targetLang
                },
                responseType: 'arraybuffer'
            });

            writeFrame(0x02, Buffer.from(audioResponse.data));
        }

        res.end();

    } catch (error) {
        console.error("Error in Multilingual Pipeline:", error.message);

        // Ensure we only dispatch structural error details if headers have not yet fired
        if (!res.headersSent) {
            res.status(500).json({
                error: "Pipeline processing failed.",
                details: error.message
            });
        } else {
            // Terminate connection cleanly if a mid-stream breakdown occurs
            res.end();
        }
    }
});

export default router;