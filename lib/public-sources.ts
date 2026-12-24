import { DigestItem, Weather } from "./digest";
import { stripControlChars } from "./url";

const FETCH_TIMEOUT_MS = 14_000;
const MAX_WEATHER_BYTES = 1_000_000;
const MAX_FEED_BYTES = 3_000_000;
const MAX_REDIRECTS = 2;
const MAX_XML_ITEMS = 100;
const MAX_FEED_INPUT_LENGTH = 3_000_000;
const WEATHER_ALLOWED_HOSTS = new Set(["api.weather.gov"]);
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  nbsp: " ",
};

type Period = {
  endTime: string;
  isDaytime: boolean;
  temperature: number;
  probabilityOfPrecipitation?: { value: number | null };
  windSpeed: string;
  windDirection: string;
  shortForecast: string;
};

type Forecast = {
  properties: {
    periods: Period[];
    generatedAt?: string;
    updateTime: string;
  };
};

type Alerts = {
  features: {
    properties: {
      expires?: string;
      headline?: string;
      event: string;
    };
  }[];
};

export function assertAllowedHttpsUrl(
  rawUrl: string,
  allowedHosts: ReadonlySet<string>,
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid external source URL.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("HTTPS source URL is required.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Credentials in source URL are not allowed.");
  }
  if (parsed.port !== "" && parsed.port !== "443") {
    throw new Error("Non-standard HTTPS port is not allowed.");
  }
  if (!allowedHosts.has(parsed.hostname.toLowerCase())) {
    throw new Error("Unexpected external source host.");
  }
  return parsed;
}

async function readTextWithLimit(
  response: Response,
  maxBytes: number,
  controller: AbortController,
): Promise<string> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      controller.abort();
      throw new Error("Source response exceeded size limit.");
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new Error("Source response exceeded size limit.");
    }
    return text;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let totalBytes = 0;
  let result = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          controller.abort();
          throw new Error("Source response exceeded size limit.");
        }
        result += decoder.decode(value, { stream: true });
      }
    }
    result += decoder.decode();
    return result;
  } finally {
    reader.releaseLock();
  }
}

export async function fetchWithAllowlist(
  initialUrl: string,
  allowedHosts: ReadonlySet<string>,
  headers: Record<string, string>,
  maxBytes: number,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    let currentUrl = assertAllowedHttpsUrl(initialUrl, allowedHosts).href;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await fetchImpl(currentUrl, {
        headers,
        redirect: "manual",
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => undefined);
        if (!location || hop === MAX_REDIRECTS) {
          throw new Error("Blocked or excessive redirect from external source.");
        }
        const resolved = new URL(location, currentUrl).href;
        currentUrl = assertAllowedHttpsUrl(resolved, allowedHosts).href;
        continue;
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`Source service returned ${response.status}`);
      }

      return await readTextWithLimit(response, maxBytes, controller);
    }

    throw new Error("Blocked or excessive redirect from external source.");
  } finally {
    clearTimeout(timer);
  }
}

async function getJson<T>(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const body = await fetchWithAllowlist(
    url,
    WEATHER_ALLOWED_HOSTS,
    {
      "User-Agent": "MyDailyDigest/1.0 (personal morning briefing)",
      Accept: "application/geo+json,application/json",
    },
    MAX_WEATHER_BYTES,
    fetchImpl,
  );
  return JSON.parse(body) as T;
}

