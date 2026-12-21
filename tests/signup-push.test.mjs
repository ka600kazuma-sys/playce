// 参加申込の主催者宛て通知(会員申込・ゲスト申込・まとめて申込)。Firestore と FCM はメモリ上の代用品(本番にも外部にも接続しない)。
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const data = (src) => ({ url: `data:text/javascript,${encodeURIComponent(src)}`, shortCircuit: true });
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return data("");
    if (specifier === "@/lib/firebase/admin") return data(`export const db = () => globalThis.__fakeDb;`);
    if (specifier === "@/lib/firebase/messaging") return data(`export const sendToTokens = (...a) => globalThis.__fakeSend(...a);`);
    if (specifier.startsWith("@/")) return next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    return next(specifier, context);
  },
});

const store = new Map();
let auto = 0;
const snap = (ref) => ({ id: ref.id, ref, exists: store.has(ref.path), data: () => (store.has(ref.path) ? { ...store.get(ref.path) } : undefined) });
const doc = (path) => ({
  path, id: path.split("/").pop(), collection: (c) => col(`${path}/${c}`),
  async get() { return snap(this); },
  async create(d) { assert.ok(!store.has(path)); store.set(path, { ...d }); },
  async set(d) { store.set(path, { ...d }); },
  async update(d) { store.set(path, { ...store.get(path), ...d }); },
  async delete() { store.delete(path); },
});
const col = (path, filters = []) => ({
  doc: (id) => doc(`${path}/${id ?? `auto${++auto}`}`),
  where: (f, op, v) => col(path, [...filters, [f, v]]),
  orderBy: () => col(path, filters), limit: () => col(path, filters),
  get: async () => ({ docs: [...store.keys()].filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/")).map((k) => snap(doc(k))).filter((s) => filters.every(([f, v]) => s.data()[f] === v)) }),
});
const tx = { get: (x) => x.get(), create: (r, d) => store.set(r.path, { ...d }), set: (r, d) => store.set(r.path, { ...d }), update: (r, d) => store.set(r.path, { ...store.get(r.path), ...d }), delete: (r) => store.delete(r.path) };
globalThis.__fakeDb = {
  collection: (c) => col(c),
  runTransaction: (fn) => fn(tx),
  batch: () => { const ops = []; return { create: (r, d) => ops.push([r, d]), commit: async () => { for (const [r, d] of ops) store.set(r.path, { ...d }); } }; },
};
let calls = [], send;
const okSend = async (tokens, payload) => { calls.push({ tokens, payload }); return tokens.map(() => ({ ok: true })); };

const D = await import("@/lib/domain/adminPush");
const P = await import("@/lib/repo/adminPush");
const S = await import("@/lib/repo/adminSessions");
const R = await import("@/lib/repo/registrations");
const G = await import("@/lib/repo/guest");
const { fingerprint } = await import("@/lib/domain/password");
const { hashSecret } = await import("@/lib/domain/registration");

process.env.ADMIN_PASSWORD_HASH = "test-hash";
const PWV = fingerprint("test-hash"), MIN = 60_000, DAY = 24 * 60 * MIN;
const tok = (n) => `${n}_${"x".repeat(40)}`;
const count = (c) => [...store.keys()].filter((k) => k.startsWith(`${c}/`) && k.split("/").length === 2).length;
async function reset() {
  store.clear(); calls = []; send = okSend;
  globalThis.__fakeSend = (...a) => send(...a);
  const { token } = await S.createSession(PWV);
  await P.saveAdminSubscription(token, tok("admin"));
  return token;
}

const H = 3600e3;
async function seedEvent(id, o = {}) {
  const start = Date.now() + 48 * H;
  store.set(`events/${id}`, { title: "t", sport: "badminton", venue: "v", startAt: new Date(start).toISOString(), endAt: new Date(start + 2 * H).toISOString(), feeYen: 500, capacity: 10, belongings: "", notes: "", status: "published", stampMultiplier: 1, ...o });
}
const input = (nickname, members = []) => ({ nickname, members, confirmDuplicate: true });
const key = (n) => `k${String(n).padStart(21, "0")}`;

test("会員(アプリ)の申込で通知: 開催日・競技・ニックネーム・人数が入り、タップで開催の管理画面へ", async () => {
  await reset(); await seedEvent("e1", { startAt: "2026-12-27T10:00:00+09:00", endAt: "2026-12-27T12:00:00+09:00" });
  // 開催日は過去だと申込できないため、日付の確認は純粋関数で行い、ここでは未来の開催で送信内容を確認する
  assert.deepEqual(D.signupPush({ id: "e1", startAt: "2026-12-27T10:00:00+09:00", sport: "badminton" }, "たろう", 3), { title: "PLAYCE 新しい参加申込", body: "12/27(日) バドミントン たろうさん 3名", url: "/admin/events/e1" });
  await seedEvent("e1");
  const r = await R.createRegistration("e1", input("たろう", ["a", "b"]), "browser-1", { id: "m1" });
  assert.equal(r.ok, true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].tokens, [tok("admin")]);
  assert.match(calls[0].payload.body, /^\d+\/\d+\([日月火水木金土]\) バドミントン たろうさん 3名$/);
  assert.equal(calls[0].payload.url, "/admin/events/e1");
});

test("日付は日本時間で表示する(UTCの夜は翌日)。競技名・キャンセル待ち表記・長いニックネームの切り詰め", () => {
  assert.equal(D.signupPush({ id: "e", startAt: "2026-12-26T16:00:00Z", sport: "volleyball" }, "x", 1).body, "12/27(日) バレーボール xさん 1名");
  assert.match(D.signupPush({ id: "e", startAt: "2026-12-27T10:00:00+09:00", sport: "other" }, "x", 1, true).title, /キャンセル待ち/);
  assert.ok(D.signupPush({ id: "e", startAt: "2026-12-27T10:00:00+09:00", sport: "other" }, "あ".repeat(50), 1).body.includes("あ".repeat(20) + "さん"));
});

test("定員超過(キャンセル待ち)の申込も通知する", async () => {
  await reset(); await seedEvent("e1", { capacity: 1 });
  await R.createRegistration("e1", input("a"), "b1", { id: "m1" });
  await R.createRegistration("e1", input("b"), "b2", { id: "m2" });
  assert.equal(calls.length, 2);
  assert.match(calls[1].payload.title, /キャンセル待ち/);
});

test("Web(ゲスト)申込で通知。同じ冪等キーの再送では通知しない", async () => {
  await reset(); await seedEvent("e1");
  const a = await G.reserveGuest("e1", "ゲスト", key(1), "secret", ["同行"]);
  assert.equal(a.ok, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].payload.body, /バドミントン ゲストさん 2名$/);
  const again = await G.reserveGuest("e1", "ゲスト", key(1), "secret", ["同行"]);
  assert.equal(again.replay, true);
  assert.equal(calls.length, 1, "再送は通知しない");
});

