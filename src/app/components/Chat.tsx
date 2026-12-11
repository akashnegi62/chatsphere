"use client";
import { useState, useEffect, useRef } from "react";
import Image from "next/image";
import Sidebar from "./Sidebar";
import CodeBlock from "./CodeBlock";
import { motion } from "motion/react";
import {
  Plus,
  SendHorizontal,
  Mic,
  X,
  Copy,
  Check,
  ThumbsUp,
  ThumbsDown,
  Volume2,
  Loader2,
} from "lucide-react";

import copy from "copy-to-clipboard";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { readApiError } from "@/utils/http";
import type { Chat, Message, MessageRole, UserProfile } from "@/types/chat";
import { toast } from "sonner";

interface DbMessageRow {
  id: string;
  role: string;
  content: string;
  file_url: string | null;
  file_name: string | null;
  created_at: string;
}

interface DbChatRow {
  id: string;
  title: string;
  messages: DbMessageRow[] | null;
}

declare global {
  interface Window {
    audio?: HTMLAudioElement;
  }
}

// Renders text with code blocks
function renderMessageContent(content: string) {
  const regex = /```([\w-]+)?\s*\n([\s\S]*?)```/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(content)) !== null) {
    const [, lang, code] = match;
    const start = match.index;

    if (start > lastIndex) {
      parts.push(
        <p key={lastIndex} className="mb-2 whitespace-pre-wrap">
          {content.slice(lastIndex, start)}
        </p>
      );
    }

    parts.push(
      <CodeBlock
        key={start}
        code={code.trim()}
        language={lang || "plaintext"}
      />
    );

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < content.length) {
    parts.push(
      <p key={lastIndex} className="mt-0 whitespace-pre-wrap">
        {content.slice(lastIndex)}
      </p>
    );
  }

  return parts;
}

