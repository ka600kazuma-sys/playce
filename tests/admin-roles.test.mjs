// 主催者の個人アカウント・2段階の権限・操作履歴。実際の Server Action と API を、代用の Cookie・Firestore で動かす
// (本番にも外部にも接続しない。名前・パスワードはすべて架空)。
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync, readdirSync } from "node:fs";

const mod = (code) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });
const FAKES = {
  "server-only": "",
  "@/lib/firebase/admin": "export const db = () => globalThis.__fakeDb; export const adminAuth = () => null;",
  "@/lib/firebase/messaging": "export const sendToTokens = async (t) => { globalThis.__pushed.push(t); return t.map(() => ({ ok: true })); };",
  "next/headers": "export const cookies = async () => globalThis.__jar; export const headers = async () => new Headers({ 'x-forwarded-for': globalThis.__ip() });",
  "next/navigation": "export const redirect = (to) => { throw Object.assign(new Error('redirect'), { to }); }; export const notFound = () => { throw new Error('notFound'); };",
  "next/cache": "export const revalidatePath = () => {};",
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in FAKES) return mod(FAKES[specifier]);
    if (specifier === "next/server") return next("next/server.js", context);
    if (specifier.startsWith("@/")) return next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    return next(specifier, context);
  },
});

// ---- 代用の Firestore ----
const store = new Map();
let auto = 0, auditBroken = false, ip = 0;
globalThis.__ip = () => `203.0.113.${++ip % 250}`; // 回数制限を避けるため、毎回別のIP
const put = (path, d) => {
  if (auditBroken && path.startsWith("adminAudit/")) throw new Error("unavailable");
  store.set(path, { ...d });
};
// 本物と同じく、読んだ時点の内容を返す(後の書き込みで変わらない)。
const snap = (ref) => { const v = store.get(ref.path); return { id: ref.id, ref, exists: v !== undefined, data: () => (v === undefined ? undefined : { ...v }) }; };
const doc = (path) => ({
  path, id: path.split("/").pop(), collection: (c) => col(`${path}/${c}`),
  async get() { return snap(this); },
  async create(d) { if (store.has(path)) throw Object.assign(new Error("exists"), { code: 6 }); put(path, d); },
  async set(d) { put(path, d); },
  async update(d) { put(path, { ...store.get(path), ...d }); },
  async delete() { store.delete(path); },
});
const col = (path, filters = [], order, max) => ({
  doc: (id) => doc(`${path}/${id ?? `auto${++auto}`}`),
  async add(d) { const r = doc(`${path}/auto${++auto}`); put(r.path, d); return r; },
  where: (f, op, v) => col(path, [...filters, [f, op, v]], order, max),
  orderBy: (f, dir) => col(path, filters, [f, dir], max),
  limit: (n) => col(path, filters, order, n),
  count: () => ({ get: async () => ({ data: () => ({ count: 0 }) }) }),
  async get() {
    let docs = [...store.keys()].filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/")).map((k) => snap(doc(k)))
      .filter((s) => filters.every(([f, op, v]) => { const x = s.data()[f]; return op === "==" ? x === v : op === "in" ? v.includes(x) : op === "<" ? x < v : true; }));
    if (order) docs.sort((a, b) => (a.data()[order[0]] > b.data()[order[0]] ? 1 : -1) * (order[1] === "desc" ? -1 : 1));
    if (max) docs = docs.slice(0, max);
    return { docs, empty: docs.length === 0, size: docs.length };
  },
});
const writer = () => ({
  create: (r, d) => { if (store.has(r.path)) throw new Error("exists"); put(r.path, d); },
  set: (r, d) => put(r.path, d), update: (r, d) => put(r.path, { ...store.get(r.path), ...d }), delete: (r) => store.delete(r.path),
});
globalThis.__fakeDb = {
  collection: (c) => col(c),
  getAll: async (...refs) => refs.filter((r) => r.path).map((r) => snap(r)),
  batch: () => ({ ...writer(), commit: async () => {} }),
  runTransaction: (fn) => fn({ get: (x) => x.get(), ...writer() }),
};

const jar = new Map();
globalThis.__jar = {
  get: (n) => (jar.has(n) ? { name: n, value: jar.get(n) } : undefined), set: (n, v) => jar.set(n, v),
  getAll: () => [...jar].map(([name, value]) => ({ name, value })), delete: (n) => jar.delete(n),
};

