import { NextResponse } from "next/server";
import { requireAuthAndRateLimit } from "@/utils/apiAuth";
import { getGroqClient, GROQ_TTS_MODEL } from "@/utils/groq";

const MAX_SPEAK_INPUT_LENGTH = 4_000;

export async function POST(req: Request) {
  const guard = await requireAuthAndRateLimit(req, "speak");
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

  const trimmedText = body.text.trim().slice(0, MAX_SPEAK_INPUT_LENGTH);

  try {
    const groq = getGroqClient();
    const response = await groq.audio.speech.create({
      model: GROQ_TTS_MODEL,
      voice: "autumn",
      input: trimmedText,
    });

    const buffer = Buffer.from(await response.arrayBuffer());

    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "no-store",
        ...guard.rateLimitHeaders,
      },
    });
  } catch (err: unknown) {
    console.error("Speak TTS API Error:", err);
    return NextResponse.json(
      { error: "Text-to-speech generation failed." },
      { status: 500, headers: guard.rateLimitHeaders }
    );
  }
}
