/** Thrown for any non-2xx response. Branch on `code` (`not_found`, `insufficient_scope`, `rate_limited`, …). */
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
