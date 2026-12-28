// GA4(測定ID G-DTS38KDMDK)用の、純粋な判定・整形関数。ブラウザにも Node のテストにも使える(外部通信なし)。
// 方針: 個人情報・認証情報・個人を識別できるURL(トークン等)は GA4 へ送らない。
//  - 計測してよいパスを許可リストで決める(それ以外のページでは、gtag の送信自体を止める)。
//  - page_location / page_referrer は、パス(許可リスト内)+ 登録済みの utm 値だけに作り直す。クエリ・ハッシュ・トークンは捨てる。
//  - page_title は document.title を使わず、パスごとの固定文言。

export const GA_ID_RE = /^G-[A-Z0-9]{6,12}$/;
// このアプリと公式HPの2つのドメイン(クロスドメイン計測)。
export const GA_DOMAINS = ["playce-e1455.web.app", "playce--playce-e1455.asia-east1.hosted.app"] as const;
export const OPTOUT_KEY = "playce_ga_optout";

// UTM は、ここに登録した値だけを送る(完全一致。公式HPの ga.js と同じ値)。未登録の値と utm_term・utm_content・utm_id は捨てる。
const UTM_ALLOW: Record<string, readonly string[]> = {
  utm_source: ["instagram", "jimoty", "himemap", "google", "chatgpt", "perplexity", "gemini", "line", "flyer", "qr"],
  utm_medium: ["social", "referral", "organic", "qr", "print"],
  utm_campaign: ["playce-2027-01", "playce-2027-02", "playce-2027-03"],
};

/** page_view を送ってよいページ(会員専用・管理・トークン入りURLは含めない)。 */
const VIEW_PATHS: RegExp[] = [
  /^\/$/, /^\/events\/[A-Za-z0-9_-]{1,64}$/, /^\/events\/[A-Za-z0-9_-]{1,64}\/apply$/,
  /^\/g\/[A-Za-z0-9_-]{1,64}$/, /^\/g\/multi$/, /^\/login$/, /^\/signup$/, /^\/privacy$/, /^\/guide$/, /^\/next(\/[a-z]{1,20})?$/,
];
/** page_view は送らないが、申込成功のイベントだけは送ってよいページ(本人の申込確認画面。パスにトークンは含まない)。 */
const EVENT_ONLY_PATHS: RegExp[] = [/^\/events\/[A-Za-z0-9_-]{1,64}\/mine$/];

const trimSlash = (p: string) => (p.length > 1 ? p.replace(/\/+$/, "") : p);
export const isViewPath = (path: string) => VIEW_PATHS.some((r) => r.test(trimSlash(path)));
export const isTrackedPath = (path: string) => isViewPath(path) || EVENT_ONLY_PATHS.some((r) => r.test(trimSlash(path)));

/** 許可リスト内のパスだけを返す。外なら null(=送らない)。 */
export function safePath(path: string): string | null {
  const p = trimSlash(path.split("?")[0].split("#")[0]);
  return isTrackedPath(p) ? p : null;
}

/** 許可リスト内のパス + 登録済みの utm 値だけの page_location。許可外・解析不能は null。 */
export function safeLocation(href: string, base: string): string | null {
  let u: URL;
  try { u = new URL(href, base); } catch { return null; }
  const p = safePath(u.pathname);
  if (p === null) return null;
  const out = new URL(p, u.origin);
  for (const [k, allow] of Object.entries(UTM_ALLOW)) { const v = u.searchParams.get(k); if (v && allow.includes(v)) out.searchParams.set(k, v); }
  return out.toString();
}

/** page_referrer は、送ってよいのはサイト名(オリジン)だけ。パス・クエリ(外部サイトのトークン等)は捨てる。 */
export function safeReferrer(ref: string, current: string, prevSafeLocation?: string | null): string | undefined {
  if (prevSafeLocation) return prevSafeLocation; // アプリ内の移動は、前の(整形済みの)ページ
  if (!ref) return undefined;
  try { const r = new URL(ref); if (r.protocol !== "https:" && r.protocol !== "http:") return undefined; if (r.origin === new URL(current).origin) return undefined; return r.origin + "/"; } catch { return undefined; }
}

const TITLES: [RegExp, string][] = [
  [/^\/$/, "PLAYCE イベントカレンダー"],
  [/^\/login$/, "ログイン | PLAYCE"],
  [/^\/signup$/, "ニックネーム登録 | PLAYCE"],
  [/^\/privacy$/, "プライバシー・アクセス解析 | PLAYCE"],
  [/^\/guide$/, "はじめての方へ | PLAYCE"],
  [/^\/next(\/[a-z]{1,20})?$/, "次回の開催 | PLAYCE"],
  [/^\/(events\/[A-Za-z0-9_-]{1,64}(\/apply)?|g\/[A-Za-z0-9_-]{1,64})$/, "開催の詳細・参加申込 | PLAYCE"],
];
/** 送信する page_title(固定文言)。開催名・ニックネームが入りうる document.title は使わない。 */
export const safeTitle = (pathname: string): string => TITLES.find(([r]) => r.test(trimSlash(pathname)))?.[1] ?? "PLAYCE";

/** 申込確認画面(/events/ID/mine)の申込成功イベント用。page_location は同じ origin の公開ページ /events/ID に固定し、本人用画面のURLは送らない。 */
export function successLocation(href: string, base: string): string | null {
  let u: URL;
  try { u = new URL(href, base); } catch { return null; }
  const m = /^(\/events\/[A-Za-z0-9_-]{1,64})\/mine$/.exec(trimSlash(u.pathname));
  if (!m) return null;
  u.pathname = m[1];
  return safeLocation(u.toString(), u.origin);
}

export function eventIdOf(path: string): string | undefined {
  const id = /^\/(?:events|g)\/([A-Za-z0-9_-]{1,64})(?:\/(?:apply|mine))?$/.exec(trimSlash(path))?.[1];
  return id === "multi" ? undefined : id;
}

const SPORTS = new Set(["badminton", "volleyball", "other"]);
export const safeSport = (s: unknown): string | undefined => (typeof s === "string" && SPORTS.has(s) ? s : undefined);

/** イベントに付けてよいパラメータ(開催ID・種目・方法など、個人を含まない値だけ)。他のキーは捨てる。
 *  開催IDは、GA4 が特別扱いしうる `event_id` を避け、`playce_event_id` として送る。 */
const PARAM_KEYS = ["sport", "method", "link_location", "registration_status"] as const;
export function safeParams(p: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of PARAM_KEYS) {
    const v = p[k];
    if (typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v)) out[k] = v;
  }
  const id = p.event_id;
  if (typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id)) out.playce_event_id = id;
  return out;
}
