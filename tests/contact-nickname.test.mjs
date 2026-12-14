// 連絡ページの送信者名: ログイン中のメンバーは登録ニックネーム、未ログインは入力した名前。
// 実際の Server Action と画面の関数を、代用の Cookie・Firestore で動かす(本番にも外部にも接続しない)。
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";

const mod = (code) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });
const FAKES = {
  "server-only": "",
  "@/lib/firebase/admin": "export const db = () => globalThis.__fakeDb;",
  "@/lib/repo/adminPush": "export const notifyAdminsOfMessage = async () => {}; export const resetMessagePush = async () => {};",
  "next/headers": "export const cookies = async () => globalThis.__jar; export const headers = async () => new Headers();",
  "next/navigation": "export const redirect = (to) => { throw Object.assign(new Error('redirect'), { to }); };",
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in FAKES) return mod(FAKES[specifier]);
    if (specifier.startsWith("@/")) return next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    return next(specifier, context);
  },
});

const store = new Map();
let auto = 0, broken = false;
const snap = (ref) => ({ id: ref.id, exists: store.has(ref.path), data: () => store.get(ref.path) });
const doc = (path) => ({
  path, id: path.split("/").pop(), collection: (c) => col(`${path}/${c}`),
  get: async function () { if (broken && path.startsWith("memberSessions/")) throw new Error("unavailable"); return snap(this); },
  create: async (d) => void store.set(path, d), set: async (d) => void store.set(path, d), delete: async () => void store.delete(path),
});
const col = (path) => ({ doc: (id = `auto${++auto}`) => doc(`${path}/${id}`) });
globalThis.__fakeDb = {
  collection: col,
  batch: () => ({ create: (ref, d) => store.set(ref.path, d), commit: async () => {} }),
  runTransaction: async (fn) => fn({ get: (x) => x.get(), set: (ref, d) => store.set(ref.path, d) }),
};

const { sendMessageAction } = await import("@/app/contact/actions");
const { newFormToken } = await import("@/lib/repo/formtoken");
const { newToken } = await import("@/lib/domain/registration");

function setup({ loggedIn = false, expired = false } = {}) {
  store.clear(); broken = false;
  const jar = new Map();
  if (loggedIn) {
    const { token, hash } = newToken();
    store.set("members/m1", { nickname: "まーくん" });
    store.set(`memberSessions/${hash}`, { memberId: "m1", expiresAt: Date.now() + (expired ? -1 : 3600e3) });
    jar.set("playce_member", token);
  }
  globalThis.__jar = { get: (n) => (jar.has(n) ? { name: n, value: jar.get(n) } : undefined), set: (n, v) => jar.set(n, v), getAll: () => [...jar].map(([name, value]) => ({ name, value })), delete: (n) => jar.delete(n) };
}
async function send(fields) {
  const fd = new FormData();
  fd.set("_t", newFormToken()); fd.set("body", "こんにちは");
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  try { await sendMessageAction(fd); } catch (e) { if (e.to) return e.to; throw e; }
  assert.fail("redirect しなかった");
}
const threads = () => [...store].filter(([k]) => /^messages\/[^/]+$/.test(k)).map(([, v]) => v);

test("ログイン中メンバー: 別の名前を送っても、名前を送らなくても、登録ニックネームで保存する", async () => {
  for (const fields of [{ nickname: "あ" }, {}, { nickname: "x".repeat(99) }]) {
    setup({ loggedIn: true });
    assert.match(await send(fields), /^\/contact\/t\//);
    assert.deepEqual(threads().map((t) => t.nickname), ["まーくん"]);
  }
});
test("未ログイン(期限切れのログインを含む): 入力した名前で保存し、空なら送れない", async () => {
  for (const opts of [{}, { loggedIn: true, expired: true }]) {
    setup(opts);
    assert.match(await send({ nickname: " ゲスト太郎 " }), /^\/contact\/t\//);
    assert.deepEqual(threads().map((t) => t.nickname), ["ゲスト太郎"]);
  }
  setup();
  assert.match(await send({}), /^\/contact\?err=/);
  assert.equal(threads().length, 0);
});
test("ログインの確認に失敗したときは、入力された名前で保存せず、送信を止める", async () => {
  setup({ loggedIn: true }); broken = true;
  assert.match(await send({ nickname: "あ" }), /^\/contact\?err=/);
  assert.equal(threads().length, 0);
});
test("画面(静的): ログイン中は読み取り専用で、名前を送信しない。返信はニックネームを受け取らない", () => {
  const page = readFileSync(new URL("../src/app/contact/page.tsx", import.meta.url), "utf8");
  assert.match(page, /<input readOnly value=\{member\.nickname\}/);
  assert.equal((page.match(/name="nickname"/g) ?? []).length, 1);
  const actions = readFileSync(new URL("../src/app/contact/actions.ts", import.meta.url), "utf8");
  assert.doesNotMatch(actions.slice(actions.indexOf("replyAction")), /nickname/);
});
