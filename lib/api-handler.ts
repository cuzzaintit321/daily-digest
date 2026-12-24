import { ZodError } from "zod";
import {
  BookmarkRequestSchema,
  Digest,
  DigestItem,
  DigestSchema,
  easternDate,
  Settings,
  SettingsSchema,
  SourceStatus,
  Weather,
} from "./digest";

const MAX_BODY_BYTES = 64_000;
const REFRESH_LIMIT_WINDOW_MS = 60_000;
const REFRESH_LIMIT_MAX = 10;
const WRITE_LIMIT_WINDOW_MS = 60_000;
const WRITE_LIMIT_MAX = 60;
const MAX_RATE_BUCKETS = 1000;

export const API_SECURITY_HEADERS: Record<string, string> = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Content-Security-Policy":
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

export type ApiDependencies = {
  getSettings: () => Promise<Settings>;
  saveSettings: (settings: Settings) => Promise<void>;
  listIssues: () => Promise<Digest[]>;
  saveIssue: (digest: Digest) => Promise<void>;
  listSaved: () => Promise<DigestItem[]>;
  setSaved: (item: DigestItem, id: string, saved: boolean) => Promise<void>;
  fetchWeather: () => Promise<Weather>;
  fetchNews: () => Promise<{ items: DigestItem[]; partial: boolean }>;
  now?: () => Date;
};

class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function createRateLimiter(
  maxRequests: number,
  windowMs: number,
  nowFn: () => number = Date.now,
) {
  const buckets = new Map<string, number[]>();

  return function check(key: string): { allowed: boolean; retryAfterSec: number } {
    const now = nowFn();
    const cutoff = now - windowMs;

    if (!buckets.has(key) && buckets.size >= MAX_RATE_BUCKETS) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey !== undefined) {
        buckets.delete(oldestKey);
      }
    }

    const existing = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);
    if (existing.length >= maxRequests) {
      const retryAfterMs = Math.max(1000, existing[0] + windowMs - now);
      buckets.set(key, existing);
      return {
        allowed: false,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
      };
    }

    existing.push(now);
    buckets.set(key, existing);
    return { allowed: true, retryAfterSec: 0 };
  };
}

