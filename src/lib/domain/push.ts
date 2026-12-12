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

// ---- 初回の案内(通知をONにしますか?)----
// 端末ごとの選択の記録(localStorage)。どの選択でも、この端末では二度と出さない(期限による再表示はしない)。
export const OPTIN_KEY = "playce_push_optin";
export type OptinChoice = "on" | "later";
export const parseOptinRecord = (raw: string | null): { choice: OptinChoice; at: number } | null => {
  try {
    const v = JSON.parse(raw ?? "null");
    return v && (v.choice === "on" || v.choice === "later") && typeof v.at === "number" ? v : null;
  } catch { return null; }
};
export type OptinInput = {
  loggedIn: boolean;                       // 参加者としてログイン中か
  path: string;                            // 表示中の画面(トップ「/」だけで出す)
  support: PushSupport | "checking";
  subscribed: boolean;                     // この端末でこの会員が ON 済み
  dismissed: boolean;                      // 選択の記録がある
};
export type OptinView = "none" | "ask" | "ios-install";
export function optinView(i: OptinInput): OptinView {
  if (!i.loggedIn || i.path !== "/" || i.dismissed || i.subscribed) return "none";
  if (i.support === "ready") return "ask";
  if (i.support === "ios-install") return "ios-install";
  return "none"; // 準備中・非対応・拒否済み・確認中は出さない
}

// ---- 新しい開催の自動通知 ----
// events/{id}.pushNotifiedAt(数値・ミリ秒)= 通知の判断が済んだ印。一度付いたら二度と通知しない。
// 最初の公開(新規作成が公開 / 下書き・非表示 → 公開)だけが対象。以前に一度でも公開されていた開催は対象外。
export type NotifyDecisionInput = {
  prevStatus: string | null;     // 作成時は null
  nextStatus: string;
  pushNotifiedAt: number | null | undefined;
  everPublished: boolean;        // 履歴に「公開 → 他の状態」への変更がある(以前に公開されていた)
  endAt: string;                 // すでに終わった開催は知らせない
  now: number;
};
export function shouldNotifyNewEvent(i: NotifyDecisionInput): boolean {
  if (i.nextStatus !== "published") return false;
  if (i.prevStatus !== null && i.prevStatus !== "draft" && i.prevStatus !== "hidden") return false; // 公開中の編集・中止/延期からの戻しは対象外
  if (i.pushNotifiedAt) return false;
  if (i.everPublished) return false;
  return Date.parse(i.endAt) >= i.now;
}

const JST = "Asia/Tokyo";
const SPORT_NAME: Record<string, string> = { badminton: "バドミントン", volleyball: "バレーボール", other: "その他" };
// 「12/17(木) 19:00〜 バレーボール＠総合スポーツ会館」
export function newEventLine(e: { sport: string; venue: string; startAt: string }): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("ja-JP", { timeZone: JST, month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(e.startAt)).map((x) => [x.type, x.value]));
  return `${p.month}/${p.day}(${p.weekday}) ${p.hour}:${p.minute}〜 ${SPORT_NAME[e.sport] ?? e.sport}＠${e.venue}`;
}
// 1件ならその内容、複数(定期開催のまとめ作成)なら1通にまとめる。
export function newEventMessage(events: { id: string; sport: string; venue: string; startAt: string }[]): (PushMessage & { url: string }) | null {
  if (events.length === 0) return null;
  const sorted = [...events].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  const first = sorted[0];
  const one = sorted.length === 1;
  const body = (one ? newEventLine(first) : `${newEventLine(first)} ほか${sorted.length - 1}件`).slice(0, PUSH_BODY_MAX);
  return { title: one ? "新しい開催が追加されました" : `新しい開催が${sorted.length}件追加されました`, body, url: one ? `/events/${first.id}` : "/" };
}