const PW = { legacy: "架空の共有パスワード-abcdef", boss: "架空の主催者パスワード-12345", sub: "架空の副主催者パスワード-6789", next: "架空の新しいパスワード-qrstuv" };
const { hashPassword, fingerprint } = await import("@/lib/domain/password");
process.env.ADMIN_PASSWORD_HASH = await hashPassword(PW.legacy);
process.env.FORM_SECRET = "test-secret-".repeat(4);

const { getAdmin } = await import("@/lib/auth/session");
const sessions = await import("@/lib/repo/adminSessions");
const accounts = await import("@/lib/repo/adminAccounts");
const adminPush = await import("@/lib/repo/adminPush");
const loginRoute = await import("@/app/api/auth/login/route");
const receptionApi = await import("@/app/api/reception/route");
const csv = await import("@/app/admin/(protected)/events/[id]/export/route");
const { createMemberSession, deleteMemberSession } = await import("@/lib/repo/members");
const { enterAdminAction } = await import("@/app/admin/enterAction");
const PWA = await import("@/app/admin/(protected)/password/actions");
const A = await import("@/app/admin/(protected)/accounts/actions");
const R = await import("@/app/admin/(protected)/events/[id]/reception/actions");
const C = await import("@/app/admin/(protected)/events/[id]/accounting/actions");
const E = await import("@/app/admin/(protected)/events/actions");
const SM = await import("@/app/admin/(protected)/stamp/members/actions");
const ST = await import("@/app/admin/(protected)/stamp/actions");
const M = await import("@/app/admin/(protected)/members/actions");
const MSG = await import("@/app/admin/(protected)/messages/actions");

const redeem = R.useCouponAction; // 名前が use で始まるが React のフックではない
const form = (o = {}) => { const fd = new FormData(); for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) fd.append(k, x); return fd; };
const run = async (fn) => { try { return await fn(); } catch (e) { if (e.to !== undefined) return decodeURIComponent(e.to); throw e; } };
const logs = () => [...store].filter(([k]) => k.startsWith("adminAudit/")).map(([, v]) => v);
const logged = (actor, role, re) => assert.ok(logs().some((l) => l.actor === actor && l.role === role && re.test(l.text)), `${actor}/${role}/${re} がない: ${JSON.stringify(logs().map((l) => [l.actor, l.role, l.text]))}`);

async function login(name, password) {
  const res = await loginRoute.POST(new Request("http://app.test/api/auth/login", { method: "POST", headers: { origin: "http://app.test", host: "app.test", "x-forwarded-for": globalThis.__ip() }, body: JSON.stringify({ name, password }) }));
  const token = /playce_admin=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1];
  return { status: res.status, token };
}
// 文字列はパスワードでログインした人、{ admin, member } は許可されたメンバー(2つの Cookie)。
const asSession = (s) => {
  jar.clear();
  const { admin, member } = typeof s === "string" ? { admin: s } : (s ?? {});
  if (admin) jar.set("playce_admin", admin);
  if (member) jar.set("playce_member", member);
};
const enter = async (member) => { asSession({ member }); const to = await run(() => enterAdminAction()); return { to, session: { admin: jar.get("playce_admin"), member } }; };
const account = (name) => [...store].find(([k, v]) => k.startsWith("adminAccounts/") && v.name === name);
const idOf = (name) => account(name)[0].split("/")[1];

const FUTURE = new Date(Date.now() + 7 * 864e5), END = new Date(FUTURE.getTime() + 2 * 3600e3);
const EVENT = { title: "架空の練習会", sport: "badminton", venue: "架空体育館", startAt: FUTURE.toISOString(), endAt: END.toISOString(), feeYen: 500, capacity: null, stampMultiplier: 1, belongings: "", notes: "", status: "published" };
const local = (d) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 16);
const eventForm = (o = {}) => form({ title: "架空の会", sport: "badminton", venue: "架空体育館", startAt: local(FUTURE), endAt: local(END), feeYen: "9999", stampMultiplier: "3", status: "published", ...o });
const reg = (o) => ({ nickname: "架空太郎", members: [], partySize: 1, status: "confirmed", feeYen: 500, paidYen: 0, checkedIn: false, source: "web", createdAt: 1, ...o });

