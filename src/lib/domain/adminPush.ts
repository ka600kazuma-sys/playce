// 主催者宛て通知の判定(画面・DBに依存しない純粋関数)。
export const MESSAGE_PUSH_INTERVAL_MS = 5 * 60 * 1000; // 同じスレッドの連続投稿は、この間は1通にまとめる

// 通知文は固定。本文・ニックネームは入れない(ロック画面に表示されるため)。
export const MESSAGE_PUSH = { title: "PLAYCE", body: "新しいメッセージがあります", url: "/admin/messages" } as const;

export const shouldNotifyMessage = (lastAt: number | undefined, now: number) => !lastAt || now - lastAt >= MESSAGE_PUSH_INTERVAL_MS;

// 主催者宛ての端末は、登録したときの主催者ログインが有効な間だけ対象(条件は isValidSession と同じ)。
export const isLiveAdminSession = (s: { expiresAt: number; pwv: string } | undefined, pwv: string, now: number) => !!s && s.expiresAt > now && s.pwv === pwv;
