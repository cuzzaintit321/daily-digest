# Contributing to My Daily Digest

Thank you for your interest in improving **My Daily Digest**. Please review the proprietary notice in [LICENSE](LICENSE) before redistributing or using original material commercially.

## Prerequisites

- **Node.js** `>=22.13.0` (Node 22 or 24)
- **pnpm** `11.25.0` (managed via `packageManager` / Corepack or `npm install -g pnpm@11.25.0`)
- **Python 3** (for `scripts/export-source.py` validation)
- **ShellCheck** (optional locally; enforced in CI for `scripts/*.sh`)

## Development Setup

```bash
pnpm install --frozen-lockfile
pnpm test
pnpm exec tsc --noEmit
pnpm lint
pnpm build
```

To run the local Cloudflare Worker preview (loopback-only at `http://127.0.0.1:8787`):

```bash
pnpm local
```

## Engineering & Security Standards

- **TypeScript strictness:** Keep `tsc --noEmit` passing with zero `any` escapes.
- **No unsafe DOM sinks:** Never introduce `dangerouslySetInnerHTML`, `innerHTML`, `eval`, or unvalidated `href` attributes.
- **Schema-first API boundaries:** Validate all API payloads and external feeds with Zod schemas in `lib/digest.ts` and `lib/public-sources.ts`.
- **Generic client errors:** Never expose raw database errors, stack traces, or environment details in API responses.
- **Tests required:** Add or update regression and security tests in `scripts/test-core.mjs` for every bug fix or new guard.
- **No secrets or personal data:** Never commit `.env*`, `.dev.vars*`, SQLite snapshots, tokens, or personal email contents.

## Submitting Changes

1. Create a feature or hardening branch from `main`.
2. Ensure `pnpm test`, `pnpm exec tsc --noEmit`, `pnpm lint`, `pnpm build`, and `bash -n scripts/*.sh` all pass cleanly.
3. Open a pull request against `main` with a concise summary of changes and verification results.
