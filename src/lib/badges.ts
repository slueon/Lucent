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

import type { AiUsageData, AppEntry, GithubData, GmailData, ProviderResult } from "../types/lucent";

/** Providers that report AI quota tiers. Mirrors DataHub's list; kept literal so this module stays pure. */
const AI_IDS = ["claude", "chatgpt", "gemini", "grok", "deepseek", "glm"] as const;

/** A quota at or above this percentage is worth a badge; a healthy plan is not news. */
export const AI_WARN_PERCENT = 80;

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

/**
 * Counts from the provider payloads DataHub already holds. Every value is exact (it comes from the
 * service itself), so this never guesses:
 *
 *  * Gmail   -> `unread`, the inbox total.
 *  * GitHub  -> `notifications`; the API answers 50 per page, so `notificationsMore` means "at
 *               least 51", and the badge shows 99+ rather than pretending to know the real figure.
 *  * AI      -> number of tiers at or above their warning threshold. A quota that is spent is the
 *               thing worth a badge; a healthy plan is not.
 *
 * Providers that are merely unconfigured contribute nothing, so an app that is installed but not
 * connected shows no badge at all rather than a misleading zero.
 */
export function providerCounts(providers: Partial<Record<string, ProviderResult>>): UnreadCounts {
  const out: UnreadCounts = {};

  const gmail = providers.gmail;
  if (gmail?.status === "ok" && gmail.data) {
    const n = (gmail.data as GmailData).unread;
    if (typeof n === "number" && n > 0) out.gmail = cleanCount(n);
  }

  const github = providers.github;
  if (github?.status === "ok" && github.data) {
    const d = github.data as GithubData;
    const n = typeof d.notifications === "number" ? d.notifications : 0;
    if (n > 0) out.github = d.notificationsMore ? 999 : cleanCount(n);
  }

  let over = 0;
  for (const id of AI_IDS) {
    const p = providers[id];
    if (p?.status !== "ok" || !p.data) continue;
    const tiers = (p.data as AiUsageData).tiers ?? [];
    if (tiers.some((t) => typeof t.percent === "number" && t.percent >= AI_WARN_PERCENT)) over += 1;
  }
  if (over > 0) out.ai = over;

  return out;
}

/** Distance from the tile's edge to the badge, derived from the icon size so every preset lines up. */
export function badgeInsetFor(iconSize: number): number {
  // 38px tile -> 3px, 20px icon -> 2px, 36px icon -> 1px: the badge hugs the icon, not the tile.
  return Math.max(1, Math.round(4 - iconSize / 18));
}
