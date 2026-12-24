import { createApiHandler } from "@/lib/api-handler";
import { fetchNews, fetchWeather } from "@/lib/public-sources";
import {
  getSettings,
  listIssues,
  listSaved,
  saveIssue,
  saveSettings,
  setSaved,
} from "@/lib/store";

export const dynamic = "force-dynamic";

const handler = createApiHandler({
  getSettings,
  saveSettings,
  listIssues,
  saveIssue,
  listSaved,
  setSaved,
  fetchWeather,
  fetchNews,
});

export const GET = handler.GET;
export const POST = handler.POST;
