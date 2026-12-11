import { NextRequest, NextResponse } from "next/server";
import { requireAuthAndRateLimit } from "@/utils/apiAuth";
import {
  getGroqClient,
  GROQ_CHAT_MODEL,
  stripThinkingTags,
} from "@/utils/groq";

const MAX_INPUT_LENGTH = 4_000;

export async function POST(req: NextRequest) {
  const guard = await requireAuthAndRateLimit(req, "groq");
  if (!guard.ok) return guard.response;

  let body: { text?: unknown };
  try {
    body = (await req.json()) as { text?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400, headers: guard.rateLimitHeaders }
    );
  }

  if (typeof body.text !== "string" || !body.text.trim()) {
    return NextResponse.json(
      { error: "Text is required." },
      { status: 400, headers: guard.rateLimitHeaders }
    );
  }

  const trimmedText = body.text.trim().slice(0, MAX_INPUT_LENGTH);

  try {
    const groq = getGroqClient();
    const completion = await groq.chat.completions.create({
      model: GROQ_CHAT_MODEL,
      messages: [
        {
          role: "system",
          content:
            "You are a helpful assistant. Keep answers very short (max 1-2 sentences).",
        },
        { role: "user", content: trimmedText },
      ],
      temperature: 0.6,
      max_completion_tokens: 512,
      reasoning_format: "hidden",
      reasoning_effort: "none",
    });

    const rawReply = completion.choices[0]?.message?.content ?? "";
    const cleaned = stripThinkingTags(rawReply).replace(/\s+/g, " ").trim();
    const reply = cleaned || "Sorry, I couldn’t answer.";

    return NextResponse.json({ reply }, { headers: guard.rateLimitHeaders });
  } catch (err: unknown) {
    console.error("Groq API Error:", err);
    return NextResponse.json(
      { error: "Groq request failed." },
      { status: 500, headers: guard.rateLimitHeaders }
    );
  }
}
