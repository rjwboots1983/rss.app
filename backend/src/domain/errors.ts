export class DomainError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    code: string,
    message: string,
    statusCode: number,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export class ValidationError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("VALIDATION_ERROR", message, 400, details);
  }
}

export class NotFoundError extends DomainError {
  constructor(resource: string, id: string) {
    super("NOT_FOUND", `${resource} '${id}' was not found`, 404, { resource, id });
  }
}

export class ConflictError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("CONFLICT", message, 409, details);
  }
}

export class ForbiddenError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("FORBIDDEN", message, 403, details);
  }
}

export class SsrfBlockedError extends DomainError {
  constructor(reason: string, url?: string) {
    super("SSRF_BLOCKED", `Blocked outbound URL: ${reason}`, 422, url ? { url } : undefined);
  }
}

export class UpstreamFetchError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("UPSTREAM_FETCH_ERROR", message, 422, details);
  }
}

export class ParseError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("PARSE_ERROR", message, 422, details);
  }
}
