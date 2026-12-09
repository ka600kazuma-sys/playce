// Web Push 通知の判定(画面・DBに依存しない純粋関数)。ブラウザ側からも読み込むため、Node 専用の機能は使わない。
export const PUSH_TITLE_MAX = 50;
export const PUSH_BODY_MAX = 200;
export const PUSH_MAX_DEVICES = 10;   // 1会員あたりの端末数。超えたら古い順に外す
export const PUSH_BATCH = 500;        // FCM の1回の送信上限
export const PUSH_DEFAULT_URL = "/";  // 通知をタップしたときの移動先

// FCM の登録トークンの形。長さと文字種だけを確認する(実在するかは、送信時に FCM が判定する)。
export const isPushToken = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9_:-]{20,4096}$/.test(t);

export type PushMessage = { title: string; body: string };
export function pushMessageProblem(m: PushMessage): string | null {
  if (!m.title.trim()) return "タイトルを入力してください";
  if (!m.body.trim()) return "本文を入力してください";
  if (m.title.trim().length > PUSH_TITLE_MAX) return `タイトルは${PUSH_TITLE_MAX}文字以内で入力してください`;
  if (m.body.trim().length > PUSH_BODY_MAX) return `本文は${PUSH_BODY_MAX}文字以内で入力してください`;
  return null;
}

export type PushTarget = { type: "all" } | { type: "event"; eventId: string };
export function parsePushTarget(raw: string): PushTarget | null {
  if (raw === "all") return { type: "all" };
  const m = /^event:([A-Za-z0-9_-]{1,64})$/.exec(raw);
  return m ? { type: "event", eventId: m[1] } : null;
}
export const targetValue = (t: PushTarget) => (t.type === "all" ? "all" : `event:${t.eventId}`);

// 宛先にできる開催: 公開されていて、まだ終わっていないもの(中止・延期のお知らせも送れる)。
export const isUpcomingTarget = (e: { status: string; endAt: string }, now: number) =>
  ["published", "cancelled", "postponed"].includes(e.status) && Date.parse(e.endAt) >= now;

// 開催の申込者: 取消・期限切れを除く、会員に紐づく申込の会員ID(重複なし)。
export function applicantIds(regs: { memberId?: string; status: string }[]): string[] {
  return [...new Set(regs.filter((r) => r.memberId && ["confirmed", "waitlisted", "offered"].includes(r.status)).map((r) => r.memberId!))];
}

// 購読を宛先で絞る。live: その端末のログインが、いまも有効か(ログアウト・引き継ぎ・会員削除の後は false)。
export type SubscriptionRow = { id: string; memberId: string; token: string; updatedAt: number; live: boolean };
export function resolveRecipients(subs: SubscriptionRow[], only: string[] | null) {
  const set = only ? new Set(only) : null;
  const inScope = subs.filter((s) => !set || set.has(s.memberId));
  const targets = inScope.filter((s) => s.live);
  return { targets, stale: inScope.filter((s) => !s.live), members: new Set(targets.map((s) => s.memberId)).size };
}

// 送信失敗のうち、購読を削除してよいもの(端末側で無効になったトークンだけ)。
// invalid-argument や権限の誤りは、本文・設定の問題でも起きるため、削除しない(全員の購読が消えないように)。
const DEAD_CODES = ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"];
export const shouldPrune = (code: string | undefined) => !!code && DEAD_CODES.includes(code);

export function chunk<T>(list: T[], size = PUSH_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// ---- 端末の判定 ----
export type PushEnv = { configured: boolean; userAgent: string; maxTouchPoints: number; standalone: boolean; hasServiceWorker: boolean; hasPushManager: boolean; hasNotification: boolean; permission: string };
export type PushSupport = "unconfigured" | "ios-install" | "unsupported" | "denied" | "ready";
// iPadOS は Mac と同じ UserAgent を名乗るため、タッチ点の数も見る。
export const isIos = (ua: string, maxTouchPoints: number) => /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
export function pushSupport(e: PushEnv): PushSupport {
  if (!e.configured) return "unconfigured";
  if (isIos(e.userAgent, e.maxTouchPoints) && !e.standalone) return "ios-install"; // iPhone は、ホーム画面に追加したアプリだけが受け取れる
  if (!e.hasServiceWorker || !e.hasPushManager || !e.hasNotification) return "unsupported";
  return e.permission === "denied" ? "denied" : "ready";
}

// FCM の送信者ID(プロジェクト番号)は、アプリID「1:番号:web:…」に含まれる。公開してよい値。
export const senderIdFromAppId = (appId: string | undefined) => /^\d+:(\d+):web:/.exec(appId ?? "")?.[1] ?? "";
