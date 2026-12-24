"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  CalendarDays,
  Check,
  ChevronDown,
  Clock,
  Cloud,
  CloudSun,
  Code2,
  Droplets,
  ExternalLink,
  FileText,
  History,
  Inbox,
  Leaf,
  Mail,
  Menu,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Sunrise,
  Wind,
  X,
} from "lucide-react";
import {
  defaults,
  Digest,
  DigestItem,
  easternDate,
  markdown,
  Settings,
} from "@/lib/digest";
import { safeExternalHref, sanitizeDownloadFilename } from "@/lib/url";

type Tab = "today" | "history" | "saved" | "sources" | "schedule";
type State = { settings: Settings; issues: Digest[]; saved: DigestItem[] };

const DEFAULT_WEATHER_URL =
  "https://forecast.weather.gov/zipcity.php?inputstring=Mims%2CFL";
const CHATGPT_SCHEDULED_URL = "https://chatgpt.com/scheduled";
const ALLOWED_LINK_PROTOCOLS = new Set(["https:", "http:"]);

const nav = [
  { id: "today", label: "Today’s digest", icon: Sunrise },
  { id: "history", label: "Digest history", icon: History },
  { id: "saved", label: "Saved for later", icon: Bookmark },
  { id: "sources", label: "My sources", icon: SlidersHorizontal },
  { id: "schedule", label: "Schedule & delivery", icon: Clock },
] as const;

const names = {
  inbox: "Inbox & job search",
  weather: "Local weather",
  linux: "Linux & open source",
  cloud: "Cloud computing",
};

