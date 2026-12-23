import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

// Files already moved to the message catalog, relative to fe-e.commerce/.
// Each one must stay free of hard-coded text.
const DONE_FILES: string[] = [
  // Phase 4 Task 7: admin dispatch and old label helpers gone
  "components/dispatch/AdminDispatch.tsx",
  "components/dispatch/AdminDrivers.tsx",
  "components/dispatch/AdminLegs.tsx",
  "components/dispatch/AdminRequests.tsx",
  "lib/dispatchView.ts",
  "lib/dispatch.ts",
  "lib/gpsNotice.ts",
  "lib/staff.ts",
  "lib/placeLabel.ts",
  // Phase 4 Task 4: staff sign-in and frame
  "components/StaffLogin.tsx",
  "components/StaffHeader.tsx",
  "app/hub/layout.tsx",
  "app/shipper/layout.tsx",
  "components/dispatch/Modal.tsx",
  "app/hub/page.tsx",
  "app/shipper/page.tsx",
  "components/dispatch/OfferPopup.tsx",
  "components/dispatch/DutyBar.tsx",
  "components/dispatch/ProfileForm.tsx",
  "components/dispatch/RequestForm.tsx",
  "components/dispatch/HubParcelRow.tsx",
  "components/dispatch/IncomingList.tsx",
  "components/dispatch/ParcelList.tsx",
  "components/dispatch/AssignDialog.tsx",
  "components/dispatch/TransportDialog.tsx",
  "components/dispatch/DriverList.tsx",
  "components/dispatch/DriverLog.tsx",
  "components/dispatch/DriverBits.tsx",
  // Phase 3 Task 6: admin tracking and staff panel
  "app/admin/(hub)/tracking/page.tsx",
  "components/StaffPanel.tsx",
  // Phase 3 Task 5: admin categories and feedback
  "app/admin/(hub)/categories/page.tsx",
  "app/admin/(hub)/feedback/page.tsx",
  // Phase 3 Task 4: admin moderation and reviews
  "app/admin/(hub)/products/page.tsx",
  "app/admin/(hub)/reviews/page.tsx",
  // Phase 3 Task 3: admin dashboard and accounts
  "app/admin/(hub)/dashboard/page.tsx",
  "app/admin/(hub)/accounts/page.tsx",
  // Phase 3 Task 2: admin register and verify
  "app/admin/register/page.tsx",
  "app/admin/verify/page.tsx",
  // Phase 3 Task 1: admin shell and sign-in
  "components/AdminSidebar.tsx",
  "app/admin/layout.tsx",
  "app/admin/page.tsx",
  "app/admin/(hub)/layout.tsx",
  "app/admin/(hub)/password/page.tsx",
  "app/admin/login/page.tsx",
  // Task 8b: shop live studio
  "app/shop/(hub)/live/page.tsx",
  "app/shop/(hub)/live/[id]/page.tsx",
  "lib/liveStudio.ts",
  // Task 8: shop messages
  "app/shop/(hub)/messages/page.tsx",
  // Task 7: shop finance and profile
  "app/shop/(hub)/finance/page.tsx",
  "app/shop/(hub)/profile/page.tsx",
  "lib/analytics.ts",
  // Task 6: shop vouchers
  "app/shop/(hub)/vouchers/page.tsx",
  "lib/voucherStatus.ts",
  // Task 5: shop orders
  "app/shop/(hub)/orders/page.tsx",
  "lib/shopOrderSort.ts",
  // Task 4: shop products
  "app/shop/(hub)/products/page.tsx",
  "lib/shopProductSort.ts",
  "lib/seller.ts",
  // Task 3: shop dashboard and reviews
  "app/shop/(hub)/dashboard/page.tsx",
  "app/shop/(hub)/reviews/page.tsx",
  // Task 2: shop shell and sign-in
  "components/ShopSidebar.tsx",
  "app/shop/layout.tsx",
  "app/shop/(hub)/layout.tsx",
  "app/shop/page.tsx",
  "app/shop/login/page.tsx",
  "app/shop/signup/page.tsx",
  "lib/newOrders.ts",
  // Task 1: live viewer
  "components/live/LiveChat.tsx",
  "components/live/LivePlayer.tsx",
  "components/live/PinnedCard.tsx",
  "app/(storefront)/live/page.tsx",
  "app/(storefront)/live/[id]/page.tsx",
  "lib/liveState.ts",
  // Task 3: storefront shell and home page
  "components/Navbar.tsx",
  "components/Footer.tsx",
  "components/CategoryChip.tsx",
  "components/HeroBanner.tsx",
  "components/ProductCard.tsx",
  "components/ProductLineItem.tsx",
  "components/ProductRail.tsx",
  "components/FlashDealsSection.tsx",
  "components/CategorySection.tsx",
  "app/(storefront)/layout.tsx",
  "app/(storefront)/page.tsx",
  "lib/homepage-data.ts",
  "app/layout.tsx",
  "lib/api.ts",
  // Task 4: buyer auth
  "app/login/page.tsx",
  "app/signup/page.tsx",
  "app/forgot-password/page.tsx",
  "app/verify-email/page.tsx",
  "components/OtpInput.tsx",
  "components/TwoFactorToggle.tsx",
  "components/ChangePasswordSection.tsx",
  // Task 5: search, product detail, contact
  "app/(storefront)/search/page.tsx",
  "app/(storefront)/products/[id]/page.tsx",
  "app/(storefront)/contact/page.tsx",
  "lib/products.ts",
  "lib/reviews.ts",
  "lib/wishlist.ts",
  "lib/recommendations.ts",
  "lib/support.ts",
  // Task 6: cart, checkout, order confirmation
  "app/(storefront)/cart/page.tsx",
  "app/(storefront)/checkout/page.tsx",
  "app/(storefront)/order-confirmation/page.tsx",
  "components/map/PinPicker.tsx",
  "lib/cart.ts",
  "lib/payments.ts",
  "lib/promotions.ts",
  "lib/wallet.ts",
  // Task 7: orders, order detail, review, tracking timeline
  "app/(storefront)/orders/page.tsx",
  "app/(storefront)/orders/[id]/page.tsx",
  "app/(storefront)/orders/[id]/review/page.tsx",
  "components/OrderTimeline.tsx",
  "lib/orders.ts",
  "lib/eventPlace.ts",
  "lib/tracking.ts",
  // Task 8: buyer account page
  "app/(storefront)/profile/page.tsx",
  // Task 9: buyer chat and calls
  "app/(storefront)/chat/page.tsx",
  "components/ChatWidget.tsx",
  "components/call/CallButton.tsx",
  "components/call/CallDialog.tsx",
  "components/call/CallProvider.tsx",
  "components/call/CallMessage.tsx",
  "lib/chat.ts",
  "lib/call.ts",
  "lib/callLabel.ts",
  "lib/callState.ts",
];

