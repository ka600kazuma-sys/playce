"use client";
// ブラウザ側の通知の共通処理(マイページの PushToggle と、初回の案内 PushOptIn が共有する)。NEXT_PUBLIC_ の値はすべて公開情報。
import { pushSupport, senderIdFromAppId, type PushSupport } from "@/lib/domain/push";

const VAPID = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY ?? "";
const CONFIG = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? "",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? "",
  messagingSenderId: senderIdFromAppId(process.env.NEXT_PUBLIC_FIREBASE_APP_ID),
};
const KEY = "playce_push"; // { owner, token }。この端末で ON にした会員の目印(別の会員には引き継がない)

export const SUBSCRIBED_EVENT = "playce-push-subscribed";
type Saved = { owner: string; token: string };
export const readSaved = (): Saved | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch { return null; } };
export const clearSaved = () => localStorage.removeItem(KEY);

export async function messaging() {
  const [app, msg] = await Promise.all([import("firebase/app"), import("firebase/messaging")]);
  const instance = app.getApps().find((a) => a.name === "playce-push") ?? app.initializeApp(CONFIG, "playce-push");
  if (!(await msg.isSupported())) throw new Error("unsupported");
  return { msg, m: msg.getMessaging(instance) };
}

async function currentToken(): Promise<string> {
  await navigator.serviceWorker.register("/firebase-messaging-sw.js");
  const serviceWorkerRegistration = await navigator.serviceWorker.ready;
  const { msg, m } = await messaging();
  const token = await msg.getToken(m, { vapidKey: VAPID, serviceWorkerRegistration });
  if (!token) throw new Error("no token");
  return token;
}

export async function api(method: "POST" | "DELETE", body: object) {
  const r = await fetch("/api/push/subscription", { method, headers: { "Content-Type": "application/json", "X-Requested-With": "playce" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`api ${r.status}`);
}

export async function subscribe(owner: string) {
  const token = await currentToken();
  await api("POST", { token, previous: readSaved()?.token });
  localStorage.setItem(KEY, JSON.stringify({ owner, token }));
  window.dispatchEvent(new Event(SUBSCRIBED_EVENT)); // 主催者ログイン中なら、主催者宛ての登録もやり直す
}

// 主催者ログイン中の端末で通知が ON なら、主催者宛ての通知先として登録する(許可の画面は出さない)。
export async function syncAdminPush() {
  if (detectSupport() !== "ready" || Notification.permission !== "granted" || !readSaved()) return;
  const token = await currentToken();
  await fetch("/api/push/admin", { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "playce" }, body: JSON.stringify({ token }) });
}

// この端末の対応状況(pushSupport の入力をブラウザから集める)。
export function detectSupport(): PushSupport {
  return pushSupport({
    configured: !!(VAPID && CONFIG.apiKey && CONFIG.messagingSenderId),
    userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints,
    standalone: window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true,
    hasServiceWorker: "serviceWorker" in navigator, hasPushManager: "PushManager" in window, hasNotification: "Notification" in window,
    permission: "Notification" in window ? Notification.permission : "default",
  });
}

// この端末で、この会員が通知を ON にしているか(PushToggle と同じ判定)。
export const isSubscribedHere = (owner: string) => "Notification" in window && Notification.permission === "granted" && readSaved()?.owner === owner;
