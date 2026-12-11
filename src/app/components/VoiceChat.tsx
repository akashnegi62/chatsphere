"use client";

import { useEffect, useState, useRef } from "react";
import { Mic, X, LogOut, VolumeX, Volume1 } from "lucide-react";
import { motion } from "motion/react";
import { LiveKitRoom } from "@livekit/components-react";
import "@livekit/components-styles";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { readApiError } from "@/utils/http";

export default function VoiceChat() {
  const [token, setToken] = useState<string>();
  const [userText, setUserText] = useState("");
  const [aiReply, setAiReply] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [isIncomingMuted, setIsIncomingMuted] = useState(false);

  const audioRef = useRef<HTMLAudioElement>(null);
  const audioUrlRef = useRef<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const stopTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelledRef = useRef(false);

  const router = useRouter();
  const liveKitServerUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;

  const stopMediaTracks = () => {
    if (stopTimeoutRef.current) {
      clearTimeout(stopTimeoutRef.current);
      stopTimeoutRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
  };

  // Toggle incoming audio mute state
  const toggleIncomingMute = () => {
    setIsIncomingMuted((prev) => {
      const newState = !prev;
      if (audioRef.current) {
        audioRef.current.muted = newState;
      }
      toast(newState ? "Incoming voice muted" : "Incoming voice unmuted");
      return newState;
    });
  };

  useEffect(() => {
    let active = true;

    (async () => {
      try {
        const res = await fetch("/api/token?room=airoom");
        if (!res.ok) {
          const message = await readApiError(
            res,
            "Failed to initialize voice session."
          );
          if (active) {
            toast.error(message);
            if (res.status === 401) {
              router.push("/auth");
            }
          }
          return;
        }

        const data = (await res.json()) as { token?: string };
        if (active && data.token) {
          setToken(data.token);
        }
      } catch (err) {
        console.error("Failed to fetch LiveKit token:", err);
        if (active) {
          toast.error("Unable to connect to voice session.");
        }
      }
    })();

    return () => {
      active = false;
      stopMediaTracks();
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== "inactive"
      ) {
        cancelledRef.current = true;
        mediaRecorderRef.current.stop();
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
    };
  }, [router]);

  const handleAudioUpload = async (blob: Blob) => {
    try {
      // Step 1: STT
      const formData = new FormData();
      formData.append("file", blob, "audio.webm");
      const sttRes = await fetch("/api/stt", {
        method: "POST",
        body: formData,
      });
      if (!sttRes.ok) {
        const msg = await readApiError(sttRes, "Speech recognition failed.");
        toast.error(msg);
        if (sttRes.status === 401) router.push("/auth");
        return;
      }
      const { text } = (await sttRes.json()) as { text?: string };
      if (!text?.trim()) {
        toast.error("Could not detect speech. Please try again.");
        return;
      }
      setUserText(text);

      // Step 2: Groq LLM
      const aiRes = await fetch("/api/groq", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!aiRes.ok) {
        const msg = await readApiError(aiRes, "AI response generation failed.");
        toast.error(msg);
        if (aiRes.status === 401) router.push("/auth");
        return;
      }
      const { reply } = (await aiRes.json()) as { reply?: string };
      if (!reply) {
        toast.error("Received an empty response.");
        return;
      }
      setAiReply(reply);

      // Step 3: Groq TTS
      const ttsRes = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: reply }),
      });

      if (!ttsRes.ok) {
        const msg = await readApiError(ttsRes, "Voice synthesis failed.");
        toast.error(msg);
        if (ttsRes.status === 401) router.push("/auth");
        return;
      }

      const audioBuffer = await ttsRes.arrayBuffer();
      const contentType = ttsRes.headers.get("Content-Type") || "audio/wav";
      const audioBlob = new Blob([audioBuffer], { type: contentType });

      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
      }
      const url = URL.createObjectURL(audioBlob);
      audioUrlRef.current = url;

      if (audioRef.current) {
        audioRef.current.src = url;
        audioRef.current.onended = () => {
          if (audioUrlRef.current === url) {
            URL.revokeObjectURL(url);
            audioUrlRef.current = null;
          }
        };
        await audioRef.current.play();
      }
    } catch (err) {
      console.error("Pipeline error:", err);
      toast.error("Voice processing error. Please try again.");
    } finally {
      setIsRecording(false);
    }
  };

  const recordAndSend = async () => {
    cancelledRef.current = false;
    setIsRecording(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      let chunks: Blob[] = [];

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      mediaRecorder.onstop = () => {
        stopMediaTracks();
        mediaRecorderRef.current = null;

        if (cancelledRef.current) {
          chunks = [];
          setIsRecording(false);
          return;
        }

        const blob = new Blob(chunks, { type: "audio/webm" });
        chunks = [];
        void handleAudioUpload(blob);
      };

      mediaRecorder.start();
      stopTimeoutRef.current = setTimeout(() => {
        if (mediaRecorder.state !== "inactive") {
          mediaRecorder.stop();
        }
      }, 9000);
    } catch (err) {
      console.error("Recording error:", err);
      stopMediaTracks();
      toast.error("Microphone access denied");
      setIsRecording(false);
    }
  };

  const cancelRecording = () => {
    cancelledRef.current = true;
    stopMediaTracks();
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      mediaRecorderRef.current.stop();
    } else {
      setIsRecording(false);
    }
  };

  return (
    <div className="flex items-center justify-center h-screen bg-[#202120] text-white relative">
      {/* Main circle */}
      <motion.div
        animate={isRecording ? { scale: [1, 1.1, 1] } : { scale: [1, 1.03, 1] }}
        transition={{
          duration: isRecording ? 0.8 : 3,
          repeat: Infinity,
          ease: "easeInOut",
        }}
        className={`rounded-full w-40 h-40 shadow-2xl ${
          isRecording
            ? "bg-gradient-to-b from-white to-blue-400"
            : "bg-gradient-to-b from-blue-200 to-blue-500"
        }`}
      />

      {/* Bottom controls */}
      <div className="absolute bottom-16 flex flex-col items-center space-y-6">
        <p className="text-sm text-neutral-400">
          Advanced Voice is now ChatSphere voice
        </p>
        <div className="flex space-x-8">
          <button
            type="button"
            onClick={recordAndSend}
            disabled={isRecording}
            aria-label="Start recording"
            className="p-4 rounded-full bg-neutral-800 hover:bg-neutral-700 transition shadow-lg disabled:opacity-50"
          >
            <Mic className="w-6 h-6 text-white" />
          </button>
          <button
            type="button"
            onClick={cancelRecording}
            aria-label="Cancel recording"
            className="p-4 rounded-full bg-neutral-800 hover:bg-neutral-700 transition shadow-lg"
          >
            <X className="w-6 h-6 text-white" />
          </button>
          <div className="flex space-x-4">
            <button
              type="button"
              onClick={toggleIncomingMute}
              aria-label={isIncomingMuted ? "Unmute voice" : "Mute voice"}
              className="p-4 rounded-full bg-neutral-800 hover:bg-neutral-700 transition shadow-lg"
            >
              {isIncomingMuted ? <VolumeX /> : <Volume1 />}
            </button>
          </div>
        </div>
      </div>

      {/* Exit button (top-right) */}
      <button
        type="button"
        onClick={() => router.push("/")}
        aria-label="Return to chat"
        className="absolute top-6 right-6 p-2 rounded-full hover:bg-neutral-800 transition"
      >
        <LogOut />
      </button>

      {/* Hidden audio element */}
      <audio ref={audioRef} className="hidden" />

      {/* Debug (optional, hidden by default) */}
      <div className="hidden absolute bottom-4 text-xs text-gray-400 text-center space-y-1">
        {userText && <p>User said: {userText}</p>}
        {aiReply && <p>AI replied: {aiReply}</p>}
      </div>

      {/* LiveKit background connection */}
      {token && liveKitServerUrl && (
        <LiveKitRoom
          className="hidden"
          token={token}
          serverUrl={liveKitServerUrl}
          connect={true}
          video={false}
          audio={true}
        />
      )}
    </div>
  );
}
