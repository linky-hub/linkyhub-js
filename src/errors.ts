/** Thrown for any non-2xx response. Branch on `code` (`not_found`, `insufficient_scope`, `rate_limited`, …).
 * A non-JSON body (say a proxy's HTML 502 page) never becomes the message:
 * `message` is one line, `body` is the raw text (truncated to 2000 chars) and `code` comes from the status.
 */
export class LinkyHubError extends Error {
  override readonly name = "LinkyHubError";
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers: Headers,
    readonly body: unknown,
  ) {
    super(message);
  }

  /** Worth trying again later: 429, 502, 503, 504. */
  get retryable(): boolean {
    return [429, 502, 503, 504].includes(this.status);
  }

  /** Seconds the server asked to wait (`Retry-After`, or `retryAfter` in a 429 body); null when it did not say. */
  get retryAfter(): number | null {
    const header = Number(this.headers.get("retry-after"));
    if (this.headers.get("retry-after") && Number.isFinite(header)) return header;
    const body = (this.body as { retryAfter?: unknown } | null)?.retryAfter;
    return typeof body === "number" ? body : null;
  }
}

/** Thrown when the request never got a response (DNS, reset, timeout) after all retries. */
export class LinkyHubConnectionError extends Error {
  override readonly name = "LinkyHubConnectionError";
}
