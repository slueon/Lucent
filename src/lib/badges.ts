// Unread notifications per dock app.
//
// Two sources, deliberately kept apart because their reliability differs:
//
//  * providerWidgets(): Gmail, GitHub, AI quotas. These come from providers the app already polls,
//    so the count is exact. This module only needs the numbers, not the transport.
//  * windowCounts(): every running app, from the windows the backend already enumerates. This is not
//    "notifications" but it is the one signal available for apps with no integration (Zalo, Telegram,
//    Steam…), and it is honest: it counts windows, which is what it says.
//
// A system-wide notification store would be better than windowCounts, but reading it needs a
// permission the app does not have and it breaks across Windows builds. Until that is opted into,
// this stays out of the picture rather than guessing.

import type { AppEntry } from "../types/lucent";

/** What a widget reports: an exact number, or nothing when the provider is not connected. */
export interface UnreadCounts {
  gmail?: number;
  github?: number;
  /** Sum of AI providers over their warning threshold. */
  ai?: number;
  [provider: string]: number | undefined;
}

/** Normalise a widget payload count: finite, non-negative, integer. */
export function cleanCount(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(999, Math.floor(n));
}

/**
 * The badge number for one app.
 *
 * `exact` wins when the app has a connected provider. Otherwise the window count is used, capped,
 * because a badge that says 40 for an app with 40 windows is noise, not information.
 */
export function badgeFor(app: AppEntry, exact: UnreadCounts, useWindowCounts: boolean): number {
  const byPath = exactProvider(app);
  if (byPath !== null) {
    const n = cleanCount(exact[byPath]);
    if (n > 0) return n;
    // A connected provider reporting zero means "nothing unread": do not fall through to a window
    // count, which would show a number for an app that explicitly has nothing to show.
    return 0;
  }
  if (!useWindowCounts) return 0;
  // One window is the normal state of a running app, not news: only a second window is worth a badge.
  return app.windows.length > 1 ? Math.min(99, app.windows.length) : 0;
}

/**
 * Which provider key an app maps to, or null. Matched on the executable / shortcut name because the
 * dock identifies apps by path, not by provider id.
 */
export function exactProvider(app: AppEntry): string | null {
  const haystack = `${app.name} ${app.exePath ?? ""} ${app.pinnedPath ?? ""}`.toLowerCase();
  if (/\bgmail\b|chrome.*mail\.google/.test(haystack)) return "gmail";
  if (/\bgithub\b/.test(haystack)) return "github";
  if (/\bclaude\b|\bchatgpt\b|\bgemini\b|\bgrok\b|\bdeepseek\b|\bglm\b/.test(haystack)) return "ai";
  return null;
}

/** Distance from the tile's edge to the badge, derived from the icon size so every preset lines up. */
export function badgeInsetFor(iconSize: number): number {
  // 38px tile -> 3px, 20px icon -> 2px, 36px icon -> 1px: the badge hugs the icon, not the tile.
  return Math.max(1, Math.round(4 - iconSize / 18));
}
