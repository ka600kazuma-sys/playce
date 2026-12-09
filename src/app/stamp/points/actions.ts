"use server";
import { revalidatePath } from "next/cache";
import { getMember } from "@/lib/auth/member";
import { allow } from "@/lib/repo/ratelimit";
import { consumeOwnCoupon, type ConsumeResult } from "@/lib/repo/stamps";

export type ConsumeState = ConsumeResult | { result: "login" | "busy" | "error" };

// クーポンを使う。対象は、ログイン中の本人のクーポンだけ(メンバーIDはセッションから取る。画面の値はクーポンIDだけ)。
export async function consumeCouponAction(couponId: string): Promise<ConsumeState> {
  const m = await getMember();
  if (!m) return { result: "login" };
  if (!(await allow("couponuse", m.id))) return { result: "busy" };
  let r: ConsumeState;
  try { r = await consumeOwnCoupon(m.id, String(couponId)); } catch { r = { result: "error" }; }
  revalidatePath("/stamp/points");
  return r;
}
