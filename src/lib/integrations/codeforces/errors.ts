export class CfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CfError";
  }
}

/** The handle does not exist (or was renamed). */
export class CfHandleNotFoundError extends CfError {
  readonly handle: string;
  constructor(handle: string) {
    super(`Codeforces handle "${handle}" not found`);
    this.name = "CfHandleNotFoundError";
    this.handle = handle;
  }
}

/** Codeforces answered "Call limit exceeded". Retryable after a back-off. */
export class CfRateLimitedError extends CfError {
  constructor() {
    super("Codeforces call limit exceeded");
    this.name = "CfRateLimitedError";
  }
}

/** Network failure, timeout, 5xx or an HTML maintenance page. Retryable. */
export class CfUnavailableError extends CfError {
  constructor(detail: string) {
    super(`Codeforces unavailable: ${detail}`);
    this.name = "CfUnavailableError";
  }
}

/** A FAILED reply that is not one of the cases above, or a response that fails validation. */
export class CfApiError extends CfError {
  constructor(detail: string) {
    super(`Codeforces API error: ${detail}`);
    this.name = "CfApiError";
  }
}
