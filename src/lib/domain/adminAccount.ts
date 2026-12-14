// 主催者の個人アカウントの入力検証(画面・DBに依存しない純粋関数)。
export const ADMIN_NAME_MAX = 20;
// owner=主催者(パスワードでログイン。すべて可)、staff=副主催者(利用を許可された登録メンバー。お金・スタンプ・クーポン・アカウント管理は不可)。
export type AdminRole = "owner" | "staff";
// 画面には役割名を出さない(ユーザー指示)。権限を選ぶ・示すときは、できることで表す。
export const PERMISSION_LABEL: Record<AdminRole, string> = { owner: "全ての操作ができる", staff: "お金に関係しない操作だけ" };
export const LEGACY_NAME = "共有パスワード"; // これまでの単一パスワードでログインした人の呼び名
export const SYSTEM_NAME = "システム", SELF_NAME = "参加者本人", UNKNOWN_NAME = "不明";

export const normalizeAdminName = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ");
// 同じ名前とみなすキー(全角半角・大文字小文字・空白の違いは同じ)。
export const adminNameKey = (s: string) => normalizeAdminName(s).toLowerCase().replace(/ /g, "");
const RESERVED = [LEGACY_NAME, SYSTEM_NAME, SELF_NAME, UNKNOWN_NAME, "本人", "管理者"].map(adminNameKey);

export function adminNameProblem(raw: string): string | null {
  const n = normalizeAdminName(raw);
  if (!n) return "名前を入力してください";
  if (n.length > ADMIN_NAME_MAX) return `名前は${ADMIN_NAME_MAX}文字以内にしてください`;
  if (/[\p{C}\/]/u.test(n) || n === "." || n === "..") return "名前に使えない文字があります";
  if (RESERVED.includes(adminNameKey(n))) return "その名前は使えません";
  return null;
}
