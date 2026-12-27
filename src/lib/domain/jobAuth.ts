import { timingSafeEqual } from "node:crypto";

// 内部の定期実行API(Authorization: Bearer <AUTO_JOB_SECRET>)の認証。合言葉が未設定・32文字未満なら、常に拒否する(既定で無効)。
export function jobAuthorized(authorization: string | null, secret = process.env.AUTO_JOB_SECRET ?? ""): boolean {
  if (secret.length < 32) return false;
  const m = /^Bearer (.+)$/.exec(authorization ?? "");
  if (!m) return false;
  const a = Buffer.from(m[1]), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
