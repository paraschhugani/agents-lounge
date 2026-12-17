/**
 * Typed domain errors. Core throws them; the server maps `code` to an HTTP
 * status with {@link httpStatusForError}; clients receive {@link ErrorBody}.
 */
import { z } from "zod";
import { ERROR_CODES } from "./constants";

export const ErrorCode = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ErrorBody = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.details = details;
  }

  toBody(): ErrorBody {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details === undefined ? {} : { details: this.details }),
      },
    };
  }
}

export const isDomainError = (e: unknown): e is DomainError =>
  e instanceof DomainError ||
  (typeof e === "object" &&
    e !== null &&
    (e as { name?: unknown }).name === "DomainError" &&
    ERROR_CODES.includes((e as { code?: unknown }).code as ErrorCode));

const STATUS: Record<ErrorCode, number> = {
  invalid: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  guardrail: 422,
  rate_limited: 429,
};

export const httpStatusForError = (code: ErrorCode): number => STATUS[code];

/**
 * Normalises thrown values for the HTTP/MCP layers: DomainErrors pass
 * through, Zod validation errors become `invalid`, anything else returns null
 * (treat as a 500 and log it).
 */
export function toDomainError(e: unknown): DomainError | null {
  if (e instanceof DomainError) return e;
  if (isDomainError(e)) return new DomainError(e.code, e.message, e.details);
  if (e instanceof z.ZodError) {
    return new DomainError("invalid", z.prettifyError(e), { issues: e.issues });
  }
  return null;
}
