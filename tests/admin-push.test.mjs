// 主催者宛て通知(新着メッセージ)と主催者セッションの期限。Firestore と FCM はメモリ上の代用品(本番にも外部にも接続しない)。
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
const M = await import("@/lib/repo/messages");
const S = await import("@/lib/repo/adminSessions");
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

test("主催者セッションは30日。Cookie の有効期間も同じ定数から決まる", async () => {
  store.clear();
  const { token } = await S.createSession(PWV);
  const d = store.get(`adminSessions/${hashSecret(token)}`);
  assert.equal(S.SESSION_MS, 30 * DAY);
  assert.equal(d.expiresAt - d.createdAt, 30 * DAY);
});

test("間引きと宛先の判定(純粋関数)", () => {
  const now = 1e12;
  assert.equal(D.shouldNotifyMessage(undefined, now), true);
  assert.equal(D.shouldNotifyMessage(now - D.MESSAGE_PUSH_INTERVAL_MS + 1, now), false);
  assert.equal(D.shouldNotifyMessage(now - D.MESSAGE_PUSH_INTERVAL_MS, now), true);
  assert.equal(D.isLiveAdminSession({ expiresAt: now + 1, pwv: "a" }, "a", now), true);
  for (const s of [undefined, { expiresAt: now, pwv: "a" }, { expiresAt: now + 1, pwv: "b" }]) assert.equal(D.isLiveAdminSession(s, "a", now), false);
});

test("新規スレッドと追記で通知。文面は固定で、本文・ニックネームを含まない", async () => {
  await reset();
  const { token } = await M.createThread({ nickname: "ひみつの名前", body: "ひみつの本文" }, null);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { tokens: [tok("admin")], payload: { title: "PLAYCE", body: "新しいメッセージがあります", url: "/admin/messages" } });
  assert.equal(await M.addParticipantPost(token, "続き"), "ok");
  assert.equal(calls.length, 1, "同じスレッドの連投は1通");
  await M.createThread({ nickname: "b", body: "別件" }, null);
  assert.equal(calls.length, 2, "別のスレッドは知らせる");
});

test("間引き: 時間がたつか、主催者が読む・返信すると、また知らせる。主催者の返信では通知しない", async () => {
  await reset();
  const { token } = await M.createThread({ nickname: "a", body: "1" }, null);
  const id = hashSecret(token);
  await M.openThreadAsAdmin(id);
  await M.addParticipantPost(token, "2");
  assert.equal(calls.length, 2);
  await M.addOrganizerPost(id, "返信");
  assert.equal(calls.length, 2, "返信は通知しない");
  await M.addParticipantPost(token, "3");
  assert.equal(calls.length, 3);
  await P.notifyAdminsOfMessage(id, Date.now() + D.MESSAGE_PUSH_INTERVAL_MS);
  assert.equal(calls.length, 4);
});

test("宛先: ログアウト・期限切れ・パスワード変更・ハッシュ未設定の端末には送らない", async () => {
  for (const breakIt of [(p) => store.delete(p), (p) => store.set(p, { ...store.get(p), expiresAt: 1 }), (p) => store.set(p, { ...store.get(p), pwv: "old" })]) {
    const session = await reset();
    breakIt(`adminSessions/${hashSecret(session)}`);
    await M.createThread({ nickname: "a", body: "b" }, null);
    assert.deepEqual([calls.length, count("adminPushSubscriptions"), count("adminPushThrottle")], [0, 0, 0]);
  }
  await reset();
  delete process.env.ADMIN_PASSWORD_HASH;
  await M.createThread({ nickname: "a", body: "b" }, null);
  process.env.ADMIN_PASSWORD_HASH = "test-hash";
  assert.equal(calls.length, 0);
});

test("登録: 1ログインにつき1件。不正な値は保存しない。解除できる", async () => {
  const session = await reset();
  await P.saveAdminSubscription(session, tok("rotated"));
  assert.deepEqual([count("adminPushSubscriptions"), store.has(`adminPushSubscriptions/${hashSecret(tok("rotated"))}`)], [1, true]);
  assert.equal(await P.saveAdminSubscription(session, "bad token"), "invalid");
  await P.removeAdminSubscription(session, tok("admin")); // 端末側が古いトークンを持っていても、このログインの分は消える
  assert.equal(count("adminPushSubscriptions"), 0);
});

test("送信に失敗しても投稿は成功し、次の投稿で再び知らせる。無効なトークンは削除する", async () => {
  await reset();
  send = async () => { throw Object.assign(new Error("x"), { code: "messaging/internal-error" }); };
  const log = console.error; console.error = () => {};
  let token;
  try { token = (await M.createThread({ nickname: "a", body: "b" }, null)).token; } finally { console.error = log; }
  assert.ok(store.has(`messages/${hashSecret(token)}`));
  assert.equal(count("adminPushThrottle"), 0);
  send = okSend;
  await M.addParticipantPost(token, "c");
  assert.equal(calls.length, 1);
  await reset();
  send = async (tokens) => tokens.map(() => ({ ok: false, code: "messaging/registration-token-not-registered" }));
  await M.createThread({ nickname: "a", body: "b" }, null);
  assert.equal(count("adminPushSubscriptions"), 0);
});

test("送信中の競合: 再登録された端末と、後から作られた間引きの記録は消さない", async () => {
  await reset();
  const sub = `adminPushSubscriptions/${hashSecret(tok("admin"))}`;
  let threadId;
  send = async (tokens) => {
    store.set(sub, { ...store.get(sub), sessionId: "relogin" });
    threadId = [...store.keys()].find((k) => k.startsWith("adminPushThrottle/")).split("/")[1];
    store.set(`adminPushThrottle/${threadId}`, { at: 123 });
    return tokens.map(() => ({ ok: false, code: "messaging/registration-token-not-registered" }));
  };
  await M.createThread({ nickname: "a", body: "b" }, null);
  assert.ok(store.has(sub));
  assert.deepEqual(store.get(`adminPushThrottle/${threadId}`), { at: 123 });
});
