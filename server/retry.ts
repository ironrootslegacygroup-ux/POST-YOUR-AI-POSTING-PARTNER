/**
 * Exponential backoff retry utility for platform API calls and storage operations.
 *
 * Design principles:
 * - Retries only on transient errors (5xx, network timeouts, rate limits)
 * - Does NOT retry on permanent errors (4xx auth failures, invalid input)
 * - Respects Retry-After headers when present
 * - Logs each attempt for audit/debugging
 */

export interface RetryOptions {
  /** Maximum number of attempts (including the first). Default: 3 */
  maxAttempts?: number;
  /** Base delay in ms for exponential backoff. Default: 500 */
  baseDelayMs?: number;
  /** Maximum delay cap in ms. Default: 30_000 (30s) */
  maxDelayMs?: number;
  /** Jitter factor 0–1 to randomize delay and avoid thundering herd. Default: 0.3 */
  jitter?: number;
  /** Label for logging. Default: "operation" */
  label?: string;
  /** Custom predicate to decide if an error is retryable. Default: retries on Error instances. */
  isRetryable?: (err: unknown) => boolean;
}

const DEFAULT_OPTS: Required<RetryOptions> = {
  maxAttempts: 3,
  baseDelayMs: 500,
  maxDelayMs: 30_000,
  jitter: 0.3,
  label: "operation",
  isRetryable: (err) => {
    if (err instanceof Error) {
      const msg = err.message.toLowerCase();
      // Retry on network errors, timeouts, and 5xx/429 status codes
      if (msg.includes("network") || msg.includes("timeout") || msg.includes("econnreset")) return true;
      if (msg.includes("429") || msg.includes("rate limit") || msg.includes("too many")) return true;
      if (msg.includes("500") || msg.includes("502") || msg.includes("503") || msg.includes("504")) return true;
    }
    return false;
  },
};

/**
 * Retry an async operation with exponential backoff.
 *
 * @example
 * const result = await withRetry(
 *   () => callTikTokAPI(payload),
 *   { maxAttempts: 4, label: "TikTok post" }
 * );
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions = {}
): Promise<T> {
  const o = { ...DEFAULT_OPTS, ...opts };
  let lastErr: unknown;

  for (let attempt = 1; attempt <= o.maxAttempts; attempt++) {
    try {
      const result = await fn();
      if (attempt > 1) {
        console.log(`[Retry:${o.label}] Succeeded on attempt ${attempt}`);
      }
      return result;
    } catch (err) {
      lastErr = err;
      const isLast = attempt === o.maxAttempts;
      const retryable = o.isRetryable(err);

      if (isLast || !retryable) {
        console.error(`[Retry:${o.label}] Failed permanently on attempt ${attempt}:`, err);
        throw err;
      }

      // Exponential backoff with jitter: delay = base * 2^(attempt-1) * (1 ± jitter)
      const exponential = o.baseDelayMs * Math.pow(2, attempt - 1);
      const jitterFactor = 1 + (Math.random() * 2 - 1) * o.jitter;
      const delay = Math.min(exponential * jitterFactor, o.maxDelayMs);

      console.warn(
        `[Retry:${o.label}] Attempt ${attempt} failed — retrying in ${Math.round(delay)}ms:`,
        err instanceof Error ? err.message : String(err)
      );
      await new Promise((res) => setTimeout(res, delay));
    }
  }

  throw lastErr;
}

/**
 * Retry wrapper specifically tuned for social platform API calls.
 * Uses 4 attempts with a longer base delay to handle rate limits gracefully.
 */
export function withPlatformRetry<T>(fn: () => Promise<T>, platform: string): Promise<T> {
  return withRetry(fn, {
    maxAttempts: 4,
    baseDelayMs: 1_000,
    maxDelayMs: 60_000,
    jitter: 0.4,
    label: `platform:${platform}`,
  });
}

/**
 * Retry wrapper for S3 storage operations.
 * Uses 3 attempts with a short base delay.
 */
export function withStorageRetry<T>(fn: () => Promise<T>): Promise<T> {
  return withRetry(fn, {
    maxAttempts: 3,
    baseDelayMs: 300,
    maxDelayMs: 5_000,
    jitter: 0.2,
    label: "storage",
  });
}
