// 公開用のアドレス(オリジン)を決める(画面に依存しない純粋関数)。付け忘れQRのURLを作るときに使う。
// 本番(Firebase App Hosting)では、アプリは Cloud Run の内部アドレス(*.run.app)で動いており、そこに直接アクセスすると「Forbidden」になる。
// リクエストの Host は内部アドレスのことがあるため、順に: ①設定(PUBLIC_ORIGIN) ②x-forwarded-host ③host を使い、内部アドレスは使わない。
const LABEL = "[a-z0-9]([a-z0-9-]*[a-z0-9])?"; // ドメインの1区切り(ハイフンで始まる・終わるものは不可)
const HOST_RE = new RegExp(`^${LABEL}(\\.${LABEL})*(:\\d{1,5})?$`);
const isInternal = (h: string) => /\.run\.app(:\d+)?$/.test(h);
const isLocal = (h: string) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(h);
// プライベートIP(Tailscaleの100.64.0.0/10を含む)。開発プレビューをhttpで開くとき用。本番(allowHeaders=false)では使わない。
const isPrivateIp = (h: string) => /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3})(:\d+)?$/.test(h);

// ホストとして使えるか: 書式・内部アドレスでない・URLとして解釈できる(範囲外のポート番号などを除く)。
const usable = (h: string, proto: "http" | "https") => {
  if (!h || !HOST_RE.test(h) || isInternal(h)) return false;
  try { new URL(`${proto}://${h}`); return true; } catch { return false; } // 範囲外のポート番号(65536以上)などは、ここで落ちる
};

// allowHeaders: ヘッダー(x-forwarded-host / host)から公開用のアドレスを選んでよいか。本番では false にして、設定(PUBLIC_ORIGIN)だけを使う
// (プロキシがクライアント由来の x-forwarded-host を残す環境でも、付け忘れQRのリンク先が外部サイトにならないように)。開発では true。
export function publicOrigin(i: { configured?: string | null; forwardedHost?: string | null; host?: string | null; allowHeaders?: boolean }): string | null {
  const c = (i.configured ?? "").trim();
  if (c) {
    try {
      const u = new URL(c);
      const h = u.host.toLowerCase();
      const proto = u.protocol === "https:" ? "https" : u.protocol === "http:" && isLocal(h) ? "http" : null;
      if (proto && !u.username && !u.password && usable(h, proto)) return `${proto}://${h}`;
    } catch { /* 不正な設定は使わない */ }
  }
  if (i.allowHeaders === false) return null;
  for (const raw of [i.forwardedHost, i.host]) {
    const h = (raw ?? "").split(",")[0].trim().toLowerCase();
    const proto = isLocal(h) || isPrivateIp(h) ? "http" : "https"; // ここに来るのは開発時だけ(allowHeaders)。本番は設定の https だけを使う
    if (usable(h, proto)) return `${proto}://${h}`;
  }
  return null;
}
