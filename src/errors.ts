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
}

/** Thrown when the request never got a response (DNS, reset, timeout) after all retries. */
export class LinkyHubConnectionError extends Error {
  override readonly name = "LinkyHubConnectionError";
}
