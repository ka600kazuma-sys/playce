// 通知の初回案内の表示判定(純粋関数)と、新しい開催の自動通知(一度きりの判定・文面・保存経路)の確認。
// Firestore と FCM はメモリ上の代用品。本番にも外部にも接続せず、実際の通知は送らない。
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const FAKE_DB = `export const db = () => globalThis.__fakeDb;`;
const FAKE_FCM = `export const sendToTokens = (...a) => globalThis.__fakeSend(...a);`;
const data = (src) => ({ url: `data:text/javascript,${encodeURIComponent(src)}`, shortCircuit: true });
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    if (specifier === "@/lib/firebase/admin") return data(FAKE_DB);
    if (specifier === "@/lib/firebase/messaging") return data(FAKE_FCM);
    if (specifier === "@/lib/repo/events") return data(`export const listPublicEvents = async () => [];`);
    if (specifier.startsWith("@/")) return next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    return next(specifier, context);
  },
});

const store = new Map();
const pathGet = (o, p) => p.split(".").reduce((x, k) => (x == null ? undefined : x[k]), o);
const snap = (ref) => ({ id: ref.id, ref, exists: store.has(ref.path), data: () => (store.has(ref.path) ? structuredClone(store.get(ref.path)) : undefined) });
const doc = (path) => ({
  path, id: path.split("/").pop(), collection: (c) => col(`${path}/${c}`),
  async get() { return snap(this); },
  async set(d) { store.set(path, structuredClone(d)); },
  async update(d) { store.set(path, { ...store.get(path), ...d }); },
  async delete() { store.delete(path); },
});
const col = (path, filters = [], max = Infinity) => ({
  path, doc: (id) => doc(`${path}/${id ?? `auto${store.size}x${Math.random().toString(36).slice(2, 8)}`}`),
  where: (f, op, v) => col(path, [...filters, [f, op, v]], max), limit: (n) => col(path, filters, n),
  orderBy: () => col(path, filters, max),
  async get() {
    const docs = [...store.keys()].filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/")).map((k) => snap(doc(k)))
      .filter((s) => filters.every(([f, op, v]) => (op === "in" ? v.includes(pathGet(s.data(), f)) : pathGet(s.data(), f) === v))).slice(0, max);
    return { docs, empty: docs.length === 0 };
  },
});
const txApi = {
  get: (x) => x.get(),
  create: (ref, d) => { assert.ok(!store.has(ref.path)); store.set(ref.path, structuredClone(d)); },
  set: (ref, d) => store.set(ref.path, structuredClone(d)),
  update: (ref, d) => store.set(ref.path, { ...store.get(ref.path), ...d }),
  delete: (ref) => store.delete(ref.path),
};
globalThis.__fakeDb = {
  collection: (c) => col(c),
  runTransaction: (fn) => fn(txApi),
  batch: () => { const ops = []; return { set: (ref, d) => ops.push([ref, d]), commit: async () => { for (const [r, d] of ops) store.set(r.path, structuredClone(d)); } }; },
  getAll: async (...refs) => refs.map(snap),
};
let calls = [];
globalThis.__fakeSend = async (tokens, payload) => { calls.push({ tokens, payload }); return tokens.map(() => ({ ok: true })); };

const D = await import("@/lib/domain/push");
const A = await import("@/lib/repo/adminEvents");
const { hashSecret } = await import("@/lib/domain/registration");

// ---- 初回案内の表示判定 ----
const ok = { loggedIn: true, path: "/", support: "ready", subscribed: false, dismissed: false };
test("案内: 条件がそろったときだけ出る。iPhoneの未インストールは案内版", () => {
  assert.equal(D.optinView(ok), "ask");
  assert.equal(D.optinView({ ...ok, support: "ios-install" }), "ios-install");
});
test("案内: 未ログイン・トップ以外(管理画面・ログイン・ゲスト申込)・ON済み・選択済みでは出ない", () => {
  for (const p of ["/admin", "/admin/events", "/login", "/signup", "/account", "/events/e1"]) assert.equal(D.optinView({ ...ok, path: p }), "none", p);
  assert.equal(D.optinView({ ...ok, loggedIn: false }), "none");
  assert.equal(D.optinView({ ...ok, subscribed: true }), "none");
  assert.equal(D.optinView({ ...ok, dismissed: true }), "none");
  assert.equal(D.optinView({ ...ok, support: "ios-install", dismissed: true }), "none");
});
test("案内: 拒否済み・非対応・準備中・確認中では出ない", () => {
  for (const s of ["denied", "unsupported", "unconfigured", "checking"]) assert.equal(D.optinView({ ...ok, support: s }), "none", s);
});
test("案内: 選択の記録は期間で消えない(どれほど後でも再表示しない)。壊れた記録は未選択扱い", () => {
  const rec = D.parseOptinRecord(JSON.stringify({ choice: "later", at: 1 })); // 大昔の記録
  assert.deepEqual(rec, { choice: "later", at: 1 });
  assert.equal(D.optinView({ ...ok, dismissed: rec !== null }), "none");
  assert.equal(D.parseOptinRecord(JSON.stringify({ choice: "on", at: Date.now() })).choice, "on");
  for (const bad of [null, "", "{", JSON.stringify({ choice: "x", at: 1 }), JSON.stringify({ choice: "on" })]) assert.equal(D.parseOptinRecord(bad), null);
});

