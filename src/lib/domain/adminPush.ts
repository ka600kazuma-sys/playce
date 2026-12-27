// 主催者宛て通知の判定(画面・DBに依存しない純粋関数)。
export const MESSAGE_PUSH_INTERVAL_MS = 5 * 60 * 1000; // 同じスレッドの連続投稿は、この間は1通にまとめる

// 通知文は固定。本文・ニックネームは入れない(ロック画面に表示されるため)。
export const MESSAGE_PUSH = { title: "PLAYCE", body: "新しいメッセージがあります", url: "/admin/messages" } as const;

export const shouldNotifyMessage = (lastAt: number | undefined, now: number) => !lastAt || now - lastAt >= MESSAGE_PUSH_INTERVAL_MS;

// 主催者宛ての端末は、登録したときの主催者ログインが有効な間だけ対象(期限とパスワードの版)。
export const isLiveAdminSession = (s: { expiresAt: number; pwv: string } | undefined, pwv: string, now: number) => !!s && s.expiresAt > now && s.pwv === pwv;

// 参加申込の通知(主催者宛て)。開催日・競技・申込者ニックネーム・人数を入れる。
// 新着メッセージの通知(固定文)と違い、申込者の識別に必要なためニックネームを含む。宛先は主催者の端末だけ。
const SIGNUP_SPORT: Record<string, string> = { badminton: "バドミントン", volleyball: "バレーボール", other: "その他" };
const JST_WEEK = ["日", "月", "火", "水", "木", "金", "土"];
export function signupPush(ev: { id: string; startAt: string; sport: string }, nickname: string, partySize: number, waitlisted = false) {
  const t = new Date(Date.parse(ev.startAt) + 9 * 3600e3); // 日本時間
  const date = `${t.getUTCMonth() + 1}/${t.getUTCDate()}(${JST_WEEK[t.getUTCDay()]})`;
  const nick = Array.from(nickname).slice(0, 20).join("");
  return {
    title: waitlisted ? "PLAYCE 新しい申込(キャンセル待ち)" : "PLAYCE 新しい参加申込",
    body: `${date} ${SIGNUP_SPORT[ev.sport] ?? "その他"} ${nick}さん ${partySize}名`,
    url: `/admin/events/${ev.id}`,
  };
}

// クーポン使用の通知(主催者宛て)。ニックネーム・クーポン内容・使用日時(日本時間)だけを入れる。
export function couponUsePush(nickname: string, coupon: { kind: "discount" | "free"; yen: number }, usedAt: number) {
  const t = new Date(usedAt + 9 * 3600e3);
  const when = `${t.getUTCMonth() + 1}/${t.getUTCDate()}(${JST_WEEK[t.getUTCDay()]}) ${t.getUTCHours()}:${String(t.getUTCMinutes()).padStart(2, "0")}`;
  const content = coupon.kind === "free" ? "参加費1回無料" : `${coupon.yen}円引き`;
  return { title: "PLAYCE クーポン使用", body: `${Array.from(nickname).slice(0, 20).join("")}さん ${content} ${when}使用`, url: "/admin" };
}
