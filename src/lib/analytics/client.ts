"use client";
// ブラウザ側の GA4(gtag 直貼り)。Firebase Analytics SDK は使わない(二重計測を避けるため、計測は gtag だけに一本化)。
//
// 設計(公式HPの ga.js と同じ方式。実際の gtag.js で確認した挙動に基づく):
//  - 送信停止フラグ(window["ga-disable-<ID>"])が true の間は、gtag.js は設定も無視するため、クロスドメインの _gl を受け取れない。
//    そこで最初の表示が計測対象ページのとき(view 起動)は、初期設定の間(読み込み完了+300ms まで)だけ false にする。
//  - false の間は gtag.js が page_view を1回自動で送るので、先に set と config で整形済みの URL・参照元・タイトルに固定し、
//    その表示の手動 page_view は送らない。
//  - 申込確認画面(/mine)の申込成功が最初の入口のとき(eventOnly 起動)は、true のまま読み込む(自動の page_view を出さない)。
//  - 準備できたあとは常に true。自分の deliver() の中だけ false にして送る。
//  - 読み込み失敗・5秒超・準備前の離脱・停止操作では halt し、その文書では二度と解除・再初期化しない。
//  - URL に開催IDがある画面は、サーバーが公開開催と確認して描画した data-ga-event がIDと一致するまで、読み込みも送信もしない
//    (URL に打ち込まれた任意の文字列を、開催IDとして送らないため)。
import { GA_DOMAINS, GA_ID_RE, OPTOUT_KEY, eventIdOf, isTrackedPath, isViewPath, safeLocation, safeParams, safePath, safeReferrer, safeSport, safeTitle, successLocation } from "./ga";

type Page = { page_location: string; page_referrer: string; page_title: string };
type St = {
  id: string; mode: "view" | "eventOnly"; ready: boolean; dead: boolean; queue: [string, Record<string, unknown>][]; seen: Set<string>;
  autoLoc: string | null; // view 起動した場所。そこの最初の表示は自動送信に任せる(使ったら null)
  prevLoc: string | null; // 直前に表示を数えた場所(整形済み)
  page: Page | null; // いま表示中の計測対象ページ。/mine や対象外ページに移ったら null(戻ったら再訪として数える)
  routed: Page | null; // 開催詳細・申込開始の判定を済ませた表示
  timer?: number;
};
type W = Window & { dataLayer?: unknown[]; gtag?: (...a: unknown[]) => void; __playceGa?: St } & Record<string, unknown>;
const w = (): W => window as unknown as W;
const READY_DELAY_MS = 300; // gtag.js 読み込み直後の自動送信が終わるまで待つ(公式HPと同じ)
const LOAD_TIMEOUT_MS = 5000;
let halted = false; // この文書では、計測を二度と始めない
let waiting: MutationObserver | null = null; // 開催の確認(data-ga-event の描画)を待っている間だけ

export const gaId = (): string | null => { const id = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? ""; return GA_ID_RE.test(id) ? id : null; };

/** 利用者が計測を止めている(プライバシーページの設定・ブラウザのDNT・GPC)。 */
export function optedOut(): boolean {
  try { if (localStorage.getItem(OPTOUT_KEY) === "1") return true; } catch { /* 読めなければ、止めていないものとして扱う */ }
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return nav.doNotTrack === "1" || nav.globalPrivacyControl === true;
}

/** 停止・失敗・離脱。この文書では以後、二度と解除も再初期化もしない。 */
export function haltAnalytics() {
  if (typeof window === "undefined") return;
  halted = true;
  const id = gaId(); if (id) w()[`ga-disable-${id}`] = true;
  const st = w().__playceGa; if (!st) return;
  st.dead = true; st.ready = false; st.queue.length = 0; window.clearTimeout(st.timer);
}

/** 実際の送信。この関数の中でだけ、送信停止フラグを外す。 */
function deliver(st: St, name: string, params: Record<string, unknown>) {
  if (optedOut()) haltAnalytics();
  if (st.dead) return;
  w()[`ga-disable-${st.id}`] = false;
  try { w().gtag!("event", name, params); } finally { w()[`ga-disable-${st.id}`] = true; }
}
function send(st: St, name: string, params: Record<string, unknown>) {
  if (st.dead) return;
  if (st.ready) deliver(st, name, params); else st.queue.push([name, params]);
}

