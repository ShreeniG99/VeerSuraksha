// Shared HTTP error classes — RFC 7807 compatible

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly title: string,
    public readonly detail: string,
  ) {
    super(detail);
    this.name = this.constructor.name;
  }
}

export class ConflictError extends HttpError {
  constructor(detail: string) {
    super(409, 'Conflict', detail);
  }
}

export class UnauthorizedError extends HttpError {
  constructor(detail: string) {
    super(401, 'Unauthorized', detail);
  }
}

export class BadRequestError extends HttpError {
  constructor(detail: string) {
    super(400, 'Bad Request', detail);
  }
}

export class ForbiddenError extends HttpError {
  constructor(detail: string) {
    super(403, 'Forbidden', detail);
  }
}
