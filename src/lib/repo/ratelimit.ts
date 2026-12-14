import "server-only";
import { headers } from "next/headers";
import { createHash } from "node:crypto";
import { db } from "@/lib/firebase/admin";
import { clientIp, windowIndex } from "@/lib/domain/abuse";

export const SCOPES = {
  apply: { limit: 5, windowMs: 10 * 60 * 1000 },   // 申込
  manage: { limit: 30, windowMs: 10 * 60 * 1000 }, // 管理URLの閲覧・変更(トークン総当たり対策を兼ねる)
  login: { limit: 5, windowMs: 10 * 60 * 1000 },   // 主催者ログイン(パスワードの総当たり対策)
  adminpw: { limit: 5, windowMs: 60 * 60 * 1000 }, // 主催者パスワードの変更(IPごと。誤操作・乗っ取り時の連続変更を防ぐ)
  contact: { limit: 5, windowMs: 10 * 60 * 1000 }, // 主催者へのメッセージ送信・返信
  memberlogin: { limit: 10, windowMs: 10 * 60 * 1000 }, // 参加者のログイン(IPごと)
  nicklogin: { limit: 8, windowMs: 10 * 60 * 1000 },    // 参加者のログイン(ニックネームごと。分散した総当たり対策)
  adminaccount: { limit: 10, windowMs: 10 * 60 * 1000 }, // 主催者アカウントの追加・パスワード操作(操作する人ごと)
  adminenter: { limit: 30, windowMs: 10 * 60 * 1000 }, // 許可されたメンバーが管理者画面に入る(メンバーごと)
  signup: { limit: 5, windowMs: 10 * 60 * 1000 },       // 参加者の新規登録
  account: { limit: 10, windowMs: 10 * 60 * 1000 },     // ニックネーム・パスワードの変更
  transfer: { limit: 10, windowMs: 10 * 60 * 1000 },    // 引き継ぎコードの入力(IPごと。総当たり対策)
  pwset: { limit: 8, windowMs: 60 * 60 * 1000 },          // パスワードの設定・変更(メンバーごと)
  transferissue: { limit: 5, windowMs: 60 * 60 * 1000 }, // 引き継ぎコードの発行(メンバーごと)
  avatar: { limit: 30, windowMs: 10 * 60 * 1000 },     // プロフィール写真の設定・公開の切り替え(IPごと)
  photo: { limit: 600, windowMs: 10 * 60 * 1000 },     // 公開の写真(参加者一覧用。1ページに複数枚出るため、多めに。キーは推測できない)
  furita: { limit: 30, windowMs: 10 * 60 * 1000 },     // ふりたの事前取得(IPごと。会場のWi-Fiは同じIPになる。コードは推測不能・短時間・回数制限つき)
  stamp: { limit: 120, windowMs: 10 * 60 * 1000 },     // スタンプの付け忘れQRの読み取り(IPごと。会場のWi-Fiは同じIPになるため、多めにする。署名は総当たり不能)
  couponuse: { limit: 20, windowMs: 10 * 60 * 1000 }, // 本人のクーポン使用(メンバーごと)
  checkin: { limit: 120, windowMs: 10 * 60 * 1000 },   // タグかざし受付(IPごと。会場のWi-Fiは同じIPになる)
  checkinnew: { limit: 30, windowMs: 10 * 60 * 1000 }, // タグ受付からの新規登録・ニックネーム参加(IPごと。受付時間内だけ使える)
  pubcal: { limit: 120, windowMs: 10 * 60 * 1000 },    // 案内サイト用の公開カレンダーAPI(IPごと。読み取りのみ)
  guestres: { limit: 10, windowMs: 10 * 60 * 1000 },   // ゲストWeb予約(IPごと。会場や同じ回線は同じIPになるが、1人1回のため10回で足りる)
  guestkey: { limit: 20, windowMs: 10 * 60 * 1000 },   // ゲストWeb予約(冪等キーごと。同じ要求の異常な繰り返し)
  guestmanage: { limit: 30, windowMs: 10 * 60 * 1000 }, // ゲスト予約の確認・キャンセル(IPごと。トークン総当たり対策を兼ねる)
  push: { limit: 30, windowMs: 10 * 60 * 1000 },      // 通知の登録・解除(メンバーごと)
  pushsend: { limit: 10, windowMs: 10 * 60 * 1000 },  // 主催者の通知送信(誤操作の連続送信を防ぐ)
} as const;
export type Scope = keyof typeof SCOPES;

export async function requestIp(h?: Headers): Promise<string> {
  const hs = h ?? (await headers());
  const hops = Math.max(1, Number(process.env.TRUSTED_PROXY_HOPS ?? "1") || 1);
  return clientIp(hs.get("x-forwarded-for"), hops);
}

// 固定ウィンドウのカウンタ(Firestore)。超過なら false。
// 記録に失敗した場合は許可する(可用性を優先)。その分、他の対策(同意・重複警告・定員)で守る。
export async function allow(scope: Scope, ip: string, h?: Headers): Promise<boolean> {
  void h;
  const { limit, windowMs } = SCOPES[scope];
  const now = Date.now();
  const id = createHash("sha256").update(`${scope}|${ip}|${windowIndex(now, windowMs)}`).digest("hex");
  const ref = db().collection("ratelimits").doc(id);
  try {
    return await db().runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const n = s.exists ? (s.data() as { n: number }).n : 0;
      if (n >= limit) return false;
      tx.set(ref, { scope, n: n + 1, expireAt: new Date(now + 2 * windowMs) }); // expireAt に Firestore の TTL を設定する
      return true;
    });
  } catch (e) {
    console.error("ratelimit error", e instanceof Error ? e.message : e);
    return true;
  }
}
