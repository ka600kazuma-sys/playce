// 主催者パスワードの変更(管理画面)。Firestore はメモリ上の代用品(本番にも外部にも接続しない)。パスワードは架空のものだけ使う。
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const data = (src) => ({ url: `data:text/javascript,${encodeURIComponent(src)}`, shortCircuit: true });
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return data("");
    if (specifier === "@/lib/firebase/admin") return data(`export const db = () => globalThis.__fakeDb;`);
    if (specifier.startsWith("@/")) return next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    return next(specifier, context);
  },
});

const store = new Map();
let failReads = false, autoId = 0;
const snap = (ref) => ({ id: ref.id, ref, exists: store.has(ref.path), data: () => (store.has(ref.path) ? { ...store.get(ref.path) } : undefined) });
const doc = (path) => ({
  path, id: path.split("/").pop(),
  async get() { if (failReads) throw new Error("firestore unavailable"); return snap(this); },
  async create(d) { assert.ok(!store.has(path)); store.set(path, { ...d }); },
  async set(d) { store.set(path, { ...d }); },
  async update(d) { store.set(path, { ...store.get(path), ...d }); },
  async delete() { store.delete(path); },
});
const col = (path) => ({
  doc: (id) => doc(`${path}/${id ?? `auto${++autoId}`}`),
  get: async () => ({ docs: [...store.keys()].filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/")).map((k) => snap(doc(k))) }),
});
const tx = { create: (r, d) => { assert.ok(!store.has(r.path)); store.set(r.path, { ...d }); }, get: (x) => x.get(), set: (r, d) => store.set(r.path, { ...d }), update: (r, d) => store.set(r.path, { ...store.get(r.path), ...d }), delete: (r) => store.delete(r.path) };
globalThis.__fakeDb = {
  collection: (c) => col(c),
  runTransaction: (fn) => fn(tx),
  batch: () => { const ops = []; return { set: (r, d) => ops.push(() => store.set(r.path, { ...d })), update: (r, d) => ops.push(() => store.set(r.path, { ...store.get(r.path), ...d })), delete: (r) => ops.push(() => store.delete(r.path)), commit: async () => { for (const op of ops) op(); } }; },
};

const D = await import("@/lib/domain/password");
const P = await import("@/lib/repo/adminPassword");
const S = await import("@/lib/repo/adminSessions");
const { hashSecret } = await import("@/lib/domain/registration");

const ACTOR = { name: "架空主催", role: "owner" };
const OLD_PW = "ふるい-架空パスワード-12345";
const NEW_PW = "あたらしい-架空パスワード-67890";
const envHash = await D.hashPassword(OLD_PW);
process.env.ADMIN_PASSWORD_HASH = envHash;
const reset = () => { store.clear(); failReads = false; process.env.ADMIN_PASSWORD_HASH = envHash; };

test("優先順位: 変更した分(Firestore)が正しい形式ならそれ、無ければ・壊れていれば環境変数の初期分", async () => {
  const stored = await D.hashPassword(NEW_PW);
  assert.equal(D.resolveAdminPasswordHash(stored, envHash), stored);
  for (const bad of [undefined, null, "", "plain-text", "scrypt$1$1$1$a$b", 12345]) assert.equal(D.resolveAdminPasswordHash(bad, envHash), envHash);
  assert.equal(D.isPasswordHashFormat(stored), true);
  assert.equal(D.isPasswordHashFormat(envHash), true);
  assert.equal(D.isPasswordHashFormat("scrypt$16384$8$1$$"), false);
});

test("変更入力の確認: 条件不足・2回入力不一致を弾き、正常な入力は通す", () => {
  assert.equal(D.passwordChangeProblem("short", "short")?.code, "short");
  assert.equal(D.passwordChangeProblem("x".repeat(201), "x".repeat(201))?.code, "long");
  assert.equal(D.passwordChangeProblem("aaaaaaaaaaaaaaaaaaaa", "aaaaaaaaaaaaaaaaaaaa")?.code, "repeat");
  assert.equal(D.passwordChangeProblem(NEW_PW, NEW_PW + "x")?.code, "mismatch");
  assert.equal(D.passwordChangeProblem(null, NEW_PW)?.code, "short");
  assert.equal(D.passwordChangeProblem(NEW_PW, NEW_PW), null);
});

test("有効なハッシュ: 未変更なら環境変数、変更後はFirestoreの分。読み取り失敗は例外(旧パスワードへ戻さない)", async () => {
  reset();
  assert.equal(await P.effectiveAdminPasswordHash(), envHash);
  const stored = await D.hashPassword(NEW_PW);
  store.set("adminSettings/password", { hash: stored, updatedAt: 123 });
  assert.equal(await P.effectiveAdminPasswordHash(), stored);
  assert.equal(await P.adminPasswordUpdatedAt(), 123);
  store.set("adminSettings/password", { hash: "壊れた値", updatedAt: 124 });
  assert.equal(await P.effectiveAdminPasswordHash(), envHash);
  failReads = true;
  await assert.rejects(() => P.effectiveAdminPasswordHash());
  assert.equal(await P.adminPasswordUpdatedAt(), null);
});

test("変更: 本人のセッションは維持され、他のセッションは消え、新パスワードだけが通る", async () => {
  reset();
  const oldPwv = D.fingerprint(envHash);
  const mine = (await S.createSession(oldPwv)).token;
  const other = (await S.createSession(oldPwv)).token;
  const newHash = await D.hashPassword(NEW_PW);
  await P.changeAdminPassword(newHash, mine, ACTOR);
  const effective = await P.effectiveAdminPasswordHash();
  assert.equal(effective, newHash);
  assert.equal(await D.verifyPassword(NEW_PW, effective), true);
  assert.equal(await D.verifyPassword(OLD_PW, effective), false);
  assert.equal(store.get(`adminSessions/${hashSecret(mine)}`).pwv, D.fingerprint(newHash));
  assert.equal((await S.getSessionOwner(mine))?.role, "owner");
  assert.equal(store.has(`adminSessions/${hashSecret(other)}`), false);
  assert.equal(await S.getSessionOwner(other), null);
  assert.ok(!JSON.stringify([...store.values()]).includes(NEW_PW)); // 平文はどこにも保存されない
});

test("変更: 本人のセッションが無い・期限切れ・ハッシュ形式が不正なら、パスワードも変更しない", async () => {
  reset();
  const newHash = await D.hashPassword(NEW_PW);
  await assert.rejects(() => P.changeAdminPassword(newHash, "x".repeat(43)));
  assert.equal(store.has("adminSettings/password"), false);
  const mine = (await S.createSession(D.fingerprint(envHash))).token;
  const id = `adminSessions/${hashSecret(mine)}`;
  store.set(id, { ...store.get(id), expiresAt: 1 });
  await assert.rejects(() => P.changeAdminPassword(newHash, mine, ACTOR));
  assert.equal(store.has("adminSettings/password"), false);
  store.set(id, { ...store.get(id), expiresAt: Date.now() + 60_000 });
  await assert.rejects(() => P.changeAdminPassword("plain-text", mine, ACTOR));
  assert.equal(store.has("adminSettings/password"), false);
  assert.equal(await P.effectiveAdminPasswordHash(), envHash);
});

const audits = () => [...store].filter(([k]) => k.startsWith("adminAudit/")).map(([, v]) => v);

test("変更: 個人アカウントの人が変えても、個人・許可メンバーのセッションはそのまま。共有のセッションは全て無効。履歴に誰が変えたかが残る", async () => {
  reset();
  const accountHash = await D.hashPassword("かくう-個人アカウント-12345"), accountPwv = D.fingerprint(accountHash);
  store.set("adminAccounts/a1", { name: "架空主催", active: true, passwordHash: accountHash });
  const mine = (await S.createSession(accountPwv, "a1")).token;
  const otherAccount = (await S.createSession(accountPwv, "a2")).token;
  store.set("adminSessions/member", { memberId: "m1", pwv: "", expiresAt: Date.now() + 60_000 });
  const shared = (await S.createSession(D.fingerprint(envHash))).token;
  const before = [mine, otherAccount].map((t) => ({ ...store.get(`adminSessions/${hashSecret(t)}`) }));
  const newHash = await D.hashPassword(NEW_PW);
  await P.changeAdminPassword(newHash, mine, ACTOR);
  assert.deepEqual([mine, otherAccount].map((t) => store.get(`adminSessions/${hashSecret(t)}`)), before);
  assert.ok(store.has("adminSessions/member"));
  assert.equal(store.has(`adminSessions/${hashSecret(shared)}`), false);
  assert.deepEqual(audits().map((a) => [a.actor, a.text]), [["架空主催", "共有パスワードを変更"]]);
  assert.ok(!JSON.stringify(audits()).includes(NEW_PW) && !JSON.stringify(audits()).includes("scrypt"));
});

test("変更: 共有パスワードのログインを停止中は変更できず、解除後は変更できる。許可メンバーのセッションでは変更できない", async () => {
  reset();
  store.set("adminAccounts/a1", { name: "架空主催", active: true, passwordHash: envHash });
  const mine = (await S.createSession(D.fingerprint(envHash), "a1")).token;
  const newHash = await D.hashPassword(NEW_PW);
  store.set("adminSettings/auth", { legacyDisabled: true, stoppedAt: Date.now() });
  await assert.rejects(() => P.changeAdminPassword(newHash, mine, ACTOR));
  assert.equal(store.has("adminSettings/password"), false);
  assert.equal(audits().length, 0);
  store.set("adminSettings/auth", { legacyDisabled: false, stoppedAt: 1 });
  store.set(`adminSessions/${hashSecret("m".repeat(43))}`, { memberId: "m1", pwv: "", expiresAt: Date.now() + 60_000 });
  await assert.rejects(() => P.changeAdminPassword(newHash, "m".repeat(43), ACTOR));
  assert.equal(store.has("adminSettings/password"), false);
  await P.changeAdminPassword(newHash, mine, ACTOR);
  assert.equal(await P.effectiveAdminPasswordHash(), newHash);
});

test("競合: 失効したセッションでは変更できない。変更直後に新パスワードで入った端末は、後片付けで消えない", async () => {
  reset();
  const stale = (await S.createSession(D.fingerprint(envHash))).token;
  const newHash = await D.hashPassword(NEW_PW);
  store.set("adminSettings/password", { hash: newHash, updatedAt: 1 }); // 認証の確認のあとで、ほかの人が変更した
  const other = await D.hashPassword("べつの-架空パスワード-13579");
  await assert.rejects(() => P.changeAdminPassword(other, stale, ACTOR));
  assert.equal(store.get("adminSettings/password").hash, newHash);
  const mine = (await S.createSession(D.fingerprint(newHash))).token;
  const next = await D.hashPassword("つぎの-架空パスワード-24680");
  const early = (await S.createSession(D.fingerprint(next))).token; // 保存の直後にログインした端末にあたる
  await P.changeAdminPassword(next, mine, ACTOR);
  assert.ok(store.has(`adminSessions/${hashSecret(early)}`));
  assert.equal(store.has(`adminSessions/${hashSecret(stale)}`), false);
});

test("競合: 同じ端末から並行して変更しても、後の処理は上書きできない", async () => {
  reset();
  const mine = (await S.createSession(D.fingerprint(envHash))).token;
  const actor = await S.getSessionOwner(mine);
  const first = await D.hashPassword(NEW_PW);
  await P.changeAdminPassword(first, mine, actor);
  const second = await D.hashPassword("つぎの-架空パスワード-24680");
  await assert.rejects(() => P.changeAdminPassword(second, mine, actor));
  assert.equal(store.get("adminSettings/password").hash, first);
});