export async function fetchWeather(
  fetchImpl: typeof fetch = fetch,
): Promise<Weather> {
  const point = await getJson<{ properties?: { forecast?: unknown } }>(
    "https://api.weather.gov/points/28.6846,-80.8463",
    fetchImpl,
  );
  const forecastUrl = point?.properties?.forecast;
  if (typeof forecastUrl !== "string" || !forecastUrl) {
    throw new Error("Unexpected weather forecast payload.");
  }

  const [forecast, alerts] = await Promise.all([
    getJson<Forecast>(forecastUrl, fetchImpl),
    getJson<Alerts>(
      "https://api.weather.gov/alerts/active?point=28.6846,-80.8463",
      fetchImpl,
    ),
  ]);

  const now = Date.now();
  const rawPeriods = Array.isArray(forecast?.properties?.periods)
    ? forecast.properties.periods
    : [];
  const periods = rawPeriods.filter((period) => {
    const endTime = Date.parse(period.endTime);
    return Number.isFinite(endTime) && endTime > now;
  });
  const updatedAt = Date.parse(
    forecast?.properties?.generatedAt ?? forecast?.properties?.updateTime ?? "",
  );
  if (
    !periods.length ||
    !Number.isFinite(updatedAt) ||
    updatedAt < now - 48 * 3_600_000
  ) {
    throw new Error("Outdated weather forecast.");
  }

  const current = periods[0];
  const day = periods.find((period) => period.isDaytime);
  const night = periods.find((period) => !period.isDaytime);
  const alertFeatures = Array.isArray(alerts?.features) ? alerts.features : [];

  return {
    temperature: Number.isFinite(current.temperature)
      ? current.temperature
      : null,
    high: day && Number.isFinite(day.temperature) ? day.temperature : null,
    low: night && Number.isFinite(night.temperature) ? night.temperature : null,
    precipitation:
      current.probabilityOfPrecipitation?.value != null &&
      Number.isFinite(current.probabilityOfPrecipitation.value)
        ? Math.min(100, Math.max(0, current.probabilityOfPrecipitation.value))
        : null,
    wind: plain(`${current.windSpeed ?? ""} ${current.windDirection ?? ""}`).slice(
      0,
      60,
    ),
    condition: plain(String(current.shortForecast ?? "")).slice(0, 180) || "Current conditions",
    alerts: alertFeatures
      .filter((feature) => {
        const expires = feature?.properties?.expires;
        return !expires || Date.parse(expires) > now;
      })
      .map((feature) =>
        plain(String(feature?.properties?.headline || feature?.properties?.event || "")).slice(
          0,
          500,
        ),
      )
      .filter(Boolean)
      .slice(0, 5),
    url: "https://forecast.weather.gov/zipcity.php?inputstring=Mims%2CFL",
    checkedAt: new Date().toISOString(),
  };
}

export const feeds = [
  {
    name: "Fedora Magazine",
    url: "https://fedoramagazine.org/feed/",
    category: "linux",
  },
  {
    name: "Ubuntu Blog",
    url: "https://ubuntu.com/blog/feed",
    category: "linux",
  },
  {
    name: "AWS News",
    url: "https://aws.amazon.com/blogs/aws/feed/",
    category: "cloud",
  },
] as const;

function unwrapCdata(input: string): string {
  let out = "";
  let pos = 0;
  while (pos < input.length) {
    const start = input.indexOf("<![CDATA[", pos);
    if (start === -1) {
      out += input.slice(pos);
      break;
    }
    out += input.slice(pos, start);
    const contentStart = start + 9;
    const end = input.indexOf("]]>", contentStart);
    if (end === -1) {
      out += input.slice(contentStart);
      break;
    }
    out += input.slice(contentStart, end);
    pos = end + 3;
  }
  return out;
}

