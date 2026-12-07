// Self-check for src/lib/badges.ts.
//
// The module is pure logic but written in TypeScript, so it is compiled with the project's own tsc
// rather than patched by hand — a regex that strips annotations silently diverges from what Vite
// builds, which is exactly the kind of false green this script exists to catch.
//
//   node scripts/check-badges.mjs
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("..", import.meta.url));
const out = mkdtempSync(join(tmpdir(), "lucent-badges-"));

let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : `  <- ${detail}`}`);
};

try {
  execFileSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["tsc", "--ignoreConfig", "src/lib/badges.ts", "--outDir", out, "--module", "commonjs", "--target", "es2020", "--skipLibCheck"],
    { cwd: root, stdio: "pipe", shell: process.platform === "win32" },
  );

  const { cleanCount, badgeFor, exactProvider, badgeInsetFor, providerCounts, AI_WARN_PERCENT } = require(join(out, "lib", "badges.js"));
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

  // providerCounts: only successful, configured providers contribute.
  const ok = (id, data) => ({ id, status: "ok", data, error: null, fetchedAt: 0 });
  const off = (id) => ({ id, status: "unconfigured", data: null, error: null, fetchedAt: 0 });

  check("gmail unread becomes the count", providerCounts({ gmail: ok("gmail", { unread: 7, today: 1, account: "a" }) }).gmail === 7);
  check("gmail zero contributes nothing", providerCounts({ gmail: ok("gmail", { unread: 0, today: 0, account: "a" }) }).gmail === undefined);
  check("unconfigured gmail contributes nothing", providerCounts({ gmail: off("gmail") }).gmail === undefined);
  check("gmail ignores a non-numeric unread", providerCounts({ gmail: ok("gmail", { unread: "x" }) }).gmail === undefined);

  const gh = (n, more) => ok("github", { login: "u", weeks: [], total: 0, notifications: n, notificationsMore: more });
  check("github notifications become the count", providerCounts({ github: gh(4, false) }).github === 4);
  check("github 'more' saturates instead of lying", providerCounts({ github: gh(50, true) }).github === 999);
  check("github zero contributes nothing", providerCounts({ github: gh(0, false) }).github === undefined);

  const ai = (pcts) => ok("claude", { provider: "claude", plan: "pro", tiers: pcts.map((p) => ({ key: "k", label: "k", percent: p, resetsAt: null })) });
  check("a healthy quota is not news", providerCounts({ claude: ai([10, 20]) }).ai === undefined);
  check("a quota at the threshold counts", providerCounts({ claude: ai([AI_WARN_PERCENT]) }).ai === 1);
  check("several spent providers count separately", providerCounts({ claude: ai([95]), gemini: ai([99]) }).ai === 2);
  check("a failed provider poll contributes nothing", providerCounts({ claude: { id: "claude", status: "error", data: null, error: "x", fetchedAt: 0 } }).ai === undefined);
} finally {
  try {
    rmSync(out, { recursive: true, force: true });
  } catch {
    /* gone */
  }
}

console.log(failures === 0 ? "\nbadges: ok" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
