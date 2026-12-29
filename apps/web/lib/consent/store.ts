"use client";

import { useSyncExternalStore } from "react";
import { CONSENT_COOKIE, CONSENT_MAX_AGE_SECONDS } from "./config";
import { deleteGaCookies } from "./gtag";
import {
  makeRecord,
  parseConsent,
  readSignals,
  serializeConsent,
  type ConsentChoice,
  type ConsentRecord,
  type PrivacySignals,
} from "./state";

export type SavedChoice = {
  message: string;
  /** The control that was used left with the card, so the message takes focus. */
  takesFocus: boolean;
};

type Snapshot = {
  /** False on the server and in the first client render, so markup matches before hydration. */
  hydrated: boolean;
  record: ConsentRecord | null;
  signals: PrivacySignals;
  dialogOpen: boolean;
  /** Set right after a choice, for its brief confirmation. */
  justSaved: SavedChoice | null;
};

const serverSnapshot: Snapshot = {
  hydrated: false,
  record: null,
  signals: { gpc: false, dnt: false },
  dialogOpen: false,
  justSaved: null,
};

let snapshot = serverSnapshot;
const listeners = new Set<() => void>();

function set(next: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

function readCookie(): string | undefined {
  const prefix = `${CONSENT_COOKIE}=`;
  const part = document.cookie.split("; ").find((p) => p.startsWith(prefix));
  if (!part) return undefined;
  try {
    return decodeURIComponent(part.slice(prefix.length));
  } catch {
    return undefined;
  }
}

const readRecord = () => parseConsent(readCookie(), nowSeconds());

/** Another window may have changed the choice, and a cookie change fires no event here. */
function refresh() {
  if (!snapshot.hydrated) return;
  const record = readRecord();
  if (JSON.stringify(record) !== JSON.stringify(snapshot.record)) set({ record });
}

function subscribe(listener: () => void) {
  if (!snapshot.hydrated) {
    document.addEventListener("visibilitychange", refresh);
    // Two windows side by side are both visible; a page restored by Back runs no code of its own.
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    snapshot = {
      ...snapshot,
      hydrated: true,
      record: readRecord(),
      signals: readSignals(navigator as Navigator & { globalPrivacyControl?: unknown }),
    };
    queueMicrotask(() => listener());
  }
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useConsent(): Snapshot {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => serverSnapshot,
  );
}

/**
 * For code outside rendering, such as an analytics beforeSend hook: the choice as the cookie has
 * it now. A change is passed on to React too.
 */
export function currentConsent(): Snapshot {
  refresh();
  return snapshot;
}

/** Set by ConsentManager: only a build with GA has _ga cookies to delete. */
let gaConfigured = false;
export function setGaConfigured(value: boolean) {
  gaConfigured = value;
}

/** The dialog's opener: the card's button, which leaves with a choice, or a menu's trigger. */
let opener: { element: HTMLElement; inCard: boolean } | null = null;

export const CONFIRMATION_ID = "consent-saved";

/** Where focus goes when the dialog closes; null for whatever had it before. */
export function consentReturnFocus(): HTMLElement | null {
  if (opener?.element.isConnected) return opener.element;
  return opener?.inCard ? document.getElementById(CONFIRMATION_ID) : null;
}

export function saveConsent(choice: ConsentChoice, message: string) {
  const record = makeRecord(choice, nowSeconds());
  const value = serializeConsent(record);
  // Written here so the choice applies at once, then again by the server: Safari caps cookies
  // written from script at 7 days, but not ones set by a same-site response.
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${CONSENT_COOKIE}=${encodeURIComponent(value)}; Path=/; Max-Age=${CONSENT_MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
  if (gaConfigured && !choice.analytics) deleteGaCookies();
  void fetch("/api/consent", { method: "POST", body: value, keepalive: true }).catch(() => {
    // The script-written cookie still holds the choice.
  });
  const takesFocus = !snapshot.dialogOpen || Boolean(opener?.inCard);
  set({ record, dialogOpen: false, justSaved: { message, takesFocus } });
}

export function openConsentSettings() {
  opener = null;
  set({ dialogOpen: true, justSaved: null });
}

export function openConsentSettingsFrom(element: HTMLElement | null, { inCard = false } = {}) {
  openConsentSettings();
  opener = element && { element, inCard };
}

export function closeConsentSettings() {
  set({ dialogOpen: false });
}

export function dismissConfirmation() {
  set({ justSaved: null });
}
