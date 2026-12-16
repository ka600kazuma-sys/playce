"use server";
import { couponName, eventName, memberName, paymentYen, record, regName, type AuditCategory } from "@/lib/repo/adminAudit";
import { redirect } from "next/navigation";
import { requireAdmin, requireOwner } from "@/lib/auth/session";
import { getMemberView } from "@/lib/repo/members";
import { adminAddRegistration, adminCancelRegistration } from "@/lib/repo/registrations";
import { applyStampDiscount, type ApplyResult } from "@/lib/repo/stamps";
import { issueTabletCode } from "@/lib/repo/furitasync";
import { setCheckinEnabled } from "@/lib/repo/checkin";
import { decideWalkin } from "@/lib/repo/receptionqr";
import { redeemCoupon, type UseResult } from "@/lib/repo/stampadmin";
import { addWalkIn, recordPayment, setCheckedIn, setFeeOverride, setPublicHidden, setVisit, voidPayment, type OpResult } from "@/lib/repo/reception";
import { parseVisit } from "@/lib/domain/attribution";

const MSG: Record<OpResult, string> = { ok: "", not_found: "対象が見つかりません。", invalid: "入力が正しくないか、支払い額が残額を超えています。", closed: "会計が確定済みのため変更できません。会計画面で確定を解除してください。" };
const go = (id: string, q: string, res: OpResult | "error"): never =>
  redirect(`/admin/events/${id}/reception?${q ? `q=${encodeURIComponent(q)}&` : ""}${res === "ok" ? "ok=1" : `err=${encodeURIComponent(res === "error" ? "処理できませんでした。時間をおいて再度お試しください。" : MSG[res])}`}`);
const num = (v: FormDataEntryValue | null) => Number(String(v ?? "").trim() || "NaN");

// 操作履歴(成功した操作だけ)。key があれば、同じ操作の再送は1件にする。
type Log = [AuditCategory, () => Promise<string>, string?];
const who = async (id: string, regId: string) => `${await eventName(id)}の${await regName(id, regId)}`;

type Fn = (by: string, grant: boolean) => Promise<OpResult>;
async function run(id: string, fd: FormData, log: Log, fn: Fn, guard = requireAdmin): Promise<never> {
  const admin = await guard();
  const q = String(fd.get("q") ?? "").slice(0, 50);
  let res: OpResult | "error";
  try { res = await fn(admin.name, admin.role === "owner"); } catch { res = "error"; }
  if (res === "ok") await record(admin, ...log);
  return go(id, q, res);
}

export async function checkInAction(id: string, regId: string, value: boolean, fd: FormData) {
  return run(id, fd, ["entry", async () => `${await who(id, regId)}を${value ? "受付" : "受付取り消し"}`], (by, grant) => setCheckedIn(id, regId, value, by, grant));
}
export async function payAction(id: string, regId: string, fd: FormData) {
  const key = String(fd.get("key") ?? "");
  return run(id, fd, ["money", async () => `${await who(id, regId)}から${num(fd.get("amount"))}円を受け取り`, `pay_${id}_${key}`], (by) => recordPayment(id, key, [{ regId, amountYen: num(fd.get("amount")) }], by), requireOwner);
}
// まとめ支払い: 選択した人の残額をまとめて受け取る
export async function groupPayAction(id: string, fd: FormData) {
  const allocations = fd.getAll("reg").map(String).map((r) => ({ regId: r, amountYen: num(fd.get(`amount_${r}`)) }));
  const key = String(fd.get("key") ?? "");
  const text = async () => `${await eventName(id)}でまとめて受け取り: ${(await Promise.all(allocations.slice(0, 50).map(async (a) => `${await regName(id, a.regId)}${a.amountYen}円`))).join("、")}`;
  return run(id, fd, ["money", text, `pay_${id}_${key}`], (by) => recordPayment(id, key, allocations, by), requireOwner);
}
export async function voidAction(id: string, paymentId: string, fd: FormData) {
  return run(id, fd, ["money", async () => `${await eventName(id)}の入金${await paymentYen(id, paymentId)}を取り消し`, `void_${id}_${paymentId}`], (by) => voidPayment(id, paymentId, String(fd.get("reason") ?? "").trim(), by), requireOwner);
}
export async function feeAction(id: string, regId: string, fd: FormData) {
  return run(id, fd, ["money", async () => `${await who(id, regId)}の参加費を${num(fd.get("fee"))}円に変更`], (by) => setFeeOverride(id, regId, num(fd.get("fee")), String(fd.get("reason") ?? "").trim(), by), requireOwner);
}
export async function checkinToggleAction(id: string, enabled: boolean, fd: FormData) {
  return run(id, fd, ["entry", async () => `${await eventName(id)}のタグ受付を${enabled ? "ON" : "OFF"}`], (by) => setCheckinEnabled(id, enabled, by), requireOwner);
}
export async function walkInAction(id: string, fd: FormData) {
  return run(id, fd, ["entry", async () => `${await eventName(id)}に飛び入りで${String(fd.get("nickname") ?? "").trim()}さん(${num(fd.get("partySize"))}人)を追加`], (by) => addWalkIn(id, String(fd.get("nickname") ?? "").trim(), num(fd.get("partySize")), by));
}
export async function listVisibilityAction(id: string, regId: string, hidden: boolean, fd: FormData) {
  return run(id, fd, ["entry", async () => `${await who(id, regId)}を公開の参加者一覧${hidden ? "から隠す" : "に表示"}`], (by) => setPublicHidden(id, regId, hidden, by));
}

