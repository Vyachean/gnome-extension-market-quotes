/** Boundary validators for untrusted JSON. No platform or npm dependencies. */
export const MAX_RESPONSE_BYTES = 2_097_152;
export const MAX_SETTINGS_LENGTH = 8192;
const MAX_SYMBOL_LENGTH = 64;
const MAX_FORMAT_LENGTH = 512;
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;
const SYMBOL = /^[a-zA-Z0-9_.-]+$/u;

export function parseJson(text: string): unknown {
  const parsed: unknown = JSON.parse(text);
  return parsed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error("invalid response object");
  }
  return value;
}

export function field(value: unknown, key: string): unknown {
  const object = record(value);
  return Object.hasOwn(object, key) ? object[key] : undefined;
}

export function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new TypeError("invalid response list");
  }
  return value as unknown[];
}

export function positivePrice(raw: unknown): number {
  const value = typeof raw === "string" && DECIMAL.test(raw.trim()) ? Number(raw) : raw;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error("invalid price");
  }
  return value;
}

export function validateSymbol(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length > MAX_SYMBOL_LENGTH ||
    !SYMBOL.test(value) ||
    value === "." ||
    value === ".."
  ) {
    throw new Error("invalid currency symbol");
  }
  return value;
}

export function parseSettingsJson(text: string): Record<string, unknown> {
  if (text.length > MAX_SETTINGS_LENGTH) {
    throw new Error("indicator settings exceed size limit");
  }
  return record(parseJson(text));
}

export function validateFormat(value: unknown): string {
  if (typeof value !== "string" || value.length > MAX_FORMAT_LENGTH) {
    throw new Error("invalid indicator format");
  }
  return value;
}
