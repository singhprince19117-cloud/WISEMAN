// import "./Chat.css";
// import React, { useContext, useState, useEffect, useRef } from "react";
// import { MyContext } from "./MyContext";
// import ReactMarkdown from "react-markdown";
// import rehypeHighlight from "rehype-highlight";
// import "highlight.js/styles/github-dark.css";

// function Chat({ onNavVisibilityChange }) {
//     const { newChat, prevChats, reply } = useContext(MyContext);
//     const [latestReply, setLatestReply] = useState(null);
//     const [showScrollBtn, setShowScrollBtn] = useState(false);

//     const messagesEndRef = useRef(null);
//     const containerRef = useRef(null);
//     const lastScrollTop = useRef(0);

//     const scrollToBottom = () => {
//         messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
//     };

//     useEffect(() => {
//         scrollToBottom();
//     }, [prevChats, latestReply]);

//     useEffect(() => {
//         const container = containerRef.current;
//         if (!container) return;

//         const handleScroll = () => {
//             const { scrollTop, scrollHeight, clientHeight } = container;
//             const distanceFromBottom = scrollHeight - scrollTop - clientHeight;
//             setShowScrollBtn(distanceFromBottom > 150);

//             const delta = scrollTop - lastScrollTop.current;

//             if (scrollTop <= 10) {
//                 onNavVisibilityChange?.(true);
//             } else if (delta > 5) {
//                 onNavVisibilityChange?.(false);
//             } else if (delta < -5) {
//                 onNavVisibilityChange?.(true);
//             }

//             lastScrollTop.current = scrollTop;
//         };

//         container.addEventListener("scroll", handleScroll);
//         return () => container.removeEventListener("scroll", handleScroll);
//     }, [onNavVisibilityChange]);

//     useEffect(() => {
//         if (!reply) {
//             setLatestReply(null);
//             return;
//         }

//         const words = reply.split(" ");
//         let currentIndex = 0;
//         let currentText = "";

//         const interval = setInterval(() => {
//             currentText += words[currentIndex] + " ";
//             setLatestReply(currentText);
//             currentIndex++;

//             if (currentIndex >= words.length) {
//                 clearInterval(interval);
//                 setLatestReply(null);
//             }
//         }, 10);

//         return () => clearInterval(interval);
//     }, [reply]);

//     return (
//         <>
//             <div className="chats-container" ref={containerRef}>
//                 {newChat && (
//                     <div className="welcome-screen">
//                         <h1><img src="/WiseMan.png" alt="" /> How can I help you today?</h1>
//                     </div>
//                 )}

//                 <div className="chats">
//                     {prevChats?.map((chat, idx) => {
//                         const isLastMessage = idx === prevChats.length - 1;
//                         const isAiTyping = isLastMessage && chat.role === "assistant" && latestReply !== null;
//                         const displayContent = isAiTyping ? latestReply : chat.content;

//                         return (
//                             <div key={idx} className={`chat-wrapper ${chat.role}`}>
//                                 {chat.role === "user" ? (
//                                     <div className="userDiv">
//                                         <p className="userMessage">{displayContent}</p>
//                                     </div>
//                                 ) : chat.type === "audio" ? (
//                                     <div className="gptDiv audio-message">
//                                         <div className="audio-message-icon">
//                                             <i className="fa-solid fa-volume-high"></i>
//                                         </div>
//                                         <div className="audio-message-text">
//                                             <span className="audio-message-label">{displayContent}</span>
//                                             <div className="audio-wave">
//                                                 <span></span><span></span><span></span><span></span><span></span>
//                                             </div>
//                                         </div>
//                                     </div>
//                                 ) : (
//                                     <div className="gptDiv">
//                                         <div className="markdown-body">
//                                             <ReactMarkdown rehypePlugins={[rehypeHighlight]}>
//                                                 {displayContent}
//                                             </ReactMarkdown>
//                                         </div>
//                                     </div>
//                                 )}
//                             </div>
//                         );
//                     })}
//                     <div ref={messagesEndRef} />
//                 </div>
//             </div>

//             {showScrollBtn && (
//                 <button className="scroll-bottom-btn" onClick={scrollToBottom}>
//                     <i className="fa-solid fa-arrow-down"></i>
//                 </button>
//             )}
//         </>
//     );
// }

// export default Chat;








import "./Chat.css";
import React, { useContext, useState, useEffect, useRef } from "react";
import { MyContext } from "./MyContext";
import ReactMarkdown from "react-markdown";