// 初参加・参加済みの印(受付の担当者も付けられる)。
export async function visitAction(id: string, regId: string, index: number, members: string[], fd: FormData) {
  return run(id, fd, ["entry", async () => `${await who(id, regId)}の初参加・参加済みの印を変更`], (by) => setVisit(id, regId, index, members, parseVisit(fd.get("visit")), by));
}

// ---- 参加者の追加・削除(メンバーの追加は、定員に関係なく「参加確定」。削除は取消で、開始前なら空いた枠にキャンセル待ちが繰り上がる) ----
const MSG2: Record<string, string> = {
  retired: "スタンプ割引は、クーポン方式に変わりました。", ok: "", not_found: "対象が見つかりません。", invalid_state: "この操作はできません(すでに取消済み、または入力が正しくありません)。",
  paid: "入金済みのため削除できません。先に、下の入金履歴で入金を取り消してください。", duplicate: "このメンバーは、すでにこのイベントに申込済みです。",
};
async function runAdmin(id: string, fd: FormData, log: Log, fn: (by: string) => Promise<string>): Promise<never> {
  const admin = await requireAdmin();
  const q = String(fd.get("q") ?? "").slice(0, 50);
  let res: string;
  try { res = await fn(admin.name); } catch { res = "error"; }
  if (res === "ok") await record(admin, ...log);
  const msg = res === "ok" ? "ok=1" : `err=${encodeURIComponent(MSG2[res] ?? "処理できませんでした。時間をおいて再度お試しください。")}`;
  return redirect(`/admin/events/${id}/reception?${q ? `q=${encodeURIComponent(q)}&` : ""}${msg}`);
}

export async function addMemberParticipantAction(id: string, fd: FormData) {
  const text = async () => `${await eventName(id)}に${await memberName(String(fd.get("memberId") ?? ""))}を参加者として追加`;
  return runAdmin(id, fd, ["entry", text], async (by) => {
    const m = await getMemberView(String(fd.get("memberId") ?? ""));
    if (!m) return "not_found";
    return adminAddRegistration(id, { memberId: m.id, nickname: m.nickname, partySize: num(fd.get("partySize")) }, by);
  });
}

export async function removeParticipantAction(id: string, regId: string, fd: FormData) {
  return runAdmin(id, fd, ["entry", async () => `${await who(id, regId)}の参加を取り消し`], async (by) => (fd.get("confirm") === "on" ? adminCancelRegistration(id, regId, by) : "invalid_state"));
}

