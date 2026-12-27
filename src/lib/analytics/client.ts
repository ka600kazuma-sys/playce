"use client";
// ブラウザ側の GA4(gtag 直貼り)。Firebase Analytics SDK は使わない(二重計測を避けるため、計測は gtag だけに一本化)。
//
// 設計(実際の gtag.js で確認した挙動に基づく):
//  - このストリームでは、gtag.js が読み込み直後に、整形前の URL(クエリ・トークン付き)で page_view を自動送信する
//    (send_page_view:false でも止まらない)。画面遷移でも履歴イベントの自動送信が働きうる。
//  - そこで、送信停止フラグ(window["ga-disable-<ID>"])を常に true にしておき、自分の send() の中だけ false にして送る。
//    自動送信は全て止まり、送るのは「許可リスト内のページ」の「整形した URL」「個人を含まないパラメータ」だけになる。
import { GA_DOMAINS, GA_ID_RE, OPTOUT_KEY, eventIdOf, isTrackedPath, isViewPath, safeLocation, safeParams, safeReferrer, safeSport } from "./ga";

type St = { id: string; ready: boolean; queue: [string, Record<string, unknown>][]; prevLoc: string | null; seen: Set<string> };
type W = Window & { dataLayer?: unknown[]; gtag?: (...a: unknown[]) => void; __playceGa?: St } & Record<string, unknown>;
const w = (): W => window as unknown as W;
const READY_DELAY_MS = 300; // gtag.js 読み込み直後の自動送信が終わるのを待つ(実測: 0ms でも自動送信は止まる。余裕を見て300ms)

export const gaId = (): string | null => { const id = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? ""; return GA_ID_RE.test(id) ? id : null; };

/** 利用者が計測を止めている(プライバシーページの設定・ブラウザのDNT・GPC)。 */
export function optedOut(): boolean {
  try { if (localStorage.getItem(OPTOUT_KEY) === "1") return true; } catch { /* 読めなければ、止めていないものとして扱う */ }
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return nav.doNotTrack === "1" || nav.globalPrivacyControl === true;
}

/** 実際の送信。この関数の中でだけ、送信停止フラグを外す。 */
function deliver(st: St, name: string, params: Record<string, unknown>) {
  if (optedOut()) return;
  w()[`ga-disable-${st.id}`] = false;
  try { w().gtag!("event", name, params); } finally { w()[`ga-disable-${st.id}`] = true; }
}
function send(st: St, name: string, params: Record<string, unknown>) {
  if (st.ready) deliver(st, name, params); else st.queue.push([name, params]);
}

/** 初期化(何回呼んでも1回だけ)。gtag.js の読み込みと config は、この1か所だけ。 */
function ensureInit(): St | null {
  const id = gaId(); if (!id || typeof window === "undefined") return null;
  if (w().__playceGa) return w().__playceGa!;
  if (optedOut()) { w()[`ga-disable-${id}`] = true; return null; }
  const st: St = { id, ready: false, queue: [], prevLoc: null, seen: new Set() };
  w().__playceGa = st;
  w()[`ga-disable-${id}`] = true; // 先に止めておく(自動送信を全て止める)
  w().dataLayer = w().dataLayer || [];
  // gtag は、引数の並び(arguments オブジェクト)そのものを dataLayer に積む決まり(配列では動かない)
  // eslint-disable-next-line prefer-rest-params
  w().gtag = function () { (w().dataLayer as unknown[]).push(arguments); };
  const gtag = w().gtag!;
  gtag("js", new Date());
  // 広告用の機能(Googleシグナル・広告パーソナライズ)は使わない。クロスドメイン計測: 公式HPとアプリで同じ訪問として数える。
  gtag("config", id, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false, linker: { domains: [...GA_DOMAINS], accept_incoming: true } });
  const s = document.createElement("script"); s.async = true; s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  s.onload = () => setTimeout(() => { st.ready = true; for (const [n, p] of st.queue.splice(0)) deliver(st, n, p); }, READY_DELAY_MS);
  document.head.appendChild(s);
  bindDelegates();
  return st;
}

