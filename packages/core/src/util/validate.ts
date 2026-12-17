import { DomainError } from "@agents-lounge/shared";
import { z } from "zod";

/** Parses service input, turning Zod failures into `DomainError("invalid")`. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new DomainError("invalid", z.prettifyError(result.error), {
      issues: result.error.issues,
    });
  }
  return result.data;
}
