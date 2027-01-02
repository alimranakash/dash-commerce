/**
 * The one way this module talks to a social platform.
 *
 * Every failure becomes a `SocialApiError` with a kind, because what to do next
 * depends only on that: wait and try again, ask the seller to reconnect, or stop.
 * Messages are written here or taken from the platform's own error text. A
 * request's URL and body never reach one, since both can carry a token.
 */

export type SocialErrorKind =
  /**
   * The request that publishes was sent and we never learned the answer. It may
   * be live. Never retried on its own: a customer seeing a product twice is
   * worse than a seller pressing Retry.
   */
  | "ambiguous"
  /** The token no longer works, or lacks a permission. Only the seller can fix it. */
  | "auth"
  /** Trying again changes nothing. */
  | "permanent"
  /** Worth another try later. */
  | "retry";

export class SocialApiError extends Error {
  readonly kind: SocialErrorKind;
  readonly retryAfterMs: number | undefined;

  constructor(kind: SocialErrorKind, message: string, retryAfterMs?: number) {
    super(message);
    this.kind = kind;
    this.name = "SocialApiError";
    this.retryAfterMs = retryAfterMs;
  }
}

const TIMEOUT_MS = 20_000;

export type SocialRequest = {
  /** Sent as it is: a file. */
  binary?: Uint8Array<ArrayBuffer>;
  /** Sent as a form. */
  form?: Record<string, string | undefined>;
  headers?: Record<string, string>;
  /** Sent as JSON. */
  json?: unknown;
  method?: "GET" | "POST";
  /** The platform's name, for the messages. */
  platform: string;
  /** True for the one request that makes the post visible. See `ambiguous`. */
  publishes?: boolean;
  query?: Record<string, string | undefined>;
  /** For an upload, which takes longer than a question. */
  timeoutMs?: number;
  url: string;
};

export type SocialResponse = { body: Record<string, unknown>; ok: boolean; status: number };

/** Resolves for any answer that is JSON or a client error; the caller reads the platform's own error shape. */
export async function socialRequest(request: SocialRequest): Promise<SocialResponse> {
  const url = new URL(request.url);

  for (const [key, value] of Object.entries(request.query ?? {})) {
    if (value !== undefined) {
      url.searchParams.set(key, value);
    }
  }

  const lost = request.publishes ? "ambiguous" : "retry";
  let response: Response;
  let text: string;

  try {
    response = await fetch(url, {
      cache: "no-store",
      headers: {
        Accept: "application/json",
        ...(request.json !== undefined
          ? { "Content-Type": "application/json; charset=UTF-8" }
          : {}),
        ...request.headers
      },
      method: request.method ?? "GET",
      redirect: "error",
      signal: AbortSignal.timeout(request.timeoutMs ?? TIMEOUT_MS),
      ...(request.binary ? { body: request.binary } : {}),
      ...(request.form ? { body: formBody(request.form) } : {}),
      ...(request.json !== undefined ? { body: JSON.stringify(request.json) } : {})
    });
    text = await response.text();
  } catch {
    throw new SocialApiError(
      lost,
      request.publishes
        ? `${request.platform} did not answer in time, so this may already be posted. Check there before trying again.`
        : `Could not reach ${request.platform}.`
    );
  }

  const body = parseObject(text);

  // A refusal needs no readable body; a success or a server error without one is
  // an answer we did not get.
  if (response.status >= 500 || (!body && response.ok)) {
    throw new SocialApiError(
      lost,
      request.publishes
        ? `${request.platform} had a problem while posting, so this may already be posted. Check there before trying again.`
        : `${request.platform} is having problems right now.`
    );
  }

  return { body: body ?? {}, ok: response.ok, status: response.status };
}

function formBody(form: Record<string, string | undefined>) {
  const body = new URLSearchParams();

  for (const [key, value] of Object.entries(form)) {
    if (value !== undefined) {
      body.set(key, value);
    }
  }

  return body;
}

function parseObject(text: string): Record<string, unknown> | null {
  try {
    return asRecord(JSON.parse(text));
  } catch {
    return null;
  }
}

/* Reading an answer whose shape is the platform's to change. */

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function asRecords(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.flatMap((entry) => {
        const record = asRecord(entry);

        return record ? [record] : [];
      })
    : [];
}

export function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim()
    ? value
    : typeof value === "number" && Number.isSafeInteger(value)
      ? String(value)
      : null;
}

export function requireText(value: unknown, platform: string): string {
  const text = asText(value);

  if (!text) {
    throw new SocialApiError("retry", `${platform} sent an answer we could not read.`);
  }

  return text;
}

/**
 * The same, for the answer to the request that published. It succeeded, so an
 * unreadable id must not send the post again.
 */
export function publishedId(value: unknown): string {
  return asText(value) ?? "";
}

export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
