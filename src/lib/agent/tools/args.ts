import { isUuid } from "@/lib/validate";
import { ToolArgumentError } from "./types";

/**
 * Argument validators for the read tools.
 *
 * Why hand-written and not a schema library: the tools take at most one small argument each, and
 * the JSON Schema they advertise is already written by hand. A dependency would add more code than
 * it saves. The model's output is untrusted input (spec §3), so EVERY argument goes through these
 * checks; unknown keys are ignored rather than rejected, because they cannot do harm and a strict
 * refusal would cost the model a round for nothing.
 */

/** The parsed arguments as an object. Missing arguments (undefined/null) count as `{}`. */
export function expectObject(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  // Arrays are objects in JS; a model that sends [] has misunderstood the schema.
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new ToolArgumentError("arguments must be an object");
  }
  return raw as Record<string, unknown>;
}

/** An optional integer within inclusive bounds. A numeric STRING is rejected, not coerced. */
export function optionalInt(
  obj: Record<string, unknown>,
  key: string,
  bounds: { min: number; max: number },
): number | undefined {
  const value = obj[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < bounds.min || value > bounds.max) {
    throw new ToolArgumentError(`${key} must be an integer between ${bounds.min} and ${bounds.max}`);
  }
  return value;
}

/** A required, trimmed, non-empty string of bounded length. */
export function requiredString(
  obj: Record<string, unknown>,
  key: string,
  limits: { maxLength: number },
): string {
  const value = obj[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new ToolArgumentError(`${key} must be a non-empty string`);
  }
  if (value.length > limits.maxLength) {
    throw new ToolArgumentError(`${key} must be at most ${limits.maxLength} characters`);
  }
  return value.trim();
}

/**
 * A required UUID. Checked BEFORE it reaches Prisma: a malformed id in a uuid column makes Prisma
 * throw P2023 (see validate.ts), which would surface as a 500 instead of a correctable tool error.
 */
export function requiredUuid(obj: Record<string, unknown>, key: string): string {
  const value = obj[key];
  if (typeof value !== "string" || !isUuid(value)) {
    throw new ToolArgumentError(`${key} must be a uuid`);
  }
  return value;
}