const EXCLUDED_ATTRS = new Set([
  "className", "key", "href", "src", "id", "type", "name", "role", "method", "target",
  "rel", "htmlFor", "inputMode", "autoComplete", "variant", "size", "as",
]);
const CODE_TOKEN = /^[a-z0-9:\-\[\]\/.!#%_&>()=,+*@'"]+$/;
const VIETNAMESE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/iu;
const LOCALE_METHODS = new Set(["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]);
const TRANSLATOR_METHODS = new Set(["has", "rich", "markup", "raw"]);
const SOCKET_METHODS = new Set(["on", "off", "once", "emit"]);
const COMPARISONS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken,
]);
const IGNORE_ON_LINE = /(\/\/|\/\*)\s*i18n-ignore\b/;
const IGNORE_ONLY_LINE = /^(\/\/\s*i18n-ignore\b.*|\{?\s*\/\*\s*i18n-ignore\b.*\*\/\s*\}?)$/;

function isExcludedAttr(name: string): boolean {
  // *ClassName props (thumbClassName…) carry Tailwind classes just like className.
  return EXCLUDED_ATTRS.has(name) || name.startsWith("data-") || name.endsWith("ClassName");
}

// Attributes whose value is always shown text.
const TEXT_ATTRS = new Set(["placeholder", "title", "alt", "label"]);
// aria-* attributes that carry code values, not text.
const CODE_ARIA = new Set([
  "aria-hidden", "aria-live", "aria-current", "aria-expanded", "aria-pressed",
  "aria-haspopup", "aria-controls", "aria-describedby", "aria-labelledby",
]);

function isTextAttr(name: string): boolean {
  return TEXT_ATTRS.has(name) || (name.startsWith("aria-") && !CODE_ARIA.has(name));
}

// A value like mode="wait" or tone="dark": one lowercase token, no diacritics.
function isCodeValue(node: ts.StringLiteral | ts.NoSubstitutionTemplateLiteral | ts.TemplateExpression): boolean {
  const raw = ts.isTemplateExpression(node)
    ? [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join("")
    : node.text;
  return !/\s/.test(raw) && !/\p{Lu}/u.test(raw) && !VIETNAMESE.test(raw);
}

function isTranslatorName(name: string): boolean {
  return /^t([A-Z]\w*)?$/.test(name);
}

// Text of a string or template, with each `${…}` replaced by a space.
function literalText(node: ts.StringLiteral | ts.NoSubstitutionTemplateLiteral | ts.TemplateExpression): string {
  if (!ts.isTemplateExpression(node)) return node.text;
  return [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(" ");
}

function looksLikeProse(text: string): boolean {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  // Code-token strings (Tailwind classes, paths, kebab-case) are skipped only when
  // some token has a digit or symbol: "something went wrong" is prose, but
  // "flex items-center gap-2" is not.
  const allCode = tokens.every((tok) => CODE_TOKEN.test(tok));
  const allWords = tokens.every((tok) => /^\p{L}+$/u.test(tok));
  if (allCode && !(allWords && tokens.length >= 2)) return false;
  return /\p{L}+ +\p{L}+/u.test(text) || /(^|[^\p{L}])\p{Lu}\p{L}{2,}/u.test(text);
}

function unwrap(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) {
    node = node.expression;
  }
  return node;
}

// The strings an attribute value or a JSX child can end up showing: the value
// itself, or the branches of `a ? "x" : "y"`, `a || "x"`, `a ?? "x"`, `a && "x"`.
function shownStrings(expr: ts.Expression, out: Set<ts.Node>): void {
  const e = unwrap(expr);
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isTemplateExpression(e)) {
    out.add(e);
  } else if (ts.isConditionalExpression(e)) {
    shownStrings(e.whenTrue, out);
    shownStrings(e.whenFalse, out);
  } else if (ts.isBinaryExpression(e) && [
    ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken,
  ].includes(e.operatorToken.kind)) {
    shownStrings(e.left, out);
    shownStrings(e.right, out);
  }
}

function calleeParts(call: ts.CallExpression): { object?: string; name?: string } {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return { name: callee.text };
  if (ts.isPropertyAccessExpression(callee)) {
    return { object: ts.isIdentifier(callee.expression) ? callee.expression.text : undefined, name: callee.name.text };
  }
  return {};
}

// Arguments of this call whose strings are code, not text (rule 4 skips them).
function codeArgs(call: ts.CallExpression): readonly ts.Node[] {
  const { object, name } = calleeParts(call);
  if (object === "console") return call.arguments;
  const first = call.arguments.slice(0, 1);
  if (object === undefined && (name === "fetch" || name === "apiRequest")) return first;
  if (object === undefined && name && (isTranslatorName(name) || name === "useTranslations" || name === "getTranslations")) return first;
  if (object && isTranslatorName(object) && name && TRANSLATOR_METHODS.has(name)) return first;
  if (object !== undefined && name && SOCKET_METHODS.has(name)) return first;
  return [];
}

function isHardcodedLocale(arg: ts.Expression | undefined): boolean {
  if (arg === undefined) return true;
  const e = unwrap(arg);
  if (ts.isIdentifier(e) && e.text === "undefined") return true;
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return true;
  if (ts.isArrayLiteralExpression(e)) return e.elements.every((el) => ts.isStringLiteral(el));
  return false;
}

export function scan(fileName: string, text: string): string[] {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = text.split(/\r?\n/);
  const errors: string[] = [];
  // Attribute value strings, mapped to the attribute name.
  const attrValues = new Map<ts.Node, string>();
  // Strings rendered as JSX children, e.g. {n === 1 ? "item" : "items"}.
  const childValues = new Set<ts.Node>();

  function report(pos: number, rule: string, snippet: string): void {
    const line = sf.getLineAndCharacterOfPosition(pos).line;
    if (IGNORE_ON_LINE.test(lines[line] ?? "")) return;
    if (line > 0 && IGNORE_ONLY_LINE.test((lines[line - 1] ?? "").trim())) return;
    errors.push(`${fileName}:${line + 1} ${rule}: ${JSON.stringify(snippet.trim().slice(0, 80))}`);
  }

  // codeString: rule 4 does not apply (import paths, keys, events, class lists…).
  function visit(node: ts.Node, codeString: boolean): void {
    if (ts.isJsxText(node)) {
      const visible = node.text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, " ");
      if (/\p{L}/u.test(visible)) {
        report(node.pos + node.text.search(/\S/), "jsx-text", node.text);
      }
      return;
    }

    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      const str = literalText(node);
      const attr = attrValues.get(node);
      if (attr !== undefined && /\p{L}/u.test(str) && (isTextAttr(attr) || !isCodeValue(node))) {
        report(node.getStart(sf), "jsx-attribute", str);
      } else if (childValues.has(node) && /\p{L}/u.test(str)) report(node.getStart(sf), "jsx-child", str);
      else if (VIETNAMESE.test(str)) report(node.getStart(sf), "vietnamese", str);
      else if (!codeString && looksLikeProse(str)) report(node.getStart(sf), "prose", str);
      if (ts.isTemplateExpression(node)) {
        for (const span of node.templateSpans) visit(span.expression, codeString);
      }
      return;
    }

    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(sf);
      const excluded = isExcludedAttr(name);
      const init = node.initializer;
      if (init && !excluded) {
        const values = new Set<ts.Node>();
        if (ts.isStringLiteral(init)) values.add(init);
        else if (ts.isJsxExpression(init) && init.expression) shownStrings(init.expression, values);
        for (const v of values) attrValues.set(v, name);
      }
      if (init) visit(init, codeString || excluded);
      return;
    }

    if (ts.isJsxExpression(node) && node.expression && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      shownStrings(node.expression, childValues);
    }

    // Literal types, directives and quoted property names are never shown.
    if (ts.isLiteralTypeNode(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ||
        ts.isExternalModuleReference(node)) {
      ts.forEachChild(node, (child) => visit(child, true));
      return;
    }
    if (ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression) &&
        ts.isSourceFile(node.parent) && node.parent.statements.indexOf(node) === 0) {
      return; // "use client" / "use server"
    }
    if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name)) {
      visit(node.name, true);
      visit(node.initializer, codeString);
      return;
    }
    if (ts.isCaseClause(node)) {
      visit(node.expression, true);
      node.statements.forEach((s) => visit(s, codeString));
      return;
    }
    if (ts.isBinaryExpression(node) && COMPARISONS.has(node.operatorToken.kind)) {
      for (const side of [node.left, node.right]) {
        const e = unwrap(side);
        visit(side, codeString || ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e));
      }
      return;
    }

    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const args = node.arguments ?? ts.factory.createNodeArray<ts.Expression>();
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
          LOCALE_METHODS.has(node.expression.name.text) && isHardcodedLocale(args[0])) {
        report(node.getStart(sf), "locale", node.getText(sf));
      }
      if (ts.isNewExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
          ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "Intl" &&
          isHardcodedLocale(args[0])) {
        report(node.getStart(sf), "locale", node.getText(sf));
      }
      const code = ts.isCallExpression(node) ? codeArgs(node) : [];
      visit(node.expression, codeString);
      node.typeArguments?.forEach((t) => visit(t, true));
      args.forEach((a) => visit(a, codeString || code.includes(a)));
      return;
    }

    ts.forEachChild(node, (child) => visit(child, codeString || ts.isTypeNode(child)));
  }

  visit(sf, false);
  return errors;
}

