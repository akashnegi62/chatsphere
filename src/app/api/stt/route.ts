import { NextRequest, NextResponse } from "next/server";
import { requireAuthAndRateLimit } from "@/utils/apiAuth";
import { getGroqClient, GROQ_STT_MODEL } from "@/utils/groq";

const MAX_AUDIO_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB Groq Whisper limit

export async function POST(req: NextRequest) {
  const guard = await requireAuthAndRateLimit(req, "stt");
  if (!guard.ok) return guard.response;

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json(
      { error: "Invalid multipart form data." },
      { status: 400, headers: guard.rateLimitHeaders }
    );
  }

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json(
      { error: "No audio file provided." },
      { status: 400, headers: guard.rateLimitHeaders }
    );
  }

  if (file.size > MAX_AUDIO_SIZE_BYTES) {
    return NextResponse.json(
      { error: "Audio file exceeds the 25 MB size limit." },
      { status: 413, headers: guard.rateLimitHeaders }
    );
  }

  try {
    const groq = getGroqClient();
    const transcription = await groq.audio.transcriptions.create({
      file,
      model: GROQ_STT_MODEL,
      response_format: "verbose_json",
      timestamp_granularities: ["word", "segment"],
      language: "en",
      temperature: 0.0,
    });

    return NextResponse.json(transcription, {
      headers: guard.rateLimitHeaders,
    });
  } catch (err: unknown) {
    console.error("STT error:", err);
    return NextResponse.json(
      { error: "Speech-to-text transcription failed." },
      { status: 500, headers: guard.rateLimitHeaders }
    );
  }
}
