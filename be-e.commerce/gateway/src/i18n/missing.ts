import fs from "node:fs";
import path from "node:path";
import { createTranslator } from "./translate";
import { CATALOG } from "./catalog";

const LITERAL =
  /(?:\bmessage:\s*|\bnew\s+\w*Error\(\s*|\b(?:err|fail)\(\s*(?:\w+,\s*)?\d+,\s*)(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\$]|\\.|\$(?!\{))*)`)/g;

export function extractMessages(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(LITERAL)) {
    const lineStart = source.lastIndexOf("\n", (m.index ?? 0) - 1) + 1;
    const lineEnd = source.indexOf("\n", m.index ?? 0);
    if (source.slice(lineStart, lineEnd === -1 ? undefined : lineEnd).includes("// i18n-ignore")) continue;
    const text = m[1] ?? m[2] ?? m[3] ?? "";
    if (text) out.push(text);
  }
  return out;
}

export function findMissing(
  files: { path: string; source: string }[],
  has: (text: string) => boolean,
): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  for (const file of files) {
    const seen = new Set<string>();
    for (const text of extractMessages(file.source)) {
      if (seen.has(text) || has(text)) continue;
      seen.add(text);
      out.push({ path: file.path, text });
    }
  }
  return out;
}

export function filterByPrefix<T extends { path: string }>(rows: T[], prefixes: string[]): T[] {
  if (prefixes.length === 0) return rows;
  return rows.filter((r) => prefixes.some((p) => r.path.startsWith(p)));
}

const SKIP_DIRS = new Set(["__tests__", "dist", "node_modules", "scripts", "i18n"]);

function collect(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) collect(full, out);
    } else if (
      entry.name.endsWith(".ts") &&
      !entry.name.endsWith(".d.ts") &&
      !/^seed/.test(entry.name) &&
      !full.split(path.sep).join("/").includes("/db/seed")
    ) {
      out.push(full);
    }
  }
}

function main(): void {
  // Compiled to dist/i18n/missing.js, so the gateway root is two levels up.
  const gatewayRoot = path.resolve(__dirname, "..", "..");
  const backendRoot = path.resolve(gatewayRoot, "..");
  const roots = [path.join(gatewayRoot, "src")];
  const servicesDir = path.join(backendRoot, "services");
  if (fs.existsSync(servicesDir)) {
    for (const svc of fs.readdirSync(servicesDir, { withFileTypes: true })) {
      if (svc.isDirectory()) roots.push(path.join(servicesDir, svc.name, "src"));
    }
  }

  const paths: string[] = [];
  for (const root of roots) collect(root, paths);

  const translate = createTranslator(CATALOG);
  const has = (text: string) => translate(text, "en").key !== undefined;
  const files = paths.map((p) => ({
    path: path.relative(backendRoot, p).split(path.sep).join("/"),
    source: fs.readFileSync(p, "utf8"),
  }));
  const only: string[] = [];
  process.argv.forEach((a, i, all) => {
    if (a === "--only" && all[i + 1]) only.push(all[i + 1]);
  });
  const missing = filterByPrefix(findMissing(files, has), only);

  for (const { path: p, text } of missing) console.log(`${p}: ${text}`);
  console.log(`Total missing: ${missing.length}`);
  if (process.argv.includes("--strict") && missing.length > 0) process.exit(1);
}

if (require.main === module) main();