const T = {}; // 各アカウントのセッション
async function setup() {
  store.clear(); auditBroken = false; globalThis.__pushed = [];
  store.set("events/e1", { ...EVENT });
  store.set("members/m1", { nickname: "架空太郎" });
  store.set("events/e1/registrations/r1", reg({ memberId: "m1" }));
  store.set(`messages/${"a".repeat(64)}`, { nickname: "架空太郎", status: "open", posts: 1, createdAt: 1, updatedAt: 1, unread: true });
  T.legacy = (await login("", PW.legacy)).token;
  asSession(T.legacy);
  assert.match(await run(() => A.addAdminAction(form({ name: "架空ボス", password: PW.boss, password2: PW.boss }))), /ok=/);
  T.boss = (await login("架空ボス", PW.boss)).token;
  asSession(T.boss);
  store.set("members/mSub", { nickname: "架空サブ", nicknameKey: "架空サブ", createdAt: 1 });
  assert.match(await run(() => A.grantMemberAction(form({ memberId: "mSub", confirm: "on" }))), /ok=/);
  T.member = (await createMemberSession("mSub")).token;
  const entered = await enter(T.member);
  assert.equal(entered.to, "/admin");
  T.sub = entered.session;
  assert.ok(T.legacy && T.boss && T.sub.admin);
}

test("移行: 導入前からのログイン(accountId なしのセッション)は主催者のまま。共有パスワードでもログインでき、ハッシュだけを保存する", async () => {
  await setup();
  const old = await sessions.createSession(fingerprint(process.env.ADMIN_PASSWORD_HASH));
  asSession(old.token);
  { const a = await getAdmin(); assert.deepEqual([a.id, a.name, a.role], [null, "共有パスワード", "owner"]); }
  const all = JSON.stringify([...store]);
  for (const p of Object.values(PW)) assert.ok(!all.includes(p), "平文のパスワードが保存されている");
  logged("共有パスワード", "owner", /「架空ボス」を管理者に追加\(権限: 全ての操作ができる\)/);
  logged("架空ボス", "owner", /「架空サブ」に管理者画面の利用を許可\(権限: お金に関係しない操作だけ\)/);
  logged("架空サブ", "staff", /管理者画面に入室/);
});

test("ログイン失敗は記録し、入力した名前(存在しないもの)は残さない。他サイトからは受け付けない", async () => {
  await setup();
  assert.equal((await login("架空ボス", PW.sub)).status, 401);
  assert.equal((await login("打ち間違えた秘密の文字列", PW.boss)).status, 401);
  logged("架空ボス", "owner", /ログインに失敗/);
  logged("不明", null, /ログインに失敗/);
  assert.ok(!JSON.stringify(logs()).includes("打ち間違えた"));
});