/** 現在のページが送信対象のとき、個人を含まないパラメータだけでイベントを送る。 */
export function trackEvent(name: string, params: Record<string, unknown> = {}) {
  if (typeof window === "undefined" || !isTrackedPath(location.pathname)) return; // 許可外のページでは、gtag.js の読み込みも行わない
  const st = ensureInit(); if (!st) return;
  const loc = safeLocation(location.href, location.origin); if (!loc) return;
  send(st, name, { ...safeParams(params), page_location: loc });
}

/** ページ表示。page_view は、1ページにつき1回だけ(同じ場所の再実行は送らない)。 */
export function trackRoute(pathname: string) {
  if (!isViewPath(pathname)) return; // 会員専用などは何もしない(読み込み前なら、gtag.js も読み込まない)
  const st = ensureInit(); if (!st) return;
  const loc = safeLocation(location.href, location.origin); if (!loc) return;
  if (st.prevLoc === loc) return; // 開発時の二重実行・同じページの再描画
  const ref = safeReferrer(document.referrer, location.href, st.prevLoc);
  send(st, "page_view", { page_location: loc, page_referrer: ref, page_title: document.title.slice(0, 100) });
  st.prevLoc = loc;
  const id = eventIdOf(pathname);
  const sport = safeSport(document.querySelector("[data-ga-sport]")?.getAttribute("data-ga-sport"));
  if (id && /^\/(events|g)\/[^/]+$/.test(pathname)) trackEvent("view_event_detail", { event_id: id, sport, method: pathname.startsWith("/g/") ? "guest" : "member" });
  // 会員の申込画面: 申込できる状態でフォームが表示されたとき = 申込開始
  if (id && /\/apply$/.test(pathname) && document.querySelector("main form button[type=submit]:not([disabled])")) trackEvent("begin_signup", { event_id: id, method: "member" });
}

function bindDelegates() {
  // 申込ボタン押下: アプリ内の「参加申込」リンク(/events/ID/apply)。公式HP側のボタンは、公式HPのスクリプトが送る。
  document.addEventListener("click", (e) => {
    const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null; if (!a) return;
    let u: URL; try { u = new URL(a.href, location.href); } catch { return; }
    if (u.origin !== location.origin) return;
    const m = /^\/events\/([A-Za-z0-9_-]{1,64})\/apply$/.exec(u.pathname); if (!m) return;
    trackEvent("click_signup", { event_id: m[1], method: "member", link_location: location.pathname === "/" ? "calendar" : "event_detail" });
  }, true);
  // ゲスト申込(/g/...)の申込開始: フォームに最初に触れたとき(自動入力用の隠し欄は除く)
  document.addEventListener("focusin", (e) => {
    const t = e.target as HTMLElement | null; if (!t || !/^\/g\//.test(location.pathname)) return;
    const form = t.closest("form"); if (!form || !(t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement)) return;
    if (t.tabIndex < 0 || t.closest("[aria-hidden=true]")) return;
    const st = w().__playceGa; if (!st) return;
    const k = `bsg:${location.pathname}`; if (st.seen.has(k)) return; st.seen.add(k);
    trackEvent("begin_signup", { event_id: eventIdOf(location.pathname), method: "guest" });
  }, true);
}

/** 申込成功(実際に登録できたときだけ、呼び出し側が呼ぶ)。同じ登録は1回だけ送る。 */
export function trackSignupSuccess(p: { eventId: string; method: "member" | "guest"; status?: string; dedupeKey: string }) {
  if (typeof window === "undefined" || !isTrackedPath(location.pathname)) return;
  const st = ensureInit(); if (!st) return;
  const k = `su:${p.dedupeKey}`; if (st.seen.has(k)) return; st.seen.add(k);
  try { if (sessionStorage.getItem(`playce_${k}`)) return; sessionStorage.setItem(`playce_${k}`, "1"); } catch { /* 保存できなくても、画面の中では1回 */ }
  trackEvent("signup_success", { event_id: p.eventId, method: p.method, registration_status: p.status });
}