// ---- 新しい開催の通知: 判定と文面 ----
const NOW = Date.parse("2026-12-12T03:00:00Z");
const base = { prevStatus: "draft", nextStatus: "published", pushNotifiedAt: null, everPublished: false, endAt: "2026-12-17T13:00:00+09:00", now: NOW };
test("通知の判定: 最初の公開だけが対象", () => {
  assert.equal(D.shouldNotifyNewEvent({ ...base, prevStatus: null }), true, "新規作成が公開");
  assert.equal(D.shouldNotifyNewEvent(base), true, "下書き→公開");
  assert.equal(D.shouldNotifyNewEvent({ ...base, prevStatus: "hidden" }), true, "一度も公開されていない非表示→公開");
  assert.equal(D.shouldNotifyNewEvent({ ...base, nextStatus: "draft" }), false, "下書き保存");
  assert.equal(D.shouldNotifyNewEvent({ ...base, prevStatus: null, nextStatus: "draft" }), false, "下書きで作成");
  for (const prev of ["published", "cancelled", "postponed"]) assert.equal(D.shouldNotifyNewEvent({ ...base, prevStatus: prev }), false, `${prev}→公開(編集・戻し)`);
  assert.equal(D.shouldNotifyNewEvent({ ...base, pushNotifiedAt: 1 }), false, "通知の判断済み");
  assert.equal(D.shouldNotifyNewEvent({ ...base, everPublished: true }), false, "以前に公開されていた(再公開)");
  assert.equal(D.shouldNotifyNewEvent({ ...base, endAt: "2026-12-01T10:00:00+09:00" }), false, "終了済み");
});
test("通知の文面: 日本時間・曜日・競技・会場。複数は1通にまとめる", () => {
  const e = { id: "e1", sport: "volleyball", venue: "総合スポーツ会館", startAt: "2026-12-17T19:00:00+09:00" };
  assert.equal(D.newEventLine(e), "12/17(木) 19:00〜 バレーボール＠総合スポーツ会館");
  assert.deepEqual(D.newEventMessage([e]), { title: "新しい開催が追加されました", body: "12/17(木) 19:00〜 バレーボール＠総合スポーツ会館", url: "/events/e1" });
  assert.equal(D.newEventLine({ ...e, sport: "badminton", startAt: "2026-12-17T16:30:00Z" }), "12/18(金) 01:30〜 バドミントン＠総合スポーツ会館", "UTC入力でも日本時間");
  const m = D.newEventMessage([{ ...e, id: "e3", startAt: "2026-12-31T19:00:00+09:00" }, e, { ...e, id: "e2", startAt: "2026-12-24T19:00:00+09:00" }]);
  assert.equal(m.title, "新しい開催が3件追加されました");
  assert.equal(m.body, "12/17(木) 19:00〜 バレーボール＠総合スポーツ会館 ほか2件");
  assert.equal(m.url, "/");
  assert.equal(D.newEventMessage([]), null);
  assert.equal(D.pushMessageProblem(m), null);
});

// ---- 保存経路(代用DB) ----
const input = (o = {}) => ({ title: "t", sport: "volleyball", venue: "会場", startAt: new Date(NOW + 5 * 864e5).toISOString(), endAt: new Date(NOW + 5 * 864e5 + 36e5).toISOString(), feeYen: 0, capacity: null, belongings: "", notes: "", status: "draft", stampMultiplier: 1, ...o });
const NOWREAL = Date.now(); // 保存経路は現在時刻を使うため、開催は現在から見て未来にする
const future = (o = {}) => input({ startAt: new Date(NOWREAL + 5 * 864e5).toISOString(), endAt: new Date(NOWREAL + 5 * 864e5 + 36e5).toISOString(), ...o });
function reset() {
  store.clear(); calls = [];
  store.set("members/m1", { nickname: "a" });
  store.set(`memberSessions/${hashSecret("s1")}`, { memberId: "m1", expiresAt: Date.now() + 36e5 });
  store.set(`pushSubscriptions/${hashSecret("tok" + "x".repeat(40))}`, { memberId: "m1", sessionId: hashSecret("s1"), token: "tok" + "x".repeat(40), createdAt: 1, updatedAt: 1 });
}
const sends = () => [...store.entries()].filter(([k]) => k.startsWith("pushSends/")).map(([, v]) => v);
const evDoc = (id) => store.get(`events/${id}`);

