import fs from "node:fs";
import path from "node:path";
import { createTranslator } from "./translate";
import { CATALOG } from "./catalog";

// Single-literal sites: the sentence is the literal right after the prefix.
const SINGLE =
  /(?:\bmessage:\s*|\bpass\(\s*|\b(?:err|fail)\(\s*(?:\w+,\s*)?\d+,\s*|\bconst\s+[A-Z][A-Z0-9_]*(?:\s*:\s*string)?\s*=\s*)(?=["'`])/g;
// Error constructors: every literal up to the matching ")" counts (covers ?: chains).
const ERROR_CALL = /\bnew\s+\w*Error\(/g;

interface Literal {
  text: string;
  end: number;
}

/** `${held.length}` becomes `{length}`: the part after the last dot. */
function placeholderName(expr: string): string {
  const tail = expr.trim().split(".").pop() ?? "";
  return /^[A-Za-z_$][\w$]*/.exec(tail)?.[0] ?? "value";
}

/** Reads the string literal starting at source[at]; template `${}` become `{name}`. */
function readLiteral(source: string, at: number): Literal | null {
  const quote = source[at];
  if (quote !== '"' && quote !== "'" && quote !== "`") return null;
  let text = "";
  let i = at + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\") {
      text += source[i + 1] ?? "";
      i += 2;
      continue;
    }
    if (ch === quote) return { text, end: i + 1 };
    if (quote !== "`" && ch === "\n") return null;
    if (quote === "`" && ch === "$" && source[i + 1] === "{") {
      let depth = 1;
      let j = i + 2;
      while (j < source.length && depth > 0) {
        if (source[j] === "{") depth++;
        else if (source[j] === "}") depth--;
        j++;
      }
      text += `{${placeholderName(source.slice(i + 2, j - 1))}}`;
      i = j;
      continue;
    }
    text += ch;
    i++;
  }
  return null;
}

function lineAt(source: string, index: number): string {
  const start = source.lastIndexOf("\n", index - 1) + 1;
  const end = source.indexOf("\n", index);
  return source.slice(start, end === -1 ? undefined : end);
}

function isSkipped(line: string): boolean {
  const t = line.trim();
  return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*") || line.includes("// i18n-ignore");
}

export function extractMessages(source: string): string[] {
  const found = new Map<number, string>();
  const add = (index: number, text: string) => {
    if (text && !isSkipped(lineAt(source, index))) found.set(index, text);
  };

  for (const m of source.matchAll(SINGLE)) {
    const at = (m.index ?? 0) + m[0].length;
    const lit = readLiteral(source, at);
    if (!lit) continue;
    // A constant only counts as a sentence when it has a space ("VNPAY", "string" are codes).
    if (m[0].startsWith("const") && !lit.text.includes(" ")) continue;
    add(at, lit.text);
  }

  for (const m of source.matchAll(ERROR_CALL)) {
    let i = (m.index ?? 0) + m[0].length;
    let depth = 1;
    while (i < source.length && depth > 0) {
      const ch = source[i];
      if (ch === '"' || ch === "'" || ch === "`") {
        const lit = readLiteral(source, i);
        if (!lit) {
          i++;
          continue;
        }
        add(i, lit.text);
        i = lit.end;
        continue;
      }
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      i++;
    }
  }

  return [...found.entries()].sort((a, b) => a[0] - b[0]).map(([, text]) => text);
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
