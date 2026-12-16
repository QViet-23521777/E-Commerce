const BASE = "http://x.invalid";

/**
 * A post-login target must be a same-origin path; anything else (absolute URL, //host, /\host,
 * and tab/newline tricks the URL parser strips) becomes "/". Resolves against a constant base and
 * accepts only when the origin is unchanged.
 */
export function safeRedirect(from: string | null | undefined): string {
  if (!from || !from.startsWith("/")) return "/";
  try {
    const u = new URL(from, BASE);
    if (u.origin !== new URL(BASE).origin) return "/";
    return u.pathname + u.search + u.hash;
  } catch {
    return "/";
  }
}
