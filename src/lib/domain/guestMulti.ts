// まとめて申込(/g/multi)の対象と、結果の整理。申込そのものは既存のゲスト申込(/api/guest/reserve)がイベントごとに行う。
// 対象は、これから開催される公開中のイベントを自動で選ぶ(中止・延期・下書き・非表示・開始済みは出さない)。近い順。
// 選べるのは MULTI_MAX 件まで(ゲスト予約はIPごとに10分で10回まで=ratelimit の guestres)。
// 並べるのは MULTI_LIST_MAX 件まで(空き確認の読み取りを抑える)。満員の回があっても、その先の空きのある回が隠れないように、選ぶ上限より多くする。
export const MULTI_MAX = 10;
export const MULTI_LIST_MAX = 30;
export function pickMultiEvents<T extends { status: string; startAt: string }>(events: readonly T[], now: number): T[] {
  return events.filter((e) => e.status === "published" && Date.parse(e.startAt) > now)
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt)).slice(0, MULTI_LIST_MAX);
}

// 表示だけの上書き(登録データは変えない)。1/10 は登録上のタイトルが「バレーボール」だが、バドミントンも同時開催のため。
export const MULTI_TITLE_OVERRIDE: Readonly<Record<string, string>> = { CFHiijljga5C5BAiAcDg: "バドミントン・バレーボール" };
export const multiTitle = (id: string, title: string) => MULTI_TITLE_OVERRIDE[id] ?? title;

export type MultiOutcome = { ok: true; reservationNo: string; path: string; replay: boolean } | { ok: false; code: string; message?: string };

// 1イベントぶんの送信本文(既存APIと同じ形)。同行者は、そのイベントの分だけ。空の行は送らない。
export function buildReserveBody(a: { eventId: string; nickname: string; key: string; companions: readonly string[]; heardFrom: string; website: string }) {
  return { eventId: a.eventId, nickname: a.nickname, key: a.key, members: a.companions.map((r) => r.trim()).filter((r) => r !== ""), website: a.website, heardFrom: a.heardFrom };
}

export const FAIL_MSG: Record<string, string> = {
  full: "満員のため、予約できていません。", closed: "受付を終了しているため、予約できていません。", not_found: "このイベントは受付していないため、予約できていません。",
  busy: "短時間に操作が集中しています。予約できていません。しばらくしてからもう一度お試しください。",
  already_cancelled: "この申し込みはキャンセル済みです。予約できていません。",
  idem_conflict: "予約できていません。画面を開き直して、もう一度お試しください。", invalid: "入力内容を確認してください。予約できていません。", forbidden: "予約できていません。画面を開き直して、もう一度お試しください。",
  unknown: "通信できなかったため、予約できたか確認できていません。もう一度送ってください(押し直しても二重にはなりません)。",
};
export const failText = (o: { code: string; message?: string }) => (o.message ? `${o.message}(予約できていません)` : FAIL_MSG[o.code] ?? "予約できていません。");

// 全体の結果。成功は ok:true が返ったものだけ。
export function summarize(ids: readonly string[], results: Readonly<Record<string, MultiOutcome | undefined>>) {
  const okIds = ids.filter((i) => results[i]?.ok === true);
  const failIds = ids.filter((i) => results[i] !== undefined && results[i]!.ok === false);
  return { okIds, failIds, kind: failIds.length === 0 && okIds.length === ids.length && ids.length > 0 ? ("all" as const) : okIds.length > 0 && failIds.length > 0 ? ("partial" as const) : failIds.length > 0 ? ("none" as const) : ("idle" as const) };
}
