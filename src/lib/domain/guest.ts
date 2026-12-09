import { createHash, createHmac, randomInt } from "node:crypto";
import { z } from "zod";
import type { EventInput } from "./events.ts";
import { MAX_PARTY, type RegStatus } from "./registration.ts";

// ゲストWeb予約(第1段階)。アプリ未登録・ログインなしの人が、ニックネームだけで予約する。
// 予約は既存の events/{id}/registrations に保存し(参加枠・受付・会計を共有)、source で区別する。
export const GUEST_SOURCE = "guest_web";

// ニックネーム: 既存申込と同じ(前後の空白除去・1〜30文字)に加え、制御文字を拒否する。
export const guestNicknameSchema = z.string().trim()
  .min(1, "ニックネームを入力してください").max(30, "ニックネームは30文字以内で入力してください")
  .refine((s) => !/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/.test(s), "使用できない文字が含まれています");

// 同行者: アプリの申込と同じモデル(members=同行者のニックネームの配列、最大 MAX_PARTY-1=9人、各1〜30文字)。
// 名前の検証は、ゲストのニックネームと同じ(制御文字なども拒否)。partySize = 1 + 同行者の数。
export const MAX_GUEST_COMPANIONS = MAX_PARTY - 1;
export const guestCompanionsSchema = z.array(guestNicknameSchema).max(MAX_GUEST_COMPANIONS, `同行者は${MAX_GUEST_COMPANIONS}人までです`);
export const sameCompanions = (a: readonly string[] | undefined, b: readonly string[]) => (a ?? []).length === b.length && (a ?? []).every((x, i) => x === b[i]);

// 冪等キー: 予約フォームを開いた端末が作る乱数(22〜64文字)。同じキー=同じ1件の予約。
export const isIdemKeyShape = (k: unknown): k is string => typeof k === "string" && /^[A-Za-z0-9_-]{22,64}$/.test(k);
export const isGuestTokenShape = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9_-]{43}$/.test(t);

// 確認・キャンセル用トークンは、(秘密鍵, イベント, 冪等キー)から決まる256bitのHMAC。
// 再送(通信リトライ)でも同じリンクを返せるため、トークンそのものはDBに保存しない(保存するのは予約IDとして使うハッシュだけ)。
// 秘密鍵なしには、冪等キーからもリンクは作れない。アプリ会員の管理URLトークン・将来の引き継ぎコードとは、ハッシュの前置きも保存先も別。
export const deriveGuestToken = (secret: string, eventId: string, key: string) =>
  createHmac("sha256", secret).update(`guest-token|v1|${eventId}|${key}`).digest("base64url");
export const guestRegId = (token: string) => createHash("sha256").update(`guest-reg|${token}`).digest("hex");
export const guestIdemHash = (eventId: string, key: string) => createHash("sha256").update(`guest-idem|${eventId}|${key}`).digest("hex");

// 予約番号: 受付で読み上げ・照合する短い番号(例 W-K7M4)。ランダム(連番にしない)。イベント内で重複させない。
const NO_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // 0/O/1/I を除く
export function newReservationNo(taken: ReadonlySet<string>, rand: (n: number) => number = randomInt): string {
  for (let i = 0; i < 50; i++) {
    let s = "";
    for (let j = 0; j < 4; j++) s += NO_ALPHABET[rand(NO_ALPHABET.length)];
    const no = `W-${s}`;
    if (!taken.has(no)) return no;
  }
  throw new Error("reservation number exhausted");
}
export const normalizeReservationNo = (raw: string) => {
  const s = raw.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return s.length === 5 && s.startsWith("W") ? `W-${s.slice(1)}` : "";
};

export type GuestRow = { id: string; status: RegStatus; partySize: number; reservationNo?: string; idemHash?: string; nickname?: string; members?: string[] };
const isActive = (s: RegStatus) => s === "confirmed" || s === "offered";