/** いまの場所の整形済み情報。申込確認画面(/mine)は、場所を /events/ID に固定する。 */
function pageInfo(prevLoc: string | null): Page | null {
  const loc = (isViewPath(location.pathname) ? safeLocation : successLocation)(location.href, location.origin); if (!loc) return null;
  return { page_location: loc, page_referrer: safeReferrer(document.referrer, location.href, prevLoc) ?? "", page_title: safeTitle(location.pathname) };
}

/** サーバーが公開開催と確認して描画した要素。 */
const eventElement = (id: string) => document.querySelector(`[data-ga-event="${id}"]`);
/** いまの表示を計測してよいか。開催IDを含む表示画面は、同じIDの開催が描画されているときだけ。
 *  /mine の申込成功は、サーバーが本人の登録を確認できた画面からだけ呼ばれるため、ここでは確かめない。 */
function confirmed(path: string): boolean {
  if (!isViewPath(path) || !/^\/(events|g)\//.test(path) || /^\/g\/multi\/?$/.test(path)) return true;
  const id = eventIdOf(path);
  return !!id && !!eventElement(id);
}

/** 初期化(1文書につき1回)。gtag.js の読み込みと config は、この1か所だけ。 */
function ensureInit(): St | null {
  const id = gaId(); if (!id || typeof window === "undefined") return null;
  if (optedOut()) haltAnalytics();
  if (halted || !confirmed(location.pathname)) return null;
  if (w().__playceGa) return w().__playceGa!;
  if (!isTrackedPath(location.pathname)) return null;
  const first = pageInfo(null); if (!first) return null;
  const mode = isViewPath(location.pathname) ? "view" : "eventOnly";
  const st: St = { id, mode, ready: false, dead: false, queue: [], seen: new Set(), autoLoc: mode === "view" ? first.page_location : null, prevLoc: null, page: null, routed: null };
  w().__playceGa = st;
  const flag = `ga-disable-${id}`;
  w()[flag] = mode !== "view";
  w().dataLayer = w().dataLayer || [];
  // gtag は、引数の並び(arguments オブジェクト)そのものを dataLayer に積む決まり(配列では動かない)
  // eslint-disable-next-line prefer-rest-params
  w().gtag = function () { (w().dataLayer as unknown[]).push(arguments); };
  const gtag = w().gtag!;
  gtag("set", first); // 自動送信に生の URL・参照元・タイトルが使われないよう、js より先に固定する
  gtag("js", new Date());
  // 広告用の機能(Googleシグナル・広告パーソナライズ)は使わない。クロスドメイン計測: 公式HPとアプリで同じ訪問として数える。
  gtag("config", id, { ...first, send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false, linker: { domains: [...GA_DOMAINS], accept_incoming: true } });
  const s = document.createElement("script"); s.async = true; s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  st.timer = window.setTimeout(haltAnalytics, LOAD_TIMEOUT_MS); // 遅れて届いても計測しない
  s.onerror = () => haltAnalytics();
  s.onload = () => {
    if (st.dead) { w()[flag] = true; return; }
    window.clearTimeout(st.timer);
    st.timer = window.setTimeout(() => {
      w()[flag] = true;
      if (optedOut()) haltAnalytics();
      if (st.dead) return;
      st.ready = true;
      for (const [n, p] of st.queue.splice(0)) deliver(st, n, p);
    }, READY_DELAY_MS);
  };
  window.addEventListener("pagehide", () => { if (!st.ready) haltAnalytics(); });
  window.addEventListener("storage", (e) => { if (e.key === OPTOUT_KEY && e.newValue === "1") haltAnalytics(); }); // 別のタブで停止した場合
  document.head.appendChild(s);
  bindDelegates();
  return st;
}

/** いまの計測対象ページの表示を確定する(1回の表示につき page_view は1回。最初の表示は自動送信分)。 */
function visit(st: St): Page | null {
  if (!isViewPath(location.pathname)) return null;
  const loc = safeLocation(location.href, location.origin); if (!loc) return null;
  // 同じ表示かは pathname で判定する(utm だけが変わっても数え直さず、表示を始めたときの値を使い続ける)
  if (st.page && new URL(st.page.page_location).pathname === safePath(location.pathname)) return st.page;
  const page = pageInfo(st.prevLoc)!;
  if (st.autoLoc !== loc) send(st, "page_view", page);
  st.autoLoc = null; st.prevLoc = loc; st.page = page;
  return page;
}

/** 現在のページが送信対象のとき、個人を含まないパラメータだけでイベントを送る。 */
export function trackEvent(name: string, params: Record<string, unknown> = {}) {
  if (typeof window === "undefined" || !isTrackedPath(location.pathname)) return; // 許可外のページでは、gtag.js の読み込みも行わない
  const view = isViewPath(location.pathname);
  // 申込確認画面では、申込成功だけ。しかも会員の成功で、サーバー確認済みの開催IDがパスのIDと一致するときだけ
  // (初期化より前に判定する。未確認のIDが初期設定の場所に入らないように)
  if (!view && (name !== "signup_success" || params.method !== "member" || params.event_id !== eventIdOf(location.pathname))) return;
  const st = ensureInit(); if (!st) return;
  const page = view ? visit(st) : pageInfo(st.prevLoc); if (!page) return;
  send(st, name, { ...safeParams(params), ...page });
}

/** ページ表示。page_view は、1回の表示につき1回だけ(同じ場所の再実行は送らない)。 */
export function trackRoute(pathname: string) {
  if (pathname !== location.pathname) return; // 遷移済みの古い通知
  waiting?.disconnect(); waiting = null;
  if (!isViewPath(pathname)) { const cur = w().__playceGa; if (cur) cur.page = null; return; } // 対象外は送らない(読み込み前なら、gtag.js も読み込まない)
  if (!confirmed(pathname)) { // 開催が未確認(描画前・存在しない・読み込み失敗)。描画されたら数える
    const cur = w().__playceGa; if (cur?.page && new URL(cur.page.page_location).pathname !== safePath(pathname)) cur.page = null;
    waiting = new MutationObserver(() => { if (location.pathname !== pathname || confirmed(pathname)) { waiting?.disconnect(); waiting = null; trackRoute(pathname); } });
    waiting.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-ga-event"] });
    return;
  }
  const st = ensureInit(); if (!st) return;
  const page = visit(st); if (!page || st.routed === page) return;
  st.routed = page;
  const id = eventIdOf(pathname);
  const sport = safeSport(id ? eventElement(id)?.getAttribute("data-ga-sport") : undefined);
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
    if (a.dataset.gaEventLink !== m[1]) return; // サーバーが公開開催と確認した申込リンク(data-ga-event-link)だけ。URL由来のIDで作られたリンクは数えない
    trackEvent("click_signup", { event_id: m[1], method: "member", link_location: location.pathname === "/" ? "calendar" : "event_detail" });
  }, true);
  // ゲスト申込(/g/...)の申込開始: フォームに最初に触れたとき(自動入力用の隠し欄は除く)
  document.addEventListener("focusin", (e) => {
    const t = e.target as HTMLElement | null; if (!t || !/^\/g\//.test(location.pathname)) return;
    const form = t.closest("form"); if (!form || !(t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement)) return;
    if (t.tabIndex < 0 || t.closest("[aria-hidden=true]")) return;
    const st = w().__playceGa; if (!st || st.dead || !confirmed(location.pathname)) return;
    const k = `bsg:${location.pathname}`; if (st.seen.has(k)) return; st.seen.add(k);
    trackEvent("begin_signup", { event_id: eventIdOf(location.pathname), method: "guest" });
  }, true);
}

