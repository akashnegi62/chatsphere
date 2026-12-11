import { NextRequest, NextResponse } from "next/server";
import { AccessToken } from "livekit-server-sdk";
import { requireAuthAndRateLimit } from "@/utils/apiAuth";

const ROOM_NAME_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export async function GET(req: NextRequest) {
  const guard = await requireAuthAndRateLimit(req, "token");
  if (!guard.ok) return guard.response;

  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!apiKey || !apiSecret) {
    console.error("Missing LIVEKIT_API_KEY or LIVEKIT_API_SECRET");
    return NextResponse.json(
      { error: "LiveKit server credentials are not configured." },
      { status: 500, headers: guard.rateLimitHeaders }
    );
  }

  const requestedRoom = req.nextUrl.searchParams.get("room") ?? "default";
  const room = ROOM_NAME_REGEX.test(requestedRoom) ? requestedRoom : "default";

  // Bind LiveKit identity to the authenticated Supabase user ID to prevent spoofing.
  const displayName =
    typeof guard.user.user_metadata?.name === "string" &&
    guard.user.user_metadata.name.trim()
      ? guard.user.user_metadata.name.trim()
      : guard.user.email ?? guard.user.id;

  try {
    const at = new AccessToken(apiKey, apiSecret, {
      identity: guard.user.id,
      name: displayName,
    });
    at.addGrant({
      room,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
    });

    return NextResponse.json(
      { token: await at.toJwt() },
      { headers: guard.rateLimitHeaders }
    );
  } catch (err: unknown) {
    console.error("LiveKit token generation failed:", err);
    return NextResponse.json(
      { error: "Failed to generate voice session token." },
      { status: 500, headers: guard.rateLimitHeaders }
    );
  }
}
