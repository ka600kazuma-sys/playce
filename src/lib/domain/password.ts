import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// 主催者のパスワード。保存するのはパスワードそのものではなく、scrypt で計算したハッシュ。
// 置き場所は2つ: 管理画面で変更した分は Firestore(adminSettings/password)、初期分は Secret Manager → 環境変数 ADMIN_PASSWORD_HASH。
// どちらを使うかは resolveAdminPasswordHash(下記)。形式: scrypt$N$r$p$salt$hash(salt・hash は base64url)
const N = 16384, R = 8, P = 1, KEYLEN = 32;
export const MIN_LENGTH = 14, MAX_LENGTH = 200;

const norm = (s: string) => s.normalize("NFKC"); // 全角・半角の入力方式の違いで、一致しなくなるのを防ぐ
const kdf = (pw: string, salt: Buffer, n: number, r: number, p: number, len: number) =>
  new Promise<Buffer>((resolve, reject) => scrypt(norm(pw), salt, len, { N: n, r, p, maxmem: 128 * n * r * 2 }, (e, k) => (e ? reject(e) : resolve(k))));

// パスワードとして弱すぎるものを弾く(長さと、同じ文字の繰り返し)。
export function passwordProblem(pw: string): string | null {
  const t = norm(pw);
  if (t.length < MIN_LENGTH) return `${MIN_LENGTH}文字以上にしてください(長い文章・単語をつないだものがおすすめです)`;
  if (t.length > MAX_LENGTH) return `${MAX_LENGTH}文字以内にしてください`;
  if (new Set(t).size < 6) return "同じ文字の繰り返しは使えません";
  return null;
}

// 管理画面でのパスワード変更の入力確認。問題があれば、画面に出す文言と理由コードを返す(値は含めない)。
export type PasswordChangeProblem = { code: "short" | "long" | "repeat" | "mismatch"; message: string };
export function passwordChangeProblem(next: unknown, confirm: unknown): PasswordChangeProblem | null {
  if (typeof next !== "string" || typeof confirm !== "string") return { code: "short", message: `${MIN_LENGTH}文字以上にしてください(長い文章・単語をつないだものがおすすめです)` };
  const t = norm(next);
  if (t.length < MIN_LENGTH) return { code: "short", message: `${MIN_LENGTH}文字以上にしてください(長い文章・単語をつないだものがおすすめです)` };
  if (t.length > MAX_LENGTH) return { code: "long", message: `${MAX_LENGTH}文字以内にしてください` };
  if (new Set(t).size < 6) return { code: "repeat", message: "同じ文字の繰り返しは使えません。違う文字を混ぜてください" };
  if (norm(confirm) !== t) return { code: "mismatch", message: "2回の入力が一致しません。もう一度入力してください" };
  return null;
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await kdf(pw, salt, N, R, P, KEYLEN);
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

// 保存されたハッシュの形式確認(verifyPassword と同じ基準)。壊れた値で認証が止まらないよう、使う前に確かめる。
function parseHash(stored: string): { n: number; r: number; p: number; salt: Buffer; want: Buffer } | null {
  const parts = stored.trim().split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const [n, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  if (![n, r, p].every(Number.isInteger) || n < 1024 || n > 1 << 20 || r < 1 || r > 32 || p < 1 || p > 16) return null;
  const salt = Buffer.from(parts[4], "base64url"), want = Buffer.from(parts[5], "base64url");
  if (salt.length < 8 || want.length < 16) return null;
  return { n, r, p, salt, want };
}
export const isPasswordHashFormat = (stored: unknown): stored is string => typeof stored === "string" && parseHash(stored) !== null;

// 主催者パスワードのハッシュの優先順位: 管理画面で変更した分(Firestore)が正しい形式で在ればそれ、無ければ環境変数の初期分。
// Firestore の値が壊れているときも環境変数へ戻す(当該ドキュメントを消せば初期分に戻る、が緊急復旧の経路)。
export function resolveAdminPasswordHash(stored: unknown, envHash: string): string {
  return isPasswordHashFormat(stored) ? stored.trim() : envHash;
}

// 形式が不正・空のときは常に false。比較は一定時間で行う。
export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  if (pw.length === 0 || pw.length > MAX_LENGTH * 2) return false;
  const parsed = parseHash(stored);
  if (!parsed) return false;
  try {
    const got = await kdf(pw, parsed.salt, parsed.n, parsed.r, parsed.p, parsed.want.length);
    return got.length === parsed.want.length && timingSafeEqual(got, parsed.want);
  } catch {
    return false;
  }
}

// パスワードを変える(ハッシュが変わる)と、発行済みのセッションをすべて無効にするための識別子。
export const fingerprint = (stored: string) => createHash("sha256").update(stored.trim()).digest("hex").slice(0, 16);