// スタンプ割引の適用(金額はサーバーで計算し直す。1人分の申込だけ。二重適用しない)。
const STAMP_MSG: Record<ApplyResult, string> = {
  retired: "スタンプ割引は、クーポン方式に変わりました。", ok: "", not_found: "対象が見つかりません。", closed: "会計が確定済みのため変更できません。会計画面で確定を解除してください。",
  no_discount: "この回は、割引がありません。", already: "すでに適用済みです。", group: "同行者がいるため、自動では適用できません。「個別料金を変更」で調整してください。",
  paid: "入金済みの額より低くなるため、適用できません。", off: "スタンプカードがOFFです。",
};
export async function stampDiscountAction(id: string, regId: string, fd: FormData) {
  const admin = await requireOwner();
  const q = String(fd.get("q") ?? "").slice(0, 50);
  let res: ApplyResult | "error";
  try { res = await applyStampDiscount(id, regId, admin.name); } catch { res = "error"; }
  const qs = q ? `q=${encodeURIComponent(q)}&` : "";
  redirect(`/admin/events/${id}/reception?${qs}${res === "ok" ? "ok=1" : `err=${encodeURIComponent(res === "error" ? "処理できませんでした。時間をおいて再度お試しください。" : STAMP_MSG[res])}`}`);
}

// ---- 当日参加(QR)の承認待ち: 承認すると、定員・日時に関係なく受付済みの参加確定で登録する(管理者の追加に制限はない) ----
const to = (id: string, q: string, err?: string): never => redirect(`/admin/events/${id}/reception?${q ? `q=${encodeURIComponent(q)}&` : ""}${err ? `err=${encodeURIComponent(err)}` : "ok=1"}`);
export async function decideWalkinAction(id: string, memberId: string, approve: boolean, fd: FormData) {
  const admin = await requireAdmin();
  const q = String(fd.get("q") ?? "").slice(0, 50);
  let r: string;
  try { r = await decideWalkin(id, memberId, approve, admin.name, Date.now(), admin.role === "owner"); } catch { r = "error"; }
  if (r === "ok") await record(admin, "entry", async () => `${await eventName(id)}の当日参加(${await memberName(memberId)})を${approve ? "承認" : "却下"}`);
  to(id, q, r === "ok" ? undefined : r === "closed" ? "会計が確定済みのため承認できません。" : r === "not_found" ? "対象が見つかりません(すでに処理済みの可能性があります)。" : "処理できませんでした。時間をおいて再度お試しください。");
}
const COUPON_MSG: Record<UseResult, string> = {
  ok: "", not_found: "対象が見つかりません。", not_active: "このクーポンは、すでに使用済みか取り消されています。", expired: "有効期限が切れています。",
  same_day: "このクーポンは、発行されたイベントの当日には使えません(設定で変更できます)。", group: "同行者がいる申込には、自動では適用できません。「個別料金を変更」で調整してください。",
  already_has: "この申込には、すでにクーポンを適用しています(併用はできません)。", closed: "会計が確定済みのため変更できません。", paid: "入金済みの額より低くなるため、適用できません。",
  sport: "別の競技のクーポンです。", invalid: "入力が正しくありません。",
};
export async function useCouponAction(id: string, regId: string, fd: FormData) {
  const admin = await requireOwner();
  const q = String(fd.get("q") ?? "").slice(0, 50);
  let r: UseResult | "error";
  const couponId = String(fd.get("couponId") ?? "");
  try { r = await redeemCoupon(id, regId, couponId, admin.name); } catch { r = "error"; }
  if (r === "ok") await record(admin, "stamp", async () => `${await who(id, regId)}に${await couponName(couponId)}を適用`, `couponuse_${couponId}`);
  to(id, q, r === "ok" ? undefined : r === "error" ? "処理できませんでした。時間をおいて再度お試しください。" : COUPON_MSG[r]);
}

// ふりた用コードの発行(画面に1回表示するだけ。URLには載せない。DBにはハッシュのみ)。
export type TabletCodeState = { code?: string; error?: string };
export async function issueTabletCodeAction(id: string): Promise<TabletCodeState> {
  const admin = await requireOwner();
  try { const r = await issueTabletCode(id, admin.name); if (r) await record(admin, "entry", async () => `${await eventName(id)}のふりた用コードを発行`); return r ? { code: r.code } : { error: "イベントが見つかりません。" }; }
  catch { return { error: "発行できませんでした。時間をおいて再度お試しください。" }; }
}
