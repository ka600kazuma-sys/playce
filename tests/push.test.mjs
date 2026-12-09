// Web Push 通知: 判定の関数と、購読の登録・解除/宛先の決定/送信履歴/無効な購読の削除を、実際の関数で確認する。
// Firestore と FCM はメモリ上の代用品(本番にも外部にも接続しない)。
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";

const FAKE_DB = `export const db = () => globalThis.__fakeDb;`;
const FAKE_FCM = `export const sendToTokens = (...a) => globalThis.__fakeSend(...a);`;
const data = (src) => ({ url: `data:text/javascript,${encodeURIComponent(src)}`, shortCircuit: true });
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    if (specifier === "@/lib/firebase/admin") return data(FAKE_DB);
    if (specifier === "@/lib/firebase/messaging") return data(FAKE_FCM);
    if (specifier.startsWith("@/")) return next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    return next(specifier, context);
  },
});

const store = new Map();
const snap = (ref) => ({ id: ref.id, ref, exists: store.has(ref.path), data: () => (store.has(ref.path) ? { ...store.get(ref.path) } : undefined) });
const doc = (path) => ({
  path, id: path.split("/").pop(), collection: (c) => col(`${path}/${c}`),
  async get() { return snap(this); },
  async set(d) { store.set(path, { ...d }); },
  async update(d) { assert.ok(store.has(path)); store.set(path, { ...store.get(path), ...d }); },
  async delete() { store.delete(path); },
});
const col = (path, filters = []) => ({
  doc: (id) => doc(`${path}/${id}`),
  where: (f, op, v) => col(path, [...filters, [f, op, v]]),
  orderBy: () => ({ limit: () => col(path, filters) }),
  get: async () => ({ docs: [...store.keys()].filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/")).map((k) => snap(doc(k))).filter((s) => filters.every(([f, op, v]) => (op === "in" ? v.includes(s.data()[f]) : s.data()[f] === v))) }),
});
const tx = {
  get: (x) => x.get(),
  create: (ref, d) => { assert.ok(!store.has(ref.path)); store.set(ref.path, { ...d }); },
  delete: (ref) => store.delete(ref.path),
};
globalThis.__fakeDb = { collection: (c) => col(c), runTransaction: (fn) => fn(tx), getAll: async (...refs) => refs.map(snap) };
let calls = [], outcome = () => ({ ok: true });
globalThis.__fakeSend = async (tokens, payload) => { calls.push({ tokens, payload }); return tokens.map(outcome); };

const D = await import("@/lib/domain/push");
const R = await import("@/lib/repo/push");
const { hashSecret } = await import("@/lib/domain/registration");
const { fingerprint } = await import("@/lib/domain/password");

const NOW = Date.now(), H = 3600e3;
const tok = (name) => `${name}_${"x".repeat(40)}`;
const subPath = (name) => `pushSubscriptions/${hashSecret(tok(name))}`;
const subCount = () => [...store.keys()].filter((k) => k.startsWith("pushSubscriptions/")).length;
const sendId = "0123456789abcdef-send";
const msg = (target = { type: "all" }, id = sendId) => ({ sendId: id, target, title: " お知らせ ", body: "本文", by: "admin" });

function login(memberId, session, extra = {}) {
  store.set(`members/${memberId}`, store.get(`members/${memberId}`) ?? { nickname: memberId });
  store.set(`memberSessions/${hashSecret(session)}`, { memberId, expiresAt: NOW + H, ...extra });
}
function event(id, status, endOffset) {
  store.set(`events/${id}`, { title: id, sport: "badminton", venue: "会場", startAt: new Date(NOW + endOffset - H).toISOString(), endAt: new Date(NOW + endOffset).toISOString(), feeYen: 500, capacity: 20, status });
}
async function seed() {
  store.clear(); calls = []; outcome = () => ({ ok: true });
  for (const [m, d] of [["m1", "a"], ["m1", "b"], ["m2", "c"], ["m3", "d"]]) { login(m, `s-${d}`); await R.saveSubscription(m, `s-${d}`, tok(d), undefined, NOW); }
}

test("入力の検証: トークンの形・タイトルと本文の長さ・宛先の指定", () => {
  assert.ok(D.isPushToken(tok("a")) && D.isPushToken(`abc:APA91b-${"y".repeat(100)}`));
  for (const bad of ["", "short", "a/b".repeat(20), "x".repeat(4097), null, 5]) assert.equal(D.isPushToken(bad), false, String(bad).slice(0, 20));
  assert.equal(D.pushMessageProblem({ title: "t", body: "b" }), null);
  for (const m of [{ title: " ", body: "b" }, { title: "t", body: "" }, { title: "あ".repeat(51), body: "b" }, { title: "t", body: "あ".repeat(201) }]) assert.notEqual(D.pushMessageProblem(m), null);
  assert.deepEqual(D.parsePushTarget("all"), { type: "all" });
  assert.deepEqual(D.parsePushTarget("event:e1"), { type: "event", eventId: "e1" });
  for (const bad of ["", "event:", "event:a/b", "ALL"]) assert.equal(D.parsePushTarget(bad), null, bad);
  assert.equal(D.senderIdFromAppId("1:12345:web:abc"), "12345");
  assert.equal(D.senderIdFromAppId(undefined), "");
});

test("端末の判定: iPhoneの未インストールは案内、Android・PCはそのまま、未設定・拒否は無効表示", () => {
  const base = { configured: true, userAgent: "Mozilla/5.0 (Linux; Android 15) Chrome", maxTouchPoints: 5, standalone: false, hasServiceWorker: true, hasPushManager: true, hasNotification: true, permission: "default" };
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari";
  assert.equal(D.pushSupport(base), "ready");
  assert.equal(D.pushSupport({ ...base, userAgent: "Mozilla/5.0 (Macintosh) Chrome", maxTouchPoints: 0 }), "ready");
  assert.equal(D.pushSupport({ ...base, userAgent: iphone, hasPushManager: false, hasNotification: false }), "ios-install");
  assert.equal(D.pushSupport({ ...base, userAgent: "Mozilla/5.0 (Macintosh) Safari", maxTouchPoints: 5 }), "ios-install", "iPadOS");
  assert.equal(D.pushSupport({ ...base, userAgent: iphone, standalone: true }), "ready");
  assert.equal(D.pushSupport({ ...base, userAgent: iphone, standalone: true, hasPushManager: false }), "unsupported");
  assert.equal(D.pushSupport({ ...base, permission: "denied" }), "denied");
  assert.equal(D.pushSupport({ ...base, configured: false }), "unconfigured");
});

test("削除の判定: 無効になったトークンだけ。本文・権限・一時的な失敗では削除しない", () => {
  assert.ok(D.shouldPrune("messaging/registration-token-not-registered"));
  assert.ok(D.shouldPrune("messaging/invalid-registration-token"));
  for (const c of [undefined, "messaging/invalid-argument", "messaging/mismatched-credential", "messaging/internal-error", "messaging/server-unavailable"]) assert.equal(D.shouldPrune(c), false, String(c));
  assert.deepEqual(D.chunk([1, 2, 3], 2), [[1, 2], [3]]);
});

test("購読の登録: 1会員で複数端末、再登録は重複せず、同じ端末の別会員は持ち主が入れ替わる。不正な値は保存しない", async () => {
  await seed();
  assert.equal(subCount(), 4);
  assert.deepEqual([store.get(subPath("a")).memberId, store.get(subPath("a")).sessionId], ["m1", hashSecret("s-a")]);
  await R.saveSubscription("m1", "s-a", tok("a"), undefined, NOW + 5);
  assert.deepEqual([subCount(), store.get(subPath("a")).createdAt], [4, NOW]);
  assert.equal(await R.saveSubscription("m1", "s-a", "bad token"), "invalid");
  assert.equal(subCount(), 4);
  await R.saveSubscription("m2", "s-c", tok("a"), undefined, NOW);
  assert.equal(store.get(subPath("a")).memberId, "m2");
});

test("購読の解除: 本人の分だけ消える。他人のトークンを指定しても(previous でも)消せない", async () => {
  await seed();
  await R.removeSubscription("m2", tok("a"));
  await R.saveSubscription("m2", "s-c", tok("c2"), tok("b"), NOW);
  assert.ok(store.has(subPath("a")) && store.has(subPath("b")));
  await R.removeSubscription("m1", tok("a"));
  assert.equal(store.has(subPath("a")), false);
  await R.saveSubscription("m1", "s-b", tok("b2"), tok("b"), NOW);
  assert.deepEqual([store.has(subPath("b")), store.has(subPath("b2"))], [false, true]);
});

test("端末数の上限: 超えた分は古いものから外れる", async () => {
  store.clear();
  login("m1", "s");
  for (let i = 0; i <= D.PUSH_MAX_DEVICES; i++) await R.saveSubscription("m1", "s", tok(`t${i}`), undefined, NOW + i);
  assert.deepEqual([subCount(), store.has(subPath("t0")), store.has(subPath(`t${D.PUSH_MAX_DEVICES}`))], [D.PUSH_MAX_DEVICES, false, true]);
});

test("宛先: 全員は有効なログインの端末だけ(ログアウト・期限切れ・パスワード変更・会員削除は除く)", async () => {
  await seed();
  assert.deepEqual([(await R.resolveAudience({ type: "all" }, NOW)).targets.length, (await R.resolveAudience({ type: "all" }, NOW)).members], [4, 3]);
  store.delete(`memberSessions/${hashSecret("s-a")}`);                         // ログアウト・引き継ぎ
  login("m1", "s-b", { expiresAt: NOW - 1 });                                   // 期限切れ
  login("m2", "s-c", { pwv: fingerprint("old") }); store.set("members/m2", { passwordHash: "new" }); // パスワード変更
  store.delete("members/m3");                                                   // 会員削除
  const a = await R.resolveAudience({ type: "all" }, NOW);
  assert.deepEqual([a.targets.length, a.stale.length], [0, 4]);
});

test("宛先: 開催の申込者(取消・期限切れ・会員なしは除く)。終了・下書き・非表示の開催は選べない", async () => {
  await seed();
  event("e1", "published", 48 * H); event("past", "published", -H); event("draft", "draft", 48 * H); event("off", "cancelled", 48 * H);
  store.set("events/e1/registrations/r1", { memberId: "m1", status: "confirmed" });
  store.set("events/e1/registrations/r2", { memberId: "m2", status: "cancelled" });
  store.set("events/e1/registrations/r3", { status: "confirmed" });
  store.set("events/e1/registrations/r4", { memberId: "m3", status: "waitlisted" });
  const a = await R.resolveAudience({ type: "event", eventId: "e1" }, NOW);
  assert.deepEqual([a.targets.map((s) => s.memberId).sort(), a.members, a.eventTitle], [["m1", "m1", "m3"], 2, "e1"]);
  assert.deepEqual((await R.listPushTargets(NOW)).map((e) => e.id).sort(), ["e1", "off"]);
  for (const id of ["past", "draft", "none"]) assert.equal(await R.resolveAudience({ type: "event", eventId: id }, NOW), null, id);
});

test("送信と履歴: 件数を記録し、無効なトークンだけを削除する。同じ送信IDは2回送らない", async () => {
  await seed();
  outcome = (t) => (t === tok("a") ? { ok: false, code: "messaging/registration-token-not-registered" } : t === tok("c") ? { ok: false, code: "messaging/internal-error" } : { ok: true });
  assert.deepEqual(await R.sendPush(msg(), NOW), { result: "ok", targetCount: 4, successCount: 2, failureCount: 2 });
  assert.deepEqual(calls[0].payload, { title: "お知らせ", body: "本文", url: "/" });
  const h = store.get(`pushSends/${sendId}`);
  assert.deepEqual([h.at, h.title, h.body, h.targetType, h.eventId, h.targetCount, h.successCount, h.failureCount, h.prunedCount, h.status], [NOW, "お知らせ", "本文", "all", null, 4, 2, 2, 1, "done"]);
  assert.ok(!JSON.stringify(h).includes("xxxx"), "履歴にトークンを残さない");
  assert.deepEqual([store.has(subPath("a")), store.has(subPath("c")), subCount()], [false, true, 3]);
  assert.deepEqual(await R.sendPush(msg(), NOW), { result: "duplicate" });
  assert.equal(calls.length, 1);
});

test("送信と履歴: 開催宛てはIDを記録。送信全体の失敗は失敗数に数え、購読は消さない", async () => {
  await seed();
  event("e1", "published", 48 * H);
  store.set("events/e1/registrations/r1", { memberId: "m2", status: "offered" });
  outcome = () => { throw Object.assign(new Error("x"), { code: "messaging/mismatched-credential" }); };
  const log = console.error; console.error = () => {};
  try { assert.deepEqual(await R.sendPush(msg({ type: "event", eventId: "e1" }), NOW), { result: "ok", targetCount: 1, successCount: 0, failureCount: 1 }); }
  finally { console.error = log; }
  const h = store.get(`pushSends/${sendId}`);
  assert.deepEqual([h.targetType, h.eventId, h.errorCodes], ["event", "e1", ["messaging/mismatched-credential"]]);
  assert.equal(subCount(), 4);
});

test("送信しない場合: 入力不正・宛先なし。ログアウト済みの端末の購読は片付ける", async () => {
  await seed();
  assert.deepEqual(await R.sendPush({ ...msg(), title: "" }, NOW), { result: "invalid" });
  assert.deepEqual(await R.sendPush(msg({ type: "all" }, "short"), NOW), { result: "invalid" });
  assert.deepEqual(await R.sendPush(msg({ type: "event", eventId: "none" }), NOW), { result: "no_event" });
  for (const d of ["a", "b", "c", "d"]) store.delete(`memberSessions/${hashSecret(`s-${d}`)}`);
  assert.deepEqual(await R.sendPush(msg(), NOW), { result: "empty" });
  assert.deepEqual([calls.length, subCount(), store.has(`pushSends/${sendId}`)], [0, 0, false]);
});

test("Service Worker: 届いた通知をプレふくのアイコンで表示し、タップではこのサイト内だけを開く", async () => {
  const handlers = {}, shown = [], opened = [], focused = [];
  let windows = [];
  const self = {
    location: { origin: "https://app.example" }, skipWaiting() {},
    addEventListener: (type, fn) => { handlers[type] = fn; },
    registration: { showNotification: async (title, options) => { shown.push({ title, options }); } },
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async (url) => { opened.push(url); } },
  };
  new Function("self", readFileSync(new URL("../public/firebase-messaging-sw.js", import.meta.url), "utf8"))(self);
  assert.equal(handlers.fetch, undefined, "画面の読み込みには介入しない");
  const fire = async (type, e) => { let p; handlers[type]({ ...e, waitUntil: (x) => { p = x; } }); await p; };

  await fire("push", { data: { json: () => ({ data: { title: "中止", body: "雨天のため", url: "/" } }) } });
  await fire("push", { data: { json: () => { throw new Error("not json"); } } });
  assert.deepEqual([shown[0].title, shown[0].options.body, shown[0].options.icon, shown[0].options.badge], ["中止", "雨天のため", "/icons/prefuku-512.png", undefined]);
  assert.equal(shown[1].title, "PLAYCE", "形式が違っても必ず表示する");

  const click = (url) => fire("notificationclick", { notification: { close() {}, data: { url } } });
  for (const url of ["/", "https://evil.example/x", "//evil.example"]) await click(url);
  assert.deepEqual(opened, Array(3).fill("https://app.example/"));
  windows = [{ url: "https://app.example/", focus: async () => { focused.push(1); } }];
  await click("/");
  assert.deepEqual([focused.length, opened.length], [1, 3]);
});

test("送信中の競合: 読み取り後に再登録された購読は、無効の判定で消えない。途中までの件数は履歴に残る", async () => {
  await seed();
  outcome = (t) => { if (t === tok("a")) store.set(subPath("a"), { ...store.get(subPath("a")), updatedAt: NOW + 99 }); return { ok: false, code: "messaging/registration-token-not-registered" }; };
  assert.deepEqual(await R.sendPush(msg(), NOW), { result: "ok", targetCount: 4, successCount: 0, failureCount: 4 });
  assert.deepEqual([store.has(subPath("a")), store.has(subPath("b")), subCount()], [true, false, 1], "再登録された a だけ残る");
  assert.equal(store.get(`pushSends/${sendId}`).prunedCount, 3);
});
