// まとめて申込(/g/multi)の対象と、結果の整理。申込そのものは既存のゲスト申込(/api/guest/reserve)がイベントごとに行う。
// 試作: 対象は固定の5件(既存の /g/{ID} と同じイベントID)。

export const MULTI_EVENT_IDS = [
  "M8MwTtJ51qQzyz9Thxpr", // 12/22 バドミントン 大和工業アリーナ
  "8QQRpAN59VynDc69NSgs", // 1/5 バレーボール ひめじスーパーアリーナ
  "CFHiijljga5C5BAiAcDg", // 1/10 バドミントン・バレーボール 香寺スポーツセンター
  "fPT1nId16yaY6HUQKGDQ", // 1/25 バレーボール 総合スポーツ会館
  "UiOB9ieVvvjYLRmMf3Ej", // 1/28 バドミントン 花北体育館
] as const;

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