// --- THE NEW IMPORTS ---
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { vscDarkPlus } from "react-syntax-highlighter/dist/esm/styles/prism"; // VS Code Dark Theme

function Chat({ onNavVisibilityChange }) {
    const { newChat, prevChats, reply } = useContext(MyContext);
    const [latestReply, setLatestReply] = useState(null);
    const [showScrollBtn, setShowScrollBtn] = useState(false);

    const messagesEndRef = useRef(null);
    const containerRef = useRef(null);
    const lastScrollTop = useRef(0);

    const scrollToBottom = () => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    };

    useEffect(() => {
        scrollToBottom();
    }, [prevChats, latestReply]);

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const handleScroll = () => {
            const { scrollTop, scrollHeight, clientHeight } = container;
            const distanceFromBottom = scrollHeight - scrollTop - clientHeight;
            setShowScrollBtn(distanceFromBottom > 150);

            const delta = scrollTop - lastScrollTop.current;

            if (scrollTop <= 10) {
                onNavVisibilityChange?.(true);
            } else if (delta > 5) {
                onNavVisibilityChange?.(false);
            } else if (delta < -5) {
                onNavVisibilityChange?.(true);
            }

            lastScrollTop.current = scrollTop;
        };

        container.addEventListener("scroll", handleScroll);
        return () => container.removeEventListener("scroll", handleScroll);
    }, [onNavVisibilityChange]);

    useEffect(() => {
        if (!reply) {
            setLatestReply(null);
            return;
        }

        const words = reply.split(" ");
        let currentIndex = 0;
        let currentText = "";

        const interval = setInterval(() => {
            currentText += words[currentIndex] + " ";
            setLatestReply(currentText);
            currentIndex++;

            if (currentIndex >= words.length) {
                clearInterval(interval);
                setLatestReply(null);
            }
        }, 10);

        return () => clearInterval(interval);
    }, [reply]);

    return (
        <>
            <div className="chats-container" ref={containerRef}>
                {newChat && (
                    <div className="welcome-screen">
                        <h1><img src="/WiseMan.png" alt="" /> How can I help you today?</h1>
                    </div>
                )}

                <div className="chats">
                    {prevChats?.map((chat, idx) => {
                        const isLastMessage = idx === prevChats.length - 1;
                        const isAiTyping = isLastMessage && chat.role === "assistant" && latestReply !== null;
                        const displayContent = isAiTyping ? latestReply : chat.content;

                        return (
                            <div key={idx} className={`chat-wrapper ${chat.role}`}>
                                {chat.role === "user" ? (
                                    <div className="userDiv">
                                        <p className="userMessage">{displayContent}</p>
                                    </div>
                                ) : chat.type === "audio" ? (
                                    <div className="gptDiv audio-message">
                                        <div className="audio-message-icon">
                                            <i className="fa-solid fa-volume-high"></i>
                                        </div>
                                        <div className="audio-message-text">
                                            <span className="audio-message-label">{displayContent}</span>
                                            <div className="audio-wave">
                                                <span></span><span></span><span></span><span></span><span></span>
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="gptDiv">
                                        <div className="markdown-body">
                                            {/* --- THE NEW MARKDOWN RENDERER --- */}
                                            <ReactMarkdown
                                                components={{
                                                    code({ node, inline, className, children, ...props }) {
                                                        const match = /language-(\w+)/.exec(className || '');
                                                        // If it's a code block (not inline code `like this`)
                                                        return !inline && match ? (
                                                            <SyntaxHighlighter
                                                                {...props}
                                                                style={vscDarkPlus}
                                                                language={match[1]}
                                                                PreTag="div"
                                                                customStyle={{ borderRadius: '8px', padding: '16px' }}
                                                            >
                                                                {String(children).replace(/\n$/, '')}
                                                            </SyntaxHighlighter>
                                                        ) : (
                                                            // Standard inline code styling
                                                            <code {...props} className={className}>
                                                                {children}
                                                            </code>
                                                        );
                                                    }
                                                }}
                                            >
                                                {displayContent}
                                            </ReactMarkdown>
                                        </div>
                                    </div>
                                )}
                            </div>
                        );
                    })}
                    <div ref={messagesEndRef} />
                </div>
            </div>

            {showScrollBtn && (
                <button className="scroll-bottom-btn" onClick={scrollToBottom}>
                    <i className="fa-solid fa-arrow-down"></i>
                </button>
            )}
        </>
    );
}

export default Chat;