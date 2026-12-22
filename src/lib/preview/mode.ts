// 運営画面のプレビュー(ダミーデータ・ログインなし)。開発サーバー(next dev)で、明示的にフラグを立てたときだけ有効。
// 本番ビルドでは NODE_ENV が "production" に固定されるため、フラグを立てても有効にならない。Cloud Run(K_SERVICE)でも無効。
export function isOpsPreview(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV === "development" && env.PLAYCE_OPS_PREVIEW === "1" && !env.K_SERVICE;
}
// NODE_ENV は、呼び出し側のビルドで置き換えられるように、直接読む。
export const opsPreview = () => process.env.NODE_ENV === "development" && isOpsPreview();
export const PREVIEW_ROLE_COOKIE = "playce_preview_role";
