"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getMember, setMemberCookie } from "@/lib/auth/member";
import { guestNicknameSchema, isGuestTokenShape } from "@/lib/domain/guest";
import { newToken } from "@/lib/domain/registration";
import { isStampSport } from "@/lib/domain/stamps";
import { checkInGuest, checkInMember, checkinBoard, type CheckinResult } from "@/lib/repo/checkin";
import { createMember, createMemberSession } from "@/lib/repo/members";
import { allow, requestIp } from "@/lib/repo/ratelimit";

const GUEST_COOKIE = "playce_checkin";
const BUSY = "短時間に操作が集中しています。少し待って、もう一度お試しください。";
const text = (fd: FormData, k: string) => String(fd.get(k) ?? "");

// 結果は /checkin に戻して表示する(表示する内容は、画面側が保存されている状態から作る)。
function back(sport: string, q: Record<string, string>): never {
  const p = new URLSearchParams(isStampSport(sport) ? { s: sport, ...q } : q);
  redirect(`/checkin?${p}`);
}
const guestToken = async () => { const v = (await cookies()).get(GUEST_COOKIE)?.value; return isGuestTokenShape(v) ? v : null; };
const eventIdOf = (fd: FormData) => { const v = text(fd, "eventId"); return /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : ""; };

// 会員の受付(画面を開くと自動で送られる)。
export async function checkInAction(fd: FormData) {
  const sport = text(fd, "s"), eventId = eventIdOf(fd);
  const member = await getMember();
  if (!member) back(sport, {});
  if (!(await allow("checkin", await requestIp()))) back(sport, { r: "busy", e: eventId });
  let r: CheckinResult | "error";
  try { r = await checkInMember(member!.id, eventId, await guestToken()); } catch { r = "error"; }
  back(sport, { r, e: eventId });
}

// ニックネームだけで参加。
export async function guestCheckInAction(fd: FormData) {
  const sport = text(fd, "s"), eventId = eventIdOf(fd);
  const fail = (m: string): never => back(sport, { err: m });
  if (text(fd, "website") !== "") fail("受け付けできませんでした。");
  const ip = await requestIp();
  if (!(await allow("checkin", ip)) || !(await allow("checkinnew", ip))) fail(BUSY);
  const nick = guestNicknameSchema.safeParse(text(fd, "nickname"));
  if (!nick.success) fail(nick.error.issues[0].message);
  const token = (await guestToken()) ?? newToken().token;
  (await cookies()).set(GUEST_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/checkin", maxAge: 30 * 24 * 3600 });
  let r: CheckinResult | "error";
  try { r = await checkInGuest(eventId, nick.data!, token); } catch { r = "error"; }
  back(sport, { r, e: eventId });
}

// アプリ登録して参加。登録の内容は /signup と同じ(ニックネーム+パスワード)。受付時間内だけ使える。
export async function signupCheckInAction(fd: FormData) {
  const sport = text(fd, "s"), eventId = eventIdOf(fd);
  const fail = (m: string): never => back(sport, { err: m });
  if (text(fd, "website") !== "") fail("登録できませんでした。");
  if (!(await allow("checkinnew", await requestIp()))) fail(BUSY);
  if (text(fd, "password") !== text(fd, "again")) fail("パスワードの確認入力が一致しません。");
  let made;
  try {
    // この回数制限は /signup より緩いため、受付中のイベントがあるときだけ登録できる。
    if (!(await checkinBoard()).open.some((e) => e.id === eventId)) made = null;
    else made = await createMember(text(fd, "nickname"), text(fd, "password"), "self");
  } catch { return fail("登録できませんでした。時間をおいて再度お試しください。"); }
  if (made === null) back(sport, { r: "closed", e: eventId });
  if (!made.ok) fail(made.message);
  const id = (made as { ok: true; id: string }).id;
  await setMemberCookie((await createMemberSession(id)).token);
  let r: CheckinResult | "error";
  try { r = await checkInMember(id, eventId, await guestToken(), Date.now(), { claim: text(fd, "claim") === "1" }); } catch { r = "error"; }
  back(sport, { r, e: eventId });
}
