// 開催の中止・延期・再開・内容変更の判定と、本人画面の表示・通知文(画面・保存に依存しない純粋関数)。
import { PUSH_BODY_MAX, newEventLine } from "./push.ts";

export type ChangeKind = "cancelled" | "postponed" | "reopened" | "changed";
export type ChangeNotice = { seq: number; at: number; kind: ChangeKind; fields: string[] };
type Ev = { status: string; startAt: string; endAt: string; venue: string };

const time = (iso: string) => new Date(iso).getTime();
export function changedFields(prev: Ev, next: Ev): string[] {
  return [
    ...(time(prev.startAt) !== time(next.startAt) || time(prev.endAt) !== time(next.endAt) ? ["日時"] : []),
    ...(prev.venue !== next.venue ? ["会場"] : []),
  ];
}
// 申込者に知らせる変更かどうか。料金は、申込済みの人の料金が変わらないため対象外。下書き・非表示にする操作、終わった開催は知らせない。
export function classifyChange(prev: Ev, next: Ev, now: number): ChangeKind | null {
  if (time(next.endAt) < now) return null;
  if (next.status === "cancelled") return prev.status !== "cancelled" ? "cancelled" : null;
  if (next.status === "postponed") return prev.status !== "postponed" ? "postponed" : null;
  if (next.status !== "published") return null;
  if (prev.status === "cancelled" || prev.status === "postponed") return "reopened";
  return changedFields(prev, next).length ? "changed" : null;
}

const HEADING: Record<ChangeKind, string> = { cancelled: "開催中止のお知らせ", postponed: "開催延期のお知らせ", reopened: "開催再開のお知らせ", changed: "開催内容が変わりました" };
export function changeMessage(kind: ChangeKind, fields: string[], e: { id: string; sport: string; venue: string; startAt: string }) {
  const note = kind === "changed" ? `(${fields.join("・")}を変更)` : "";
  return { title: HEADING[kind], body: `${newEventLine(e)}${note}`.slice(0, PUSH_BODY_MAX), url: `/events/${e.id}/mine` };
}
export const promotedMessage = (e: { id: string; sport: string; venue: string; startAt: string }) =>
  ({ title: "キャンセル待ちが繰り上がりました", body: `参加するかどうかの回答をお願いします。${newEventLine(e)}`.slice(0, PUSH_BODY_MAX), url: `/events/${e.id}/mine` });
export const reminderMessage = (e: { id: string; sport: string; venue: string; startAt: string }) =>
  ({ title: "明日は開催日です", body: newEventLine(e).slice(0, PUSH_BODY_MAX), url: `/events/${e.id}/mine` });

// 日本時間の「翌日」に開催されるか(前日リマインドの対象)。
const jstDay = (ms: number) => Math.floor((ms + 9 * 3600e3) / 864e5);
export const startsTomorrow = (startAt: string, now: number) => jstDay(time(startAt)) === jstDay(now) + 1;

// ---- 本人の画面の表示 ----
const REG_LABEL: Record<string, string> = {
  confirmed: "参加確定", waitlisted: "キャンセル待ち", offered: "繰上げ(参加の意思確認中)", cancelled: "キャンセル済み", expired: "回答期限切れ",
};
const live = (s: string) => s === "confirmed" || s === "waitlisted" || s === "offered";
// 開催が中止・延期のときは、「参加確定」などと表示しない(取り消した申込は、そのまま)。
export function statusLabel(regStatus: string, eventStatus?: string): string {
  if (live(regStatus)) {
    if (eventStatus === "cancelled") return "開催中止";
    if (eventStatus === "postponed") return "開催延期";
  }
  return REG_LABEL[regStatus] ?? regStatus;
}
export function eventAlert(eventStatus: string | undefined, notice: ChangeNotice | null | undefined, appliedAt: number): string | null {
  if (eventStatus === "cancelled") return "この開催は中止になりました。お支払いなどの扱いは、主催者に確認してください。";
  if (eventStatus === "postponed") return "この開催は延期になりました。日程が決まり次第お知らせします。";
  if (!notice || notice.at <= appliedAt) return null; // 申込より前の変更は、申込時点で反映されている
  if (notice.kind === "reopened") return "中止・延期になっていた開催が、再開されます。日時と会場を確認してください。";
  if (notice.kind === "changed") return `開催内容が変更されました(${notice.fields.join("・")})。最新の内容を確認してください。`;
  return null;
}
