# Architecture Overview

**My Daily Digest** is a single-owner personal briefing dashboard built with Next.js App Router (served on Cloudflare Workers via Vinext), React 19, TypeScript, Drizzle ORM, and Cloudflare D1 (SQLite).

## System Architecture

```mermaid
flowchart LR
  Browser["Owner Browser (Sites Auth)"] --> Worker["Cloudflare Worker (worker/index.ts)"]
  Scheduler["ChatGPT Scheduled Task (OAI-Sites-Authorization)"] --> Worker
  Worker --> SecurityHeaders["Security Headers (lib/security-headers.ts)"]
  Worker --> UI["App Router UI (app/page.tsx)"]
  Worker --> API["API Router (app/api/[...path]/route.ts -> lib/api-handler.ts)"]
  API --> Store["D1 Store (lib/store.ts -> lib/store-core.ts)"]
  Store --> D1["Cloudflare D1 / Local SQLite"]
  API --> Sources["Public Sources (lib/public-sources.ts)"]
  Sources --> NWS["api.weather.gov (HTTPS Allowlisted)"]
  Sources --> Feeds["Fedora / Ubuntu / AWS RSS & Atom Feeds"]
```

## Key Components

| Layer | File(s) | Responsibility |
| --- | --- | --- |
| **Worker Entry** | `worker/index.ts`, `lib/security-headers.ts` | Request entry, request-scoped connector binding (`AsyncLocalStorage`), CSP/security headers |
| **Frontend UI** | `app/layout.tsx`, `app/page.tsx`, `app/globals.css`, `lib/url.ts` | Accessible 5-tab workspace (`Today`, `History`, `Saved`, `Sources`, `Schedule`), URL validation, Markdown/JSON/PDF export |
| **API Layer** | `app/api/[...path]/route.ts`, `lib/api-handler.ts` | CSRF/Origin verification, UTF-8 byte limits, rate limiting, Zod validation, safe error handling |
| **Domain & Schemas** | `lib/digest.ts` | Strict Zod schemas (`SettingsSchema`, `DigestSchema`, `ItemSchema`, `WeatherSchema`), Eastern date formatting, safe Markdown export |
| **Public Fetchers** | `lib/public-sources.ts` | HTTPS allowlists, `redirect: "manual"` SSRF protection, streaming size limits, timeouts, O(N) RSS/Atom parser |
| **Persistence** | `db/schema.ts`, `db/index.ts`, `lib/store.ts`, `lib/store-core.ts`, `drizzle/` | Parameterized SQLite/D1 queries with read/write Zod validation for `digest_settings`, `digest_issues`, and `digest_bookmarks` |
| **Auth Utilities** | `app/chatgpt-auth.ts`, `scripts/vite/sites-vite-plugin.ts` | Sites dispatch authentication header parsing and safe relative redirect validation |

## Data Flow & Security Boundaries

1. **Hosted Authentication:** Sites dispatch authenticates both interactive browser sessions and scheduled ChatGPT task requests before traffic reaches the Worker.
2. **Write Protection:** Every `POST /api/*` request validates same-origin headers (`Origin`, `Sec-Fetch-Site`, `Referer`), `Content-Type: application/json`, a 64 KB UTF-8 body cap, per-client rate limits, and strict Zod schemas.
3. **External Fetching:** `POST /api/refresh` only calls hard-coded HTTPS allowlists (`api.weather.gov`, `fedoramagazine.org`, `ubuntu.com`, `aws.amazon.com`) with manual redirect inspection, 14s timeouts, and bounded response streams. Failed refreshes preserve previous Gmail and cached data without misrepresenting stale state as fresh.
4. **Source Portability:** `scripts/export-source.py` packages application source into a clean ZIP while excluding runtime databases, credentials, `.env*`, `.git`, `node_modules`, and `.sites-runtime`.
