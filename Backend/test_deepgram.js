// Standalone Deepgram WebSocket connectivity test — run with:
//   node test-deepgram.js
// This bypasses Express/express-ws entirely to isolate whether the
// ECONNRESET is coming from Node's ws/TLS stack itself, or something
// specific to how the main app is wired up.

import WebSocket from "ws";
import "dotenv/config";

const DEEPGRAM_API_KEY = process.env.DEEPGRAM_API_KEY || "PASTE_YOUR_KEY_HERE";

if (DEEPGRAM_API_KEY === "PASTE_YOUR_KEY_HERE") {
    console.error("Set DEEPGRAM_API_KEY as an env var, or paste it directly into this file.");
    process.exit(1);
}

console.log("Node version:", process.version);

const params = new URLSearchParams({
    model: "nova-3",
    language: "en",
    encoding: "linear16",
    sample_rate: "48000",
    channels: "1",
    smart_format: "true",
    interim_results: "true",
    endpointing: "300",
    utterance_end_ms: "1000",
    vad_events: "true",
});

const url = `wss://api.deepgram.com/v1/listen?${params.toString()}`;
console.log("Connecting to:", url);

function openConnection(label) {
    return new Promise((resolve) => {
        const ws = new WebSocket(url, {
            headers: { Authorization: `token ${DEEPGRAM_API_KEY}` },
        });

        ws.on("open", () => {
            console.log(`✅ [${label}] OPEN`);
            const silence = Buffer.alloc(96000);
            ws.send(silence);
            setTimeout(() => ws.close(1000, "test complete"), 2000);
        });
        ws.on("unexpected-response", (req, res) => {
            let body = "";
            res.on("data", (c) => (body += c));
            res.on("end", () => console.error(`❌ [${label}] unexpected-response: HTTP ${res.statusCode} — ${body}`));
        });
        ws.on("error", (err) => console.error(`❌ [${label}] error:`, err.message, err.code ? `(code: ${err.code})` : ""));
        ws.on("close", (code, reason) => {
            console.log(`🔌 [${label}] close: code=${code} reason="${reason?.toString() || ""}"`);
            resolve();
        });
    });
}

console.log("\n--- Test 1: single connection, full production params ---");
await openConnection("solo");

console.log("\n--- Test 2: two near-simultaneous connections (checks for a concurrency limit) ---");
await Promise.all([openConnection("A"), openConnection("B")]);

console.log("\nDone.");