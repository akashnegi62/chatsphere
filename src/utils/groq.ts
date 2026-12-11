import Groq from "groq-sdk";

export const GROQ_CHAT_MODEL = "qwen/qwen3.8-27b" as const;
export const GROQ_STT_MODEL = "whisper-large-v3-turbo" as const;
export const GROQ_TTS_MODEL = "canopylabs/orpheus-v1-english" as const;

export const ALLOWED_TTS_VOICES = [
  "autumn",
  "diana",
  "hannah",
  "austin",
  "daniel",
  "troy",
] as const;

export type AllowedTtsVoice = (typeof ALLOWED_TTS_VOICES)[number];

/**
 * Returns a configured Groq client or throws if GROQ_API_KEY is missing.
 */
export function getGroqClient(): Groq {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error("GROQ_API_KEY environment variable is not configured");
  }
  return new Groq({ apiKey });
}

/**
 * Removes <think>...</think> reasoning blocks (including unclosed trailing tags)
 * so chain-of-thought text never leaks into chat history or UI output.
 */
export function stripThinkingTags(content: string): string {
  return content
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<think>[\s\S]*$/gi, "")
    .trim();
}
