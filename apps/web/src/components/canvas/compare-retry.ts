/**
 * Loads the comparison with the previous version, which drives the Changes highlights. A failed load
 * must not read as "nothing changed": a brief server or database hiccup (a busy connection pool, a
 * dropped request) is retried a few times before giving up. Answers that won't change by asking
 * again (no access, not found, a bad request) are not retried.
 */
export const compareRetryDelaysMs = [800, 2500, 6000] as const;

export class CompareLoadError extends Error {
  constructor(message: string, readonly status: number | null) {
    super(message);
    this.name = "CompareLoadError";
  }
}

/** Worth asking again: no response at all, a server error, or "too many requests". */
export function isRetryableCompareFailure(error: unknown) {
  if (error instanceof CompareLoadError) return error.status === null || error.status === 429 || error.status >= 500;
  return !(error instanceof DOMException && error.name === "AbortError");
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    }, { once: true });
  });
}

export async function loadComparisonWithRetry<T extends { diff: unknown; frames: unknown }>(
  endpoint: string,
  {
    signal,
    delaysMs = compareRetryDelaysMs,
    fetcher = fetch,
    pause = wait,
  }: {
    signal: AbortSignal;
    delaysMs?: readonly number[];
    fetcher?: typeof fetch;
    pause?: (ms: number, signal: AbortSignal) => Promise<void>;
  },
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      let response: Response;
      try {
        response = await fetcher(endpoint, { cache: "no-store", signal });
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === "AbortError") throw cause;
        throw new CompareLoadError("Could not reach Handoff to load this comparison.", null);
      }
      const payload = await response.json().catch(() => ({})) as T | { error?: string };
      if (!response.ok || !("diff" in payload) || !("frames" in payload)) {
        const message = "error" in payload && payload.error ? payload.error : "Could not load this comparison.";
        throw new CompareLoadError(message, response.ok ? 500 : response.status);
      }
      return payload;
    } catch (error) {
      if (attempt >= delaysMs.length || !isRetryableCompareFailure(error)) throw error;
      await pause(delaysMs[attempt], signal);
    }
  }
}