const formatEasternTime = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const formatDigestDay = (dateStr: string) =>
  new Date(`${dateStr}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

async function request(path: string, data?: unknown) {
  const response = await fetch(`/api/${path}`, {
    method: data === undefined ? "GET" : "POST",
    headers:
      data === undefined ? {} : { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
    cache: "no-store",
  });
  const payload = (await response.json()) as { error?: string } & State & {
    digest: Digest;
  };
  if (!response.ok) {
    throw new Error(payload.error || "Could not complete the request.");
  }
  return payload;
}

function downloadText(text: string, filename: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = sanitizeDownloadFilename(filename, "My-Daily-Digest.txt");
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Article({
  item,
  savedIds,
  bookmark,
}: {
  item: DigestItem;
  savedIds: Set<string>;
  bookmark: (item: DigestItem) => void;
}) {
  const Icon =
    item.category === "inbox"
      ? Mail
      : item.category === "cloud"
        ? Cloud
        : item.category === "weather"
          ? CloudSun
          : Code2;
  const safeHref = safeExternalHref(item.url, ALLOWED_LINK_PROTOCOLS);
  const isSaved = savedIds.has(item.id);

  return (
    <article className="article">
      <div className={`article-icon ${item.category}`} aria-hidden="true">
        <Icon size={20} />
      </div>
      <div className="article-main">
        <div className="article-meta">
          <span>{names[item.category]}</span>
          {item.priority && <span className="priority-dot">Priority</span>}
        </div>
        {safeHref ? (
          <a
            className="article-title"
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
          >
            {item.title}
            <ArrowUpRight size={17} aria-hidden="true" />
          </a>
        ) : (
          <span className="article-title">{item.title}</span>
        )}
        <p>{item.summary}</p>
        {item.action && (
          <div className="next-step">
            <ArrowRight size={14} aria-hidden="true" />
            <span>{item.action}</span>
          </div>
        )}
        <div className="article-source">
          {safeHref ? (
            <a href={safeHref} target="_blank" rel="noopener noreferrer">
              {item.source}
              <ExternalLink size={10} aria-hidden="true" />
            </a>
          ) : (
            <span>{item.source}</span>
          )}
          {item.publishedAt && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                {/^\d{4}-\d{2}-\d{2}T/.test(item.publishedAt)
                  ? new Date(item.publishedAt).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      timeZone: "America/New_York",
                    })
                  : item.publishedAt}
              </span>
            </>
          )}
        </div>
      </div>
      <button
        type="button"
        className={`icon-btn save-button ${isSaved ? "is-saved" : ""}`}
        onClick={() => bookmark(item)}
        aria-pressed={isSaved}
        aria-label={`${isSaved ? "Unsave " : "Save "}${item.title}`}
      >
        <Bookmark
          size={18}
          fill={isSaved ? "currentColor" : "none"}
          aria-hidden="true"
        />
      </button>
    </article>
  );
}

function Empty({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="empty">
      <Sunrise size={34} aria-hidden="true" />
      <h3>{title}</h3>
      <p>{description}</p>
    </div>
  );
}

export default function Home() {
  const [state, setState] = useState<State>({
    settings: defaults,
    issues: [],
    saved: [],
  });
  const [tab, setTab] = useState<Tab>("today");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [selected, setSelected] = useState("");
  const [filter, setFilter] = useState<"all" | "inbox" | "tech">("all");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Settings>(defaults);
  const [menu, setMenu] = useState(false);
  const [mobile, setMobile] = useState(false);
  const exportWrapRef = useRef<HTMLDivElement | null>(null);

  const digest = state.issues.find((d) => d.id === selected) ?? state.issues[0];
  const savedIds = new Set(state.saved.map((i) => i.id));
  const items =
    digest?.items.filter(
      (i) =>
        filter === "all" ||
        (filter === "inbox"
          ? i.category === "inbox"
          : i.category === "linux" || i.category === "cloud"),
    ) ?? [];
  const wordCount = digest
    ? [digest.intro, ...digest.items.map((i) => i.summary)]
        .join(" ")
        .split(/\s+/).length
    : 0;
  const readMinutes = Math.max(1, Math.ceil(wordCount / 200));

  async function load() {
    setError("");
    try {
      const payload = await request("state");
      setState(payload);
      setDraft(payload.settings);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load digest.",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    request("state")
      .then((payload) => {
        if (active) {
          setState(payload);
          setDraft(payload.settings);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Could not load digest.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 4300);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!menu && !mobile) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenu(false);
        setMobile(false);
      }
    }
    function onMouseDown(event: MouseEvent) {
      if (
        menu &&
        exportWrapRef.current &&
        !exportWrapRef.current.contains(event.target as Node)
      ) {
        setMenu(false);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, [menu, mobile]);

  async function refresh() {
    setBusy(true);
    setError("");
    try {
      const payload = await request("refresh", {});
      await load();
      setSelected(payload.digest.id);
      setToast("Web sources refreshed. Gmail keeps its last checked time.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not refresh web sources.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function bookmark(item: DigestItem) {
    const saved = !savedIds.has(item.id);
    try {
      await request("bookmarks", { item, saved });
      setState((prev) => ({
        ...prev,
        saved: saved
          ? [item, ...prev.saved]
          : prev.saved.filter((i) => i.id !== item.id),
      }));
      setToast(saved ? "Saved for later." : "Removed from saved items.");
    } catch (err) {
      setToast(
        err instanceof Error ? err.message : "Could not update bookmark.",
      );
    }
  }

  async function savePreferences() {
    setBusy(true);
    try {
      const payload = await request("settings", draft);
      setState((prev) => ({ ...prev, settings: payload.settings }));
      setToast("Preferences saved for your next digest.");
    } catch (err) {
      setToast(
        err instanceof Error ? err.message : "Could not save preferences.",
      );
    } finally {
      setBusy(false);
    }
  }

  function exportDigest(format: "md" | "json" | "print") {
    if (!digest) return;
    setMenu(false);
    if (format === "print") {
      window.print();
      return;
    }
    downloadText(
      format === "json" ? JSON.stringify(digest, null, 2) : markdown(digest),
      `My-Daily-Digest-${digest.date}.${format === "json" ? "json" : "md"}`,
      format === "json" ? "application/json" : "text/markdown",
    );
  }

  function switchTab(nextTab: Tab) {
    setTab(nextTab);
    setMobile(false);
    setMenu(false);
    setQuery("");
    if (nextTab === "today") setSelected("");
  }

  const dateLabel = digest?.date ?? easternDate();
  const history = state.issues.filter((d) =>
    `${formatDigestDay(d.date)} ${d.items.map((i) => i.title).join(" ")}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const weatherUrl =
    safeExternalHref(digest?.weather?.url, ALLOWED_LINK_PROTOCOLS) ??
    DEFAULT_WEATHER_URL;
  const avatarInitial =
    state.settings.name.trim().slice(0, 1).toUpperCase() || "D";

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      {mobile && (
        <button
          type="button"
          className="nav-scrim"
          aria-label="Close navigation"
          onClick={() => setMobile(false)}
        />
      )}
      <aside
        className={`sidebar ${mobile ? "open" : ""}`}
        aria-label="Workspace navigation"
      >
        <Link className="brand" href="/" aria-label="Daily Digest home">
          <div className="brand-symbol" aria-hidden="true">
            <Sunrise size={27} />
          </div>
          <span>
            daily<span className="brand-light">digest</span>
            <small>A LITTLE CLARITY, EVERY DAY</small>
          </span>
        </Link>
        <div className="workspace-label">YOUR MORNING SPACE</div>
        <nav aria-label="Primary">
          {nav.map((n) => (
            <button
              key={n.id}
              type="button"
              className={tab === n.id ? "active" : ""}
              aria-current={tab === n.id ? "page" : undefined}
              onClick={() => switchTab(n.id)}
            >
              <n.icon size={19} aria-hidden="true" />
              <span>{n.label}</span>
              {n.id === "saved" && state.saved.length > 0 && (
                <small>{state.saved.length}</small>
              )}
              {n.id === "today" && <i aria-hidden="true" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-note">
          <span className="tiny-sun" aria-hidden="true">
            <Sun size={22} />
          </span>
          <h4>A calmer start.</h4>
          <p>
            Less scrolling.
            <br />
            More of what matters.
          </p>
          <a
            href={CHATGPT_SCHEDULED_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open in ChatGPT
            <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        </div>
        <a className="source-download" href="/Daily-Digest-Source.zip" download>
          <ArrowDownToLine size={16} aria-hidden="true" />
          Download app source
        </a>
        <div className="profile">
          <div className="avatar" aria-hidden="true">
            {avatarInitial}E
          </div>
          <div>
            <strong>{state.settings.name}’s space</strong>
            <span>
              <span className="green-dot" aria-hidden="true" />
              Private workspace
            </span>
          </div>
          <ShieldCheck size={17} aria-hidden="true" />
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <button
            type="button"
            className="icon-btn mobile-trigger"
            aria-label="Open navigation"
            aria-expanded={mobile}
            onClick={() => setMobile(true)}
          >
            <Menu size={21} aria-hidden="true" />
          </button>
          <div className="breadcrumbs">
            My workspace <span aria-hidden="true">/</span>{" "}
            <strong>{nav.find((n) => n.id === tab)?.label}</strong>
          </div>
          <span className="timezone">
            <span className="green-dot" aria-hidden="true" />
            Eastern time
            <ChevronDown size={12} aria-hidden="true" />
          </span>
        </header>
        <main id="main-content" tabIndex={-1}>
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                <span className="small-line" aria-hidden="true" />
                {tab === "today"
                  ? formatDigestDay(dateLabel)
                  : "YOUR PERSONAL MORNING BRIEF"}
              </div>
              <h1>
                {tab === "today" ? (
                  <>
                    Your morning, <br className="hero-break" />
                    <em>made simple.</em>
                  </>
                ) : tab === "history" ? (
                  "A little perspective."
                ) : tab === "saved" ? (
                  "Worth coming back to."
                ) : tab === "sources" ? (
                  "Make it your morning."
                ) : (
                  "Right on time."
                )}
              </h1>
              <p>
                {tab === "today"
                  ? `Good morning, ${state.settings.name}. Here’s what’s worth your attention.`
                  : tab === "history"
                    ? "Every issue, organized and ready when you need it."
                    : tab === "saved"
                      ? "Your collection of useful updates, ideas, and opportunities."
                      : tab === "sources"
                        ? "Choose the updates you actually want to wake up to."
                        : "Your daily briefing, on a schedule that works for you."}
              </p>
            </div>
            {tab === "today" && (
              <div className="heading-actions">
                <div className="export-wrap" ref={exportWrapRef}>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={!digest}
                    onClick={() => setMenu((prev) => !prev)}
                    aria-haspopup="menu"
                    aria-expanded={menu}
                  >
                    <ArrowDownToLine size={16} aria-hidden="true" />
                    Export digest
                    <ChevronDown size={14} aria-hidden="true" />
                  </button>
                  {menu && (
                    <div className="export-menu" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => exportDigest("md")}
                      >
                        <FileText size={15} aria-hidden="true" />
                        Download Markdown
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => exportDigest("json")}
                      >
                        <Code2 size={15} aria-hidden="true" />
                        Download JSON
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => exportDigest("print")}
                      >
                        <ArrowDownToLine size={15} aria-hidden="true" />
                        Print / save as PDF
                      </button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="button primary"
                  onClick={refresh}
                  disabled={busy}
                >
                  <RefreshCw
                    size={16}
                    className={busy ? "spin" : ""}
                    aria-hidden="true"
                  />
                  {busy ? "Refreshing…" : "Refresh web"}
                </button>
              </div>
            )}
          </div>
          {error && (
            <div className="error-banner" role="alert">
              <AlertTriangle size={18} aria-hidden="true" />
              <span>{error}</span>
              <button type="button" onClick={load}>
                Retry
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label="Dismiss error"
                onClick={() => setError("")}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
          )}
          {loading ? (
            <div className="loading-grid" aria-busy="true" aria-label="Loading digest">
              <div className="skeleton" />
              <div className="skeleton" />
            </div>
          ) : (
            <>
              {tab === "today" && (
                <>
                  <div className="summary-strip">
                    <span>
                      <Leaf size={15} aria-hidden="true" />
                      {digest
                        ? `${readMinutes} min read`
                        : "Your next issue is on its way"}
                    </span>
                    <span className="strip-divider" aria-hidden="true" />
                    <span>{digest?.items.length ?? 0} curated updates</span>
                    <span className="strip-divider" aria-hidden="true" />
                    <span>
                      {
                        [
                          state.settings.gmail,
                          state.settings.weather,
                          state.settings.news,
                        ].filter(Boolean).length
                      }{" "}
                      selected sources
                    </span>
                    <span className="strip-last">
                      {digest
                        ? `${digest.kind === "sample" ? "Sample issue · " : "Updated "}${formatEasternTime(digest.generatedAt)}`
                        : "Daily at 7:00 a.m. ET"}
                      <ShieldCheck size={14} aria-hidden="true" />
                    </span>
                  </div>
                  <div className="digest-grid">
                    <div className="digest-main">
                      <section className="focus-card">
                        <div className="focus-top">
                          <span>
                            <span className="green-dot" aria-hidden="true" />
                            FIRST THINGS FIRST
                          </span>
                          <span className="pill subtle">Your focus today</span>
                        </div>
                        <h2>
                          {digest?.items.find((i) => i.priority)?.title ??
                            (digest?.weather?.alerts.length
                              ? "A heads-up before heading out."
                              : "A clearer view of your day.")}
                        </h2>
                        <p>
                          {digest?.items.find((i) => i.priority)?.action ??
                            digest?.weather?.alerts[0] ??
                            digest?.intro ??
                            "Your connected sources come together here. Refresh public sources now, or your scheduled ChatGPT task will bring in your next complete briefing."}
                        </p>
                        <div className="focus-foot">
                          <span>
                            <Check size={14} aria-hidden="true" />
                            The useful things, up front.
                          </span>
                          <button
                            type="button"
                            onClick={() => switchTab("sources")}
                          >
                            Personalize your digest
                            <ArrowRight size={14} aria-hidden="true" />
                          </button>
                        </div>
                        <div className="focus-art" aria-hidden="true">
                          <div />
                          <div />
                          <div />
                        </div>
                      </section>
                      <section className="panel briefing">
                        <div className="panel-heading">
                          <h2>
                            Your briefing
                            <span className="count">
                              {digest?.items.length ?? 0}
                            </span>
                          </h2>
                          <span className="quiet">Made for your day</span>
                        </div>
                        <div
                          className="filters"
                          role="group"
                          aria-label="Filter digest"
                        >
                          <button
                            type="button"
                            className={filter === "all" ? "selected" : ""}
                            aria-pressed={filter === "all"}
                            onClick={() => setFilter("all")}
                          >
                            All updates
                          </button>
                          <button
                            type="button"
                            className={filter === "inbox" ? "selected" : ""}
                            aria-pressed={filter === "inbox"}
                            onClick={() => setFilter("inbox")}
                          >
                            Inbox
                          </button>
                          <button
                            type="button"
                            className={filter === "tech" ? "selected" : ""}
                            aria-pressed={filter === "tech"}
                            onClick={() => setFilter("tech")}
                          >
                            Linux & cloud
                          </button>
                        </div>
                        {items.length ? (
                          items.map((i) => (
                            <Article
                              key={i.id}
                              item={i}
                              savedIds={savedIds}
                              bookmark={bookmark}
                            />
                          ))
                        ) : (
                          <Empty
                            title={
                              digest
                                ? "All caught up here."
                                : "Your briefing starts here."
                            }
                            description={
                              digest
                                ? "No updates in this category. Check another filter or refresh your sources."
                                : "Your full briefing arrives through ChatGPT. Refresh web sources to get started now."
                            }
                          />
                        )}
                      </section>
                      {(digest?.prepare.length ?? 0) > 0 && digest && (
                        <section className="panel prepare">
                          <div className="panel-heading">
                            <h2>
                              <Check size={18} aria-hidden="true" />
                              A little prep goes a long way
                            </h2>
                          </div>
                          {digest.prepare.map((p, i) => (
                            <div className="prepare-row" key={i}>
                              <span>{String(i + 1).padStart(2, "0")}</span>
                              <p>{p}</p>
                            </div>
                          ))}
                        </section>
                      )}
                    </div>
                    <aside className="right-rail" aria-label="Digest context">
                      <section className="weather-card">
                        <div className="weather-heading">
                          <span>
                            <CloudSun size={16} aria-hidden="true" />
                            THE DAY OUTSIDE
                          </span>
                          <a
                            href={weatherUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="Open Mims weather"
                          >
                            <ArrowUpRight size={17} aria-hidden="true" />
                          </a>
                        </div>
                        <div className="weather-place">Mims, Florida</div>
                        <div className="weather-visual">
                          <div>
                            <strong>
                              {digest?.weather?.temperature ?? "—"}
                              <sup>°</sup>
                            </strong>
                            <p>
                              {digest?.weather?.condition ??
                                "Ready when you are"}
                            </p>
                          </div>
                          <div className="sun-art" aria-hidden="true">
                            <Sun size={75} strokeWidth={1.2} />
                            <Cloud size={52} strokeWidth={1.2} />
                          </div>
                        </div>
                        <div className="high-low">
                          H: {digest?.weather?.high ?? "—"}°{" "}
                          <span>L: {digest?.weather?.low ?? "—"}°</span>
                        </div>
                        <div className="weather-stats">
                          <span>
                            <Droplets size={15} aria-hidden="true" />
                            {digest?.weather?.precipitation != null
                              ? `${digest.weather.precipitation}%`
                              : "—"}{" "}
                            rain
                          </span>
                          <span>
                            <Wind size={15} aria-hidden="true" />
                            {digest?.weather?.wind || "—"}
                          </span>
                        </div>
                        {digest?.weather?.alerts.map((a, i) => (
                          <div className="weather-alert" key={i}>
                            <AlertTriangle size={14} aria-hidden="true" />
                            <span>{a}</span>
                          </div>
                        ))}
                        <small>
                          {digest?.weather
                            ? `Checked ${formatEasternTime(digest.weather.checkedAt)}`
                            : "National Weather Service"}
                        </small>
                      </section>
                      <section className="panel delivery-card">
                        <div className="mini-label">
                          <Clock size={16} aria-hidden="true" />
                          YOUR MORNING ROUTINE
                        </div>
                        <div className="delivery-time">
                          7:00<span>a.m.</span>
                        </div>
                        <p>Every day · Eastern time</p>
                        <div className="delivery-method">
                          <span className="method-icon" aria-hidden="true">
                            <Inbox size={17} />
                          </span>
                          <div>
                            <strong>Ready in ChatGPT</strong>
                            <small>
                              Email notification setting unverified
                            </small>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => switchTab("schedule")}
                        >
                          Schedule & delivery
                          <ArrowRight size={15} aria-hidden="true" />
                        </button>
                      </section>
                      <section className="source-summary">
                        <div className="mini-label">
                          IN THIS DIGEST
                          <button
                            type="button"
                            onClick={() => switchTab("sources")}
                            aria-label="Manage sources"
                          >
                            <Settings2 size={15} aria-hidden="true" />
                          </button>
                        </div>
                        {(["gmail", "weather", "news"] as const).map(
                          (id, i) => {
                            const s = digest?.sources.find((v) => v.id === id);
                            const enabled = state.settings[id];
                            return (
                              <div className="source-line" key={id}>
                                <span
                                  className={`provider-icon provider-${id}`}
                                  aria-hidden="true"
                                >
                                  {i === 0 ? (
                                    <Mail size={15} />
                                  ) : i === 1 ? (
                                    <Sun size={15} />
                                  ) : (
                                    <Code2 size={15} />
                                  )}
                                </span>
                                <span>
                                  {
                                    [
                                      "Gmail priorities",
                                      "Mims weather",
                                      "Linux & cloud",
                                    ][i]
                                  }
                                </span>
                                <small
                                  className={s?.state === "fresh" ? "fresh" : ""}
                                >
                                  {!enabled
                                    ? "Off"
                                    : s?.state === "fresh"
                                      ? "Checked"
                                      : s?.state === "stale"
                                        ? "Earlier"
                                        : s?.state === "unavailable"
                                          ? "Unavailable"
                                          : s?.state === "empty"
                                            ? "Quiet"
                                            : "Selected"}
                                </small>
                              </div>
                            );
                          },
                        )}
                        <p>Calendar is not included.</p>
                        {digest && (
                          <details className="source-notes">
                            <summary>Source details</summary>
                            {digest.sources.map((source) => (
                              <p key={source.id}>
                                <strong>
                                  {source.id === "gmail"
                                    ? "Gmail"
                                    : source.id === "news"
                                      ? "Linux & cloud"
                                      : "Weather"}
                                </strong>{" "}
                                · {source.detail}
                                {source.checkedAt && (
                                  <span>
                                    {" "}
                                    Checked{" "}
                                    {formatEasternTime(source.checkedAt)} ET.
                                  </span>
                                )}
                              </p>
                            ))}
                          </details>
                        )}
                      </section>
                    </aside>
                  </div>
                </>
              )}
              {tab === "history" && (
                <section className="panel collection">
                  <div className="collection-toolbar">
                    <h2>
                      {state.issues.length} saved{" "}
                      {state.issues.length === 1 ? "issue" : "issues"}
                    </h2>
                    <label className="search-field">
                      <span className="sr-only">Search your digests</span>
                      <Search size={16} aria-hidden="true" />
                      <input
                        type="search"
                        placeholder="Search your digests"
                        aria-label="Search your digests"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                    </label>
                  </div>
                  {history.length ? (
                    history.map((d) => (
                      <button
                        type="button"
                        className="history-row"
                        key={d.id}
                        onClick={() => {
                          setSelected(d.id);
                          setTab("today");
                          setFilter("all");
                        }}
                      >
                        <div className="calendar-tile" aria-hidden="true">
                          <small>
                            {new Date(`${d.date}T12:00:00`).toLocaleDateString(
                              "en-US",
                              { month: "short" },
                            )}
                          </small>
                          <strong>{d.date.slice(-2)}</strong>
                        </div>
                        <div>
                          <h3>{formatDigestDay(d.date)}</h3>
                          <p>
                            {d.items.length} updates ·{" "}
                            {d.kind === "sample"
                              ? "Setup sample"
                              : d.kind === "scheduled"
                                ? "Morning digest"
                                : "Web refresh"}
                          </p>
                          <span>{d.items[0]?.title ?? d.intro}</span>
                        </div>
                        <ArrowRight size={20} aria-hidden="true" />
                      </button>
                    ))
                  ) : (
                    <Empty
                      title="A fresh start."
                      description={
                        query
                          ? "No issues match your search."
                          : "Your daily issues will collect here after each morning update."
                      }
                    />
                  )}
                </section>
              )}
              {tab === "saved" && (
                <section className="panel collection">
                  <div className="panel-heading">
                    <h2>
                      Your reading list
                      <span className="count">{state.saved.length}</span>
                    </h2>
                    <span className="quiet">Saved across sessions</span>
                  </div>
                  {state.saved.length ? (
                    state.saved.map((i) => (
                      <Article
                        item={i}
                        key={i.id}
                        savedIds={savedIds}
                        bookmark={bookmark}
                      />
                    ))
                  ) : (
                    <Empty
                      title="Keep the good stuff."
                      description="Tap the bookmark beside any update to save it here for later."
                    />
                  )}
                </section>
              )}
              {tab === "sources" && (
                <div className="settings-layout">
                  <div>
                    <section className="panel settings-panel">
                      <div className="panel-heading">
                        <h2>Your source mix</h2>
                        <span className="pill">Read-only</span>
                      </div>
                      <p className="section-description">
                        A small set of useful sources. No noise, no account
                        changes.
                      </p>
                      {(
                        [
                          {
                            id: "gmail",
                            title: "Gmail priorities",
                            description:
                              "Recruiter replies, interview requests, deadlines, and relevant job leads.",
                            icon: Mail,
                            badge: "Through ChatGPT",
                          },
                          {
                            id: "weather",
                            title: "Mims weather",
                            description:
                              "Local forecasts and active weather advisories from the National Weather Service.",
                            icon: Sun,
                            badge: "Public web",
                          },
                          {
                            id: "news",
                            title: "Linux & cloud",
                            description:
                              "Official releases and infrastructure updates, with links to the original source.",
                            icon: Cloud,
                            badge: "Public web",
                          },
                        ] as const
                      ).map((s) => (
                        <div className="source-setting" key={s.id}>
                          <span
                            className={`source-big provider-${s.id}`}
                            aria-hidden="true"
                          >
                            <s.icon size={22} />
                          </span>
                          <div>
                            <h3>
                              {s.title}
                              <span>{s.badge}</span>
                            </h3>
                            <p>{s.description}</p>
                          </div>
                          <label className="switch">
                            <input
                              type="checkbox"
                              checked={draft[s.id]}
                              onChange={(e) =>
                                setDraft({
                                  ...draft,
                                  [s.id]: e.target.checked,
                                })
                              }
                              aria-label={`Include ${s.title}`}
                            />
                            <span />
                          </label>
                        </div>
                      ))}
                    </section>
                    <section className="panel settings-panel">
                      <div className="panel-heading">
                        <h2>The finishing touches</h2>
                      </div>
                      <div className="form-grid">
                        <label>
                          Your first name
                          <input
                            value={draft.name}
                            maxLength={50}
                            onChange={(e) =>
                              setDraft({ ...draft, name: e.target.value })
                            }
                          />
                        </label>
                        <label>
                          Reading time
                          <select
                            value={draft.readingMinutes}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                readingMinutes: Number(e.target.value) as 2 | 3,
                              })
                            }
                          >
                            <option value={2}>About 2 minutes</option>
                            <option value={3}>Under 3 minutes</option>
                          </select>
                        </label>
                      </div>
                      <label className="form-label">
                        Topics for your morning ChatGPT digest
                        <textarea
                          value={draft.topics}
                          maxLength={250}
                          onChange={(e) =>
                            setDraft({ ...draft, topics: e.target.value })
                          }
                        />
                        <small>
                          The in-app web refresh uses Fedora, Ubuntu, and AWS
                          feeds. Your scheduled digest also follows these topics.
                        </small>
                      </label>
                      <div className="settings-actions">
                        <span>Applies to future digests</span>
                        <button
                          type="button"
                          className="button primary"
                          disabled={busy || !draft.name.trim()}
                          onClick={savePreferences}
                        >
                          <Check size={16} aria-hidden="true" />
                          {busy ? "Saving…" : "Save preferences"}
                        </button>
                      </div>
                    </section>
                  </div>
                  <aside aria-label="Source controls information">
                    <div className="help-card">
                      <ShieldCheck size={26} aria-hidden="true" />
                      <h3>
                        Your sources.
                        <br />
                        Your control.
                      </h3>
                      <p>
                        Your Gmail remains read-only. Digests never send
                        messages, apply to jobs, archive mail, or make
                        purchases.
                      </p>
                      <hr />
                      <h4>How Gmail works</h4>
                      <p>
                        Your existing ChatGPT task reads Gmail and saves the
                        completed issue into this private app. This app does not
                        store your Gmail credentials.
                      </p>
                      <h4>Want to add a calendar?</h4>
                      <p>
                        Connect it in ChatGPT first, then ask to add it to your
                        digest.
                      </p>
                    </div>
                  </aside>
                </div>
              )}
              {tab === "schedule" && (
                <div className="settings-layout">
                  <div>
                    <section className="panel schedule-panel">
                      <div className="panel-heading">
                        <h2>Your daily delivery</h2>
                        <span className="pill">Configured in ChatGPT</span>
                      </div>
                      <div className="large-clock">
                        <Sunrise size={46} aria-hidden="true" />
                        <strong>
                          7:00 <span>a.m.</span>
                        </strong>
                        <p>A little clarity, every morning.</p>
                      </div>
                      <div className="schedule-facts">
                        <div>
                          <CalendarDays size={18} aria-hidden="true" />
                          <span>
                            Frequency<strong>Every day</strong>
                          </span>
                        </div>
                        <div>
                          <Clock size={18} aria-hidden="true" />
                          <span>
                            Time zone<strong>America/New_York</strong>
                          </span>
                        </div>
                        <div>
                          <Sun size={18} aria-hidden="true" />
                          <span>
                            First scheduled morning
                            <strong>October 27, 2026</strong>
                          </span>
                        </div>
                      </div>
                      <a
                        className="button primary"
                        href={CHATGPT_SCHEDULED_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Manage schedule in ChatGPT
                        <ArrowUpRight size={16} aria-hidden="true" />
                      </a>
                      <p className="fine-print">
                        Timing and pause controls live in ChatGPT. This app
                        shows the configured 7:00 a.m. schedule; it does not
                        independently verify later schedule changes.
                      </p>
                    </section>
                    <section className="panel settings-panel">
                      <div className="panel-heading">
                        <h2>Where your digest lands</h2>
                      </div>
                      <div className="delivery-option">
                        <Inbox size={22} aria-hidden="true" />
                        <div>
                          <h3>Here and in ChatGPT</h3>
                          <p>
                            Completed morning issues are saved to this app and
                            returned in Scheduled.
                          </p>
                        </div>
                        <span className="pill">Configured</span>
                      </div>
                      <div className="delivery-option">
                        <Mail size={22} aria-hidden="true" />
                        <div>
                          <h3>Email notifications</h3>
                          <p>
                            Open the task’s notification settings in ChatGPT and
                            turn on Email if available. Delivery has not been
                            verified.
                          </p>
                        </div>
                        <a
                          href={CHATGPT_SCHEDULED_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="Check email notifications"
                        >
                          <ArrowUpRight size={20} aria-hidden="true" />
                        </a>
                      </div>
                    </section>
                  </div>
                  <aside aria-label="Schedule notes">
                    <div className="help-card">
                      <Leaf size={28} aria-hidden="true" />
                      <h3>
                        A habit that
                        <br />
                        runs itself.
                      </h3>
                      <p>
                        Your existing morning task gathers fresh updates while
                        the app is closed. It checks your saved source
                        preferences before creating each issue.
                      </p>
                      <hr />
                      <h4>Only what matters</h4>
                      <p>
                        Urgent messages first. Clear links. No invented updates
                        when a source is unavailable.
                      </p>
                      <h4>Keep a copy</h4>
                      <p>
                        Export any issue as Markdown or JSON, or print it to PDF
                        from the digest screen.
                      </p>
                    </div>
                  </aside>
                </div>
              )}
            </>
          )}
          <footer>
            <span>
              <Sunrise size={14} aria-hidden="true" />A little clarity, every
              day.
            </span>
            <span>
              Made for {state.settings.name}{" "}
              <span aria-hidden="true">·</span> Private by design
            </span>
          </footer>
        </main>
      </div>
      {toast && (
        <div className="toast" role="status" aria-live="polite">
          <Check size={17} aria-hidden="true" />
          {toast}
          <button
            type="button"
            className="icon-btn"
            onClick={() => setToast("")}
            aria-label="Dismiss notification"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
