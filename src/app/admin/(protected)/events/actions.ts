"use server";
import { eventName, record } from "@/lib/repo/adminAudit";
import { redirect } from "next/navigation";
import { requireAdmin, requireOwner } from "@/lib/auth/session";
import { eventSchema, type EventInput, PUBLIC_STATUSES } from "@/lib/domain/events";
import { fromLocalInput } from "@/lib/format";
import { createEvents, deleteEvent, getEventAny, updateEvent } from "@/lib/repo/adminEvents";

const STATUS: Record<string, string> = { published: "公開中", draft: "下書き", hidden: "非表示", cancelled: "中止", postponed: "延期" };
const status = (s: string) => STATUS[s] ?? s;
const txt = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

// staff=副主催者は金額を扱わない(画面に欄がなく、送られてきても使わない)。
function parse(fd: FormData, staff: boolean) {
  const cap = txt(fd, "capacity");
  return eventSchema.safeParse({
    title: txt(fd, "title"), sport: txt(fd, "sport"), venue: txt(fd, "venue"),
    startAt: fromLocalInput(txt(fd, "startAt")), endAt: fromLocalInput(txt(fd, "endAt")),
    feeYen: staff ? 0 : Number(txt(fd, "feeYen") || "0"), capacity: cap === "" ? null : Number(cap),
    stampMultiplier: staff ? 1 : Number(txt(fd, "stampMultiplier") || "1"), belongings: txt(fd, "belongings"), notes: txt(fd, "notes"), status: txt(fd, "status"),
  });
}
const back = (path: string, msg: string): never => redirect(`${path}?err=${encodeURIComponent(msg)}`);

export async function createEventAction(fd: FormData) {
  const admin = await requireAdmin();
  const staff = admin.role !== "owner";
  const p = parse(fd, staff);
  if (!p.success) return back("/admin/events/new", p.error.issues[0].message);
  // 副主催者の新規作成は参加費が未設定(0円)のため、下書きにする。主催者が参加費を確認して公開する。
  if (staff && PUBLIC_STATUSES.includes(p.data.status)) p.data.status = "draft";
  const weeks = Math.min(Math.max(Number(txt(fd, "repeatWeeks") || "0"), 0), 26);
  const seriesId = weeks > 0 ? crypto.randomUUID() : undefined;
  const list: EventInput[] = [];
  for (let i = 0; i <= weeks; i++) {
    const shift = (iso: string) => new Date(new Date(iso).getTime() + i * 7 * 24 * 3600 * 1000).toISOString();
    list.push({ ...p.data, startAt: shift(p.data.startAt), endAt: shift(p.data.endAt), ...(seriesId ? { seriesId } : {}) });
  }
  let ids: string[];
  try {
    ids = await createEvents(list, admin.name);
  } catch {
    return back("/admin/events/new", "保存できませんでした。時間をおいて再度お試しください。");
  }
  await record(admin, "event", `イベント「${p.data.title}」を作成(${status(p.data.status)}${ids.length > 1 ? `・毎週${ids.length}件` : ""})`);
  redirect(weeks > 0 ? "/admin/events" : `/admin/events/${ids[0]}?done=1`);
}

export async function updateEventAction(id: string, fd: FormData) {
  const admin = await requireAdmin();
  const staff = admin.role !== "owner";
  const p = parse(fd, staff);
  if (!p.success) return back(`/admin/events/${id}`, p.error.issues[0].message);
  const cur = await getEventAny(id);
  const data = { ...p.data, ...(cur?.seriesId ? { seriesId: cur.seriesId } : {}) };
  let r;
  try { r = await updateEvent(id, data, admin.name, { staff }); }
  catch { return back(`/admin/events/${id}`, "保存できませんでした。時間をおいて再度お試しください。"); }
  if (r === "not_found") return back("/admin/events", "イベントが見つかりません。");
  if (r === "needs_fee") return back(`/admin/events/${id}`, "この開催は、まだ公開の準備ができていません。権限のある人に公開を依頼してください。");
  await record(admin, "event", `イベント「${data.title}」を編集${cur && cur.status !== data.status ? `(公開状態: ${status(cur.status)}→${status(data.status)})` : ""}`);
  redirect(`/admin/events/${id}?done=1`);
}

// 複製: 内容を引き継いだ下書きを作る(日時は同じ。編集画面で変更する)
export async function duplicateEventAction(id: string) {
  const admin = await requireAdmin();
  const cur = await getEventAny(id);
  if (!cur) return back("/admin/events", "イベントが見つかりません。");
  const { id: _omit, seriesId: _s, ...rest } = cur;
  void _omit; void _s;
  const [newId] = await createEvents([{ ...rest, title: `${cur.title}（コピー）`, status: "draft", ...(admin.role === "owner" ? {} : { stampMultiplier: 1 as const }) }], admin.name);
  await record(admin, "event", `イベント「${cur.title}」を複製して下書きを作成`);
  redirect(`/admin/events/${newId}?done=1`);
}

// 削除。確認のチェックがなければ実行しない。入金・経費・会計確定の記録があるイベントは、サーバー側でも拒否する。
export async function deleteEventAction(id: string, fd: FormData) {
  const admin = await requireOwner();
  if (fd.get("confirm") !== "on") return back(`/admin/events/${id}/delete`, "「元に戻せないことを理解しました」にチェックを入れてください。");
  const name = await eventName(id); // 削除の前に読んでおく
  let r;
  try { r = await deleteEvent(id, admin.name); } catch { return back(`/admin/events/${id}/delete`, "削除できませんでした。時間をおいて再度お試しください。"); }
  if (r === "blocked") return back(`/admin/events/${id}/delete`, "入金・経費・会計確定の記録があるため、削除できません。");
  if (r === "not_found") return back("/admin/events", "イベントが見つかりません。");
  await record(admin, "event", `${name}を削除`);
  redirect("/admin/events?deleted=1");
}
