import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";

const modules = [
  "url",
  "digest",
  "public-sources",
  "store-core",
  "api-handler",
  "security-headers",
];

const tempDir = await mkdtemp(path.join(tmpdir(), "daily-digest-tests-"));

try {
  await mkdir(tempDir, { recursive: true });

  for (const name of modules) {
    const source = await readFile(path.join("lib", `${name}.ts`), "utf8");
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;

    const rewritten = transpiled.replace(
      /from\s+["']\.\/([^"']+)["']/g,
      'from "./$1.mjs"',
    );
    await writeFile(path.join(tempDir, `${name}.mjs`), rewritten);
  }

  // Symlink or resolve zod from workspace node_modules via NODE_PATH or dynamic import
  const { pathToFileURL } = await import("node:url");
  const modUrl = (name) => pathToFileURL(path.join(tempDir, `${name}.mjs`)).href;

  // Node ESM resolves bare package names relative to the importing file directory,
  // so copy/link workspace node_modules into tempDir parent if needed.
  const { symlink } = await import("node:fs/promises");
  await symlink(
    path.resolve("node_modules"),
    path.join(tempDir, "node_modules"),
    "dir",
  );

  const {
    isSafeHttpsUrl,
    safeExternalHref,
    safeNavigationHref,
    sanitizeDownloadFilename,
  } = await import(modUrl("url"));
  const {
    BookmarkRequestSchema,
    DigestSchema,
    SettingsSchema,
    defaults,
    easternDate,
    markdown,
  } = await import(modUrl("digest"));
  const {
    assertAllowedHttpsUrl,
    feeds,
    fetchNews,
    fetchWeather,
    fetchWithAllowlist,
    parseFeed,
    plain,
  } = await import(modUrl("public-sources"));
  const {
    getSettingsFromDb,
    listIssuesFromDb,
    listSavedFromDb,
    saveIssueToDb,
    saveSettingsToDb,
    setSavedInDb,
  } = await import(modUrl("store-core"));
  const { createApiHandler } = await import(modUrl("api-handler"));
  const { buildSecurityHeaders, withSecurityHeaders } = await import(
    modUrl("security-headers")
  );

  let passed = 0;
  const check = (label, fn) => {
    fn();
    passed++;
  };
  const checkAsync = async (label, fn) => {
    await fn();
    passed++;
  };

  // 1. URL & XSS guards
  check("URL protocol & credential validation", () => {
    assert.equal(isSafeHttpsUrl("https://fedoramagazine.org/release"), true);
    assert.equal(isSafeHttpsUrl("http://fedoramagazine.org/release"), false);
    assert.equal(isSafeHttpsUrl("https://user:pass@fedoramagazine.org/"), false);
    assert.equal(isSafeHttpsUrl("javascript:alert(1)"), false);
    assert.equal(isSafeHttpsUrl("data:text/html,<script>alert(1)</script>"), false);
    assert.equal(safeExternalHref("http://example.com/news"), "http://example.com/news");
    assert.equal(safeExternalHref("javascript:alert(1)"), null);
    assert.equal(safeExternalHref("vbscript:msgbox(1)"), null);
    assert.equal(safeExternalHref("data:text/html,hi"), null);
    assert.equal(safeExternalHref("https://a:b@example.com/"), null);
    assert.equal(safeNavigationHref("/?tab=today"), "/?tab=today");
    assert.equal(safeNavigationHref("//evil.example/phish"), null);
    assert.equal(safeNavigationHref("/\\evil.example/phish"), null);
    assert.equal(safeNavigationHref("javascript:alert(1)"), null);
    assert.equal(safeNavigationHref("https://chatgpt.com/scheduled"), "https://chatgpt.com/scheduled");
    assert.equal(
      sanitizeDownloadFilename("../../etc/passwd\n.md"),
      "etc-passwd-.md",
    );
  });

  // 2. Schema & Markdown export safety
  check("Schemas and Markdown export safety", () => {
    assert.equal(SettingsSchema.safeParse({ name: "", gmail: true }).success, false);
    assert.equal(SettingsSchema.safeParse({ name: "Jason\x00" }).success, false);
    assert.equal(DigestSchema.safeParse({ id: "../test" }).success, false);
    assert.equal(
      DigestSchema.safeParse({
        id: "2026-02-31-am",
        date: "2026-02-31",
        title: "Daily",
        intro: "Hi",
        kind: "sample",
        generatedAt: "2026-02-31T12:00:00Z",
        items: [],
        weather: null,
        sources: [],
        prepare: [],
      }).success,
      false,
    );
    assert.equal(BookmarkRequestSchema.safeParse(null).success, false);
    assert.equal(
      BookmarkRequestSchema.safeParse({
        item: {
          id: "item-1",
          category: "linux",
          title: "Release",
          summary: "Summary",
          source: "Fedora",
          url: "https://fedoramagazine.org/1",
        },
        saved: true,
        extra: "nope",
      }).success,
      false,
    );

    assert.equal(
      DigestSchema.safeParse({
        id: "2026-10-26-am",
        date: "2026-10-26",
        title: "Daily\n# Injected Heading",
        intro: "Hello",
        kind: "sample",
        generatedAt: "2026-10-26T12:00:00Z",
        items: [],
        weather: null,
        sources: [],
        prepare: [],
      }).success,
      false,
    );

    const d = DigestSchema.parse({
      id: "2026-10-26-am",
      date: "2026-10-26",
      title: "Daily",
      intro: "Hello",
      kind: "sample",
      generatedAt: "2026-10-26T12:00:00Z",
      items: [
        {
          id: "item-1",
          category: "linux",
          title: "Fedora release",
          summary: "Details here",
          source: "Fedora [Official]",
          url: "https://fedoramagazine.org/release(v1)",
          priority: false,
        },
      ],
      weather: null,
      sources: [],
      prepare: ["Check mail"],
    });
    const md = markdown({ ...d, title: "Daily\n# Injected Heading" });
    assert.ok(md.includes("What to prepare"));
    assert.ok(md.includes("# Daily # Injected Heading"));
    assert.ok(!md.includes("\n# Injected Heading"));
    assert.ok(md.includes("[Fedora \\[Official\\]](https://fedoramagazine.org/release%28v1%29)"));
    assert.match(easternDate(new Date("2026-10-26T12:00:00Z")), /^\d{4}-\d{2}-\d{2}$/);
  });

  // 3. RSS/Atom parsing, HTML sanitization & ReDoS resistance
  check("Feed parsing, HTML entity decoding, and ReDoS defense", () => {
    const now = Date.parse("2026-10-26T12:00:00Z");
    const makeRss = (link, date) =>
      `<rss><channel><item><title>Fedora release</title><link>${link}</link><pubDate>${date}</pubDate><description>&lt;strong&gt;Update&lt;/strong&gt;</description></item></channel></rss>`;

    assert.equal(
      parseFeed(makeRss("https://fedoramagazine.org/release", "Mon, 26 Oct 2026 08:00:00 GMT"), feeds[0], now).length,
      1,
    );
    assert.equal(
      parseFeed(makeRss("javascript:alert(1)", "Mon, 26 Oct 2026 08:00:00 GMT"), feeds[0], now).length,
      0,
    );
    assert.equal(
      parseFeed(makeRss("https://evil.example/a", "Mon, 26 Oct 2026 08:00:00 GMT"), feeds[0], now).length,
      0,
    );
    assert.equal(
      parseFeed(makeRss("https://fedoramagazine.org/old", "Mon, 01 Jun 2026 08:00:00 GMT"), feeds[0], now).length,
      0,
    );
    assert.equal(
      parseFeed(makeRss("https://fedoramagazine.org/future", "Mon, 26 Oct 2027 08:00:00 GMT"), feeds[0], now).length,
      0,
    );

    // Atom fallback
    const atom = `<feed><entry><title>Ubuntu LTS</title><link rel="alternate" href="https://ubuntu.com/blog/lts" /><updated>2026-10-26T08:00:00Z</updated><summary>Release summary</summary></entry></feed>`;
    assert.equal(parseFeed(atom, feeds[1], now).length, 1);

    // Entity & XSS stripping
    assert.equal(plain("<script>alert(1)</script><b>Useful</b>"), "Useful");
    assert.equal(plain("&lt;strong&gt;Update&lt;/strong&gt;"), "Update");
    assert.equal(plain("<scr<script>ipt>alert(1)</script>Clean"), "Clean");
    assert.equal(plain("&amp;lt;script&amp;gt;"), "&lt;script&gt;");
    assert.ok(!plain("&#65596;").includes("<"));
    assert.equal(plain("&#x0;hi"), "hi");

    // XML entity bomb rejection
    assert.throws(
      () => parseFeed('<!DOCTYPE lolz [<!ENTITY lol "lol">]><rss/>', feeds[0], now),
      /Unsupported XML entity/,
    );

    // O(N) non-backtracking on pathological unclosed tags
    const startMs = Date.now();
    const evilXml = "<item ".repeat(30_000) + "unclosed";
    assert.equal(parseFeed(evilXml, feeds[0], now).length, 0);
    assert.ok(Date.now() - startMs < 1000, "parseFeed must complete linearly");
  });

  // 4. SSRF, redirect, size limit, and NaN weather timestamp guards
  await checkAsync("SSRF allowlist, redirect blocking, byte caps, and weather freshness", async () => {
    assert.throws(
      () => assertAllowedHttpsUrl("http://api.weather.gov/points/1,2", new Set(["api.weather.gov"])),
      /HTTPS/,
    );
    assert.throws(
      () => assertAllowedHttpsUrl("https://api.weather.gov:8443/points/1,2", new Set(["api.weather.gov"])),
      /port/,
    );
    assert.throws(
      () => assertAllowedHttpsUrl("https://user@api.weather.gov/points/1,2", new Set(["api.weather.gov"])),
      /Credentials/,
    );

    // Redirect to metadata IP blocked
    await assert.rejects(
      () =>
        fetchWithAllowlist(
          "https://api.weather.gov/points/1,2",
          new Set(["api.weather.gov"]),
          {},
          1024,
          async () =>
            new Response(null, {
              status: 302,
              headers: { location: "http://169.254.169.254/latest/meta-data/" },
            }),
        ),
      /HTTPS|Unexpected/,
    );

    // Redirect to disallowed host blocked
    await assert.rejects(
      () =>
        fetchWithAllowlist(
          "https://fedoramagazine.org/feed/",
          new Set(["fedoramagazine.org"]),
          {},
          1024,
          async () =>
            new Response(null, {
              status: 301,
              headers: { location: "https://evil.example/payload" },
            }),
        ),
      /Unexpected external source host/,
    );

    // Oversized stream rejected
    await assert.rejects(
      () =>
        fetchWithAllowlist(
          "https://api.weather.gov/points/1,2",
          new Set(["api.weather.gov"]),
          {},
          100,
          async () => new Response("x".repeat(500), { status: 200 }),
        ),
      /size limit/,
    );

    // NaN forecast timestamp rejected
    await assert.rejects(
      () =>
        fetchWeather(async (url) => {
          if (String(url).includes("/points/")) {
            return Response.json({
              properties: { forecast: "https://api.weather.gov/gridpoints/MLB/1,1/forecast" },
            });
          }
          if (String(url).includes("/alerts/")) {
            return Response.json({ features: [] });
          }
          return Response.json({
            properties: {
              updateTime: "not-a-date",
              periods: [
                {
                  endTime: new Date(Date.now() + 3_600_000).toISOString(),
                  isDaytime: true,
                  temperature: 78,
                  windSpeed: "8 mph",
                  windDirection: "E",
                  shortForecast: "Sunny",
                },
              ],
            },
          });
        }),
      /Outdated weather forecast/,
    );

    // Partial news failure returns surviving feeds with partial=true
    const nowRfc = new Date().toUTCString();
    const newsRes = await fetchNews(async (url) => {
      if (String(url).includes("fedoramagazine.org")) {
        return new Response(
          `<rss><channel><item><title>Fedora 44</title><link>https://fedoramagazine.org/f44</link><pubDate>${nowRfc}</pubDate><description>Notes</description></item></channel></rss>`,
          { status: 200 },
        );
      }
      return new Response("Unavailable", { status: 503 });
    });
    assert.equal(newsRes.partial, true);
    assert.equal(newsRes.items.length, 1);
  });

  // 5. Store-core SQLite/D1 mock validation & parameterized bindings
  await checkAsync("Store-core schema validation and parameterized SQL", async () => {
    const tables = {
      settings: new Map(),
      issues: new Map(),
      bookmarks: new Map(),
    };
    const mockDb = {
      prepare(query) {
        let params = [];
        const stmt = {
          bind(...values) {
            params = values;
            return stmt;
          },
          async first() {
            if (query.includes("digest_settings")) {
              return tables.settings.get(params[0]) ?? null;
            }
            return null;
          },
          async all() {
            if (query.includes("digest_issues")) {
              return { results: [...tables.issues.values()] };
            }
            if (query.includes("digest_bookmarks")) {
              return { results: [...tables.bookmarks.values()] };
            }
            return { results: [] };
          },
          async run() {
            if (query.includes("INTO digest_settings")) {
              tables.settings.set(params[0], { payload: params[1], updated_at: params[2] });
            } else if (query.includes("INTO digest_issues")) {
              tables.issues.set(params[0], { date: params[1], payload: params[2], updated_at: params[3] });
            } else if (query.includes("INTO digest_bookmarks")) {
              tables.bookmarks.set(params[0], { payload: params[1], created_at: params[2] });
            } else if (query.includes("DELETE FROM digest_bookmarks")) {
              tables.bookmarks.delete(params[0]);
            }
            return { success: true };
          },
        };
        return stmt;
      },
    };

    assert.deepEqual(await getSettingsFromDb(mockDb), defaults);
    await saveSettingsToDb(mockDb, { ...defaults, name: "Jason" });
    assert.equal((await getSettingsFromDb(mockDb)).name, "Jason");

    // Corrupted settings fall back safely
    tables.settings.set("profile", { payload: "{not-json" });
    assert.deepEqual(await getSettingsFromDb(mockDb), defaults);

    // Corrupted bookmark row with javascript: URL is rejected/filtered on read
    tables.bookmarks.set("bad", {
      payload: JSON.stringify({
        id: "bad",
        category: "linux",
        title: "XSS",
        summary: "Bad",
        source: "Evil",
        url: "javascript:alert(1)",
      }),
    });
    const validItem = {
      id: "good-1",
      category: "linux",
      title: "Fedora",
      summary: "Good summary",
      source: "Fedora Magazine",
      url: "https://fedoramagazine.org/good-1",
      priority: false,
    };
    await setSavedInDb(mockDb, validItem, "good-1", true);
    const savedList = await listSavedFromDb(mockDb);
    assert.equal(savedList.length, 1);
    assert.equal(savedList[0].id, "good-1");

    await setSavedInDb(mockDb, validItem, "good-1", false);
    assert.equal((await listSavedFromDb(mockDb)).length, 0);

    await saveIssueToDb(mockDb, {
      id: "2026-10-26-am",
      date: "2026-10-26",
      title: "Morning Digest",
      intro: "Intro",
      generatedAt: "2026-10-26T11:00:00Z",
      kind: "scheduled",
      items: [validItem],
      weather: null,
      sources: [],
      prepare: [],
    });
    assert.equal((await listIssuesFromDb(mockDb)).length, 1);
  });

  // 6. API Handler CSRF, limits, validation, error sanitization & rate limiting
  await checkAsync("API route security, validation, and rate limiting", async () => {
    let settings = { ...defaults };
    const issues = [];
    const saved = [];
    let failNextDb = false;

    const handler = createApiHandler({
      getSettings: async () => {
        if (failNextDb) throw new Error("INTERNAL_DB_SECRET_DSN=postgres://secret");
        return settings;
      },
      saveSettings: async (next) => {
        settings = next;
      },
      listIssues: async () => issues,
      saveIssue: async (d) => {
        issues.unshift(d);
      },
      listSaved: async () => saved,
      setSaved: async (item, _id, isSaved) => {
        if (isSaved) saved.push(item);
      },
      fetchWeather: async () => ({
        temperature: 75,
        high: 82,
        low: 68,
        precipitation: 10,
        wind: "8 mph E",
        condition: "Partly Sunny",
        alerts: [],
        url: "https://forecast.weather.gov/zipcity.php?inputstring=Mims%2CFL",
        checkedAt: "2026-10-26T12:00:00Z",
      }),
      fetchNews: async () => ({ items: [], partial: false }),
      now: () => new Date("2026-10-26T12:00:00Z"),
    });

    // Error sanitization (never leak DB secrets)
    failNextDb = true;
    const dbErrRes = await handler.GET(new Request("https://app.example/api/state"));
    assert.equal(dbErrRes.status, 503);
    const dbErrJson = await dbErrRes.json();
    assert.ok(!JSON.stringify(dbErrJson).includes("INTERNAL_DB_SECRET_DSN"));
    assert.equal(dbErrRes.headers.get("cache-control"), "private, no-store");
    assert.equal(dbErrRes.headers.get("x-content-type-options"), "nosniff");
    failNextDb = false;

    // Cross-origin CSRF checks
    const crossOrigin = await handler.POST(
      new Request("https://app.example/api/settings", {
        method: "POST",
        headers: {
          origin: "https://evil.example",
          "content-type": "application/json",
        },
        body: JSON.stringify(defaults),
      }),
    );
    assert.equal(crossOrigin.status, 403);

    const crossSiteFetch = await handler.POST(
      new Request("https://app.example/api/settings", {
        method: "POST",
        headers: {
          "sec-fetch-site": "cross-site",
          "content-type": "application/json",
        },
        body: JSON.stringify(defaults),
      }),
    );
    assert.equal(crossSiteFetch.status, 403);

    // Loose content-type rejected
    const badMime = await handler.POST(
      new Request("https://app.example/api/settings", {
        method: "POST",
        headers: { "content-type": "text/plain; application/json" },
        body: JSON.stringify(defaults),
      }),
    );
    assert.equal(badMime.status, 415);

    // Multibyte UTF-8 oversized payload rejected (413)
    const oversized = await handler.POST(
      new Request("https://app.example/api/settings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "😀".repeat(20_000) }),
      }),
    );
    assert.equal(oversized.status, 413);

    // Null bookmark body returns 400 cleanly without crashing
    const nullBookmark = await handler.POST(
      new Request("https://app.example/api/bookmarks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "null",
      }),
    );
    assert.equal(nullBookmark.status, 400);

    // Valid server-to-server digest write without Origin
    const digestWrite = await handler.POST(
      new Request("https://app.example/api/digests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "2026-10-26-am",
          date: "2026-10-26",
          title: "Daily Digest",
          intro: "Intro",
          generatedAt: "2026-10-26T11:00:00Z",
          kind: "scheduled",
          items: [],
          weather: null,
          sources: [
            {
              id: "gmail",
              state: "fresh",
              detail: "Checked",
              checkedAt: "2026-10-26T11:00:00Z",
            },
          ],
          prepare: [],
        }),
      }),
    );
    assert.equal(digestWrite.status, 200);

    // Refresh rate limit (10 allowed, 11th returns 429)
    for (let i = 0; i < 10; i++) {
      const res = await handler.POST(
        new Request("https://app.example/api/refresh", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": "203.0.113.10",
          },
          body: "{}",
        }),
      );
      assert.equal(res.status, 200);
    }
    const rateLimited = await handler.POST(
      new Request("https://app.example/api/refresh", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "203.0.113.10",
        },
        body: "{}",
      }),
    );
    assert.equal(rateLimited.status, 429);
    assert.ok(rateLimited.headers.get("retry-after"));
  });

  // 7. Security headers & static DOM safety checks
  check("Security headers and zero dangerouslySetInnerHTML in app/components", () => {
    const apiHeaders = buildSecurityHeaders({ pathname: "/api/state", isHttps: true });
    assert.equal(apiHeaders["X-Frame-Options"], "DENY");
    assert.equal(apiHeaders["X-Content-Type-Options"], "nosniff");
    assert.ok(apiHeaders["Strict-Transport-Security"]);
    assert.equal(apiHeaders["Content-Security-Policy"], "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");

    const httpLocal = buildSecurityHeaders({ pathname: "/", isHttps: false });
    assert.equal(httpLocal["Strict-Transport-Security"], undefined);

    const wrapped = withSecurityHeaders(
      new Response("<html></html>", { headers: { "content-type": "text/html" } }),
      new Request("https://app.example/"),
    );
    assert.equal(wrapped.headers.get("cache-control"), "private, no-store");
    assert.equal(wrapped.headers.get("x-frame-options"), "DENY");
  });

  await checkAsync("No dangerouslySetInnerHTML or innerHTML in chart.tsx / page.tsx", async () => {
    const [chartSrc, pageSrc] = await Promise.all([
      readFile("components/ui/chart.tsx", "utf8"),
      readFile("app/page.tsx", "utf8"),
    ]);
    assert.equal(chartSrc.includes("dangerouslySetInnerHTML"), false);
    assert.equal(chartSrc.includes("innerHTML"), false);
    assert.equal(pageSrc.includes("dangerouslySetInnerHTML"), false);
    assert.equal(pageSrc.includes("innerHTML"), false);
  });

  check("Source export Python CLI validates missing argument", () => {
    const pyCheck = spawnSync("python3", ["-B", "scripts/export-source.py"], {
      encoding: "utf8",
    });
    assert.equal(pyCheck.status, 2);
    assert.ok(pyCheck.stderr.includes("Usage:"));
  });

  console.log(`All ${passed} core security and reliability test suites passed.`);
} finally {
  await rm(tempDir, { recursive: true, force: true });
}
