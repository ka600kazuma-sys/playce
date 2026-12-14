"use server";
import { record } from "@/lib/repo/adminAudit";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/session";
import { parsePushTarget, pushMessageProblem, targetValue } from "@/lib/domain/push";
import { allow } from "@/lib/repo/ratelimit";
import { sendPush, type SendResult } from "@/lib/repo/push";

// 管理用の Server Action は、必ず requireAdmin() で始める(画面を隠すだけでは保護にならない)。
const ERRORS = { invalid: "入力内容を確認してください。", no_event: "この開催は宛先にできません。", duplicate: "この通知は、すでに送信を受け付けています。下の履歴を確認してください。", empty: "通知を受け取れる端末がありません。" } as const;

export async function sendPushAction(fd: FormData) {
  const admin = await requireAdmin();
  const target = parsePushTarget(String(fd.get("target") ?? ""));
  const go = (q: string): never => redirect(`/admin/push?target=${encodeURIComponent(target ? targetValue(target) : "all")}&${q}`);
  const fail = (m: string) => go(`err=${encodeURIComponent(m)}`);
  const title = String(fd.get("title") ?? ""), body = String(fd.get("body") ?? "");
  const problem = !target ? ERRORS.invalid : fd.get("confirm") !== "yes" ? "確認のチェックを入れてください。" : pushMessageProblem({ title, body });
  if (problem) fail(problem);
  if (!(await allow("pushsend", "admin"))) fail("短時間に送信が集中しています。しばらくしてからもう一度お試しください。");
  let r: SendResult;
  try { r = await sendPush({ sendId: String(fd.get("sendId") ?? ""), target: target!, title, body, by: admin.name }); }
  catch { return fail("送信を完了できませんでした。二重に送らないよう、先に下の履歴を確認してください。"); }
  if (r.result !== "ok") return fail(ERRORS[r.result]);
  await record(admin, "message", `通知「${title.trim()}」を送信(成功${r.successCount}件・失敗${r.failureCount}件)`);
  go(`sent=${r.successCount}&failed=${r.failureCount}`);
}