export default function ChatSection() {
  const supabase = createClient();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [chats, setChats] = useState<Chat[]>([]);
  const [user, setUser] = useState<UserProfile | undefined>(undefined);
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<{
    fileUrl: string;
    fileName: string;
  } | null>(null);
  const [reactions, setReactions] = useState<
    Record<number, { like?: boolean; dislike?: boolean; copied?: boolean }>
  >({});

  const [loadingTTS, setLoadingTTS] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const router = useRouter();

  // Function to auto resize textarea
  const resizeTextarea = () => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
    }
  };

  const handleSend = async () => {
    if (!message.trim() && !selectedFile) return;

    if (!user) {
      toast.error("Please sign in to chat with ChatSphere.");
      router.push("/auth");
      return;
    }

    const userMessage: Message = {
      role: "user",
      content: message.trim(),
      fileUrl: selectedFile?.fileUrl,
      fileName: selectedFile?.fileName,
    };

    let currentChatId = selectedChatId;
    let isNewChat = false;

    try {
      // Create chat in DB if no chat selected
      if (!currentChatId) {
        const { data: newChat, error: chatError } = await supabase
          .from("chats")
          .insert({
            user_id: user.id,
            title: userMessage.content.slice(0, 20) || "New Chat",
          })
          .select()
          .single();

        if (chatError || !newChat) {
          console.error("Failed to create chat:", chatError);
          toast.error("Could not create conversation. Please try again.");
          return;
        }

        currentChatId = newChat.id;
        setSelectedChatId(currentChatId);
        isNewChat = true;
      }

      // Insert user message to DB
      if (currentChatId) {
        const { error: msgError } = await supabase.from("messages").insert({
          chat_id: currentChatId,
          role: userMessage.role,
          content: userMessage.content,
          file_url: userMessage.fileUrl ?? null,
          file_name: userMessage.fileName ?? null,
        });

        if (msgError) {
          console.error("Failed to save user message:", msgError);
          toast.error("Failed to save message.");
          return;
        }
      }
    } catch (err) {
      console.error("Database error:", err);
      toast.error("Failed to save conversation.");
      return;
    }

    const updatedMessages: Message[] = [...messages, userMessage];
    setMessages(updatedMessages);
    setMessage("");
    setSelectedFile(null);
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    setLoading(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: updatedMessages }),
      });

      if (!res.ok) {
        const errorMessage = await readApiError(
          res,
          "Failed to get a response from ChatSphere."
        );
        toast.error(errorMessage);
        if (res.status === 401) {
          router.push("/auth");
        }
        return;
      }

      const data = (await res.json()) as { content?: string };

      if (data?.content) {
        const assistantMessage: Message = {
          role: "assistant",
          content: data.content,
        };

        // Insert AI message to DB
        if (currentChatId) {
          const { error: aiMsgError } = await supabase.from("messages").insert({
            chat_id: currentChatId,
            role: assistantMessage.role,
            content: assistantMessage.content,
          });
          if (aiMsgError) {
            console.error("Failed to save assistant message:", aiMsgError);
          }
        }

        const newMessages: Message[] = [...updatedMessages, assistantMessage];
        setMessages(newMessages);

        if (!isNewChat && currentChatId) {
          setChats((prev) =>
            prev.map((chat) =>
              chat.id === currentChatId
                ? { ...chat, messages: newMessages }
                : chat
            )
          );
        } else if (currentChatId) {
          const newChatObj: Chat = {
            id: currentChatId,
            title: newMessages[0].content.slice(0, 20) || "New Chat",
            messages: newMessages,
          };
          setChats((prev) => [newChatObj, ...prev]);
        }
      }
    } catch (err) {
      console.error("Error calling API:", err);
      toast.error("Network error while contacting AI service.");
    } finally {
      setLoading(false);
    }
  };

  // Auto scroll to bottom
  useEffect(() => {
    if (chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, loading, selectedChatId]);

  // fetch current user and chats
  useEffect(() => {
    const getUserAndChats = async () => {
      try {
        const {
          data: { user: authUser },
          error,
        } = await supabase.auth.getUser();

        if (error || !authUser) {
          setLoading(false);
          return;
        }

        setUser({
          id: authUser.id,
          email: authUser.email ?? "",
          name:
            typeof authUser.user_metadata?.name === "string"
              ? authUser.user_metadata.name
              : undefined,
        });

        const { data: chatsData, error: chatsError } = await supabase
          .from("chats")
          .select(
            `
            id,
            title,
            messages (
              id,
              role,
              content,
              file_url,
              file_name,
              created_at
            )
          `
          )
          .order("created_at", { ascending: false });

        if (chatsError) {
          console.error("Failed to fetch chats:", chatsError);
          toast.error("Could not load chat history.");
          setLoading(false);
          return;
        }

        if (chatsData) {
          const formattedChats: Chat[] = (chatsData as DbChatRow[]).map((c) => {
            const sortedMessages = [...(c.messages ?? [])].sort(
              (a, b) =>
                new Date(a.created_at).getTime() -
                new Date(b.created_at).getTime()
            );
            return {
              id: c.id,
              title: c.title,
              messages: sortedMessages.map((m) => ({
                id: m.id,
                role: (m.role === "assistant" ? "assistant" : "user") as MessageRole,
                content: m.content,
                fileUrl: m.file_url ?? undefined,
                fileName: m.file_name ?? undefined,
              })),
            };
          });
          setChats(formattedChats);
        }
      } catch (err) {
        console.error("Failed to initialize chat session:", err);
      } finally {
        setLoading(false);
      }
    };

    getUserAndChats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  const handlePush = () => {
    if (!user) {
      router.push("/auth");
    } else {
      router.push("/voice");
    }
  };

  const handleSpeak = async (text: string) => {
    if (!user) {
      toast.error("Please sign in to use text-to-speech.");
      router.push("/auth");
      return;
    }

    if (window.audio && !window.audio.paused) {
      window.audio.pause();
      window.audio.currentTime = 0;
      setIsSpeaking(false);
      return;
    }

    let objectUrl: string | null = null;
    try {
      setLoadingTTS(true);
      const res = await fetch("/api/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });

      if (!res.ok) {
        const errorMessage = await readApiError(res, "Text-to-speech failed.");
        toast.error(errorMessage);
        if (res.status === 401) {
          router.push("/auth");
        }
        return;
      }

      const blob = await res.blob();
      objectUrl = URL.createObjectURL(blob);
      const audio = new Audio(objectUrl);
      window.audio = audio;

      const cleanupUrl = () => {
        setIsSpeaking(false);
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
          objectUrl = null;
        }
      };

      audio.onended = cleanupUrl;
      audio.onerror = cleanupUrl;

      setLoadingTTS(false);
      setIsSpeaking(true);
      await audio.play();
    } catch (err) {
      console.error("TTS error:", err);
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
      setLoadingTTS(false);
      setIsSpeaking(false);
    }
  };

  return (
    <div className="min-h-screen md:h-screen lg:h-screen w-full flex flex-col md:flex-row bg-[#202120] text-gray-100">
      {/* Sidebar */}
      <Sidebar
        chats={chats}
        setChats={setChats}
        selectedChatId={selectedChatId}
        setSelectedChatId={setSelectedChatId}
        setMessages={setMessages}
        setMessage={setMessage}
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
      />

      {/* Main Content */}
      <main className="flex-1 flex flex-col relative">
        {/* Chat Window */}
        <div className="flex-1 overflow-y-auto px-4 py-20 md:px-12 lg:px-24 lg:py-20 xl:px-80 space-y-4">
          {messages.map((m, i) => (
            <div
              key={m.id ?? i}
              className={`group relative flex ${
                m.role === "user" ? "justify-end" : "justify-start"
              }`}
            >
              <div
                className={`px-4 py-2 rounded-2xl max-w-[90%] sm:max-w-[70%] lg:text-md text-lg ${
                  m.role === "user"
                    ? "bg-[#313130] text-white rounded-br-none"
                    : "text-gray-200"
                }`}
              >
                {/* Render text & code */}
                {m.content && <div>{renderMessageContent(m.content)}</div>}

                {/* File Preview */}
                {m.fileUrl && (
                  <div className="mt-2">
                    {m.fileName?.match(/\.(jpg|jpeg|png|gif|webp)$/i) ? (
                      <Image
                        src={m.fileUrl}
                        alt={m.fileName}
                        height={200}
                        width={200}
                        unoptimized
                        className="rounded-lg max-h-48 object-cover"
                      />
                    ) : (
                      <a
                        href={m.fileUrl}
                        download={m.fileName}
                        className="underline text-sm text-gray-200 hover:text-white"
                      >
                        {m.fileName}
                      </a>
                    )}
                  </div>
                )}

                {/* Assistant Actions */}
                {m.role === "assistant" && (
                  <div className="flex items-center space-x-3 mt-4 text-gray-400">
                    {/* Copy */}
                    <button
                      type="button"
                      onClick={() => {
                        copy(m.content || "");
                        setReactions((prev) => ({
                          ...prev,
                          [i]: { ...(prev[i] || {}), copied: true },
                        }));

                        setTimeout(() => {
                          setReactions((prev) => ({
                            ...prev,
                            [i]: { ...(prev[i] || {}), copied: false },
                          }));
                        }, 2000);
                      }}
                      className="hover:text-white"
                      title="Copy"
                    >
                      {reactions[i]?.copied ? (
                        <Check className="w-4 h-4 text-white" />
                      ) : (
                        <Copy className="w-4 h-4 hover:text-white" />
                      )}
                    </button>

                    {/* Like */}
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.9 }}
                      animate={
                        reactions[i]?.like
                          ? { rotate: [0, -15, 15, -10, 10, 0] }
                          : {}
                      }
                      transition={{ duration: 0.4 }}
                      onClick={() =>
                        setReactions((prev) => ({
                          ...prev,
                          [i]: {
                            ...prev[i],
                            like: !prev[i]?.like,
                            dislike: false,
                          },
                        }))
                      }
                    >
                      <ThumbsUp
                        className={`w-4 h-4 ${
                          reactions[i]?.like ? "text-white" : "hover:text-white"
                        }`}
                      />
                    </motion.button>

                    {/* Dislike */}
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.9 }}
                      animate={
                        reactions[i]?.dislike
                          ? { rotate: [0, 15, -15, 10, -10, 0] }
                          : {}
                      }
                      transition={{ duration: 0.4 }}
                      onClick={() =>
                        setReactions((prev) => ({
                          ...prev,
                          [i]: {
                            ...prev[i],
                            dislike: !prev[i]?.dislike,
                            like: false,
                          },
                        }))
                      }
                    >
                      <ThumbsDown
                        className={`w-4 h-4 ${
                          reactions[i]?.dislike
                            ? "text-white"
                            : "hover:text-white"
                        }`}
                      />
                    </motion.button>

                    {/* Speak */}
                    <button
                      type="button"
                      onClick={() => handleSpeak(m.content)}
                      title="Listen"
                    >
                      {loadingTTS ? (
                        <Loader2 className="w-4 h-4 animate-spin text-white" />
                      ) : (
                        <Volume2
                          className={`w-4 h-4 hover:text-white ${
                            isSpeaking ? "text-white" : "text-gray-400"
                          }`}
                        />
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}

          {loading && (
            <div className="text-gray-500 text-sm animate-pulse">
              AI is typing...
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        {/* Input Area */}
        <div
          className={`w-full sm:w-[90%] md:w-[600px] max-w-full transition-all duration-500 px-4 sm:px-0 ${
            messages.length === 0
              ? "absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
              : "absolute bottom-5 left-1/2 -translate-x-1/2"
          }`}
        >
          {messages.length === 0 && (
            <h1 className="text-4xl lg:text-5xl text-center mb-10 mr-10 whitespace-nowrap">
              ✨ What&apos;s new, {user?.name?.split(" ")[0] ?? "User"}
            </h1>
          )}
          {selectedFile && (
            <div className="mb-2 flex items-center space-x-2 bg-[#303030] p-2 rounded-lg">
              {selectedFile.fileName.match(/\.(jpg|jpeg|png|gif|webp)$/i) ? (
                <Image
                  src={selectedFile.fileUrl}
                  alt={selectedFile.fileName}
                  height={60}
                  width={60}
                  unoptimized
                  className="rounded-md object-cover"
                />
              ) : (
                <span className="text-sm truncate">
                  {selectedFile.fileName}
                </span>
              )}
              <button
                type="button"
                className="text-red-400 hover:text-red-600"
                onClick={() => {
                  URL.revokeObjectURL(selectedFile.fileUrl);
                  setSelectedFile(null);
                }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="bg-[#31312e] border border-[#353430] rounded-2xl px-3 sm:px-4 py-2 sm:py-3 flex items-center space-x-2 sm:space-x-3 shadow-lg">
            <label className="p-2 rounded-lg hover:bg-[#181818] cursor-pointer">
              <Plus className="w-5 h-5 lg:w-6 lg:h-6 text-gray-300" />
              <input
                type="file"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    const file = e.target.files[0];
                    if (selectedFile?.fileUrl) {
                      URL.revokeObjectURL(selectedFile.fileUrl);
                    }
                    const fileUrl = URL.createObjectURL(file);
                    setSelectedFile({ fileUrl, fileName: file.name });
                    e.target.value = "";
                  }
                }}
                className="hidden"
              />
            </label>

            <textarea
              ref={textareaRef}
              placeholder="How can I help you today?"
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                resizeTextarea();
              }}
              // Only send message on Enter without Shift
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              rows={1}
              style={{
                minHeight: "42px",
                maxHeight: "300px",
                overflowY: "auto",
                resize: "none",
              }}
              className="flex-1 bg-transparent resize-none outline-none text-gray-200 placeholder-[#8f8c85] text-lg lg:text-md pt-2 lg:pt-2"
            />

            <div className="flex gap-3 lg:gap-2 lg:bg-[#181818] rounded-2xl lg:px-4 lg:py-1">
              <button
                type="button"
                onClick={handlePush}
                className="p-1 rounded-lg hover:bg-[#30302e] disabled:opacity-50"
                title="Voice Chat"
              >
                <Mic className="w-5 h-5 lg:w-5 lg:h-5 text-white" />
              </button>

              <button
                type="button"
                onClick={handleSend}
                disabled={loading}
                className="p-1 rounded-lg hover:bg-[#30302e] disabled:opacity-50"
                title="Send message"
              >
                <SendHorizontal className="w-5 h-5 lg:w-5 lg:h-5 text-white" />
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