test("scanner flags hard-coded text and skips code strings", () => {
  const src = [
    `"use client";`,
    `import { x } from "@/lib/Something here";`,
    `export function Page({ status }: { status: "Not Shown" }) {`,
    `  const t = useTranslations("cart");`,
    `  console.log("Debug Output");`,
    `  fetch("/api/Orders list");`,
    `  socket.on("New Message", () => {});`,
    `  if (status === "Pending Review") return null;`,
    `  const h = { "Content-Type": "application/json" };`,
    `  const label = ok ? "Free" : price;`,          // 10 prose
    `  const v = "Giỏ hàng";`,                      // 11 vietnamese
    `  const d = new Date().toLocaleDateString();`, // 12 locale
    `  const n = new Intl.NumberFormat("vi-VN");`,  // 13 locale
    `  const ok2 = new Intl.NumberFormat(locale);`,
    `  return (`,
    `    <div className="flex items-center Gap" thumbClassName="Big Title" data-x="Some Text">`,
    `      <p>`,
    `        Add items to get started.`,           // 18 jsx-text
    `      </p>`,
    `      <input placeholder="Search" aria-label={open ? "Close menu" : t("open")} />`, // 20 x2
    `      <input placeholder="FROST10" // i18n-ignore sample code`,
    `      />`,
    `      {/* i18n-ignore brand */}`,
    `      <b>MoMo</b>`,
    `      <i>{t("title")} &nbsp; {t.has("Some Key") ? 1 : 2}</i>`,
    `      <i>{n === 1 ? "item" : "items"}{ok && \` \${n}% off\`}</i>`, // 26 x3
    `    </div>`,
    `  );`,
    `}`,
  ].join("\n");
  const errors = scan("x.tsx", src).map((e) => e.split(": ")[0]);
  assert.deepEqual(errors, [
    "x.tsx:10 prose",
    "x.tsx:11 vietnamese",
    "x.tsx:12 locale",
    "x.tsx:13 locale",
    "x.tsx:18 jsx-text",
    "x.tsx:20 jsx-attribute",
    "x.tsx:20 jsx-attribute",
    "x.tsx:26 jsx-child",
    "x.tsx:26 jsx-child",
    "x.tsx:26 jsx-child",
  ]);
});

