import { z } from "zod";
import { hasControlChars, isSafeHttpsUrl, safeExternalHref } from "./url";

const HTTPS_ONLY = new Set(["https:"]);

function singleLineText(min: number, max: number) {
  return z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine(
      (value) => !hasControlChars(value, false),
      "Control characters are not allowed",
    );
}

function multiLineText(min: number, max: number) {
  return z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine(
      (value) => !hasControlChars(value, true),
      "Control characters are not allowed",
    );
}

function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

const url = z
  .string()
  .trim()
  .url()
  .max(2000)
  .refine(
    isSafeHttpsUrl,
    "HTTPS source links are required without embedded credentials",
  );

export const SettingsSchema = z.object({
  name: singleLineText(1, 50).default("Jason"),
  gmail: z.boolean().default(true),
  weather: z.boolean().default(true),
  news: z.boolean().default(true),
  topics: multiLineText(0, 250).default(
    "Linux, Fedora, Ubuntu, Docker, AWS, Azure",
  ),
  readingMinutes: z.union([z.literal(2), z.literal(3)]).default(3),
});

export const ItemSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  category: z.enum(["inbox", "weather", "linux", "cloud"]),
  title: singleLineText(1, 180),
  summary: multiLineText(1, 1000),
  source: singleLineText(1, 80),
  url,
  publishedAt: singleLineText(0, 50).optional(),
  action: multiLineText(0, 300).optional(),
  priority: z.boolean().default(false),
});

export const SourceSchema = z.object({
  id: z.enum(["gmail", "weather", "news"]),
  state: z.enum(["fresh", "stale", "unavailable", "empty", "disabled"]),
  detail: multiLineText(0, 350),
  checkedAt: z.string().datetime().optional(),
});

export const WeatherSchema = z.object({
  temperature: z.number().finite().nullable(),
  high: z.number().finite().nullable(),
  low: z.number().finite().nullable(),
  precipitation: z.number().finite().min(0).max(100).nullable(),
  wind: singleLineText(0, 60),
  condition: singleLineText(0, 180),
  alerts: z.array(multiLineText(0, 500)).max(5),
  url,
  checkedAt: z.string().datetime(),
});

export const DigestSchema = z.object({
  id: z.string().regex(/^\d{4}-\d{2}-\d{2}(-[a-z0-9]+)?$/),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(isValidCalendarDate, "Invalid calendar date"),
  title: singleLineText(1, 180),
  intro: multiLineText(0, 500),
  generatedAt: z.string().datetime(),
  kind: z.enum(["scheduled", "manual", "sample"]),
  items: z.array(ItemSchema).max(12),
  weather: WeatherSchema.nullable(),
  sources: z.array(SourceSchema).max(3),
  prepare: z.array(multiLineText(0, 300)).max(3),
});

export const BookmarkRequestSchema = z
  .object({
    item: ItemSchema,
    saved: z.boolean(),
  })
  .strict();

export type Settings = z.infer<typeof SettingsSchema>;
export type DigestItem = z.infer<typeof ItemSchema>;
export type Digest = z.infer<typeof DigestSchema>;
export type SourceStatus = z.infer<typeof SourceSchema>;
export type Weather = z.infer<typeof WeatherSchema>;

export const defaults = SettingsSchema.parse({});

export function easternDate(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function mdInline(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

function mdLinkLabel(value: string): string {
  return mdInline(value).replace(/[[\]\\]/g, "\\$&");
}

function mdLinkUrl(raw: string): string {
  const safe = safeExternalHref(raw, HTTPS_ONLY);
  if (!safe) return "https://invalid.invalid/";
  return safe.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

export function markdown(d: Digest): string {
  const out: string[] = [
    `# ${mdInline(d.title)}`,
    `*${mdInline(d.date)} | ${mdInline(d.kind)} issue | Eastern time*`,
    d.intro.trim(),
  ];

  for (const item of d.items) {
    out.push(
      `## ${mdInline(item.title)}`,
      item.summary.trim(),
      item.action ? `**Next step:** ${mdInline(item.action)}` : "",
      `[${mdLinkLabel(item.source)}](${mdLinkUrl(item.url)})${
        item.publishedAt ? ` | ${mdInline(item.publishedAt)}` : ""
      }`,
    );
  }

  if (d.weather) {
    out.push(
      "## Mims weather",
      `${mdInline(d.weather.condition)}. High: ${d.weather.high ?? "unavailable"} F; low: ${d.weather.low ?? "unavailable"} F.`,
      ...d.weather.alerts.map((alert) => mdInline(alert)),
      `[Weather source](${mdLinkUrl(d.weather.url)})`,
    );
  }

  if (d.prepare.length) {
    out.push(
      "## What to prepare",
      ...d.prepare.map((value) => `- ${mdInline(value)}`),
    );
  }

  out.push(
    "## Source status",
    ...d.sources.map(
      (source) => `- ${source.id}: ${source.state}. ${mdInline(source.detail)}`,
    ),
    `Generated: ${mdInline(d.generatedAt)}`,
  );

  return out.filter(Boolean).join("\n\n");
}