/** 申込成功(実際に登録できたときだけ、呼び出し側が呼ぶ)。同じ登録は1回だけ送る。 */
export function trackSignupSuccess(p: { eventId: string; method: "member" | "guest"; status?: string; dedupeKey: string }) {
  if (typeof window === "undefined" || !isTrackedPath(location.pathname)) return;
  // 対応する画面でだけ受け付ける(会員=/events/[同じID]/mine、ゲスト=/g/[同じID] か /g/multi)。
  // 申込処理の間に別のURLへ移っていたら、そのURLのIDを場所や値に使わないため、初期化の前に止める
  const path = location.pathname.replace(/\/+$/, "");
  const onOwnScreen = p.method === "member" ? path === `/events/${p.eventId}/mine` : path === `/g/${p.eventId}` || path === "/g/multi";
  if (!onOwnScreen) return;
  const st = ensureInit(); if (!st) return;
  const k = `su:${p.dedupeKey}`; if (st.seen.has(k)) return; st.seen.add(k);
  try { if (sessionStorage.getItem(`playce_${k}`)) return; sessionStorage.setItem(`playce_${k}`, "1"); } catch { /* 保存できなくても、画面の中では1回 */ }
  trackEvent("signup_success", { event_id: p.eventId, method: p.method, registration_status: p.status });
}
