// Self-check for the drag-capture lifetime in src/lib/hitRegions.ts (Node >= 23).
//
// It extracts `pushCapture` / `pushDragCapture` from the real module and runs them against a fake
// window. The rest of the module needs React, Tauri and a DOM, and none of that is what this
// guards: the bug it locks down is a capture whose `pointerup` never arrived, which left the whole
// dock window non-click-through for the rest of the session and swallowed every click over
// 1843x660 px of the screen.
//
//   node scripts/check-hit-regions.mjs
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const srcPath = fileURLToPath(new URL("../src/lib/hitRegions.ts", import.meta.url));
const src = readFileSync(srcPath, "utf8");

const start = src.indexOf("export function pushCapture");
const end = src.indexOf("export function useHitRegion");
if (start < 0 || end < 0) {
  console.error("hitRegions.ts: pushCapture / useHitRegion not found — did the module move?");
  process.exit(1);
}

// Mechanical TS -> JS: only the annotations this slice uses.
let body = src.slice(start, end).replace(/export function/g, "function");
body = body
  .replace(/\(\): \(\) => void \{/g, "() {")
  .replace(/\(end: \(e: Event\) => void\): \(\) => void \{/g, "(end) {")
  .replace(/\(e: PointerEvent\) => \{/g, "(e) => {")
  .replace(/\(e: Event\) => \{/g, "(e) => {");

const harness = `
const elements = new Set();
const holdElements = new Set();
let captureCount = 0;
let lastSent = "";
let frame = 0;
let started = false;
function scheduleHitFlush() { if (!frame) frame = requestAnimationFrame(flush); }
function flush() { frame = 0; }
function ensureStarted() { started = true; }
${body}
module.exports = { pushCapture, pushDragCapture, captured: () => captureCount };
`;

const listeners = new Map();
const fakeWindow = {
  innerWidth: 1475,
  addEventListener(type, fn) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
  },
  removeEventListener(type, fn) {
    listeners.get(type)?.delete(fn);
  },
  dispatch(type, event) {
    for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
  },
  listenerCount() {
    return [...listeners.values()].reduce((n, s) => n + s.size, 0);
  },
};
globalThis.window = fakeWindow;
globalThis.document = { documentElement: { dataset: {}, dir: "ltr" }, activeElement: null, hasFocus: () => false };
globalThis.requestAnimationFrame = (fn) => { fn(0); return 1; };

const tmp = join(tmpdir(), `lucent-hitreg-${process.pid}.cjs`);
writeFileSync(tmp, harness, "utf8");
const mod = require(tmp);
const { pushDragCapture, captured } = mod;

let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : `  <- ${detail}`}`);
};

// 1. The drag ends when the button comes up and the overlay sees it.
{
  let ended = 0;
  const release = pushDragCapture(() => ended++);
  fakeWindow.dispatch("pointerup", { type: "pointerup" });
  check("pointerup ends the drag", ended === 1, `ended=${ended}`);
  check("listeners removed after pointerup", fakeWindow.listenerCount() === 0, `${fakeWindow.listenerCount()} left`);
  check("capture released", captured() === 0, `count=${captured()}`);
  release();
  check("release after end is a no-op", ended === 1, `ended=${ended}`);
}

// 2. The case that broke a whole monitor: no pointerup ever arrives, but a move with no
//    buttons down does. That must end the drag and tear down every listener.
{
  let ended = 0;
  const release = pushDragCapture(() => ended++);
  fakeWindow.dispatch("pointermove", { type: "pointermove", buttons: 1 });
  check("a move with a button still held does not end the drag", ended === 0, `ended=${ended}`);
  fakeWindow.dispatch("pointermove", { type: "pointermove", buttons: 0 });
  check("a move with no button down ends it", ended === 1, `ended=${ended}`);
  check("the fallback releases the capture", captured() === 0, `count=${captured()}`);
  check("no listener leaks after the fallback", fakeWindow.listenerCount() === 0, `${fakeWindow.listenerCount()} left`);
  release();
  check("release after the fallback is a no-op", ended === 1, `ended=${ended}`);
}

// 3. blur still ends it (the original path), and the end callback runs exactly once.
{
  let ended = 0;
  pushDragCapture(() => ended++);
  fakeWindow.dispatch("blur", { type: "blur" });
  fakeWindow.dispatch("pointerup", { type: "pointerup" });
  check("blur ends the drag, and a later pointerup does not run it twice", ended === 1, `ended=${ended}`);
}

// 4. An explicit release (unmount, cancelled drag) tears everything down without calling end.
{
  let ended = 0;
  const release = pushDragCapture(() => ended++);
  release();
  check("explicit release does not run end", ended === 0, `ended=${ended}`);
  check("explicit release clears listeners", fakeWindow.listenerCount() === 0, `${fakeWindow.listenerCount()} left`);
  fakeWindow.dispatch("pointerup", { type: "pointerup" });
  check("events after release are ignored", ended === 0, `ended=${ended}`);
}

console.log(failures === 0 ? "\ncapture lifecycles: ok" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
