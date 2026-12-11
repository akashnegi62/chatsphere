import { NextResponse } from "next/server";

export type RateLimitRoute = "chat" | "groq" | "stt" | "tts" | "speak" | "token";

export interface RateLimitConfig {
  /** Maximum number of requests allowed within the sliding window. */
  limit: number;
  /** Sliding window duration in milliseconds. */
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Unix epoch timestamp in seconds when the oldest active window entry expires. */
  resetAt: number;
  /** Whole seconds the caller should wait before retrying (0 when allowed). */
  retryAfter: number;
}

/**
 * Per-route sliding-window rate limits (requests per 60-second window).
 * Adjust these values to tune API throughput per user/IP.
 */
export const RATE_LIMITS: Record<RateLimitRoute, RateLimitConfig> = {
  chat: { limit: 20, windowMs: 60_000 },
  groq: { limit: 20, windowMs: 60_000 },
  stt: { limit: 15, windowMs: 60_000 },
  tts: { limit: 15, windowMs: 60_000 },
  speak: { limit: 15, windowMs: 60_000 },
  token: { limit: 10, windowMs: 60_000 },
};

interface RateLimitStore {
  buckets: Map<string, number[]>;
  lastCleanup: number;
}

const CLEANUP_INTERVAL_MS = 5 * 60_000;
const MAX_WINDOW_MS = Math.max(
  ...Object.values(RATE_LIMITS).map((config) => config.windowMs)
);

const globalForRateLimit = globalThis as typeof globalThis & {
  __chatsphereRateLimitStore?: RateLimitStore;
};

function getStore(): RateLimitStore {
  if (!globalForRateLimit.__chatsphereRateLimitStore) {
    globalForRateLimit.__chatsphereRateLimitStore = {
      buckets: new Map<string, number[]>(),
      lastCleanup: Date.now(),
    };
  }
  return globalForRateLimit.__chatsphereRateLimitStore;
}

function pruneExpiredEntries(store: RateLimitStore, now: number): void {
  if (now - store.lastCleanup < CLEANUP_INTERVAL_MS) {
    return;
  }
  store.lastCleanup = now;
  const cutoff = now - MAX_WINDOW_MS;
  for (const [key, timestamps] of store.buckets.entries()) {
    const active = timestamps.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      store.buckets.delete(key);
    } else {
      store.buckets.set(key, active);
    }
  }
}

/**
 * Extracts a best-effort client IP from standard proxy headers.
 */
export function getClientIp(req: Request): string {
  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const firstIp = forwardedFor.split(",")[0]?.trim();
    if (firstIp) return firstIp;
  }

  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  return "unknown";
}

/**
 * Evaluates an in-memory sliding-window rate limit keyed by authenticated
 * Supabase user ID, falling back to client IP address when unauthenticated.
 */
export function checkRateLimit(
  req: Request,
  route: RateLimitRoute,
  userId?: string | null
): RateLimitResult {
  const config = RATE_LIMITS[route];
  const now = Date.now();
  const store = getStore();
  pruneExpiredEntries(store, now);

  const identity = userId ? `user:${userId}` : `ip:${getClientIp(req)}`;
  const key = `${route}:${identity}`;
  const windowStart = now - config.windowMs;

  const existing = store.buckets.get(key) ?? [];
  const activeTimestamps = existing.filter((ts) => ts > windowStart);

  if (activeTimestamps.length >= config.limit) {
    store.buckets.set(key, activeTimestamps);
    const oldest = activeTimestamps[0] ?? now;
    const retryAfterMs = Math.max(1000, oldest + config.windowMs - now);
    const retryAfter = Math.ceil(retryAfterMs / 1000);
    const resetAt = Math.ceil((oldest + config.windowMs) / 1000);

    return {
      allowed: false,
      limit: config.limit,
      remaining: 0,
      resetAt,
      retryAfter,
    };
  }

  activeTimestamps.push(now);
  store.buckets.set(key, activeTimestamps);

  const oldest = activeTimestamps[0] ?? now;
  const resetAt = Math.ceil((oldest + config.windowMs) / 1000);

  return {
    allowed: true,
    limit: config.limit,
    remaining: Math.max(0, config.limit - activeTimestamps.length),
    resetAt,
    retryAfter: 0,
  };
}

export function getRateLimitHeaders(
  result: RateLimitResult
): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(result.resetAt),
  };

  if (!result.allowed) {
    headers["Retry-After"] = String(result.retryAfter);
  }

  return headers;
}

export function createRateLimitResponse(
  result: RateLimitResult
): NextResponse<{ error: string; retryAfter: number }> {
  return NextResponse.json(
    {
      error: `Rate limit exceeded. Please wait ${result.retryAfter} second${
        result.retryAfter === 1 ? "" : "s"
      } before trying again.`,
      retryAfter: result.retryAfter,
    },
    {
      status: 429,
      headers: getRateLimitHeaders(result),
    }
  );
}
