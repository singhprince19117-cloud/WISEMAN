// import { useState, useRef } from "react";

// // ============================================================================
// // Standalone real-time speech-to-speech component.
// // Does not touch ChatWindow.jsx or anything else — drop this file in and
// // render <S2SVoice /> wherever you want a voice button.
// //
// // Reuses the SAME /audio-worklet-processor.js you already have in /public
// // (no change needed there).
// //
// // Connects to the NEW backend route: ws://localhost:3030/api/s2s-stream
// // ============================================================================

// function S2SVoice({ threadId = `s2s_${Date.now()}` }) {
//     const [isActive, setIsActive] = useState(false);
//     const [status, setStatus] = useState("idle"); // idle | listening | thinking | speaking
//     const [transcript, setTranscript] = useState("");
//     const [replyText, setReplyText] = useState("");

//     const audioContextRef = useRef(null);
//     const workletNodeRef = useRef(null);
//     const mediaStreamRef = useRef(null);
//     const wsRef = useRef(null);
//     const silenceTimerRef = useRef(null);

//     // Playback queue: audio chunks arrive over the WS as they're synthesized,
//     // so we queue and schedule them back-to-back for gapless playback.
//     const playbackContextRef = useRef(null);
//     const nextStartTimeRef = useRef(0);

//     const SILENCE_RMS_THRESHOLD = 0.01;
//     const SILENCE_DURATION_MS = 700; // slightly snappier than the text-chat mic

//     const ensurePlaybackContext = () => {
//         if (!playbackContextRef.current) {
//             playbackContextRef.current = new (window.AudioContext || window.webkitAudioContext)({
//                 latencyHint: "interactive",
//                 sampleRate: 44100
//             });
//             nextStartTimeRef.current = playbackContextRef.current.currentTime;
//         }
//         return playbackContextRef.current;
//     };

//     // Plays one incoming binary audio chunk (raw 16-bit PCM @ 44100) the
//     // moment it arrives, scheduled right after whatever's already queued.
//     const playPcmChunk = (arrayBuffer) => {
//         const ctx = ensurePlaybackContext();
//         const int16 = new Int16Array(arrayBuffer);
//         const float32 = new Float32Array(int16.length);
//         for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 32768.0;

//         const audioBuffer = ctx.createBuffer(1, float32.length, 44100);
//         audioBuffer.getChannelData(0).set(float32);

//         const source = ctx.createBufferSource();
//         source.buffer = audioBuffer;
//         source.connect(ctx.destination);

//         const startAt = Math.max(nextStartTimeRef.current, ctx.currentTime);
//         source.start(startAt);
//         nextStartTimeRef.current = startAt + audioBuffer.duration;
//     };

//     const stop = () => {
//         if (mediaStreamRef.current) {
//             mediaStreamRef.current.getTracks().forEach((t) => t.stop());
//             mediaStreamRef.current = null;
//         }
//         if (workletNodeRef.current) {
//             workletNodeRef.current.disconnect();
//             workletNodeRef.current.port.onmessage = null;
//             workletNodeRef.current = null;
//         }
//         if (audioContextRef.current) {
//             audioContextRef.current.close();
//             audioContextRef.current = null;
//         }
//         if (wsRef.current) {
//             if (wsRef.current.readyState === WebSocket.OPEN) wsRef.current.close();
//             wsRef.current = null;
//         }
//         setIsActive(false);
//         setStatus("idle");
//     };

//     const start = async () => {
//         setTranscript("");
//         setReplyText("");
//         setStatus("listening");

//         const stream = await navigator.mediaDevices.getUserMedia({
//             audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
//         });
//         mediaStreamRef.current = stream;

//         const audioContext = new (window.AudioContext || window.webkitAudioContext)({
//             latencyHint: "interactive"
//         });
//         audioContextRef.current = audioContext;

//         await audioContext.audioWorklet.addModule("/audio-worklet-processor.js");

//         const source = audioContext.createMediaStreamSource(stream);
//         const workletNode = new AudioWorkletNode(audioContext, "pcm-recorder");
//         workletNodeRef.current = workletNode;

