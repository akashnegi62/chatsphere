import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/utils/supabase/server";
import {
  checkRateLimit,
  createRateLimitResponse,
  getRateLimitHeaders,
  type RateLimitResult,
  type RateLimitRoute,
} from "@/utils/rateLimit";

export type AuthAndRateLimitSuccess = {
  ok: true;
  user: User;
  rateLimitHeaders: Record<string, string>;
};

export type AuthAndRateLimitFailure = {
  ok: false;
  response: NextResponse;
};

/**
 * Verifies the Supabase session and enforces the route's rate limit.
 * Authenticated requests are keyed by Supabase user ID; unauthenticated
 * requests are rate-limited by IP before returning HTTP 401.
 */
export async function requireAuthAndRateLimit(
  req: Request,
  route: RateLimitRoute
): Promise<AuthAndRateLimitSuccess | AuthAndRateLimitFailure> {
  let user: User | null = null;

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user) {
      user = data.user;
    }
  } catch (err) {
    console.error("Supabase auth check failed:", err);
  }

  const rateLimit: RateLimitResult = checkRateLimit(req, route, user?.id);
  if (!rateLimit.allowed) {
    return {
      ok: false,
      response: createRateLimitResponse(rateLimit),
    };
  }

  const rateLimitHeaders = getRateLimitHeaders(rateLimit);

  if (!user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Authentication required. Please sign in to continue." },
        { status: 401, headers: rateLimitHeaders }
      ),
    };
  }

  return {
    ok: true,
    user,
    rateLimitHeaders,
  };
}
