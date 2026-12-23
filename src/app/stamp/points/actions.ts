"use server";
import { revalidatePath } from "next/cache";
import { getMember } from "@/lib/auth/member";
import { allow } from "@/lib/repo/ratelimit";
import { consumeOwnCoupon, type ConsumeResult } from "@/lib/repo/stamps";
import { SELF_NAME } from "@/lib/domain/adminAccount";
import { couponName, record } from "@/lib/repo/adminAudit";
import { notifyAdminsOfCouponUse, notifySignupWithin } from "@/lib/repo/adminPush";

export type ConsumeState = ConsumeResult | { result: "login" | "busy" | "error" };

// クーポンを使う。対象は、ログイン中の本人のクーポンだけ(メンバーIDはセッションから取る。画面の値はクーポンIDだけ)。
export async function consumeCouponAction(couponId: string): Promise<ConsumeState> {
  const m = await getMember();
  if (!m) return { result: "login" };
  if (!(await allow("couponuse", m.id))) return { result: "busy" };
  let r: ConsumeState;
  try { r = await consumeOwnCoupon(m.id, String(couponId)); } catch { r = { result: "error" }; }
  if (r.result === "ok") {
    await record(SELF_NAME, "stamp", async () => `${m.nickname}さんが${await couponName(String(couponId))}を使用`, `couponuse_${couponId}`);
    await notifySignupWithin(notifyAdminsOfCouponUse(m.nickname, r, r.usedAt)); // 使用は確定済み。通知の失敗は結果に影響しない
  }
  revalidatePath("/stamp/points");
  return r;
}
