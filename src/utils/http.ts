/**
 * Reads an error message from a failed Fetch API JSON response, falling back
 * to a default message if the body is not valid JSON or lacks an error field.
 */
export async function readApiError(
  res: Response,
  fallback: string
): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown };
    if (typeof data?.error === "string" && data.error.trim()) {
      return data.error;
    }
  } catch {
    // Ignore non-JSON error bodies and fall back to status/default message.
  }

  if (res.status === 429) {
    const retryAfter = res.headers.get("Retry-After");
    return retryAfter
      ? `Rate limit exceeded. Please wait ${retryAfter} seconds before trying again.`
      : "Too many requests. Please slow down and try again shortly.";
  }

  return fallback;
}