//         const ws = new WebSocket(
//             `ws://localhost:3030/api/s2s-stream?sampleRate=${audioContext.sampleRate}&threadId=${threadId}`
//         );
//         ws.binaryType = "arraybuffer";
//         wsRef.current = ws;

//         ws.onmessage = (event) => {
//             if (typeof event.data === "string") {
//                 const msg = JSON.parse(event.data);
//                 if (msg.type === "transcript") {
//                     setTranscript(msg.text);
//                     setStatus("thinking");
//                 } else if (msg.type === "reply_chunk") {
//                     setReplyText((prev) => (prev ? prev + " " + msg.text : msg.text));
//                     setStatus("speaking");
//                 } else if (msg.type === "done") {
//                     setStatus("listening"); // ready for the next turn
//                 } else if (msg.type === "error") {
//                     console.error("S2S error:", msg.message);
//                     setStatus("listening");
//                 }
//             } else {
//                 // Binary frame = a chunk of synthesized speech audio
//                 playPcmChunk(event.data);
//             }
//         };

//         ws.onerror = (err) => {
//             console.error("S2S WebSocket error:", err);
//             stop();
//         };

//         workletNode.port.onmessage = (event) => {
//             const float32 = event.data;
//             const int16 = new Int16Array(float32.length);
//             for (let i = 0; i < float32.length; i++) {
//                 const s = Math.max(-1, Math.min(1, float32[i]));
//                 int16[i] = s < 0 ? s * 32768 : s * 32767;
//             }
//             if (ws.readyState === WebSocket.OPEN) ws.send(int16.buffer);

//             let sumSquares = 0;
//             for (let i = 0; i < float32.length; i++) sumSquares += float32[i] * float32[i];
//             const rms = Math.sqrt(sumSquares / float32.length);

//             if (rms < SILENCE_RMS_THRESHOLD) {
//                 if (!silenceTimerRef.current) {
//                     silenceTimerRef.current = setTimeout(() => {
//                         if (ws.readyState === WebSocket.OPEN) {
//                             ws.send(JSON.stringify({ type: "end" }));
//                         }
//                         silenceTimerRef.current = null;
//                     }, SILENCE_DURATION_MS);
//                 }
//             } else if (silenceTimerRef.current) {
//                 clearTimeout(silenceTimerRef.current);
//                 silenceTimerRef.current = null;
//             }
//         };

//         source.connect(workletNode);
//         const silentGain = audioContext.createGain();
//         silentGain.gain.value = 0;
//         workletNode.connect(silentGain);
//         silentGain.connect(audioContext.destination);

//         setIsActive(true);
//     };

//     const toggle = () => (isActive ? stop() : start());

//     return (
//         <div style={styles.container}>
//             <button onClick={toggle} style={{ ...styles.orb, ...(isActive ? styles.orbActive : {}) }}>
//                 <i className={`fa-solid ${isActive ? "fa-stop" : "fa-microphone"}`} />
//             </button>
//             <div style={styles.status}>{status}</div>
//             {transcript && <div style={styles.transcript}>You: {transcript}</div>}
//             {replyText && <div style={styles.reply}>{replyText}</div>}
//         </div>
//     );
// }

// const styles = {
//     container: {
//         display: "flex",
//         flexDirection: "column",
//         alignItems: "center",
//         gap: "12px",
//         padding: "20px"
//     },
//     orb: {
//         width: 72,
//         height: 72,
//         borderRadius: "50%",
//         border: "none",
//         background: "linear-gradient(135deg, #6ec6ff, #2b6fff)",
//         color: "#fff",
//         fontSize: "1.4rem",
//         cursor: "pointer",
//         boxShadow: "0 4px 20px rgba(43,111,255,0.35)",
//         transition: "transform 0.2s ease"
//     },
//     orbActive: {
//         background: "linear-gradient(135deg, #ff8a8a, #e05353)",
//         animation: "pulse 1.4s ease-in-out infinite"
//     },
//     status: { fontSize: "0.85rem", color: "#8c8276", textTransform: "capitalize" },
//     transcript: { fontSize: "0.95rem", color: "#4a3f35", maxWidth: 400, textAlign: "center" },
//     reply: { fontSize: "0.95rem", color: "#2b6fff", maxWidth: 400, textAlign: "center" }
// };

// export default S2SVoice;