test("保存経路: 公開で作成→1回だけ通知。履歴に自動の印", async () => {
  reset();
  const [id] = await A.createEvents([future({ status: "published" })], "admin");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.title, "新しい開催が追加されました");
  assert.equal(calls[0].payload.url, `/events/${id}`);
  assert.ok(evDoc(id).pushNotifiedAt > 0);
  assert.equal(sends().length, 1);
  assert.equal(sends()[0].auto, "new-event");
  // 編集しても再通知しない(印は引き継がれる)
  await A.updateEvent(id, future({ status: "published", feeYen: 100 }), "admin");
  assert.equal(calls.length, 1);
  assert.ok(evDoc(id).pushNotifiedAt > 0, "編集で印が消えない");
});
test("保存経路: 下書き作成・下書き保存では通知しない。下書き→公開で1回、再保存・非表示→再公開では通知しない", async () => {
  reset();
  const [id] = await A.createEvents([future()], "admin");
  await A.updateEvent(id, future({ title: "u" }), "admin");
  assert.equal(calls.length, 0);
  await A.updateEvent(id, future({ status: "published" }), "admin");
  assert.equal(calls.length, 1);
  await A.updateEvent(id, future({ status: "published", notes: "x" }), "admin");
  await A.updateEvent(id, future({ status: "hidden" }), "admin");
  await A.updateEvent(id, future({ status: "published" }), "admin");
  await A.updateEvent(id, future({ status: "draft" }), "admin");
  await A.updateEvent(id, future({ status: "published" }), "admin");
  assert.equal(calls.length, 1, "公開は何度しても通知は1回");
});
test("保存経路: 導入前から公開中の開催は、編集しても通知しない。導入前に公開→非表示にされた開催の再公開も通知しない", async () => {
  reset();
  store.set("events/old", future({ status: "published" })); // pushNotifiedAt なし(導入前)
  await A.updateEvent("old", future({ status: "published", feeYen: 300 }), "admin");
  assert.equal(calls.length, 0);
  assert.equal(evDoc("old").pushNotifiedAt, undefined);
  store.set("events/old2", future({ status: "hidden" }));
  store.set("events/old2/history/h1", { at: 1, by: "x", action: "status", changes: { status: { from: "published", to: "hidden" } } });
  await A.updateEvent("old2", future({ status: "published" }), "admin");
  assert.equal(calls.length, 0);
  assert.ok(evDoc("old2").pushNotifiedAt > 0, "判断済みの印は付く");
});
test("保存経路: 定期開催のまとめ作成は1通。通知の失敗は作成を失敗させない。購読が0でも作成は成功", async () => {
  reset();
  const ids = await A.createEvents([future({ status: "published" }), future({ status: "published" }), future({ status: "published" })], "admin");
  assert.equal(ids.length, 3);
  assert.equal(calls.length, 1);
  assert.match(calls[0].payload.title, /3件/);
  reset();
  globalThis.__fakeSend = async () => { throw Object.assign(new Error("x"), { code: "messaging/internal-error" }); };
  const [id] = await A.createEvents([future({ status: "published" })], "admin");
  assert.ok(evDoc(id), "作成は成功");
  globalThis.__fakeSend = async (tokens, payload) => { calls.push({ tokens, payload }); return tokens.map(() => ({ ok: true })); };
  reset(); store.clear();
  const [id2] = await A.createEvents([future({ status: "published" })], "admin");
  assert.ok(evDoc(id2), "購読なしでも作成は成功");
  assert.equal(calls.length, 0);
});
test("保存経路: 同じ開催の通知は、送信IDにより二重送信されない", async () => {
  reset();
  const R = await import("@/lib/repo/push");
  const ev = [{ id: "e9", sport: "volleyball", venue: "会場", startAt: new Date(NOWREAL + 864e5).toISOString() }];
  await R.notifyNewEvents(ev, "admin"); await R.notifyNewEvents(ev, "admin");
  assert.equal(calls.length, 1);
});
