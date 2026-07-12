import ChatWindow from "./Components/ChatWindow.jsx";
import { MyContext } from "./Components/MyContext.jsx";
import Sidebar from "./Components/Sidebar.jsx";
import "./App.css";
import { useState, useMemo } from "react";
import { v1 as uuidv1 } from "uuid";

function App() {
  const [prompt, setPrompt] = useState("");
  const [reply, setReply] = useState(null);
  const [currThreadId, setCurrThreadId] = useState(uuidv1());
  const [prevChats, setPrevChats] = useState([]);
  const [newChat, setNewChat] = useState(true);
  const [allThreads, setAllThreads] = useState([]);
  const [previewImage, setPreviewImage] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);

  // Sidebar open/closed, shared between Sidebar.jsx (its own toggle icon)
  // and ChatWindow.jsx (the mobile-only hamburger button, which has to
  // live outside <Sidebar> so it stays reachable while the panel is
  // off-canvas on mobile). Desktop starts open like before; mobile starts
  // closed so the drawer doesn't cover the whole screen on first load.
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => {
    if (typeof window === "undefined") return true;
    return window.innerWidth > 640;
  });

  // Optimize context to prevent unnecessary re-renders
  const ProviderValues = useMemo(() => ({
    prompt, setPrompt,
    reply, setReply,
    currThreadId, setCurrThreadId,
    prevChats, setPrevChats,
    newChat, setNewChat,
    previewImage, setPreviewImage,
    selectedFile, setSelectedFile,
    allThreads, setAllThreads,
    isSidebarOpen, setIsSidebarOpen
  }), [prompt, reply, currThreadId, prevChats, newChat, previewImage, selectedFile, allThreads, isSidebarOpen]);

  return (
    <div className="app">
      <MyContext.Provider value={ProviderValues}>
        <Sidebar />
        <ChatWindow />
      </MyContext.Provider>
    </div>
  );
}

export default App;