# Security Policy

## Deployment & Access Control Model

**My Daily Digest** is designed as an **owner-private** personal briefing application:

- Hosted requests (browser sessions and scheduled ChatGPT service calls) rely on **Sites dispatch authentication** (`oai-authenticated-user-*` headers / `OAI-Sites-Authorization`).
- **Never deploy this repository as a public multi-tenant web application** without adding independent authentication and per-user authorization to every API route in `app/api/[...path]/route.ts` and `lib/api-handler.ts`.
- Local execution (`npm run local`) binds exclusively to loopback (`127.0.0.1:8787`).

## Implemented Security Controls

- **Zero unsafe HTML injection:** No `dangerouslySetInnerHTML` or `innerHTML` sinks exist in application or UI code; `components/ui/chart.tsx` sanitizes CSS identifiers/colors and updates styles safely via `textContent`.
- **URL & XSS hardening:** External article and weather URLs are validated with Zod (`https:` without embedded credentials) and runtime protocol guards (`lib/url.ts`) blocking `javascript:`, `data:`, and `vbscript:`. External links use `rel="noopener noreferrer"`.
- **API request & CSRF protection:** All mutating `POST /api/*` routes enforce same-origin checks (`Origin`, `Sec-Fetch-Site`, and `Referer`), strict `application/json` content-type validation, 64 KB UTF-8 byte body caps, strict Zod validation, bounded per-client rate limiting (`429` + `Retry-After`), and sanitized error responses (internal errors are never leaked).
- **SSRF & feed safety:** `lib/public-sources.ts` enforces strict `https:` + exact host allowlists (`api.weather.gov`, `fedoramagazine.org`, `ubuntu.com`, `aws.amazon.com`), `redirect: "manual"` redirect target validation, 14s `AbortController` timeouts, streaming response byte limits, `<!ENTITY` rejection, and `O(N)` ReDoS-free XML parsing.
- **Storage safety:** All Cloudflare D1 / SQLite queries in `lib/store-core.ts` use parameterized bindings and validate payloads on both read and write with Zod schemas.
- **HTTP security headers:** `worker/index.ts` and `next.config.ts` emit `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Cache-Control: private, no-store` on private responses, and `Strict-Transport-Security` over HTTPS.

## Supported Versions

Security updates are applied directly to the `main` branch.

## Reporting a Vulnerability

If you discover a security vulnerability, **please do not open a public GitHub issue**. Instead:

1. Contact the repository maintainer via [jasonpauledwards.com](https://jasonpauledwards.com/) or GitHub private vulnerability reporting (if enabled on the repository).
2. Include a clear description, affected file paths/endpoints, reproduction steps, and potential impact.
3. Allow reasonable time for remediation before public disclosure.
