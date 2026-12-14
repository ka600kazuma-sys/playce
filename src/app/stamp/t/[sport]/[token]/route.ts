import { redirect } from "next/navigation";
import { allow, requestIp } from "@/lib/repo/ratelimit";
import { verifyOldTag } from "@/lib/repo/checkin";

export const dynamic = "force-dynamic";

// 会場に書き込み済みのNFCタグ・QRのURL。2026-12-14から、受付(/checkin)の入口として使う(タグの書き直しは不要)。
// このURL自体では何も記録しない。受付の条件(時間・ON/OFF・二重防止)は /checkin が確かめる。署名が合わなければ、終了の案内を出す。
export async function GET(_req: Request, ctx: { params: Promise<{ sport: string; token: string }> }) {
  const { sport, token } = await ctx.params;
  let to: string;
  try {
    if (!(await allow("checkin", await requestIp()))) to = "/checkin?r=busy";
    else to = (await verifyOldTag(sport, token)) ? `/checkin?s=${sport}` : "/stamp?tap=retired";
  } catch { to = "/checkin"; } // 確認に失敗しても、受付の画面は使える(タグの署名は、受付の条件ではない)
  redirect(to);
}