test("副主催者: お金・スタンプ・クーポン・アカウント管理は、直接呼び出してもサーバーが拒否し、何も変わらない", async () => {
  await setup();
  store.set("coupons/c1", { memberId: "m1", sport: "badminton", kind: "discount", yen: 100, status: "active" });
  asSession(T.sub);
  const before = JSON.stringify([...store].filter(([k]) => !k.startsWith("ratelimits/")));
  const bossId = idOf("架空ボス");
  const calls = {
    支払い: () => R.payAction("e1", "r1", form({ key: "k1", amount: "500" })),
    まとめ支払い: () => R.groupPayAction("e1", form({ key: "k2", reg: "r1", amount_r1: "500" })),
    入金取消: () => R.voidAction("e1", "k1", form({ reason: "架空" })),
    個別料金: () => R.feeAction("e1", "r1", form({ fee: "0", reason: "架空" })),
    タグ受付の切替: () => R.checkinToggleAction("e1", false, form()),
    クーポン適用: () => redeem("e1", "r1", form({ couponId: "c1" })),
    スタンプ割引: () => R.stampDiscountAction("e1", "r1", form()),
    ふりた用コード: () => R.issueTabletCodeAction("e1"),
    スタンプ付与: () => SM.adjustAction("m1", form({ dir: "grant", sport: "badminton", count: "3", reason: "other", opId: "a".repeat(20) })),
    スタンプ取消: () => SM.adjustAction("m1", form({ dir: "revoke", sport: "badminton", count: "1", reason: "other", opId: "b".repeat(20) })),
    クーポン発行: () => SM.issueCouponAction("m1", form({ sport: "badminton", kind: "free", reason: "other", opId: "c".repeat(20) })),
    クーポン取消: () => SM.cancelCouponAction("m1", "c1", form({ reason: "other" })),
    特典の設定: () => SM.saveSettingsAction(form()),
    割引額の設定: () => ST.saveTiersAction(form()),
    経費の追加: () => C.addExpenseAction("e1", form({ key: "x1", category: "架空", amount: "100" })),
    経費の取消: () => C.voidExpenseAction("e1", "x1", form({ reason: "架空" })),
    会計確定: () => C.closeAction("e1"),
    確定解除: () => C.reopenAction("e1", form({ reason: "架空" })),
    イベント削除: () => E.deleteEventAction("e1", form({ confirm: "on" })),
    メンバー削除: () => M.deleteMemberAction("m1", form({ confirm: "on" })),
    メンバーのパスワード再設定: () => M.resetMemberPasswordAction("m1", form({ password: PW.next })),
    主催者の追加: () => A.addAdminAction(form({ name: "架空の追加", password: PW.next, password2: PW.next })),
    主催者の無効化: () => A.disableAdminAction(bossId, form({ confirm: "on" })),
    主催者の再設定: () => A.resetAdminAction(bossId, form({ password: PW.next, password2: PW.next })),
    共有パスワードの停止: () => A.legacyLoginAction(true, form({ confirm: "on" })),
    メンバーの追加: () => M.addMemberAction(form({ nickname: "架空の追加", password: PW.next })),
    メンバーの改名: () => M.renameMemberAction("m1", form({ nickname: "架空の改名" })),
    利用の許可: () => A.grantMemberAction(form({ memberId: "m1", confirm: "on" })),
    共有パスワードの変更: () => PWA.changePasswordAction(form({ password: PW.next, confirm: PW.next })),
    利用の停止: () => A.revokeMemberAction("mSub", form({ confirm: "on" })),
    自分の管理者パスワード: () => A.changePasswordAction(form({ current: PW.sub, password: PW.next, password2: PW.next })),
  };
  for (const [name, fn] of Object.entries(calls)) assert.equal(await run(fn), "/admin?denied=1", name);
  const res = await csv.GET(new Request("http://app.test/"), { params: Promise.resolve({ id: "e1" }) });
  assert.equal(res.status, 403);
  const pay = await receptionApi.POST(new Request("http://app.test/api/reception", { method: "POST", headers: { origin: "http://app.test", host: "app.test", "x-requested-with": "playce" }, body: JSON.stringify({ eventId: "e1", regId: "r1", opId: "d".repeat(20), type: "pay", amountYen: 500 }) }));
  assert.equal(pay.status, 403);
  assert.equal(JSON.stringify([...store].filter(([k]) => !k.startsWith("ratelimits/"))), before);
  // 画面の操作を経由せず、処理を直接呼んでも拒否する。
  const staff = await getAdmin();
  for (const r of [await accounts.createAccount("架空X", PW.next, staff), await accounts.disableAccount(bossId, staff), await accounts.resetAccount(bossId, PW.next, staff), await accounts.setLegacyDisabled(true, staff), await accounts.grantMember("m1", staff), await accounts.revokeMember("mSub", staff)]) assert.equal(r.ok, false);
});

test("副主催者: イベントの作成・編集、返信、受付、当日参加の承認ができ、履歴に役割が残る。金額は扱えず、スタンプは付かない", async () => {
  await setup();
  asSession(T.sub);
  assert.match(await run(() => E.createEventAction(eventForm())), /^\/admin\/events\/auto\d+\?done=1$/);
  const [newKey, created] = [...store].find(([k, v]) => /^events\/auto\d+$/.test(k) && v.title === "架空の会");
  assert.deepEqual([created.feeYen, created.stampMultiplier, created.status], [0, 1, "draft"], "金額は未設定の下書き");
  const newId = newKey.split("/")[1];
  assert.match(await run(() => E.updateEventAction(newId, eventForm())), /公開の準備ができていません/);
  assert.equal(store.get(newKey).status, "draft");
  assert.match(await run(() => E.updateEventAction("e1", eventForm({ title: "架空の改名" }))), /done=1/);
  assert.deepEqual([store.get("events/e1").title, store.get("events/e1").feeYen, store.get("events/e1").stampMultiplier], ["架空の改名", 500, 1]);
  assert.match(await run(() => MSG.replyAsOrganizerAction("a".repeat(64), form({ body: "架空の返信本文" }))), /sent=1/);
  // 支払い済みの人を受付しても、副主催者の操作ではスタンプを確定しない。
  store.set("events/e1/registrations/r1", reg({ memberId: "m1", paidYen: 500 }));
  assert.match(await run(() => R.checkInAction("e1", "r1", true, form())), /ok=1/);
  assert.equal(store.has("events/e1/stampTaps/m1"), false);
  store.set("members/m2", { nickname: "架空の当日太郎" });
  store.set("events/e1/walkinRequests/m2", { memberId: "m2", at: 1, reason: "full", status: "pending" });
  assert.match(await run(() => R.decideWalkinAction("e1", "m2", true, form())), /ok=1/);
  logged("架空サブ", "staff", /を作成\(下書き\)/);
  logged("架空サブ", "staff", /「架空の改名」を編集/);
  logged("架空サブ", "staff", /架空太郎さんからのメッセージに返信/);
  logged("架空サブ", "staff", /架空太郎さんを受付/);
  logged("架空サブ", "staff", /当日参加\(架空の当日太郎さん\)を承認/);
  assert.ok(!JSON.stringify(logs()).includes("架空の返信本文"), "本文は残さない");
});