export type Availability = "open" | "full" | "closed";
// 空き状況(partySize=これから取る人数。パーティー全員が入らなければ満員)。ゲストはキャンセル待ちに入れない(通知が届かず、繰上げに気づけないため)ので、待ちの人がいる間も満員として扱う。
export function guestAvailability(event: Pick<EventInput, "status" | "startAt" | "capacity">, rows: GuestRow[], now: Date, partySize = 1): Availability {
  if (event.status !== "published" || new Date(event.startAt) <= now) return "closed";
  if (event.capacity === null) return "open";
  const hasWaiting = rows.some((r) => r.status === "waitlisted");
  const active = rows.filter((r) => isActive(r.status)).reduce((n, r) => n + r.partySize, 0);
  return !hasWaiting && active + partySize <= event.capacity ? "open" : "full";
}

export type ReservePlan =
  | { kind: "create"; reservationNo: string }
  | { kind: "existing"; id: string }
  | { kind: "not_found" | "closed" | "full" | "idem_conflict" | "already_cancelled" };

// 予約の可否判定(トランザクション内で、最新の申込一覧を渡して呼ぶ)。
// 先に「同じ冪等キーの既存予約」を見る: 再送は、有効な予約なら同じ結果を返す(イベントが締切後でも、すでに取れた予約は取れたまま)。キャンセル済みは already_cancelled。
export function planGuestReservation(a: {
  event: EventInput | null; rows: GuestRow[]; regId: string; idemHash: string; nickname: string; members?: string[]; now: Date; rand?: (n: number) => number;
}): ReservePlan {
  const same = a.rows.find((r) => r.id === a.regId);
  if (same) {
    if (same.idemHash !== a.idemHash || same.nickname !== a.nickname || !sameCompanions(same.members, a.members ?? [])) return { kind: "idem_conflict" };
    // キャンセル済み・失効の予約を「予約できました」として返さない(成功は、有効な予約のときだけ)
    if (same.status === "cancelled") return { kind: "already_cancelled" };
    if (same.status === "expired") return { kind: "closed" };
    return { kind: "existing", id: same.id };
  }
  const ev = a.event;
  if (!ev || ev.status === "draft" || ev.status === "hidden") return { kind: "not_found" };
  const av = guestAvailability(ev, a.rows, a.now, 1 + (a.members ?? []).length);
  if (av !== "open") return { kind: av };
  const taken = new Set(a.rows.map((r) => r.reservationNo).filter((x): x is string => !!x));
  return { kind: "create", reservationNo: newReservationNo(taken, a.rand) };
}

// ---- 第2段階(アプリへの引き継ぎ)用の連携状態 ----
// 予約ドキュメントの link: { state: "unlinked", memberId: null, linkedAt: null }。第1段階は常に unlinked。
// 連携は「unlinked → linked」の一方向のみ。linked の予約は、別メンバーへ付け替えない。
// 引き継ぎコード本体は、このドキュメントには置かない(別コレクション・1回利用・確認/キャンセル用トークンとは別)。
export type GuestLink = { state: "unlinked" | "linked"; memberId: string | null; linkedAt: number | null };
export const UNLINKED: GuestLink = { state: "unlinked", memberId: null, linkedAt: null };
export function canLinkGuest(link: GuestLink | undefined, memberId: string): "ok" | "already_linked" | "same_member" {
  if (!link || link.state === "unlinked") return "ok";
  return link.memberId === memberId ? "same_member" : "already_linked"; // 別アカウントへの付け替えは常に拒否
}

export const guestStatusLabel = (s: RegStatus) => (s === "cancelled" ? "キャンセル済み" : s === "confirmed" ? "予約済み" : s === "expired" ? "無効" : "確認中");
// 管理一覧の表示
export const sourceLabel = (source: string, link?: { state?: string } | null): string | null =>
  source === GUEST_SOURCE ? (link?.state === "linked" ? "Web申込・アプリ連携済み" : "Web申込・未連携") : null;
