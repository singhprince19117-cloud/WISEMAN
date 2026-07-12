import "./sidebar.css";
import { useContext, useEffect } from "react";
import { MyContext } from "./MyContext.jsx";
import { v1 as uuidv1 } from "uuid";

function Sidebar() {
    const {
        allThreads,
        setAllThreads,
        currThreadId,
        setNewChat,
        setPrompt,
        setReply,
        setCurrThreadId,
        setPrevChats,
        // Lifted out of local state into shared context so ChatWindow's
        // mobile hamburger button (which lives outside this component,
        // since it has to stay reachable while the sidebar is off-canvas)
        // can open/close the same panel this component renders.
        isSidebarOpen, setIsSidebarOpen
    } = useContext(MyContext);

    const getAllThreads = async () => {
        try {
            const response = await fetch("http://localhost:3030/api/thread");
            const res = await response.json();
            const filteredData = res.map(thread => ({
                threadId: thread.threadId,
                title: thread.title
            }));
            setAllThreads(filteredData);
        } catch (err) {
            console.log(err);
        }
    };

    useEffect(() => {
        getAllThreads();
    }, [currThreadId]);

    const createNewChat = () => {
        setNewChat(true);
        setPrompt("");
        setReply(null);
        setCurrThreadId(uuidv1());
        setPrevChats([]);
    };

    const changeThread = async (newThreadId) => {
        setCurrThreadId(newThreadId);
        try {
            const response = await fetch(`http://localhost:3030/api/thread/${newThreadId}`);
            const res = await response.json();
            setPrevChats(res);
            setNewChat(false);
            setReply(null);
        } catch (err) {
            console.log(err);
        }
    };

    const deleteThread = async (threadId) => {
        try {
            const response = await fetch(`http://localhost:3030/api/thread/${threadId}`, {
                method: "DELETE"
            });
            await response.json();
            setAllThreads(prev => prev.filter(thread => thread.threadId !== threadId));
            if (threadId === currThreadId) {
                createNewChat();
            }
        } catch (err) {
            console.log(err);
        }
    };

    return (
        <section className={`sidebar ${isSidebarOpen ? "" : "closed"}`}>
            <div className="sidebar-top">
                {isSidebarOpen && <span className="brand">WISE MAN</span>}
                <i
                    className={`fa-solid ${isSidebarOpen ? "fa-angles-left" : "fa-bars"} toggle-btn`}
                    onClick={() => setIsSidebarOpen(prev => !prev)}
                ></i>
            </div>

            {isSidebarOpen && (
                <>
                    <div className="newChat" onClick={createNewChat}>
                        <i className="fa-solid fa-plus"></i>
                        <span>New chat</span>
                    </div>

                    <p className="recents-label">Recents</p>

                    <ul className="history">
                        {allThreads?.map((thread, idx) => (
                            <li
                                key={idx}
                                onClick={() => changeThread(thread.threadId)}
                                className={thread.threadId === currThreadId ? "highlighted" : ""}
                            >
                                <span className="thread-title">{thread.title}</span>
                                <i
                                    className="fa-solid fa-trash delete-icon"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        deleteThread(thread.threadId);
                                    }}
                                ></i>
                            </li>
                        ))}
                    </ul>

                    <div className="sign">
                        <div className="avatar">P</div>
                        <div className="user-info">
                            <p className="user-name">Prince</p>
                            <p className="user-plan">Free plan</p>
                        </div>
                    </div>
                </>
            )}
        </section>
    );
}

export default Sidebar;