function json(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return Response.json(data, {
    status,
    headers: {
      ...API_SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

function formatValidationError(error: ZodError): string {
  const summary = error.issues
    .slice(0, 3)
    .map((issue) =>
      issue.path.length
        ? `${issue.path.join(".")}: ${issue.message}`
        : issue.message,
    )
    .join("; ");
  return (summary || "Invalid request payload.").slice(0, 240);
}

function clientIdentifier(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp.slice(0, 64);
  const forwarded = request.headers
    .get("x-forwarded-for")
    ?.split(",")[0]
    ?.trim();
  if (forwarded) return forwarded.slice(0, 64);
  return "default";
}

function verifySameOriginWrite(request: Request): boolean {
  let requestOrigin: string;
  try {
    requestOrigin = new URL(request.url).origin;
  } catch {
    return false;
  }

  const origin = request.headers.get("origin");
  if (origin !== null && origin !== requestOrigin) {
    return false;
  }

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite.trim().toLowerCase() === "cross-site") {
    return false;
  }

  const referer = request.headers.get("referer");
  if (origin === null && referer) {
    try {
      if (new URL(referer).origin !== requestOrigin) {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}

async function readBoundedJson(request: Request): Promise<unknown> {
  const contentLength = request.headers.get("content-length");
  if (contentLength) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      throw new HttpError(413, "Request too large.");
    }
  }

  let bytes: Uint8Array;
  if (!request.body) {
    const text = await request.text();
    bytes = new TextEncoder().encode(text);
    if (bytes.byteLength > MAX_BODY_BYTES) {
      throw new HttpError(413, "Request too large.");
    }
  } else {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > MAX_BODY_BYTES) {
            await reader.cancel().catch(() => undefined);
            throw new HttpError(413, "Request too large.");
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  }

  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new HttpError(400, "Invalid UTF-8 request body.");
  }

  try {
    return JSON.parse(decoded) as unknown;
  } catch {
    throw new HttpError(400, "Invalid JSON request body.");
  }
}

export function createApiHandler(deps: ApiDependencies) {
  const nowDate = deps.now ?? (() => new Date());
  const nowMs = () => nowDate().getTime();
  const limitWrite = createRateLimiter(
    WRITE_LIMIT_MAX,
    WRITE_LIMIT_WINDOW_MS,
    nowMs,
  );
  const limitRefresh = createRateLimiter(
    REFRESH_LIMIT_MAX,
    REFRESH_LIMIT_WINDOW_MS,
    nowMs,
  );

  async function refresh() {
    const [settings, history] = await Promise.all([
      deps.getSettings(),
      deps.listIssues(),
    ]);
    const currentNow = nowDate();
    const date = easternDate(currentNow);
    const previous = history.find((d) => d.date === date) ?? history[0];
    const nowIso = currentNow.toISOString();

    const [weatherResult, newsResult] = await Promise.allSettled([
      settings.weather ? deps.fetchWeather() : Promise.resolve(null),
      settings.news ? deps.fetchNews() : Promise.resolve(null),
    ]);

    const inboxSource = previous?.sources.find((v) => v.id === "gmail");
    const sources: SourceStatus[] = [
      {
        id: "gmail",
        state: !settings.gmail
          ? "disabled"
          : inboxSource
            ? "stale"
            : "unavailable",
        detail: !settings.gmail
          ? "Excluded in source settings."
          : "Gmail is collected by your morning ChatGPT task. Web refresh keeps its last checked timestamp.",
        checkedAt: inboxSource?.checkedAt,
      },
      {
        id: "weather",
        state: !settings.weather
          ? "disabled"
          : weatherResult.status === "fulfilled"
            ? "fresh"
            : previous?.weather
              ? "stale"
              : "unavailable",
        detail: !settings.weather
          ? "Excluded in source settings."
          : weatherResult.status === "fulfilled"
            ? "National Weather Service forecast and active alerts."
            : "Weather refresh failed. Previous data, if any, is retained.",
        checkedAt:
          weatherResult.status === "fulfilled" && weatherResult.value
            ? nowIso
            : previous?.weather?.checkedAt,
      },
      {
        id: "news",
        state: !settings.news
          ? "disabled"
          : newsResult.status === "fulfilled"
            ? newsResult.value?.items.length
              ? "fresh"
              : "empty"
            : previous?.items.some(
                  (i) => i.category === "linux" || i.category === "cloud",
                )
              ? "stale"
              : "unavailable",
        detail: !settings.news
          ? "Excluded in source settings."
          : newsResult.status === "fulfilled"
            ? newsResult.value?.partial
              ? "Some official feeds were unavailable. Results from working feeds are shown."
              : "Official Fedora, Ubuntu and AWS feeds; dated items from the last seven days."
            : "News refresh failed. Previous headlines, if any, retain their dates.",
        checkedAt:
          newsResult.status === "fulfilled"
            ? nowIso
            : previous?.sources.find((v) => v.id === "news")?.checkedAt,
      },
    ];

    if (
      !(
        (settings.weather && weatherResult.status === "fulfilled") ||
        (settings.news && newsResult.status === "fulfilled")
      )
    ) {
      return json(
        {
          error: "No sources refreshed. Your previous digest has been kept.",
          sources,
        },
        502,
      );
    }

    const digest: Digest = {
      id: `${date}-am`,
      date,
      title: "Your daily digest",
      intro:
        "Your priorities, a little perspective, and the day ahead. All in one place.",
      generatedAt: nowIso,
      kind: "manual",
      items: [
        ...(settings.gmail
          ? (previous?.items.filter((i) => i.category === "inbox") ?? [])
          : []),
        ...(settings.news
          ? newsResult.status === "fulfilled"
            ? (newsResult.value?.items ?? [])
            : (previous?.items.filter(
                (i) => i.category === "linux" || i.category === "cloud",
              ) ?? [])
          : []),
      ],
      weather: settings.weather
        ? weatherResult.status === "fulfilled"
          ? weatherResult.value
          : (previous?.weather ?? null)
        : null,
      sources,
      prepare: previous?.date === date ? previous.prepare : [],
    };

    await deps.saveIssue(digest);
    return json({ digest });
  }

  async function GET(request: Request): Promise<Response> {
    let pathname = "";
    try {
      pathname = new URL(request.url).pathname;
      if (pathname === "/api/settings") {
        return json(await deps.getSettings());
      }
      if (pathname === "/api/digests") {
        return json({ issues: await deps.listIssues() });
      }
      if (pathname === "/api/state") {
        const [settings, issues, saved] = await Promise.all([
          deps.getSettings(),
          deps.listIssues(),
          deps.listSaved(),
        ]);
        return json({ settings, issues, saved });
      }
      return json({ error: "Not found" }, 404);
    } catch (error) {
      console.error(
        "API GET failure:",
        pathname,
        error instanceof Error ? error.name : "UnknownError",
      );
      return json(
        { error: "Digest service is temporarily unavailable. Please retry." },
        503,
      );
    }
  }

  async function POST(request: Request): Promise<Response> {
    let pathname = "";
    try {
      // Owner-private Sites dispatch authenticates browser AND service requests.
      // Never change this app to public without adding independent authorization.
      if (!verifySameOriginWrite(request)) {
        return json({ error: "Cross-origin write denied." }, 403);
      }

      pathname = new URL(request.url).pathname;
      const clientKey = `${clientIdentifier(request)}:${pathname}`;
      const rateResult =
        pathname === "/api/refresh"
          ? limitRefresh(clientKey)
          : limitWrite(clientKey);
      if (!rateResult.allowed) {
        return json(
          { error: "Too many requests. Please wait before trying again." },
          429,
          { "Retry-After": String(rateResult.retryAfterSec) },
        );
      }

      const rawContentType = request.headers.get("content-type") ?? "";
      const mimeType = rawContentType.split(";")[0]?.trim().toLowerCase();
      if (mimeType !== "application/json") {
        return json({ error: "JSON required." }, 415);
      }

      const body = await readBoundedJson(request);

      if (pathname === "/api/settings") {
        const settings = SettingsSchema.parse(body);
        await deps.saveSettings(settings);
        return json({ settings });
      }
      if (pathname === "/api/digests") {
        const digest = DigestSchema.parse(body);
        await deps.saveIssue(digest);
        return json({ ok: true, id: digest.id });
      }
      if (pathname === "/api/bookmarks") {
        const parsed = BookmarkRequestSchema.parse(body);
        await deps.setSaved(parsed.item, parsed.item.id, parsed.saved);
        return json({ ok: true });
      }
      if (pathname === "/api/refresh") {
        if (body !== null && (typeof body !== "object" || Array.isArray(body))) {
          return json({ error: "Invalid request payload." }, 400);
        }
        return await refresh();
      }

      return json({ error: "Not found" }, 404);
    } catch (error) {
      if (error instanceof HttpError) {
        return json({ error: error.message }, error.status);
      }
      if (error instanceof ZodError) {
        return json({ error: formatValidationError(error) }, 400);
      }
      console.error(
        "API POST failure:",
        pathname,
        error instanceof Error ? error.name : "UnknownError",
      );
      return json(
        { error: "Unable to process request right now. Please retry." },
        500,
      );
    }
  }

  return { GET, POST };
}
