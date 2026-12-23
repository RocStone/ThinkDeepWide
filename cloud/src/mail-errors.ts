export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code:
      | "invalid_request"
      | "unauthorized"
      | "forbidden"
      | "not_found"
      | "gone"
      | "rate_limited"
      | "unavailable",
    readonly retryAt: number | null = null,
  ) {
    super(code);
    this.name = "HttpError";
  }
}

export class MailDeliveryError extends HttpError {
  constructor(readonly certainty: "rejected" | "uncertain") {
    super(503, "unavailable");
    this.name = "MailDeliveryError";
  }
}
