# Changelog

All notable changes to **My Daily Digest** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Security
- Eliminated `dangerouslySetInnerHTML` in `components/ui/chart.tsx` and added strict CSS identifier/color sanitization.
- Added runtime URL protocol/credential validation (`lib/url.ts`) across UI article/weather/connector links and schemas, enforcing `rel="noopener noreferrer"` on external `target="_blank"` anchors.
- Hardened `lib/api-handler.ts` (`app/api/[...path]/route.ts`) with `Origin` / `Sec-Fetch-Site` / `Referer` CSRF checks, strict `application/json` validation, UTF-8 byte body caps (64 KB), bounded per-client rate limiting (`429` + `Retry-After`), strict bookmark schema validation, and generic error responses without internal detail leakage.
- Hardened `lib/public-sources.ts` with `https:`-only host allowlists, `redirect: "manual"` SSRF redirect validation, streaming response byte caps, `NaN` forecast timestamp rejection, `<!ENTITY` rejection, `String.fromCodePoint` bounds checking, and `O(N)` ReDoS-safe XML parsing.
- Added `ItemSchema` read/write validation in `lib/store-core.ts` (`lib/store.ts`) and Markdown inline/URL sanitization in `lib/digest.ts`.
- Added HTTP security headers (`Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Strict-Transport-Security` over HTTPS) in `worker/index.ts` and `next.config.ts`.
- Hardened `app/chatgpt-auth.ts` header sanitization and `/\` return-path validation, plus `scripts/export-source.py` symlink-boundary checks.

### Added & Improved
- Improved keyboard & screen-reader accessibility: skip link (`#main-content`), `aria-current="page"`, `aria-pressed` filter controls, `role="menu"` export menu with `Escape` / outside-click dismissal, accessible search input labeling, `aria-live="polite"` toast, and OpenGraph/viewport metadata in `app/layout.tsx`.
- Expanded `scripts/test-core.mjs` with comprehensive security, SSRF, schema, store, API handler, and header tests.
- Upgraded `.github/workflows/validate.yml` with shell/Python verification and concurrency cancellation while keeping `permissions: contents: read`.
- Added `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `.env.example`, and `docs/ARCHITECTURE.md`.

## [0.1.0] - 2026-10-26

### Added
- Initial release of **My Daily Digest** dashboard with Today view, Digest history, Saved for later, Source preferences, and Schedule & delivery tabs.
- Cloudflare Worker + Vinext + Drizzle/D1 storage for settings, digest issues, and bookmarks.
- Public source refresh integration for National Weather Service (Mims, FL) and official Fedora, Ubuntu, and AWS feeds.
- Markdown, JSON, print/PDF, and portable source ZIP export tooling.
- Automated `validate.yml` GitHub Actions CI workflow and proprietary `LICENSE` notice.
