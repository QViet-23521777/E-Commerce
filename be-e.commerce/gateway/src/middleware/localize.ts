import type { MiddlewareHandler } from "hono";

import { CATALOG } from "../i18n/catalog";
import {
  createTranslator,
  parseAcceptLanguage,
  type Lang,
  type Translated,
} from "../i18n/translate";

const defaultTranslate = createTranslator(CATALOG);

/**
 * Rewrites the `message` of JSON responses into the caller's language
 * (Accept-Language). Anything that is not a JSON object with a string
 * `message` passes through untouched. Register it right after compress() so
 * it sees the body before it is compressed.
 */
export function localize(
  translate: (text: string, lang: Lang) => Translated = defaultTranslate,
): MiddlewareHandler {
  return async (c, next) => {
    await next();

    c.res.headers.append("Vary", "Accept-Language");

    if (!(c.res.headers.get("content-type") ?? "").includes("application/json")) return;

    const raw = await c.res.clone().text();
    if (!raw.includes('"message"')) return;

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return;
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return;
    const obj = body as Record<string, unknown>;
    if (typeof obj.message !== "string") return;

    const lang = parseAcceptLanguage(c.req.header("accept-language"));
    const { text, key } = translate(obj.message, lang);
    obj.message = text;
    if (key && obj.code === undefined) obj.code = key;

    const headers = new Headers(c.res.headers);
    headers.delete("content-length");
    const localized = new Response(JSON.stringify(obj), {
      status: c.res.status,
      statusText: c.res.statusText,
      headers,
    });
    // Hono copies the old response's headers (content-length included) onto a
    // replacement, so clear c.res first.
    c.res = undefined;
    c.res = localized;
  };
}
