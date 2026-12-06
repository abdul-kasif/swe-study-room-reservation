import type { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";

export class DomainError extends Error {
  constructor(
    public message: string,
    public statusCode: number = 400,
  ) {
    super(message);
    this.name = this.constructor.name;
  }
}

export class InvalidStateTransitionError extends DomainError {
  constructor(message: string = "Invalid state transition") {
    super(message, 400);
  }
}

export class ReservationConflictError extends DomainError {
  constructor(message: string = "Reservation conflict") {
    super(message, 409);
  }
}

export class ReservationNotFoundError extends DomainError {
  constructor(message: string = "Reservation not found") {
    super(message, 404);
  }
}

export class ResourceNotFoundError extends DomainError {
  constructor(message: string = "Resource not found or inactive") {
    super(message, 404);
  }
}

export class DailyQuotaExceededError extends DomainError {
  constructor(message: string = "Daily booking quota exceeded") {
    super(message, 400);
  }
}

export class UnauthorizedError extends DomainError {
  constructor(
    message: string = "Unauthorized: Invalid or missing admin token",
  ) {
    super(message, 401);
  }
}

export class ForbiddenError extends DomainError {
  constructor(message: string = "Forbidden: Insufficient permissions") {
    super(message, 403);
  }
}

export class UserAlreadyExistsError extends DomainError {
  constructor(message: string = "Username is already taken") {
    super(message, 409);
  }
}

// Centralized Express Error Handler
export const errorHandler = (
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction,
): void => {
  if (err instanceof DomainError) {
    res.status(err.statusCode).json({ error: err.name, detail: err.message });
    return;
  }

  if (err instanceof ZodError) {
    res.status(422).json({ error: "Validation Error", detail: err.issues });
    return;
  }

  const pgCode =
    typeof (err as { code?: unknown }).code === "string"
      ? (err as { code: string }).code
      : undefined;

  console.error(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "ERROR",
      component: "ReservationAPI",
      operation: `${req.method} ${req.originalUrl}`,
      failureType: err.name || "UnhandledError",
      ...(pgCode ? { dbCode: pgCode } : {}),
      outcome: "HTTP 500 InternalServerError",
    }),
  );

  res
    .status(500)
    .json({ error: "InternalServerError", detail: "Internal server error" });
};
