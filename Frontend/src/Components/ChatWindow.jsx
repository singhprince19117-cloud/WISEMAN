import { useContext, useState, useEffect, useRef, useCallback } from "react";
import Chat from "./Chat";
import "./ChatWindow.css";
import { MyContext } from "./MyContext.jsx";
import axios from "axios";
import { ScaleLoader } from "react-spinners";
import VoiceAssistant from "./VoiceAssistant";

function ChatWindow() {
    const [mode, setMode] = useState("speed");
    const [loading, setLoading] = useState(false);
    const [audioSrc, setAudioSrc] = useState(null);
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);

    const [targetLang, setTargetLang] = useState("none");
    const [isLangDropdownOpen, setIsLangDropdownOpen] = useState(false);

    const [audioEnabled, setAudioEnabled] = useState(false);

    const [isAttachOpen, setIsAttachOpen] = useState(false);
    const [navVisible, setNavVisible] = useState(true);

    const [showVoiceAssistant, setShowVoiceAssistant] = useState(false);

    const [isRecording, setIsRecording] = useState(false);
    const [micError, setMicError] = useState(null);

    const [isMobile, setIsMobile] = useState(
        () => !window.matchMedia("(min-width: 1250px)").matches
    );

    const dropdownRef = useRef(null);
    const attachRef = useRef(null);
    const langDropdownRef = useRef(null);
    const textareaRef = useRef(null);

    const audioContextRef = useRef(null);
    const workletNodeRef = useRef(null);
    const mediaStreamRef = useRef(null);
    const wsRef = useRef(null);
    const silenceTimerRef = useRef(null);

    const SILENCE_RMS_THRESHOLD = 0.01;
    const SILENCE_DURATION_MS = 800;

    const {
        prompt, setPrompt,
        setReply,
        currThreadId,
        prevChats, setPrevChats,
        newChat, setNewChat,
        previewImage, setPreviewImage,
        selectedFile, setSelectedFile,
        isSidebarOpen, setIsSidebarOpen
    } = useContext(MyContext);

    useEffect(() => {
        const handleClickOutside = (event) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target)) setIsDropdownOpen(false);
            if (attachRef.current && !attachRef.current.contains(event.target)) setIsAttachOpen(false);
            if (langDropdownRef.current && !langDropdownRef.current.contains(event.target)) setIsLangDropdownOpen(false);
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    useEffect(() => {
        const mq = window.matchMedia("(min-width: 1250px)");
        const handler = (e) => setIsMobile(!e.matches);
        mq.addEventListener("change", handler);
        return () => mq.removeEventListener("change", handler);
    }, []);

    const autoResize = useCallback(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.style.height = "auto";
        el.style.height = Math.min(el.scrollHeight, 200) + "px";
    }, []);

    useEffect(() => {
        autoResize();
    }, [prompt, autoResize]);

    useEffect(() => {
        if (targetLang === "none") {
            setAudioEnabled(false);
        }
    }, [targetLang]);

    const modeLabels = {
        speed: "Velocity",
        allrounder: "Flexibility",
        performance: "Power"
    };

    const langLabels = {
        none: "None",
        "en-us": "English (US)",
        "en-gb": "English (UK)",
        hi: "Hindi",
        es: "Spanish",
        fr: "French",
        it: "Italian",
        ja: "Japanese",
        zh: "Mandarin",
        pt: "Portuguese"
    };

    const handleNavVisibilityChange = useCallback((visible) => {
        setNavVisible(visible);
    }, []);

    const isCentered = newChat && prevChats.length === 0;

    const handleFileSelect = (event, type) => {
        const file = event.target.files[0];
        if (type === "image" && file) {
            if (previewImage) URL.revokeObjectURL(previewImage);
            setPreviewImage(URL.createObjectURL(file));
            setSelectedFile(file);
        }
        setIsAttachOpen(false);
        event.target.value = null;
    };

    const getReply = async () => {
        if ((!prompt.trim() && !selectedFile) || loading) return;

        const currentMessage = prompt;
        setPrompt("");
        setLoading(true);
        setNewChat(false);
        setAudioSrc(null);

        requestAnimationFrame(() => {
            if (textareaRef.current) textareaRef.current.style.height = "auto";
        });

        const displayMessage = currentMessage.trim() ? currentMessage : "[Image Uploaded]";
        const updatedChats = [...prevChats, { role: "user", content: displayMessage }];
        setPrevChats(updatedChats);

        try {
            if (selectedFile) {
                const formData = new FormData();
                formData.append("message", currentMessage);
                formData.append("threadId", currThreadId);
                formData.append("image", selectedFile);
                formData.append("wantAudio", audioEnabled);
                formData.append("targetLang", targetLang);

                const response = await axios.post("http://localhost:3030/api/chat/image", formData, {
                    headers: { "Content-Type": "multipart/form-data" }
                });

                const aiReply = response.data.reply;
                const textContent = aiReply.text || aiReply;

                setReply(textContent);
                setPrevChats([...updatedChats, { role: "assistant", content: textContent }]);
            }

            else if (targetLang === "none") {
                setPrevChats([...updatedChats, { role: "assistant", content: "" }]);

                const response = await fetch("http://localhost:3030/api/chat/ttt", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        threadId: currThreadId,
                        message: currentMessage,
                        model: mode
                    })
                });

                if (!response.ok || !response.body) {
                    throw new Error(`ttt request failed with status ${response.status}`);
                }

                const reader = response.body.getReader();
                const decoder = new TextDecoder();
                let accumulatedText = "";
                let buffer = "";
                let sawAnySseFrame = false;

                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;

                    const decoded = decoder.decode(value, { stream: true });
                    buffer += decoded;
                    const parts = buffer.split("\n\n");
                    buffer = parts.pop();

                    for (const part of parts) {
                        if (!part.startsWith("data: ")) continue;
                        sawAnySseFrame = true;
                        const parsed = JSON.parse(part.slice(6));

                        if (parsed.chunk) {
                            accumulatedText += parsed.chunk;
                            setPrevChats(prev => {
                                const updated = [...prev];
                                updated[updated.length - 1] = { role: "assistant", content: accumulatedText };
                                return updated;
                            });
                        }
                        if (parsed.done) {
                            setReply(accumulatedText);
                        }
                        if (parsed.error) {
                            setPrevChats(prev => {
                                const updated = [...prev];
                                updated[updated.length - 1] = { role: "assistant", content: `Error: ${parsed.error}` };
                                return updated;
                            });
                        }
                    }
                }

                if (!sawAnySseFrame && buffer.trim()) {
                    let fallbackText = buffer;
                    try {
                        const asJson = JSON.parse(buffer);
                        fallbackText = asJson.reply || asJson.text || asJson.chunk || buffer;
                    } catch {
                    }
                    setPrevChats(prev => {
                        const updated = [...prev];
                        updated[updated.length - 1] = { role: "assistant", content: fallbackText };
                        return updated;
                    });
                    setReply(fallbackText);
                }
            }

            else if (audioEnabled) {
                setPrevChats([...updatedChats, { role: "assistant", content: "" }]);

                let accumulatedText = "";
                const appendWord = (word) => {
                    accumulatedText += word;
                    setPrevChats(prev => {
                        const updated = [...prev];
                        updated[updated.length - 1] = { role: "assistant", content: accumulatedText };
                        return updated;
                    });
                };

                const REVEAL_SPEED_FACTOR = 0.92;

                const revealSentenceWords = (sentence, durationMs, startDelayMs) => {
                    const adjustedDuration = durationMs * REVEAL_SPEED_FACTOR;
                    const words = sentence.trim().split(/\s+/);
                    const weights = words.map(w => Math.max(w.length, 2));
                    const totalWeight = weights.reduce((a, b) => a + b, 0);

                    let elapsed = 0;
                    words.forEach((word, i) => {
                        setTimeout(() => appendWord(word + " "), startDelayMs + elapsed);
                        elapsed += (weights[i] / totalWeight) * adjustedDuration;
                    });
                };

                const response = await fetch("http://localhost:3030/api/chat/multilingual-tts", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        threadId: currThreadId,
                        message: currentMessage,
                        model: mode,
                        targetLang: targetLang,
                        wantAudio: true
                    })
                });

                if (!response.ok || !response.body) {
                    throw new Error(`TTS request failed with status ${response.status}`);
                }

                const audioContext = new (window.AudioContext || window.webkitAudioContext)({
                    latencyHint: 'interactive',
                    sampleRate: 44100
                });

                let nextStartTime = audioContext.currentTime;
                const reader = response.body.getReader();

                let byteBuffer = new Uint8Array(0);
                let pendingSentence = null;

                const appendBytes = (a, b) => {
                    const merged = new Uint8Array(a.length + b.length);
                    merged.set(a, 0);
                    merged.set(b, a.length);
                    return merged;
                };

                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    if (!value || value.length === 0) continue;

                    byteBuffer = appendBytes(byteBuffer, value);

                    while (byteBuffer.length >= 5) {
                        const dv = new DataView(byteBuffer.buffer, byteBuffer.byteOffset, byteBuffer.length);
                        const payloadLen = dv.getUint32(0, false);
                        const frameType = dv.getUint8(4);
                        const totalLen = 5 + payloadLen;

                        if (byteBuffer.length < totalLen) break;

                        const payload = byteBuffer.slice(5, totalLen);
                        byteBuffer = byteBuffer.slice(totalLen);

                        if (frameType === 0x01) {
                            pendingSentence = JSON.parse(new TextDecoder().decode(payload)).text;
                        } else if (frameType === 0x02) {
                            const evenLen = payload.length - (payload.length % 2);
                            const int16Array = new Int16Array(payload.buffer, payload.byteOffset, evenLen / 2);
                            const float32Array = new Float32Array(int16Array.length);
                            for (let i = 0; i < int16Array.length; i++) {
                                float32Array[i] = int16Array[i] / 32768.0;
                            }

                            const audioBuffer = audioContext.createBuffer(1, float32Array.length, 44100);
                            audioBuffer.getChannelData(0).set(float32Array);

                            const source = audioContext.createBufferSource();
                            source.buffer = audioBuffer;
                            source.connect(audioContext.destination);

                            const startAt = Math.max(nextStartTime, audioContext.currentTime);
                            source.start(startAt);

                            const startDelayMs = Math.max(0, (startAt - audioContext.currentTime) * 1000);
                            if (pendingSentence) {
                                revealSentenceWords(pendingSentence, audioBuffer.duration * 1000, startDelayMs);
                                pendingSentence = null;
                            }

                            nextStartTime = startAt + audioBuffer.duration;
                        }
                    }
                }
            }

            else {
                const response = await axios.post("http://localhost:3030/api/chat/translate", {
                    threadId: currThreadId,
                    message: currentMessage,
                    model: mode,
                    targetLang: targetLang,
                }, {
                    responseType: 'json'
                });

                const translatedText = response.data.reply;
                setReply(translatedText);
                setPrevChats([...updatedChats, { role: "assistant", content: translatedText }]);
            }

            setSelectedFile(null);
            setPreviewImage(null);

        } catch (e) {
            console.error("Failed to fetch reply:", e);
            setPrevChats([...updatedChats, { role: "assistant", content: "Sorry, I encountered an error connecting to my servers." }]);
        } finally {
            setLoading(false);
        }
    };

    const isIdle = !prompt.trim() && !selectedFile && !loading;
    const showVoiceIcon = isIdle && !isMobile;

    return (
        <div className={`chatWindow ${isCentered ? "is-centered" : ""}`}>
            {isSidebarOpen && (
                <div
                    className="sidebar-backdrop"
                    onClick={() => setIsSidebarOpen(false)}
                />
            )}

            <div className={`navbar ${navVisible ? "" : "navbar-hidden"}`}>
                <div className="navbar-left">
                    {!isSidebarOpen && (
                        <button
                            type="button"
                            className="mobile-sidebar-toggle"
                            onClick={() => setIsSidebarOpen(true)}
                            aria-label="Open sidebar"
                        >
                            <i className="fa-solid fa-bars"></i>
                        </button>
                    )}
                    <span className="brand-title">
                        WISE MAN <i className="fa-solid fa-angle-down"></i>
                    </span>
                </div>
                <div className="userIconDiv">
                    <span><i className="fa-solid fa-user"></i></span>
                </div>
            </div>

            <Chat onNavVisibilityChange={handleNavVisibilityChange} isCentered={isCentered} />

            {audioSrc && (
                <div style={{ display: 'flex', justifyContent: 'center', padding: '10px', background: '#f9f9f9', borderRadius: '8px', margin: '0 20px 10px 20px' }}>
                    <audio controls src={audioSrc} autoPlay />
                </div>
            )}

            {micError && (
                <div style={{ display: 'flex', justifyContent: 'center', padding: '8px', color: '#e05353', fontSize: '0.85rem' }}>
                    {micError}
                </div>
            )}

            <div className={`chatInput ${isCentered ? "centered" : "bottom"}`}>
                <div className="loader-container">
                    {loading && <ScaleLoader color="#d4a373" height={10} />}
                </div>

                <div className="userInput">
                    {previewImage && previewImage !== "" && (
                        <div className="image-preview-container">
                            <img src={previewImage} alt="Selected preview" className="preview-image" />
                            <button className="remove-preview-btn" onClick={() => setPreviewImage(null)} title="Remove image">
                                <i className="fa-solid fa-xmark"></i>
                            </button>
                        </div>
                    )}

                    <textarea
                        ref={textareaRef}
                        rows={1}
                        placeholder="Ask anything..."
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        onPaste={(e) => {
                            e.preventDefault();
                            const pastedText = e.clipboardData.getData('text');
                            const target = e.target;
                            const start = target.selectionStart;
                            const end = target.selectionEnd;
                            const newValue = prompt.slice(0, start) + pastedText + prompt.slice(end);
                            setPrompt(newValue);
                        }}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                e.preventDefault();
                                if (!e.shiftKey) getReply();
                            }
                        }}
                    />

                    <div className="input-controls-row">
                        <div className="attach-dropdown" ref={attachRef}>
                            <i className="fa-solid fa-plus attach-icon" onClick={() => setIsAttachOpen(prev => !prev)}></i>

                            {isAttachOpen && (
                                <div className="attach-menu">
                                    <label htmlFor="photo-upload" className="attach-item">
                                        <i className="fa-solid fa-image"></i>
                                        <span>Add Photos</span>
                                    </label>
                                    <input id="photo-upload" type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => handleFileSelect(e, "image")} />

                                    <label htmlFor="video-upload" className="attach-item">
                                        <i className="fa-solid fa-video"></i>
                                        <span>Add Videos</span>
                                    </label>
                                    <input id="video-upload" type="file" accept="video/*" style={{ display: "none" }} onChange={(e) => handleFileSelect(e, "video")} />

                                    <label htmlFor="file-upload" className="attach-item">
                                        <i className="fa-solid fa-file"></i>
                                        <span>Upload files</span>
                                    </label>
                                    <input id="file-upload" type="file" style={{ display: "none" }} onChange={(e) => handleFileSelect(e, "file")} />
                                </div>
                            )}
                        </div>

                        <div className="custom-dropdown" ref={dropdownRef}>
                            <div className="dropdown-selected" onClick={() => setIsDropdownOpen(!isDropdownOpen)}>
                                {modeLabels[mode]}
                                <i className={`fa-solid fa-chevron-down ${isDropdownOpen ? 'open' : ''}`}></i>
                            </div>

                            {isDropdownOpen && (
                                <div className="dropdown-menu">
                                    <div className={`dropdown-item ${mode === "speed" ? "active" : ""}`} onClick={() => { setMode("speed"); setIsDropdownOpen(false); }}>Velocity</div>
                                    <div className={`dropdown-item ${mode === "allrounder" ? "active" : ""}`} onClick={() => { setMode("allrounder"); setIsDropdownOpen(false); }}>Flexibility</div>
                                    <div className={`dropdown-item ${mode === "performance" ? "active" : ""}`} onClick={() => { setMode("performance"); setIsDropdownOpen(false); }}>Power</div>
                                </div>
                            )}
                        </div>

                        <div className="custom-dropdown lang-dropdown" ref={langDropdownRef}>
                            <div className="dropdown-selected" onClick={() => setIsLangDropdownOpen(!isLangDropdownOpen)}>
                                <i className="fa-solid fa-language" style={{ marginRight: "6px" }}></i>
                                <span>{langLabels[targetLang]}</span>
                                <i className={`fa-solid fa-chevron-down ${isLangDropdownOpen ? 'open' : ''}`}></i>
                            </div>

                            {isLangDropdownOpen && (
                                <div className="dropdown-menu" style={{ maxHeight: "200px", overflowY: "auto" }}>
                                    {Object.entries(langLabels).map(([code, name]) => (
                                        <div
                                            key={code}
                                            className={`dropdown-item ${targetLang === code ? "active" : ""}`}
                                            onClick={() => {
                                                setTargetLang(code);
                                                setIsLangDropdownOpen(false);
                                                if (code === "none") setAudioEnabled(false);
                                            }}
                                        >
                                            {name}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className="input-controls-right">
                            <button
                                type="button"
                                className={`audio-toggle-btn ${audioEnabled ? "active" : ""}`}
                                onClick={() => {
                                    if (targetLang === "none") return;
                                    setAudioEnabled(prev => !prev);
                                }}
                                disabled={targetLang === "none"}
                                title={targetLang === "none" ? "Audio unavailable — no language selected" : (audioEnabled ? "Audio on — click for text only" : "Text only — click to enable audio")}
                            >
                                <i className={`fa-solid ${audioEnabled ? "fa-volume-high" : "fa-volume-xmark"}`}></i>
                            </button>

                            <button
                                id="submit"
                                onClick={() => {
                                    if (showVoiceIcon) {
                                        setShowVoiceAssistant(true);
                                    } else {
                                        getReply();
                                    }
                                }}
                                disabled={loading || (isMobile && isIdle)}
                                className={showVoiceIcon ? "submit-idle" : ""}
                            >
                                {showVoiceIcon ? (
                                    <svg className="waveform-icon" viewBox="0 0 24 24" fill="none">
                                        <rect x="3" y="7" width="2.4" height="10" rx="1.3" fill="currentColor" />
                                        <rect x="9" y="0" width="2.4" height="24" rx="1.3" fill="currentColor" />
                                        <rect x="15" y="4" width="2.4" height="16" rx="1.3" fill="currentColor" />
                                        <rect x="21" y="8" width="2.4" height="8.5" rx="1.3" fill="currentColor" />
                                    </svg>
                                ) : (
                                    <i className="fa-solid fa-arrow-up"></i>
                                )}
                            </button>
                        </div>
                    </div>
                </div>

                <p className="info">
                    WiseMan can make mistakes. Check important info. See Cookie Preference.
                </p>
            </div>
            {showVoiceAssistant && (
                <VoiceAssistant onClose={() => setShowVoiceAssistant(false)} />
            )}
        </div>
    );
}

export default ChatWindow;