import { NextResponse, type NextRequest } from "next/server";
import { opsPreview, PREVIEW_ROLE_COOKIE } from "@/lib/preview/mode";

// プレビュー中だけ有効。表示する権限を切り替える(?as=staff でお金に関係しない操作だけの画面)。
export async function GET(req: NextRequest) {
  if (!opsPreview()) return new NextResponse(null, { status: 404 });
  const staff = req.nextUrl.searchParams.get("as") === "staff";
  const res = new NextResponse(null, { status: 303, headers: { Location: "/admin" } });
  res.cookies.set(PREVIEW_ROLE_COOKIE, staff ? "staff" : "owner", { path: "/", sameSite: "lax", httpOnly: true });
  return res;
}
