const DEFAULT_ALLOWED_PROTOCOLS = new Set(["https:", "http:"]);
const HTTPS_ONLY_PROTOCOLS = new Set(["https:"]);

/** Return true if value contains ASCII control characters (optionally allowing tab/newline/CR). */
export function hasControlChars(
  value: string,
  allowLineWhitespace = false,
): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 0x7f) return true;
    if (code < 0x20) {
      if (allowLineWhitespace && (code === 0x09 || code === 0x0a || code === 0x0d)) {
        continue;
      }
      return true;
    }
  }
  return false;
}

/** Replace ASCII control characters (0x00-0x1F, 0x7F) with a space or empty string. */
export function stripControlChars(value: string, replacement = ""): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      out += replacement;
    } else {
      out += value[i];
    }
  }
  return out;
}

/** Return true if value is a well-formed HTTPS URL without control characters or credentials. */
export function isSafeHttpsUrl(value: string): boolean {
  return safeExternalHref(value, HTTPS_ONLY_PROTOCOLS) !== null;
}

/** Validate an external URL against allowed protocols and strip embedded credentials. */
export function safeExternalHref(
  value: string | null | undefined,
  allowedProtocols: ReadonlySet<string> = DEFAULT_ALLOWED_PROTOCOLS,
): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2000 || hasControlChars(trimmed)) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (!allowedProtocols.has(parsed.protocol)) {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  return parsed.href;
}

/** Validate a navigation href allowing same-origin relative paths or HTTPS URLs. */
export function safeNavigationHref(
  value: string | null | undefined,
): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2000 || hasControlChars(trimmed)) {
    return null;
  }
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
      return null;
    }
    try {
      const resolved = new URL(trimmed, "https://app.local");
      if (resolved.origin !== "https://app.local") return null;
      return `${resolved.pathname}${resolved.search}${resolved.hash}`;
    } catch {
      return null;
    }
  }
  return safeExternalHref(trimmed, HTTPS_ONLY_PROTOCOLS);
}

/** Restrict download filenames to safe ASCII characters without path separators. */
export function sanitizeDownloadFilename(
  name: string,
  fallback = "download.txt",
): string {
  const cleaned = name
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 120);
  return cleaned || fallback;
}
