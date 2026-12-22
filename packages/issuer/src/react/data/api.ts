import type { ApiError } from "../../core/api.ts";

/** A refused API call, with the server's stable code. */
export class ApiFailure extends Error {
  readonly status: number;
  readonly code: ApiError["code"] | "network";
  constructor(status: number, code: ApiFailure["code"], message: string) {
    super(message);
    this.name = "ApiFailure";
    this.status = status;
    this.code = code;
  }
}

/** One same-origin JSON call to the issuer's API. */
export async function apiCall<T>(base: string, method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? { accept: "application/json" } : { accept: "application/json", "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiFailure(0, "network", "We could not reach the server. Check your connection and try again.");
  }
  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!response.ok) {
    const error = parsed as Partial<ApiError> | null;
    throw new ApiFailure(response.status, error?.code ?? "unavailable", error?.message ?? "Something went wrong. Try again.");
  }
  return parsed as T;
}

/** A fresh idempotency key for one click. */
export function idempotencyKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Any thrown value as an {@link ApiFailure}, so every layer above handles one kind of error. */
export function asFailure(thrown: unknown): ApiFailure {
  if (thrown instanceof ApiFailure) return thrown;
  return new ApiFailure(0, "unavailable", "Something went wrong. Try again.");
}
