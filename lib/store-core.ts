import {
  defaults,
  Digest,
  DigestItem,
  DigestSchema,
  ItemSchema,
  Settings,
  SettingsSchema,
} from "./digest";

export interface DigestStatement {
  bind(...values: unknown[]): DigestStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface DigestDatabase {
  prepare(query: string): DigestStatement;
}

const VALID_ITEM_ID_RE = /^[A-Za-z0-9_-]{1,100}$/;

function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export async function getSettingsFromDb(
  database: DigestDatabase,
): Promise<Settings> {
  const row = await database
    .prepare("SELECT payload FROM digest_settings WHERE id = ?")
    .bind("profile")
    .first<{ payload: string }>();
  if (!row) return defaults;

  const parsed = SettingsSchema.safeParse(safeJsonParse(row.payload));
  if (!parsed.success) {
    console.error("Corrupted digest settings payload in storage; using defaults.");
    return defaults;
  }
  return parsed.data;
}

export async function saveSettingsToDb(
  database: DigestDatabase,
  settings: Settings,
): Promise<void> {
  const validated = SettingsSchema.parse(settings);
  await database
    .prepare(
      "INSERT INTO digest_settings (id, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at",
    )
    .bind("profile", JSON.stringify(validated), new Date().toISOString())
    .run();
}

export async function listIssuesFromDb(
  database: DigestDatabase,
): Promise<Digest[]> {
  const rows = await database
    .prepare(
      "SELECT payload FROM digest_issues ORDER BY date DESC, updated_at DESC LIMIT 60",
    )
    .all<{ payload: string }>();

  const issues: Digest[] = [];
  for (const row of rows.results ?? []) {
    const parsed = DigestSchema.safeParse(safeJsonParse(row.payload));
    if (parsed.success) {
      issues.push(parsed.data);
    } else {
      console.error("Skipping invalid digest issue payload in storage.");
    }
  }
  return issues;
}

export async function saveIssueToDb(
  database: DigestDatabase,
  digest: Digest,
): Promise<void> {
  const validated = DigestSchema.parse(digest);
  await database
    .prepare(
      "INSERT INTO digest_issues (id, date, payload, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET date = excluded.date, payload = excluded.payload, updated_at = excluded.updated_at",
    )
    .bind(
      validated.id,
      validated.date,
      JSON.stringify(validated),
      new Date().toISOString(),
    )
    .run();
}

export async function listSavedFromDb(
  database: DigestDatabase,
): Promise<DigestItem[]> {
  const rows = await database
    .prepare(
      "SELECT payload FROM digest_bookmarks ORDER BY created_at DESC LIMIT 200",
    )
    .all<{ payload: string }>();

  const items: DigestItem[] = [];
  for (const row of rows.results ?? []) {
    const parsed = ItemSchema.safeParse(safeJsonParse(row.payload));
    if (parsed.success) {
      items.push(parsed.data);
    } else {
      console.error("Skipping invalid bookmark payload in storage.");
    }
  }
  return items;
}

export async function setSavedInDb(
  database: DigestDatabase,
  item: DigestItem,
  id: string,
  saved: boolean,
): Promise<void> {
  if (!VALID_ITEM_ID_RE.test(id)) {
    throw new Error("Invalid bookmark identifier.");
  }
  if (saved) {
    const validated = ItemSchema.parse(item);
    if (validated.id !== id) {
      throw new Error("Mismatched bookmark identifier.");
    }
    await database
      .prepare(
        "INSERT INTO digest_bookmarks (id, payload, created_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload",
      )
      .bind(id, JSON.stringify(validated), new Date().toISOString())
      .run();
  } else {
    await database
      .prepare("DELETE FROM digest_bookmarks WHERE id = ?")
      .bind(id)
      .run();
  }
}