function stripTags(input: string): string {
  let current = input;
  for (let pass = 0; pass < 3; pass++) {
    const next = current
      .replace(/<(?:[^<>]*<)?script\b[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<(?:[^<>]*<)?style\b[^>]*>[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]*>/g, " ");
    if (next === current) break;
    current = next;
  }
  return current;
}

function decodeHtmlEntitiesOnce(input: string): string {
  return input.replace(
    /&(?:#(\d{1,7})|#x([0-9a-fA-F]{1,6})|(amp|quot|apos|lt|gt|nbsp));/gi,
    (_, dec: string | undefined, hex: string | undefined, named: string | undefined) => {
      if (named) {
        return NAMED_ENTITIES[named.toLowerCase()] ?? "";
      }
      const code = dec ? Number.parseInt(dec, 10) : Number.parseInt(hex ?? "", 16);
      if (
        !Number.isInteger(code) ||
        code < 0x20 ||
        code > 0x10ffff ||
        (code >= 0x7f && code <= 0x9f) ||
        (code >= 0xd800 && code <= 0xdfff)
      ) {
        return "";
      }
      return String.fromCodePoint(code);
    },
  );
}

export function plain(s: string): string {
  const unwrapped = unwrapCdata(String(s));
  const decoded = decodeHtmlEntitiesOnce(stripTags(unwrapped));
  return stripControlChars(stripTags(decoded), " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractXmlBlocks(
  xml: string,
  tagName: string,
  maxItems: number,
): string[] {
  const blocks: string[] = [];
  const lower = xml.toLowerCase();
  const openPrefix = `<${tagName.toLowerCase()}`;
  const closeTag = `</${tagName.toLowerCase()}>`;
  let pos = 0;

  while (blocks.length < maxItems) {
    const start = lower.indexOf(openPrefix, pos);
    if (start === -1) break;
    const afterName = lower[start + openPrefix.length];
    if (
      afterName !== ">" &&
      afterName !== " " &&
      afterName !== "\t" &&
      afterName !== "\n" &&
      afterName !== "\r" &&
      afterName !== "/"
    ) {
      pos = start + openPrefix.length;
      continue;
    }
    const openEnd = lower.indexOf(">", start + openPrefix.length);
    if (openEnd === -1) break;
    if (lower[openEnd - 1] === "/") {
      pos = openEnd + 1;
      continue;
    }
    const closeStart = lower.indexOf(closeTag, openEnd + 1);
    if (closeStart === -1) break;
    blocks.push(xml.slice(openEnd + 1, closeStart));
    pos = closeStart + closeTag.length;
  }

  return blocks;
}

function extractTag(block: string, tagName: string): string {
  const lower = block.toLowerCase();
  const openPrefix = `<${tagName.toLowerCase()}`;
  const closeTag = `</${tagName.toLowerCase()}>`;
  let pos = 0;

  while (pos < lower.length) {
    const start = lower.indexOf(openPrefix, pos);
    if (start === -1) return "";
    const afterName = lower[start + openPrefix.length];
    if (
      afterName !== ">" &&
      afterName !== " " &&
      afterName !== "\t" &&
      afterName !== "\n" &&
      afterName !== "\r"
    ) {
      pos = start + openPrefix.length;
      continue;
    }
    const openEnd = lower.indexOf(">", start + openPrefix.length);
    if (openEnd === -1) return "";
    if (lower[openEnd - 1] === "/") {
      pos = openEnd + 1;
      continue;
    }
    const closeStart = lower.indexOf(closeTag, openEnd + 1);
    if (closeStart === -1) return "";
    return block.slice(openEnd + 1, closeStart);
  }

  return "";
}

function extractAtomLink(block: string): string {
  const match = block.match(
    /<link\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*\/?>/i,
  );
  return match?.[1] ?? match?.[2] ?? "";
}

export function parseFeed(
  xml: string,
  feed: (typeof feeds)[number],
  now = Date.now(),
): DigestItem[] {
  if (typeof xml !== "string" || xml.length > MAX_FEED_INPUT_LENGTH) {
    return [];
  }
  if (/<!ENTITY\b/i.test(xml)) {
    throw new Error("Unsupported XML entity declarations in feed.");
  }

  const rssItems = extractXmlBlocks(xml, "item", MAX_XML_ITEMS);
  const blocks =
    rssItems.length > 0
      ? rssItems
      : extractXmlBlocks(xml, "entry", MAX_XML_ITEMS);

  const feedHostname = new URL(feed.url).hostname.toLowerCase();

  return blocks.flatMap((block) => {
    const title = plain(extractTag(block, "title"));
    const rawLink =
      plain(extractTag(block, "link")) || plain(extractAtomLink(block));
    const rawDate =
      extractTag(block, "pubDate") ||
      extractTag(block, "published") ||
      extractTag(block, "updated");
    const published = Date.parse(plain(rawDate));

    if (
      !title ||
      !Number.isFinite(published) ||
      published < now - 7 * 86_400_000 ||
      published > now + 3_600_000
    ) {
      return [];
    }

    let parsedUrl: URL;
    try {
      parsedUrl = assertAllowedHttpsUrl(rawLink, new Set([feedHostname]));
    } catch {
      return [];
    }

    const description =
      plain(extractTag(block, "description")) ||
      plain(extractTag(block, "summary")) ||
      plain(extractTag(block, "content"));

    return [
      {
        id: `news-${published}-${title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .slice(0, 45)}`,
        title: title.slice(0, 180),
        summary:
          description.slice(0, 350) ||
          "Read the official announcement for details.",
        source: feed.name,
        url: parsedUrl.href,
        publishedAt: new Date(published).toISOString(),
        category: feed.category,
        priority: false,
      },
    ];
  });
}

export async function fetchNews(fetchImpl: typeof fetch = fetch) {
  const results = await Promise.allSettled(
    feeds.map(async (feed) => {
      const feedHost = new URL(feed.url).hostname.toLowerCase();
      const xml = await fetchWithAllowlist(
        feed.url,
        new Set([feedHost]),
        { "User-Agent": "MyDailyDigest/1.0" },
        MAX_FEED_BYTES,
        fetchImpl,
      );
      return parseFeed(xml, feed);
    }),
  );

  if (results.every((result) => result.status === "rejected")) {
    throw new Error("News sources are temporarily unavailable.");
  }

  const items = results
    .flatMap((result) => (result.status === "fulfilled" ? result.value : []))
    .sort(
      (a, b) =>
        Date.parse(b.publishedAt ?? "") - Date.parse(a.publishedAt ?? ""),
    );

  return {
    items: [...new Map(items.map((item) => [item.url, item])).values()].slice(
      0,
      2,
    ),
    partial: results.some((result) => result.status === "rejected"),
  };
}