test("まとめて申込: 開催ごとに1通ずつ(それぞれ別の開催の管理画面へ)", async () => {
  await reset(); await seedEvent("e1"); await seedEvent("e2");
  await G.reserveGuest("e1", "ゲスト", key(1), "secret");
  await G.reserveGuest("e2", "ゲスト", key(2), "secret");
  assert.deepEqual(calls.map((c) => c.payload.url), ["/admin/events/e1", "/admin/events/e2"]);
});

test("申込できなかったとき(締切・存在しない・満員・重複)は通知しない", async () => {
  await reset(); await seedEvent("past", { startAt: new Date(Date.now() - H).toISOString(), endAt: new Date(Date.now() + H).toISOString() }); await seedEvent("draft", { status: "draft" }); await seedEvent("e1");
  assert.equal((await R.createRegistration("past", input("a"), "b", { id: "m1" })).ok, false);
  assert.equal((await R.createRegistration("draft", input("a"), "b", { id: "m1" })).ok, false);
  assert.equal((await R.createRegistration("nothing", input("a"), "b", { id: "m1" })).ok, false);
  await R.createRegistration("e1", input("a"), "b", { id: "m1" });
  calls.length = 0;
  assert.equal((await R.createRegistration("e1", input("a"), "b", { id: "m1" })).ok, false); // 同じ会員の2回目
  assert.equal((await G.reserveGuest("past", "g", key(3), "secret")).ok, false);
  assert.equal(calls.length, 0);
});

test("通知が失敗(送信エラー・宛先読み取りエラー)しても、申込は成功して保存される", async () => {
  const log = console.error; console.error = () => {};
  try {
    await reset(); await seedEvent("e1");
    send = async () => { throw Object.assign(new Error("x"), { code: "messaging/internal-error" }); };
    const r = await R.createRegistration("e1", input("a"), "b", { id: "m1" });
    assert.equal(r.ok, true);
    const g = await G.reserveGuest("e1", "g", key(4), "secret");
    assert.equal(g.ok, true);
    assert.equal([...store.keys()].filter((k) => k.startsWith("events/e1/registrations/")).length, 2);
    send = okSend;
    const orig = globalThis.__fakeDb.collection;
    globalThis.__fakeDb.collection = (c) => { if (c === "adminPushSubscriptions") throw new Error("down"); return orig(c); };
    try { assert.equal((await G.reserveGuest("e1", "g2", key(5), "secret")).ok, true); } finally { globalThis.__fakeDb.collection = orig; }
    assert.equal([...store.keys()].filter((k) => k.startsWith("events/e1/registrations/")).length, 3);
  } finally { console.error = log; }
});

test("宛先: 有効な主催者ログインだけ(副主催者のログインも、新着メッセージと同じく対象)。ログアウト済み・無効なトークンは送らず/削除", async () => {
  const s1 = await reset(); await seedEvent("e1");
  const s2 = await S.createSession(PWV); await P.saveAdminSubscription(s2.token, tok("second"));
  await R.createRegistration("e1", input("a"), "b", { id: "m1" });
  assert.deepEqual(calls[0].tokens.sort(), [tok("admin"), tok("second")].sort());
  store.delete(`adminSessions/${hashSecret(s1)}`); // 1台ログアウト
  calls.length = 0;
  await G.reserveGuest("e1", "g", key(6), "secret");
  assert.deepEqual(calls[0].tokens, [tok("second")]);
  assert.equal(count("adminPushSubscriptions"), 1);
  send = async (tokens) => tokens.map(() => ({ ok: false, code: "messaging/registration-token-not-registered" }));
  await G.reserveGuest("e1", "g", key(7), "secret");
  assert.equal(count("adminPushSubscriptions"), 0);
});

test("通知の文面にトークン・申込のURL・予約番号を入れない", async () => {
  await reset(); await seedEvent("e1");
  const r = await R.createRegistration("e1", input("a"), "b", { id: "m1" });
  const g = await G.reserveGuest("e1", "g", key(8), "secret");
  const text = JSON.stringify(calls);
  assert.ok(!text.includes(r.token) && !text.includes(g.token) && !text.includes(g.reservationNo));
});
