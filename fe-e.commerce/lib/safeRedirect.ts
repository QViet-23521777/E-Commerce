/** A post-login target must be a same-origin path; anything else (absolute URL, //host, /\host) becomes "/". */
export function safeRedirect(from: string | null | undefined): string {
  if (!from || !from.startsWith("/") || from.startsWith("//") || from.startsWith("/\\")) return "/";
  return from;
}
