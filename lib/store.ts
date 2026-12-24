import { env } from "cloudflare:workers";
import { Digest, DigestItem, Settings } from "./digest";
import {
  DigestDatabase,
  getSettingsFromDb,
  listIssuesFromDb,
  listSavedFromDb,
  saveIssueToDb,
  saveSettingsToDb,
  setSavedInDb,
} from "./store-core";

function db(): DigestDatabase {
  if (!env.DB) throw new Error("Digest storage is unavailable.");
  return env.DB as unknown as DigestDatabase;
}

export async function getSettings(): Promise<Settings> {
  return getSettingsFromDb(db());
}

export async function saveSettings(s: Settings): Promise<void> {
  return saveSettingsToDb(db(), s);
}

export async function listIssues(): Promise<Digest[]> {
  return listIssuesFromDb(db());
}

export async function saveIssue(d: Digest): Promise<void> {
  return saveIssueToDb(db(), d);
}

export async function listSaved(): Promise<DigestItem[]> {
  return listSavedFromDb(db());
}

export async function setSaved(
  item: DigestItem,
  id: string,
  saved: boolean,
): Promise<void> {
  return setSavedInDb(db(), item, id, saved);
}
