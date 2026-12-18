import { getAdmin } from "@/lib/auth/session";
import { searchMembers } from "@/lib/repo/stampadmin";

export const dynamic = "force-dynamic";

// 主催者が遠隔でスタンプを付与するときの、会員検索オートコンプリート用。
// スタンプ付与は主催者だけの操作なので、副主催者・未ログインには候補を返さない。
const HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", Vary: "Cookie" };

export async function GET(request: Request) {
  const admin = await getAdmin().catch(() => null);
  if (!admin) return Response.json({ error: "unauthorized" }, { status: 401, headers: HEADERS });
  if (admin.role !== "owner") return Response.json({ error: "forbidden" }, { status: 403, headers: HEADERS });

  const q = (new URL(request.url).searchParams.get("q") ?? "").slice(0, 30);
  if (!q.trim()) return Response.json({ members: [] }, { headers: HEADERS });

  try {
    return Response.json({ members: await searchMembers(q, 10) }, { headers: HEADERS });
  } catch {
    return Response.json({ error: "search_failed" }, { status: 500, headers: HEADERS });
  }
}
