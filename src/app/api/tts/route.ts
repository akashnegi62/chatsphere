import { NextRequest, NextResponse } from "next/server";
import { requireAuthAndRateLimit } from "@/utils/apiAuth";
import {
  ALLOWED_TTS_VOICES,
  type AllowedTtsVoice,
  getGroqClient,
  GROQ_TTS_MODEL,
} from "@/utils/groq";

const MAX_TTS_INPUT_LENGTH = 2_000;
const WAV_HEADER_SIZE = 44;

function isAllowedVoice(voice: unknown): voice is AllowedTtsVoice {
  return (
    typeof voice === "string" &&
    (ALLOWED_TTS_VOICES as readonly string[]).includes(voice)
  );
}

/**
 * Splits long text into smaller sentence chunks (~150 chars max) for TTS.
 */
function splitIntoChunks(text: string, maxLength = 150): string[] {
  const sentences = text.match(/[^.!?]+[.!?]*/g) || [text];
  const chunks: string[] = [];
  let current = "";

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;

    if (current && `${current} ${sentence}`.length > maxLength) {
      chunks.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }

  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [text];
}

/**
 * Concatenates multiple PCM WAV buffers by keeping a single 44-byte RIFF header
 * and updating RIFF/data chunk sizes when all buffers share standard WAV headers.
 */
function concatWavBuffers(buffers: Buffer[]): Buffer {
  if (buffers.length === 1) return buffers[0];

  const areStandardWav = buffers.every(
    (buf) =>
      buf.length > WAV_HEADER_SIZE &&
      buf.toString("ascii", 0, 4) === "RIFF" &&
      buf.toString("ascii", 8, 12) === "WAVE" &&
      buf.toString("ascii", 36, 40) === "data"
  );

  if (!areStandardWav) {
    return Buffer.concat(buffers);
  }

  const header = Buffer.from(buffers[0].subarray(0, WAV_HEADER_SIZE));
  const pcmChunks = buffers.map((buf) => buf.subarray(WAV_HEADER_SIZE));
  const totalDataSize = pcmChunks.reduce((sum, chunk) => sum + chunk.length, 0);

  header.writeUInt32LE(36 + totalDataSize, 4);
  header.writeUInt32LE(totalDataSize, 40);

  return Buffer.concat([header, ...pcmChunks]);
}

export async function POST(req: NextRequest) {
  const guard = await requireAuthAndRateLimit(req, "tts");
  if (!guard.ok) return guard.response;

  let body: { text?: unknown; voice?: unknown };
  try {
    body = (await req.json()) as { text?: unknown; voice?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400, headers: guard.rateLimitHeaders }
    );
  }

  if (typeof body.text !== "string" || !body.text.trim()) {
    return NextResponse.json(
      { error: "No text provided." },
      { status: 400, headers: guard.rateLimitHeaders }
    );
  }

  if (body.voice !== undefined && !isAllowedVoice(body.voice)) {
    return NextResponse.json(
      { error: "Unsupported voice selection." },
      { status: 400, headers: guard.rateLimitHeaders }
    );
  }

  const voice: AllowedTtsVoice = body.voice ?? "autumn";
  const trimmedText = body.text.trim().slice(0, MAX_TTS_INPUT_LENGTH);

  try {
    const groq = getGroqClient();
    const chunks = splitIntoChunks(trimmedText);
    const buffers: Buffer[] = [];

    for (const chunk of chunks) {
      const result = await groq.audio.speech.create({
        model: GROQ_TTS_MODEL,
        voice,
        input: chunk,
        response_format: "wav",
      });

      const buffer = Buffer.from(await result.arrayBuffer());
      buffers.push(buffer);
    }

    const finalBuffer = concatWavBuffers(buffers);

    return new NextResponse(new Uint8Array(finalBuffer), {
      headers: {
        "Content-Type": "audio/wav",
        "Content-Disposition": 'inline; filename="speech.wav"',
        "Cache-Control": "no-store",
        ...guard.rateLimitHeaders,
      },
    });
  } catch (err: unknown) {
    console.error("TTS error:", err);
    return NextResponse.json(
      { error: "Text-to-speech generation failed." },
      { status: 500, headers: guard.rateLimitHeaders }
    );
  }
}
