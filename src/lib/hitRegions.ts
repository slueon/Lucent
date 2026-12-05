// Interactive-region bookkeeping for click-through overlay windows (dock + toast).
// Every registered element's bounding box (physical px) is sent to the backend, which toggles
// set_ignore_cursor_events as the cursor enters/leaves them. "Capture" mode makes the entire
// window interactive (drags, open context menus). "Hold" tells the auto-hide engine to keep the dock
// shown: a flyout / preview / menu is open or a text field has focus.

import { useEffect, type RefObject } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ipc, subscribe, type HitRect } from "./ipc";

const elements = new Set<HTMLElement>();
const holdElements = new Set<HTMLElement>();
let captureCount = 0;
let lastSent = "";
let frame = 0;
let started = false;

function flush(): void {
  frame = 0;
  // CSS px: the backend maps them with the window's real client width, so a stale or zoomed
  // devicePixelRatio (dock moved to a screen with another scale) can no longer shift the right side.
  const rects: HitRect[] = [];
  for (const el of elements) {
    if (!el.isConnected) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    rects.push([r.left, r.top, r.width, r.height]);
  }
  const capture = captureCount > 0;
  const active = document.activeElement;
  // Only fields you type in hold the dock: a file / checkbox / colour input keeps focus after use (the image
  // frame's file picker did) and would keep an auto-hiding dock shown forever.
  const textInput = active instanceof HTMLInputElement && !["file", "checkbox", "radio", "button", "submit", "range", "color"].includes(active.type);
  const typing = document.hasFocus() && (textInput || active instanceof HTMLTextAreaElement);
  const hold = capture || typing || [...holdElements].some((el) => el.isConnected);
  const cssWidth = window.innerWidth;
  const key = JSON.stringify([rects, capture, hold, cssWidth]);
  if (key === lastSent) return;
  lastSent = key;
  void ipc.setHitRegions(rects, capture, hold, cssWidth).catch(() => {
    lastSent = "";
  });
}

export function scheduleHitFlush(): void {
  if (!frame) frame = requestAnimationFrame(flush);
}

function ensureStarted(): void {
  if (started) return;
  started = true;
  // Catch CSS transitions / layout shifts that no observer reports.
  // Not while the dock is slid away (DataHub sets data-hidden): nothing is interactive then.
  window.setInterval(() => document.documentElement.dataset.hidden !== "true" && scheduleHitFlush(), 250);
  window.addEventListener("resize", scheduleHitFlush);
  window.addEventListener("focusin", scheduleHitFlush);
  window.addEventListener("focusout", scheduleHitFlush);
  window.addEventListener("blur", scheduleHitFlush);
  // Backend watchdog (window_manager `StaleHold`): a hold outlived the pointer, the buttons and focus. A synthetic
  // blur closes everything that listens for it: popovers, menus, the tray overflow, previews, magnification, drags.
  const label = getCurrentWindow().label;
  subscribe("dock:release-holds", (target) => {
    if (target === label) window.dispatchEvent(new Event("blur"));
  });
}

/** `hold`: while registered, the element keeps an auto-hiding dock shown (flyouts, previews). */
export function registerHitElement(el: HTMLElement, hold = false): () => void {
  ensureStarted();
  elements.add(el);
  if (hold) holdElements.add(el);
  const ro = new ResizeObserver(scheduleHitFlush);
  ro.observe(el);
  scheduleHitFlush();
  return () => {
    ro.disconnect();
    elements.delete(el);
    holdElements.delete(el);
    scheduleHitFlush();
  };
}

/** Make the whole window interactive until the returned release function is called. */
export function pushCapture(): () => void {
  ensureStarted();
  captureCount += 1;
  scheduleHitFlush();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    captureCount = Math.max(0, captureCount - 1);
    scheduleHitFlush();
  };
}

/**
 * `pushCapture` for a pointer drag: `end` also runs on a window-level pointerup / pointercancel / blur, so a drag
 * whose element lost its pointer capture or unmounted still ends. Otherwise the whole dock window stayed
 * interactive (clicks on the desktop under it lost) and auto-hide stayed held. `end` must be idempotent.
 *
 * The three listeners above are not enough on their own. The dock window is shown with SW_SHOWNOACTIVATE and
 * never takes focus, so `blur` never arrives; and an overlay that is click-through where the button comes up
 * receives no `pointerup` at all. A drag released over another app therefore left `captureCount` above zero
 * for the rest of the session: the whole 1843x660 window stopped being click-through and swallowed every
 * click on that monitor, with nothing in the UI to explain it. `pointermove` with `buttons === 0` is the
 * signal that survives that case — the dock does receive moves over its own rect, and a real drag always
 * has a button down, so it cannot fire early.
 */
export function pushDragCapture(end: (e: Event) => void): () => void {
  const release = pushCapture();
  let done = false;
  const cleanup = () => {
    window.removeEventListener("pointerup", finish);
    window.removeEventListener("pointercancel", finish);
    window.removeEventListener("blur", finish);
    window.removeEventListener("pointermove", maybeEnded, true);
  };
  const finish = (e: Event) => {
    if (done) return;
    done = true;
    cleanup();
    release();
    end(e);
  };
  const maybeEnded = (e: PointerEvent) => {
    if (e.buttons === 0) finish(e);
  };
  window.addEventListener("pointerup", finish);
  window.addEventListener("pointercancel", finish);
  window.addEventListener("blur", finish);
  window.addEventListener("pointermove", maybeEnded, true);
  return () => {
    if (done) return;
    done = true;
    cleanup();
    release();
  };
}

export function useHitRegion(ref: RefObject<HTMLElement | null>, enabled = true, hold = false): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    return registerHitElement(el, hold);
  }, [ref, enabled, hold]);
}

export function useCapture(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    return pushCapture();
  }, [active]);
}
