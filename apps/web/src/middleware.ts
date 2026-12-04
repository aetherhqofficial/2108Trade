import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  checkRateLimit,
  getRateLimitConfig,
  getClientIP,
} from "@/lib/rate-limit";

/**
 * Security headers applied to all responses.
 */
const SECURITY_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=63072000",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'",
};

/**
 * Apply security headers to a response.
 */
function applySecurityHeaders(response: NextResponse): NextResponse {
  for (const [header, value] of Object.entries(SECURITY_HEADERS)) {
    response.headers.set(header, value);
  }
  return response;
}

/**
 * Public auth endpoints that don't require authentication.
 */
const PUBLIC_AUTH_ENDPOINTS = [
  "/api/auth/register",
  "/api/auth/login",
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
  "/api/auth/session",
  "/api/auth/callback",
  "/api/auth/csrf",
  "/api/auth/providers",
  "/api/auth/refresh",
  "/api/auth/mfa/challenge",
  "/api/auth/mfa/verify-challenge",
];

/**
 * Log request details with method, path, status, duration, and client IP.
 */
function logRequest(
  method: string,
  path: string,
  status: number,
  durationMs: number,
  ip: string,
): void {
  console.log(
    JSON.stringify({
      method,
      path,
      status,
      duration_ms: durationMs,
      ip,
    }),
  );
}

export function middleware(request: NextRequest) {
  const start = Date.now();
  const { pathname, origin } = request.nextUrl;
  const { method } = request;
  const clientIP = getClientIP(request);
  const { config, namespace } = getRateLimitConfig(pathname);
  const { allowed, retryAfter } = checkRateLimit(clientIP, namespace, config);
  const isPublicAuth = PUBLIC_AUTH_ENDPOINTS.some(
    (endpoint) => pathname === endpoint || pathname.startsWith(`${endpoint}/`),
  );
  const isMutation = ["POST", "PUT", "DELETE", "PATCH"].includes(method);
  const hasSession =
    request.cookies.has("authjs.session-token") ||
    request.cookies.has("__Secure-authjs.session-token");
  let response: NextResponse;

  if (!allowed) {
    response = NextResponse.json({ error: "Too many requests" }, { status: 429 });
    response.headers.set("Retry-After", String(retryAfter));
  } else if (pathname.startsWith("/api/internal/")) {
    response = NextResponse.json({ error: "Internal analysis pipeline is disabled" }, { status: 503 });
  } else if (!isPublicAuth && !hasSession) {
    response = NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  } else if (
    isMutation &&
    pathname !== "/api/auth/callback" &&
    !pathname.startsWith("/api/auth/callback/") &&
    request.headers.get("origin") !== origin
  ) {
    response = NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  } else {
    response = NextResponse.next();
  }

  logRequest(method, pathname, response.status, Date.now() - start, clientIP);
  return applySecurityHeaders(response);
}

export const config = {
  matcher: "/api/:path*",
};
