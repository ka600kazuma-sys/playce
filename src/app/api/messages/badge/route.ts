import { cookies } from "next/headers";
import { getAdmin } from "@/lib/auth/session";
import { badgeFor } from "@/lib/repo/messages";

export const dynamic = "force-dynamic";

// ヘッダーのメッセージ入口の件数。主催者セッション or 自分の msg_* Cookie の分だけを返す(本人のブラウザ専用)。
const HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", Vary: "Cookie" };
export async function GET() {
  try {
    const isAdmin = await getAdmin().then((a) => !!a, () => false);
    const jar = await cookies();
    const tokens = isAdmin ? [] : jar.getAll().filter((c) => c.name.startsWith("msg_")).map((c) => c.value);
    const b = await badgeFor(isAdmin, tokens);
    return Response.json({ kind: b.kind, count: b.count, href: b.href }, { headers: HEADERS });
  } catch {
    return Response.json({ kind: "member", count: 0, href: "/contact" }, { headers: HEADERS }); // 取れなくても画面は使える
  }
}
