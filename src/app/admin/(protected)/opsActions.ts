"use server";
import { redirect } from "next/navigation";
import { requireAdmin, requireOwner } from "@/lib/auth/session";
import { PAY_CHOICES, PAY_LABEL, type PayChoice } from "@/lib/domain/ops";
import { eventName, record, regName } from "@/lib/repo/adminAudit";
import { addExpense, editExpense, voidExpense } from "@/lib/repo/accounting";
import { addManual, deleteManual, grantEventStamp, updatePerson, type PersonPatch } from "@/lib/repo/ops";

// 運営画面の操作。お金・スタンプは requireOwner()。名前だけの追加・名前の修正・手動追加の削除は、受付と同じく requireAdmin()。
const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const num = (fd: FormData, k: string) => Number(s(fd, k) || "NaN");
const choiceOf = (v: string): PayChoice | undefined => PAY_CHOICES.find((c) => c === v);
const back = (eventId: string, tab: "people" | "expenses", res: string): never =>
  redirect(`/admin?e=${encodeURIComponent(eventId)}&tab=${tab}&${res === "ok" ? "ok=1" : `err=${encodeURIComponent(res)}`}#tabs`);
// フォームには、表示したときの値(was_…)を持たせ、変えた項目だけを反映する。
const changed = (fd: FormData, k: string) => fd.has(`was_${k}`) && s(fd, k) !== s(fd, `was_${k}`);
function flags(fd: FormData, patch: PersonPatch) {
  for (const k of ["host", "special"] as const) if (changed(fd, k)) patch[k] = fd.get(k) === "on";
}
async function attempt(fn: () => Promise<string>): Promise<string> {
  try { return await fn(); } catch { return "error"; }
}

export async function addPersonAction(eventId: string, fd: FormData) {
  const admin = await requireAdmin(), money = admin.role === "owner";
  const name = s(fd, "name");
  // お金の項目は、主催者の操作だけ受け取る(画面に無くても、直接の送信を無視する)。
  const input = {
    name, feeYen: money && s(fd, "feeYen") !== "" ? num(fd, "feeYen") : null,
    host: money && fd.get("host") === "on", special: money && fd.get("special") === "on",
    choice: (money && choiceOf(s(fd, "choice"))) || ("unpaid" as PayChoice),
  };
  const res = await attempt(() => addManual(eventId, s(fd, "key"), input, admin.name));
  if (res === "ok") await record(admin, "entry", async () => `${await eventName(eventId)}に運営画面で${name}さんを追加`, `opsadd_${eventId}_${s(fd, "key")}`);
  back(eventId, "people", res);
}

// 支払い状況・チェック・参加費(主催者のみ)。
export async function moneyAction(eventId: string, regId: string, key: string, fd: FormData) {
  const admin = await requireOwner();
  const patch: PersonPatch = {};
  const choice = choiceOf(s(fd, "choice"));
  if (choice) patch.choice = choice;
  flags(fd, patch);
  const res = await attempt(() => updatePerson(eventId, regId, key, patch, admin.name));
  const what = choice ? `支払い状況を${PAY_LABEL[choice]}に変更` : "主催者・特別枠の印を変更";
  if (res === "ok") await record(admin, "money", async () => `${await eventName(eventId)}の${await regName(eventId, regId)}の${what}`);
  back(eventId, "people", res);
}

export async function editPersonAction(eventId: string, regId: string, key: string, fd: FormData) {
  const admin = await requireAdmin(), money = admin.role === "owner";
  const patch: PersonPatch = {};
  if (changed(fd, "name")) patch.name = s(fd, "name");
  if (money) {
    if (changed(fd, "feeYen")) patch.feeYen = num(fd, "feeYen");
    flags(fd, patch);
    const choice = changed(fd, "choice") ? choiceOf(s(fd, "choice")) : undefined;
    if (choice) patch.choice = choice;
  }
  const res = await attempt(() => updatePerson(eventId, regId, key, patch, admin.name));
  if (res === "ok") await record(admin, money ? "money" : "entry", async () => `${await eventName(eventId)}の${await regName(eventId, regId)}の運営リストを編集`);
  back(eventId, "people", res);
}

// 運営リストからの除外・戻す(申込は取り消さない)。
export async function excludeAction(eventId: string, regId: string, key: string, excluded: boolean) {
  const admin = await requireOwner();
  const res = await attempt(() => updatePerson(eventId, regId, key, { excluded }, admin.name));
  if (res === "ok") await record(admin, "entry", async () => `${await eventName(eventId)}の${await regName(eventId, regId)}を運営リスト${excluded ? "から除外" : "に戻した"}`);
  back(eventId, "people", res);
}

export async function deleteManualAction(eventId: string, regId: string) {
  const admin = await requireAdmin();
  const name = await regName(eventId, regId);
  const res = await attempt(() => deleteManual(eventId, regId, admin.name));
  if (res === "ok") await record(admin, "entry", async () => `${await eventName(eventId)}の${name}(運営画面で追加)を削除`);
  back(eventId, "people", res);
}

export async function stampAction(eventId: string, regId: string) {
  const admin = await requireOwner();
  const res = await attempt(() => grantEventStamp(eventId, regId, admin.name));
  if (res === "ok") await record(admin, "stamp", async () => `${await eventName(eventId)}の${await regName(eventId, regId)}にスタンプを付与(運営画面)`, `opsstamp_${eventId}_${regId}`);
  back(eventId, "people", res);
}

export async function addCostAction(eventId: string, fd: FormData) {
  const admin = await requireOwner();
  const res = await attempt(() => addExpense(eventId, s(fd, "key"), { category: "その他", description: s(fd, "description"), amountYen: num(fd, "amount") }, admin.name));
  if (res === "ok") await record(admin, "money", async () => `${await eventName(eventId)}の経費を追加(${num(fd, "amount")}円)`, `expense_${eventId}_${s(fd, "key")}`);
  back(eventId, "expenses", res);
}
export async function editCostAction(eventId: string, expenseId: string, fd: FormData) {
  const admin = await requireOwner();
  const res = await attempt(() => editExpense(eventId, expenseId, { description: s(fd, "description"), amountYen: num(fd, "amount") }, admin.name));
  if (res === "ok") await record(admin, "money", async () => `${await eventName(eventId)}の経費を修正(${num(fd, "amount")}円)`);
  back(eventId, "expenses", res);
}
export async function deleteCostAction(eventId: string, expenseId: string) {
  const admin = await requireOwner();
  const res = await attempt(() => voidExpense(eventId, expenseId, "運営画面で削除", admin.name));
  if (res === "ok") await record(admin, "money", async () => `${await eventName(eventId)}の経費を取り消し`, `expensevoid_${eventId}_${expenseId}`);
  back(eventId, "expenses", res);
}