test("lowercase prose outside JSX is flagged, class lists and MIME types are not", () => {
  const src = [
    `setError("something went wrong");`,         // 1
    `toast.error("failed to load");`,            // 2
    `const tabs = [{ label: "all orders" }];`,   // 3
    `const s = ok ? "pending" : "done";`,
    `const c = "flex items-center gap-2";`,
    `const h = { "Content-Type": "application/json" };`,
    `const d = "px-4 py-2 text-sm font-bold";`,
  ].join("\n");
  const errors = scan("p.ts", src).map((e) => e.split(": ")[0]);
  assert.deepEqual(errors, ["p.ts:1 prose", "p.ts:2 prose", "p.ts:3 prose"]);
});

test("text attributes are always checked", () => {
  const src = [
    `<div>`,
    `  <input placeholder="search" />`,       // 2
    `  <img alt="logo" title="info" />`,      // 3 x2
    `  <Field label="email" />`,              // 4
    `  <button aria-label="close" />`,        // 5
    `  <div aria-hidden="true" aria-live="polite" aria-current="page" aria-expanded="false" />`,
    `  <div aria-pressed="true" aria-haspopup="menu" aria-controls="menu-1" />`,
    `  <div aria-describedby="hint" aria-labelledby="heading" />`,
    `</div>`,
  ].join("\n");
  const errors = scan("a.tsx", src).map((e) => e.split(": ")[0]);
  assert.deepEqual(errors, ["a.tsx:2 jsx-attribute", "a.tsx:3 jsx-attribute", "a.tsx:3 jsx-attribute",
    "a.tsx:4 jsx-attribute", "a.tsx:5 jsx-attribute"]);
});

test("other attributes skip single lowercase code tokens", () => {
  const src = [
    `<div>`,
    `  <AnimatePresence mode="wait" />`,
    `  <motion.div initial="hidden" animate={open ? "show" : "hidden"} />`,
    `  <Badge tone="dark" value={\`item-\${id}\`} />`,
    `  <Badge tone="very dark" />`,           // 5 space
    `  <Badge text="Free" />`,                // 6 uppercase
    `  <Badge text="mới" />`,                 // 7 diacritic
    `</div>`,
  ].join("\n");
  const errors = scan("b.tsx", src).map((e) => e.split(": ")[0]);
  assert.deepEqual(errors, ["b.tsx:5 jsx-attribute", "b.tsx:6 jsx-attribute", "b.tsx:7 jsx-attribute"]);
});

for (const file of DONE_FILES) {
  test(`no hard-coded text in ${file}`, () => {
    const errors = scan(file, readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
    assert.deepEqual(errors, [], `\n${errors.join("\n")}`);
  });
}