test("主催者の受付精算・支払いとスタンプ付与は役割つきで記録し、再送は1件。タグ受付は「システム」", async () => {
  await setup();
  asSession(T.boss);
  await run(() => R.checkInAction("e1", "r1", true, form()));
  for (let i = 0; i < 2; i++) assert.match(await run(() => R.payAction("e1", "r1", form({ key: "k1", amount: "500" }))), /ok=1/);
  assert.equal(store.has("events/e1/stampTaps/m1"), true);
  logged("架空ボス", "owner", /架空太郎さんから500円を受け取り/);
  logged("架空ボス", "owner", /スタンプ1個を付与\(受付精算/);
  assert.equal(logs().filter((l) => /500円を受け取り/.test(l.text)).length, 1);
  const { settleVisitStamp } = await import("@/lib/repo/stamps");
  store.set("members/m3", { nickname: "架空のタグ太郎" });
  store.set("events/e1/registrations/r3", reg({ memberId: "m3", nickname: "架空のタグ太郎", checkedIn: true, tagCheckedAt: 1 }));
  assert.equal(await settleVisitStamp("e1", "r3"), "awarded");
  logged("システム", null, /架空のタグ太郎さんにスタンプ1個を付与\(タグ受付/);
});

test("入室: 許可されたメンバー本人だけ。未ログイン・未許可・他人のログインでは入れず、入口も出ない", async () => {
  await setup();
  const { visibleMenu } = await import("@/lib/menu");
  const other = (await createMemberSession("m1")).token; // 許可していないメンバー
  const r = await enter(other);
  assert.deepEqual([r.to, r.session.admin], ["/", undefined]);
  assert.equal((await enter(undefined)).to, "/login?next=/");
  assert.equal((await enter("A".repeat(43))).to, "/login?next=/");
  assert.equal(await sessions.grantedAdmin("m1"), null);
  assert.ok(!visibleMenu(false, "架空太郎", false).some((i) => i.label === "管理者画面"), "未許可には入口がない");
  assert.ok(visibleMenu(false, "架空サブ", true).some((i) => i.id === "enter" && i.label === "管理者画面"));
  // 管理者セッションの Cookie だけ、または別のメンバーのログインと組み合わせても使えない。
  asSession({ admin: T.sub.admin });
  assert.equal(await getAdmin(), null);
  asSession({ admin: T.sub.admin, member: other });
  assert.equal(await getAdmin(), null);
  asSession(T.sub);
  assert.deepEqual(await getAdmin(), { id: "mSub", name: "架空サブ", role: "staff", member: true });
  // ニックネームを変えても、記録の名前は許可した時点のまま。
  store.set("members/mSub", { ...store.get("members/mSub"), nickname: "システム" });
  assert.equal((await getAdmin()).name, "架空サブ");
  // アプリからログアウトすると、管理者画面も使えない。
  await deleteMemberSession(T.member);
  assert.equal(await getAdmin(), null);
});

test("許可できないニックネーム: 記録上の名前や、ほかの管理者と区別できないもの", async () => {
  await setup();
  asSession(T.boss);
  for (const [id, nickname] of [["x1", "システム"], ["x2", "架空ボス"], ["x3", "架空 サブ"]]) {
    store.set(`members/${id}`, { nickname });
    assert.match(await run(() => A.grantMemberAction(form({ memberId: id, confirm: "on" }))), /err=このニックネームは/);
    assert.equal(store.has(`adminMembers/${id}`), false);
  }
});

test("利用を停止すると、入っている最中でもすぐ使えず、通知も届かず、入り直せない。付与し直すと入れる", async () => {
  await setup();
  asSession(T.sub);
  await adminPush.saveAdminSubscription(T.sub.admin, `sub_${"x".repeat(40)}`);
  await adminPush.notifyAdminsOfMessage("th1");
  assert.equal(globalThis.__pushed.length, 1, "許可されたメンバーにも新着は届く");
  asSession(T.boss);
  assert.match(await run(() => A.revokeMemberAction("mSub", form({ confirm: "on" }))), /ok=/);
  asSession(T.sub);
  assert.equal(await getAdmin(), null);
  assert.equal(await run(() => E.createEventAction(eventForm())), "/admin/login", "既存の管理者セッションで操作できない");
  await adminPush.notifyAdminsOfMessage("th2", Date.now() + 1e7);
  assert.equal(globalThis.__pushed.length, 1);
  assert.equal((await enter(T.member)).to, "/");
  logged("架空ボス", "owner", /「架空サブ」の管理者画面の利用を停止/);
  asSession(T.boss);
  await run(() => A.grantMemberAction(form({ memberId: "mSub", confirm: "on" })));
  assert.equal((await enter(T.member)).to, "/admin");
});

test("管理者アカウントの無効化と再設定。最後の1人と自分自身は無効にできない", async () => {
  await setup();
  asSession(T.boss);
  assert.match(await run(() => A.addAdminAction(form({ name: "架空ボス二", password: PW.sub, password2: PW.sub }))), /ok=/);
  const second = (await login("架空ボス二", PW.sub)).token;
  const id = idOf("架空ボス二"), bossId = idOf("架空ボス");
  assert.match(await run(() => A.disableAdminAction(bossId, form({ confirm: "on" }))), /自分のアカウントは無効にできません/);
  assert.match(await run(() => A.disableAdminAction(id, form({ confirm: "on" }))), /ok=/);
  asSession(second);
  assert.equal(await getAdmin(), null);
  assert.equal((await login("架空ボス二", PW.sub)).status, 401);
  asSession(T.legacy);
  assert.match(await run(() => A.disableAdminAction(bossId, form({ confirm: "on" }))), /全ての操作ができる人が1人だけ/);
  assert.equal(account("架空ボス")[1].active, true);
  assert.match(await run(() => A.resetAdminAction(id, form({ password: PW.next, password2: PW.next }))), /ok=/);
  assert.equal((await login("架空ボス二", PW.next)).status, 200);
  logged("架空ボス", "owner", /「架空ボス二」の権限を停止/);
  logged("共有パスワード", "owner", /「架空ボス二」に権限を付与し直し/);
});

test("共有パスワードの停止は、個人の主催者だけができる。停止後は使えず、再開できる", async () => {
  await setup();
  asSession(T.legacy);
  assert.match(await run(() => A.legacyLoginAction(true, form({ confirm: "on" }))), /個人アカウントでログインし直して/);
  asSession(T.boss);
  assert.match(await run(() => A.legacyLoginAction(true, form({ confirm: "on" }))), /停止しました/);
  assert.equal((await login("", PW.legacy)).status, 401);
  asSession(T.legacy);
  assert.equal(await getAdmin(), null);
  assert.equal((await login("架空ボス", PW.boss)).status, 200);
  asSession(T.boss);
  assert.match(await run(() => A.legacyLoginAction(false, form({ confirm: "on" }))), /再開しました/);
  assert.equal((await login("", PW.legacy)).status, 200);
});

test("自分の管理者パスワードの変更: いまのパスワードが必要。この端末は維持し、ほかの端末はログアウト", async () => {
  await setup();
  const other = (await login("架空ボス", PW.boss)).token;
  asSession(T.boss);
  assert.match(await run(() => A.changePasswordAction(form({ current: PW.sub, password: PW.next, password2: PW.next }))), /いまのパスワードが違います/);
  assert.match(await run(() => A.changePasswordAction(form({ current: PW.boss, password: PW.next, password2: PW.next }))), /ok=/);
  assert.equal((await getAdmin()).name, "架空ボス");
  asSession(other);
  assert.equal(await getAdmin(), null);
  assert.equal((await login("架空ボス", PW.boss)).status, 401);
  assert.equal((await login("架空ボス", PW.next)).status, 200);
});

test("履歴の書き込みに失敗しても、受付や支払いは成功する", async (t) => {
  await setup();
  asSession(T.boss);
  auditBroken = true;
  t.mock.method(console, "error", () => {});
  assert.match(await run(() => R.checkInAction("e1", "r1", true, form())), /ok=1/);
  assert.equal(store.get("events/e1/registrations/r1").checkedIn, true);
});

test("画面・エラー・履歴の文言に、役割名(副主催者など)を出さない", () => {
  const files = readdirSync(new URL("../src", import.meta.url), { recursive: true }).filter((f) => /\.tsx?$/.test(f));
  assert.ok(files.length > 50);
  for (const f of files) {
    const code = readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    assert.ok(!/副主催|副管理|オーナー/.test(code), f);
  }
});

// 共有パスワードは主催者の権限そのもの。変更する画面・操作は、requireOwner() を通すこと(ほかのブランチと統合したときの取りこぼし対策)。
test("共有パスワードを扱う管理画面・操作は、全ての操作ができる人だけ", () => {
  const root = new URL("../src/app/admin", import.meta.url);
  for (const f of readdirSync(root, { recursive: true }).filter((f) => /\.tsx?$/.test(f))) {
    const code = readFileSync(new URL(`../src/app/admin/${f}`, import.meta.url), "utf8");
    if (/@\/lib\/repo\/adminPassword"/.test(code)) assert.match(code, /requireOwner\(\)/, f);
  }
});

test("設定画面(静的): 設定は /settings に一本化し、マイページとメニューに同じ入口を置かない", () => {
  const read = (f) => readFileSync(new URL(`../src/app/${f}`, import.meta.url), "utf8");
  const settings = read("settings/page.tsx"), account = read("account/page.tsx");
  const menu = readFileSync(new URL("../src/lib/menu.ts", import.meta.url), "utf8");
  assert.ok(settings.includes('"/stamp/settings"'));
  for (const id of ["push", "password", "transfer"]) {
    assert.ok(settings.includes(`id="${id}"`), id);
    assert.ok(!account.includes(`id="${id}"`), id);
  }
  assert.ok(!account.includes("logoutAction"), "ログアウトは設定画面だけ");
  assert.ok(!menu.includes('"/stamp/settings"'), "メニューにスタンプカード設定の直行入口を置かない");
  assert.match(settings, /requireMember\("\/settings"\)/);
  assert.match(settings, /action=\{logoutAction\}/);
  assert.ok(!settings.includes("use server"));
});

test("停止・再開の前に作ったセッションは、許可し直し・共有パスワードの再開のあとも使えない(削除に失敗していても)", async () => {
  await setup();
  const adminKey = [...store.keys()].find((k) => k.startsWith("adminSessions/") && store.get(k).memberId === "mSub");
  const old = store.get(adminKey);
  asSession(T.boss);
  await run(() => A.revokeMemberAction("mSub", form({ confirm: "on" })));
  await new Promise((r) => setTimeout(r, 5));
  await run(() => A.grantMemberAction(form({ memberId: "mSub", confirm: "on" })));
  store.set(adminKey, old); // 削除できずに残った状態
  asSession(T.sub);
  assert.equal(await getAdmin(), null);
  assert.equal((await enter(T.member)).to, "/admin");
  const legacyKey = [...store.keys()].find((k) => k.startsWith("adminSessions/") && !store.get(k).accountId && !store.get(k).memberId);
  const legacy = store.get(legacyKey);
  asSession(T.boss);
  await run(() => A.legacyLoginAction(true, form({ confirm: "on" })));
  await run(() => A.legacyLoginAction(false, form({ confirm: "on" })));
  store.set(legacyKey, legacy);
  asSession(T.legacy);
  assert.equal(await getAdmin(), null);
});

test("許可したメンバーのパスワードを再設定すると、管理者画面の利用も停止する", async () => {
  await setup();
  asSession(T.boss);
  assert.match(await run(() => M.resetMemberPasswordAction("mSub", form({ password: PW.next }))), /done=reset_revoked/);
  asSession(T.sub);
  assert.equal(await getAdmin(), null);
  assert.equal(await sessions.grantedAdmin("mSub"), null);
  // 許可し直しても、再設定より前からの端末では入れない。ログインし直せば入れる。
  asSession(T.boss);
  await run(() => A.grantMemberAction(form({ memberId: "mSub", confirm: "on" })));
  assert.match((await enter(T.member)).to, /^\/settings\?err=/);
  asSession(T.sub);
  assert.equal(await getAdmin(), null);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await enter((await createMemberSession("mSub")).token)).to, "/admin");
});

test("ログインのフォームは、JavaScript が動かなくてもパスワードを URL に載せない", () => {
  assert.match(readFileSync(new URL("../src/app/admin/login/LoginForm.tsx", import.meta.url), "utf8"), /<form method="post"/);
});

test("共有パスワードの変更(画面の操作): staff は拒否、停止中は拒否、解除後は変更でき、新しい値でだけログインできる", async () => {
  await setup();
  const change = () => run(() => PWA.changePasswordAction(form({ password: PW.next, confirm: PW.next })));
  asSession(T.sub);
  assert.equal(await change(), "/admin?denied=1");
  asSession(undefined);
  assert.equal(await change(), "/admin/login");
  asSession(T.boss);
  await run(() => A.legacyLoginAction(true, form({ confirm: "on" })));
  assert.equal(await change(), "/admin/password?err=stopped");
  assert.equal(store.has("adminSettings/password"), false);
  await run(() => A.legacyLoginAction(false, form({ confirm: "on" })));
  assert.equal(await change(), "/admin/password?ok=1");
  logged("架空ボス", "owner", /^共有パスワードを変更$/);
  assert.equal((await getAdmin()).name, "架空ボス");
  asSession(T.sub);
  assert.equal((await getAdmin()).name, "架空サブ");
  assert.equal((await login("", PW.legacy)).status, 401);
  const fresh = await login("", PW.next);
  assert.equal(fresh.status, 200);
  logged("共有パスワード", "owner", /^ログイン$/);
  asSession(fresh.token);
  assert.equal((await getAdmin()).name, "共有パスワード");
  assert.equal((await login("架空ボス", PW.boss)).status, 200, "個人アカウントのログインは変わらない");
});

test("共有パスワードの変更画面は requireOwner。ナビと管理ホームのリンクは staff に出さない", () => {
  const read = (f) => readFileSync(new URL(`../src/app/admin/(protected)/${f}`, import.meta.url), "utf8");
  for (const f of ["password/page.tsx", "password/actions.ts"]) assert.ok(read(f).includes("await requireOwner()") && !read(f).includes("requireAdmin"), f);
  assert.match(read("layout.tsx"), /admin\.role === "owner" && <Link href="\/admin\/password"/);
  assert.doesNotMatch(read("page.tsx"), /\/admin\/password/); // 運営画面のメニューは、下部にレイアウトのもの(上の行で検査)を出す
});

test("競合: 確認のあとで停止・パスワード変更・無効化があれば、管理者の追加も停止の解除もできない", async () => {
  await setup();
  asSession(T.legacy);
  const shared = await getAdmin();
  asSession(T.boss);
  const boss = await getAdmin();
  await run(() => A.legacyLoginAction(true, form({ confirm: "on" })));
  assert.equal((await accounts.createAccount("架空の追加", PW.next, shared)).ok, false);
  assert.equal((await accounts.setLegacyDisabled(false, shared)).ok, false);
  assert.equal(store.get("adminSettings/auth").legacyDisabled, true);
  const [key, value] = account("架空ボス");
  store.set(key, { ...value, passwordHash: await hashPassword(PW.next) });
  assert.equal((await accounts.createAccount("架空の追加", PW.sub, boss)).ok, false);
});

test("有料の開催の競技は、staff が保存しても変わらない", async () => {
  await setup();
  asSession(T.sub);
  const id = "paid1";
  store.set(`events/${id}`, { ...EVENT });
  await run(() => E.updateEventAction(id, eventForm({ sport: "volleyball", title: "架空の改題" })));
  assert.equal(store.get(`events/${id}`).title, "架空の改題");
  assert.equal(store.get(`events/${id}`).sport, "badminton");
});

test("競合: 確認のあとでログアウトしたセッションでは、管理者を追加できない", async () => {
  await setup();
  asSession(T.boss);
  const boss = await getAdmin();
  await sessions.deleteSession(T.boss);
  assert.equal((await accounts.createAccount("架空の追加", PW.next, boss)).ok, false);
  assert.equal(account("架空の追加"), undefined);
});
