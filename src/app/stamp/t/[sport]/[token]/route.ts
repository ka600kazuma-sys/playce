import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

// 廃止した会場タグ(NFC・QR)のURL(2026-12-09)。書き込み済みのタグが残っていても、何も付けず・何も読まず、終了の案内だけを出す。
export function GET() {
  redirect("/stamp?tap=retired");
}
