export function buildSecurityHeaders({
  pathname,
  isHttps,
  isDev = false,
}: {
  pathname: string;
  isHttps: boolean;
  isDev?: boolean;
}): Record<string, string> {
  const isApi = pathname.startsWith("/api/");
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy":
      "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Opener-Policy": "same-origin",
  };

  if (isHttps) {
    headers["Strict-Transport-Security"] =
      "max-age=31536000; includeSubDomains";
  }

  if (isApi) {
    headers["Cache-Control"] = "private, no-store";
    headers["Content-Security-Policy"] =
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
  } else {
    const scriptSrc = isDev
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
      : "script-src 'self' 'unsafe-inline'";
    const connectSrc = isDev
      ? "connect-src 'self' ws: wss:"
      : "connect-src 'self'";
    headers["Content-Security-Policy"] = [
      "default-src 'self'",
      scriptSrc,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      connectSrc,
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; ");
  }

  return headers;
}

export function withSecurityHeaders(
  response: Response,
  request: Request,
  isDev = false,
): Response {
  let pathname = "/";
  let isHttps = false;
  try {
    const parsed = new URL(request.url);
    pathname = parsed.pathname;
    isHttps = parsed.protocol === "https:";
  } catch {
    pathname = "/";
  }

  const securityHeaders = buildSecurityHeaders({ pathname, isHttps, isDev });
  const headers = new Headers(response.headers);

  for (const [key, value] of Object.entries(securityHeaders)) {
    if (!headers.has(key)) {
      headers.set(key, value);
    }
  }

  const contentType = headers.get("content-type") ?? "";
  if (
    (pathname.startsWith("/api/") || contentType.includes("text/html")) &&
    !headers.has("Cache-Control")
  ) {
    headers.set("Cache-Control", "private, no-store");
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
