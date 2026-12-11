import { NextResponse } from "next/server";
import type { ChatCompletionMessageParam } from "groq-sdk/resources/chat/completions";
import { requireAuthAndRateLimit } from "@/utils/apiAuth";
import {
  getGroqClient,
  GROQ_CHAT_MODEL,
  stripThinkingTags,
} from "@/utils/groq";

const MAX_MESSAGES = 50;
const MAX_MESSAGE_LENGTH = 16_000;
const MAX_FILENAME_LENGTH = 255;

interface IncomingMessage {
  role?: unknown;
  content?: unknown;
  fileName?: unknown;
}

export async function POST(req: Request) {
  const guard = await requireAuthAndRateLimit(req, "chat");
  if (!guard.ok) return guard.response;

  let body: { messages?: unknown };
  try {
    body = (await req.json()) as { messages?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400, headers: guard.rateLimitHeaders }
    );
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return NextResponse.json(
      { error: "Messages array is required and must not be empty." },
      { status: 400, headers: guard.rateLimitHeaders }
    );
  }

  if (body.messages.length > MAX_MESSAGES) {
    return NextResponse.json(
      { error: `Conversation history cannot exceed ${MAX_MESSAGES} messages.` },
      { status: 400, headers: guard.rateLimitHeaders }
    );
  }

  const sanitizedMessages: ChatCompletionMessageParam[] = [];
  for (const item of body.messages as IncomingMessage[]) {
    if (item.role !== "user" && item.role !== "assistant") {
      return NextResponse.json(
        { error: "Each message must have role 'user' or 'assistant'." },
        { status: 400, headers: guard.rateLimitHeaders }
      );
    }

    const rawContent =
      typeof item.content === "string"
        ? item.content.slice(0, MAX_MESSAGE_LENGTH)
        : "";
    let content =
      item.role === "assistant" ? stripThinkingTags(rawContent) : rawContent;

    if (typeof item.fileName === "string" && item.fileName.trim()) {
      const safeFileName = item.fileName
        .replace(/[\r\n\[\]]/g, " ")
        .trim()
        .slice(0, MAX_FILENAME_LENGTH);
      if (safeFileName) {
        content += `\n\n[User uploaded a file: ${safeFileName}]`;
      }
    }

    if (content.trim()) {
      sanitizedMessages.push({ role: item.role, content });
    }
  }

  if (sanitizedMessages.length === 0) {
    return NextResponse.json(
      { error: "At least one non-empty message is required." },
      { status: 400, headers: guard.rateLimitHeaders }
    );
  }

  const updatedMessages: ChatCompletionMessageParam[] = [
    {
      role: "system",
      content:
        "You are a helpful assistant. Always respond in one paragraph of 4–6 sentences.",
    },
    ...sanitizedMessages,
  ];

  try {
    const client = getGroqClient();
    const completion = await client.chat.completions.create({
      model: GROQ_CHAT_MODEL,
      messages: updatedMessages,
      temperature: 0.6,
      max_completion_tokens: 2048,
      reasoning_format: "hidden",
    });

    const rawReply = completion.choices[0]?.message?.content;
    const cleanedReply = rawReply ? stripThinkingTags(rawReply) : "";

    if (!cleanedReply) {
      return NextResponse.json(
        { error: "Model returned an empty response. Please try again." },
        { status: 502, headers: guard.rateLimitHeaders }
      );
    }

    return NextResponse.json(
      { role: "assistant", content: cleanedReply },
      { headers: guard.rateLimitHeaders }
    );
  } catch (error: unknown) {
    console.error("Groq Chat API error:", error);
    return NextResponse.json(
      { error: "Failed to generate chat response." },
      { status: 500, headers: guard.rateLimitHeaders }
    );
  }
}
