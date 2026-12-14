"use server";
import { record, venueName } from "@/lib/repo/adminAudit";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/session";
import { deleteVenue, setVenue } from "@/lib/repo/venues";

const back = (q: string): never => redirect(`/admin/venues${q}`);

// 会場の地図リンクの登録・更新。名前と、GoogleマップのURLはサーバーで検証する。
export async function saveVenueAction(fd: FormData) {
  const admin = await requireAdmin();
  let r: Awaited<ReturnType<typeof setVenue>> | null = null;
  try { r = await setVenue(String(fd.get("name") ?? ""), String(fd.get("mapUrl") ?? ""), admin.name); } catch { r = null; }
  if (!r) return back("?err=" + encodeURIComponent("処理できませんでした。時間をおいて、もう一度お試しください。"));
  if (r.ok) await record(admin, "setting", `会場「${String(fd.get("name") ?? "").trim()}」の地図リンクを保存`);
  return back(r.ok ? "?ok=1" : "?err=" + encodeURIComponent(r.message));
}

// 登録の削除(削除すると、その会場は、会場名でのGoogleマップ検索リンクに戻る)。
export async function deleteVenueAction(id: string, fd: FormData) {
  const admin = await requireAdmin();
  if (fd.get("confirm") !== "on") return back("?err=" + encodeURIComponent("削除の確認にチェックを入れてください。"));
  const name = await venueName(id); // 削除の前に読んでおく
  let ok = false;
  try { ok = await deleteVenue(id, admin.name); } catch { ok = false; }
  if (ok) await record(admin, "setting", `会場「${name}」の地図リンクを削除`);
  return back(ok ? "?ok=2" : "?err=" + encodeURIComponent("削除できませんでした。"));
}
