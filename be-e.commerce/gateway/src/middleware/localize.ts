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
 * (Accept-Language), and the `message` of each `data.failed[]` item and each
 * string in `errors[]`. Anything else passes through untouched. Register it right after compress() so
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
    if (!raw.includes('"message"') && !raw.includes('"errors"')) return;

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return;
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return;
    const obj = body as Record<string, unknown>;
    const data = obj.data as { failed?: unknown } | null | undefined;
    const failed = Array.isArray(data?.failed) ? (data?.failed as unknown[]) : null;
    const errors = Array.isArray(obj.errors) ? (obj.errors as unknown[]) : null;
    if (typeof obj.message !== "string" && !failed && !errors) return;

    const lang = parseAcceptLanguage(c.req.header("accept-language"));
    if (typeof obj.message === "string") {
      const { text, key } = translate(obj.message, lang);
      obj.message = text;
      if (key && obj.code === undefined) obj.code = key;
    }
    for (const item of failed ?? []) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      if (typeof row.message !== "string") continue;
      const { text, key } = translate(row.message, lang);
      row.message = text;
      if (key && row.code === undefined) row.code = key;
    }
    if (errors) {
      obj.errors = errors.map((e) => (typeof e === "string" ? translate(e, lang).text : e));
    }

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
