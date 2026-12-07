// Self-check for src/lib/badges.ts (Node >= 23 strips the TypeScript types).
//   node scripts/check-badges.mjs
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const src = readFileSync(fileURLToPath(new URL("../src/lib/badges.ts", import.meta.url)), "utf8");

// Drop the one import (types only), then strip the type annotations this module uses so it can be
// loaded as plain CommonJS. Node's type stripping does not apply to a .cjs file.
const js = src
  .replace(/^import type .*?;\s*$/gm, "")
  .replace(/export interface UnreadCounts \{[\s\S]*?\n\}/, "")
  .replace(/export /g, "")
  .replace(/: unknown/g, "")
  .replace(/\): number \{/g, ") {")
  .replace(/\): string \| null \{/g, ") {")
  .replace(/\(app: AppEntry, exact: UnreadCounts, useWindowCounts: boolean\)/g, "(app, exact, useWindowCounts)")
  .replace(/\(app: AppEntry\)/g, "(app)")
  .replace(/\(iconSize: number\)/g, "(iconSize)");

const tmp = join(tmpdir(), `lucent-badges-${process.pid}.cjs`);
writeFileSync(tmp, `${js}\nmodule.exports = { cleanCount, badgeFor, exactProvider, badgeInsetFor };\n`, "utf8");

let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : `  <- ${detail}`}`);
};

try {
  const { cleanCount, badgeFor, exactProvider, badgeInsetFor } = require(tmp);
  const app = (over) => ({ id: "a", name: "App", exePath: null, iconKey: "", pinnedPath: null, windows: [], isActive: false, ...over });
  const wins = (n) => Array.from({ length: n }, (_, i) => ({ hwnd: i, title: `w${i}`, isMinimized: false, isActive: false }));

  // cleanCount: only real, positive, sane numbers get through.
  check("cleanCount rejects 0", cleanCount(0) === 0);
  check("cleanCount rejects negatives", cleanCount(-5) === 0);
  check("cleanCount rejects NaN", cleanCount(NaN) === 0);
  check("cleanCount rejects Infinity", cleanCount(Infinity) === 0);
  check("cleanCount floors fractions", cleanCount(3.9) === 3);
  check("cleanCount caps at 999", cleanCount(5000) === 999);
  check("cleanCount accepts a numeric string", cleanCount("7") === 7);
  check("cleanCount rejects a non-numeric string", cleanCount("abc") === 0);

  // exactProvider: the mapping the dock relies on to attach a provider count to an icon.
  check("maps Gmail", exactProvider(app({ name: "Gmail" })) === "gmail");
  check("maps GitHub", exactProvider(app({ name: "GitHub Desktop" })) === "github");
  check("maps Claude", exactProvider(app({ name: "Claude" })) === "ai");
  check("maps via the exe path", exactProvider(app({ name: "Chrome", exePath: "C:/x/gmail.exe" })) === "gmail");
  check("leaves Zalo alone", exactProvider(app({ name: "Zalo" })) === null);

  // badgeFor, exact source present.
  check("exact count wins", badgeFor(app({ name: "Gmail" }), { gmail: 4 }, true) === 4);
  check("exact zero does not fall through to windows", badgeFor(app({ name: "Gmail", windows: wins(5) }), { gmail: 0 }, true) === 0);

  // badgeFor, window counting.
  check("one window is not news", badgeFor(app({ windows: wins(1) }), {}, true) === 0);
  check("two windows get a badge", badgeFor(app({ windows: wins(2) }), {}, true) === 2);
  check("window count is capped at 99", badgeFor(app({ windows: wins(140) }), {}, true) === 99);
  check("window counting can be turned off", badgeFor(app({ windows: wins(4) }), {}, false) === 0);

  // badgeInsetFor: follows the icon size, never negative.
  check("medium icon inset", badgeInsetFor(30) === 2, `got ${badgeInsetFor(30)}`);
  check("large icon inset", badgeInsetFor(36) === 2, `got ${badgeInsetFor(36)}`);
  check("xs icon inset", badgeInsetFor(20) === 3, `got ${badgeInsetFor(20)}`);
  check("never negative", badgeInsetFor(200) >= 1);
  check("never zero", badgeInsetFor(20) >= 1);
} finally {
  try {
    unlinkSync(tmp);
  } catch {
    /* gone */
  }
}

console.log(failures === 0 ? "\nbadges: ok" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
