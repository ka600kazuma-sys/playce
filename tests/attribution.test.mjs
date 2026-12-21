// Instagram経由の申込・初参加の集計。純粋関数と、実際の申込・受付・公開データの関数/Server Action/API を、
// メモリ上の代用 Firestore・Cookie で動かす(本番にも外部にも接続しない。名前はすべて架空)。
// 確認できないもの: 同時実行、実 Firestore の索引・ルール、画面の見た目。
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync, readdirSync, statSync } from "node:fs";

const mod = (code) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });
const FAKES = {
  "server-only": "",
  "@/lib/firebase/admin": "export const db = () => globalThis.__fakeDb; export const adminAuth = () => null;",
  "@/lib/firebase/messaging": "export const sendToTokens = async (t) => t.map(() => ({ ok: true }));",
  "next/headers": "export const cookies = async () => globalThis.__jar; export const headers = async () => new Headers({ 'x-forwarded-for': globalThis.__ip(), host: 'app.test' });",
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

const store = new Map();
let auto = 0, ip = 0;
globalThis.__ip = () => `198.51.100.${++ip % 250}`;
const snap = (ref) => { const v = store.get(ref.path); return { id: ref.id, ref, exists: v !== undefined, data: () => (v === undefined ? undefined : { ...v }) }; };
const put = (path, d) => store.set(path, { ...d });
const doc = (path) => ({
  path, id: path.split("/").pop(), collection: (c) => col(`${path}/${c}`),
  async get() { return snap(this); }, async create(d) { if (store.has(path)) throw new Error("exists"); put(path, d); },
  async set(d) { put(path, d); }, async update(d) { put(path, { ...store.get(path), ...d }); }, async delete() { store.delete(path); },
});
const col = (path, filters = [], order) => ({
  doc: (id) => doc(`${path}/${id ?? `auto${++auto}`}`),
  async add(d) { const r = doc(`${path}/auto${++auto}`); put(r.path, d); return r; },
  where: (f, op, v) => col(path, [...filters, [f, op, v]], order),
  orderBy: (f, dir) => col(path, filters, [f, dir]),
  limit: () => col(path, filters, order),
  async get() {
    const docs = [...store.keys()].filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/")).map((k) => snap(doc(k)))
      .filter((s) => filters.every(([f, op, v]) => (op === "in" ? v.includes(s.data()[f]) : op === "==" ? s.data()[f] === v : true)));
    if (order) docs.sort((a, b) => (a.data()[order[0]] > b.data()[order[0]] ? 1 : -1) * (order[1] === "desc" ? -1 : 1));
    return { docs, empty: docs.length === 0, size: docs.length };
  },
});
const writer = () => ({
  create: (r, d) => { if (store.has(r.path)) throw new Error("exists"); put(r.path, d); },
  set: (r, d) => put(r.path, d), update: (r, d) => put(r.path, { ...store.get(r.path), ...d }), delete: (r) => store.delete(r.path),
});
globalThis.__fakeDb = {
  collection: (c) => col(c), getAll: async (...refs) => refs.filter((r) => r.path).map(snap),
  batch: () => ({ ...writer(), commit: async () => {} }),
  runTransaction: (fn) => fn({ get: (x) => x.get(), ...writer() }),
};
const jar = new Map();
globalThis.__jar = {
  get: (n) => (jar.has(n) ? { name: n, value: jar.get(n) } : undefined), set: (n, v) => jar.set(n, v),
  getAll: () => [...jar].map(([name, value]) => ({ name, value })), delete: (n) => jar.delete(n),
};
process.env.FORM_SECRET = "test-secret-".repeat(4);
process.env.PUBLIC_ORIGIN = "https://app.test";

const D = await import("@/lib/domain/attribution");
const { createRegistration, changeRegistration, adminCancelRegistration, getMyRegistration, getMemberRegistration } = await import("@/lib/repo/registrations");
const G = await import("@/lib/repo/guest");
const RC = await import("@/lib/repo/reception");
const P = await import("@/lib/repo/participants");
const guestRoute = await import("@/app/api/guest/reserve/route");
const calendarRoute = await import("@/app/api/public/calendar/route");
const { newFormToken } = await import("@/lib/repo/formtoken");
const { createMemberSession, getMemberBySession } = await import("@/lib/repo/members");
const { applyAction } = await import("@/app/events/[id]/actions");
const actions = await import("@/app/admin/(protected)/events/[id]/reception/actions");

const future = new Date(Date.now() + 7 * 864e5).toISOString();
const ev = (o = {}) => ({ title: "練習会", sport: "badminton", venue: "会場", startAt: future, endAt: new Date(Date.parse(future) + 2 * 36e5).toISOString(), feeYen: 500, capacity: 30, belongings: "", notes: "", status: "published", stampMultiplier: 1, ...o });
const seed = (events = { e1: ev() }) => { store.clear(); jar.clear(); for (const [id, e] of Object.entries(events)) put(`events/${id}`, e); };
const regsOf = (e = "e1") => [...store].filter(([k]) => k.startsWith(`events/${e}/registrations/`)).map(([k, v]) => ({ id: k.split("/").pop(), ...v }));
const regByName = (name) => regsOf().find((r) => r.nickname === name);
const sum = async (e = "e1") => D.summarizeAttribution(await RC.listRegs(e));
const apply = (nickname, members = [], heardFrom = null, member) => createRegistration("e1", { nickname, members, confirmDuplicate: true, heardFrom }, `browser-${nickname}`, member);
const arrive = (name) => RC.setCheckedIn("e1", regByName(name).id, true, "受付", false);
const mark = (name, index, visit) => { const r = regByName(name); return RC.setVisit("e1", r.id, index, r.members, visit, "受付"); };

test("回答は任意: 知らない値・未回答は不明", () => {
  assert.equal(D.parseHeardFrom("instagram"), "instagram");
  for (const v of [undefined, null, "", "Instagram", "tiktok", 1, {}]) assert.equal(D.parseHeardFrom(v), null);
});

test("選択肢は決まった順で、保存値は既存を変えず jimoty / flyer を追加", () => {
  assert.deepEqual([...D.HEARD_FROM], ["instagram", "jimoty", "flyer", "friend", "search", "other"]);
  assert.deepEqual(D.HEARD_FROM.map((v) => D.HEARD_FROM_LABEL[v]), ["Instagram", "ジモティー", "チラシ", "友人", "検索", "その他"]);
  assert.equal(D.parseHeardFrom("jimoty"), "jimoty");
  assert.equal(D.parseHeardFrom("flyer"), "flyer");
});

test("ジモティー・チラシ経由はInstagram集計に混ざらず、不明にもならない", () => {
  const r = (name, heardFrom) => ({ nickname: name, members: [], status: "confirmed", createdAt: 1, heardFrom });
  const x = D.summarizeAttribution([r("A", "jimoty"), r("B", "flyer"), r("C", "instagram"), r("D", null)]);
  assert.deepEqual([x.people, x.applied, x.unknownSource], [4, 1, 1]);
});

test("未回答の申込・受付は通常どおり完了し、不明になる(項目も作らない)", async () => {
  seed();
  assert.equal((await apply("はな")).ok, true);
  assert.equal("heardFrom" in regByName("はな"), false);
  assert.equal(await arrive("はな"), "ok");
  assert.equal(regByName("はな").checkedIn, true);
  const s = await sum();
  assert.deepEqual([s.people, s.unknownSource, s.applied, s.arrivedFirst], [1, 1, 0, 0]);
});

test("未受付は申込だけに入る。受付した初参加は1人。リピーターは初参加に入らない。未入力は別に数える", async () => {
  seed();
  await apply("未着", [], "instagram");
  await apply("初", [], "instagram");
  await apply("常連", [], "instagram");
  await apply("印なし", [], "instagram");
  await apply("友紹介", [], "friend");
  for (const n of ["初", "常連", "印なし", "友紹介"]) await arrive(n);
  await mark("初", 0, "first"); await mark("常連", 0, "returning"); await mark("友紹介", 0, "first");
  await mark("未着", 0, "first"); // 印があっても、来場していなければ数えない
  const s = await sum();
  assert.deepEqual([s.applied, s.arrivedFirst, s.arrivedReturning, s.arrivedUnmarked], [4, 1, 1, 1]);
  await mark("初", 0, null);
  assert.deepEqual([(await sum()).arrivedFirst, (await sum()).arrivedUnmarked], [0, 2], "印は未入力に戻せる");
});

test("同行者: 1人ずつ区別でき、未入力でも受付できる。流入元は申込の回答を引き継ぐ", async () => {
  seed();
  await apply("代表", ["つれA", "つれB", "つれB"], "instagram");
  assert.equal(await arrive("代表"), "ok", "印がなくても受付できる");
  assert.deepEqual([(await sum()).applied, (await sum()).appliedCompanions, (await sum()).arrivedUnmarked], [4, 3, 4]);
  await mark("代表", 0, "returning"); await mark("代表", 1, "first"); await mark("代表", 3, "first"); // 同じ名前の2人目
  const r = (await RC.listRegs("e1"))[0];
  assert.deepEqual([0, 1, 2, 3].map((i) => D.visitOf(r, i)), ["returning", "first", null, "first"]);
  const s = await sum();
  assert.deepEqual([s.arrivedFirst, s.arrivedReturning, s.arrivedUnmarked], [2, 1, 1]);
  // 申込の変更で並びが変わっても、印は別の人に移らない。古い画面からの操作は拒否する
  const id = regByName("代表").id;
  put(`events/e1/registrations/${id}`, { ...store.get(`events/e1/registrations/${id}`), members: ["つれB", "つれA"] });
  const after = (await RC.listRegs("e1"))[0];
  assert.deepEqual([1, 2].map((i) => D.visitOf(after, i)), [null, "first"]);
  assert.equal(await RC.setVisit("e1", id, 1, ["つれA", "つれB", "つれB"], "first", "受付"), "invalid");
  for (const bad of [-1, 9, 1.5]) assert.equal(await RC.setVisit("e1", id, bad, ["つれB", "つれA"], "first", "受付"), "invalid");
});

test("取消・期限切れは、申込にも来場初参加にも入らない", async () => {
  seed();
  const a = await apply("本人取消", ["つれ"], "instagram");
  await apply("主催取消", [], "instagram");
  await apply("期限切れ", [], "instagram");
  await arrive("主催取消"); await mark("主催取消", 0, "first");
  assert.equal(await changeRegistration("e1", a.token, "cancel"), "ok");
  assert.equal(await adminCancelRegistration("e1", regByName("主催取消").id, "主催"), "ok");
  const id = regByName("期限切れ").id;
  put(`events/e1/registrations/${id}`, { ...store.get(`events/e1/registrations/${id}`), status: "expired" });
  const s = await sum();
  assert.deepEqual([s.people, s.applied, s.arrivedFirst], [0, 0, 0]);
});

test("キャンセル待ちは申込人数に入り、来場初参加には入らない", async () => {
  seed({ e1: ev({ capacity: 1 }) });
  await apply("一番", [], null);
  assert.equal((await apply("待ち", [], "instagram")).status, "waitlisted");
  const s = await sum();
  assert.deepEqual([s.applied, s.appliedWaiting, s.arrivedFirst], [1, 1, 0]);
});

test("同じ人は1回だけ数える(会員・ニックネーム・同行者の重複)", () => {
  let t = 0;
  const row = (nickname, o = {}) => ({ nickname, members: [], status: "confirmed", checkedIn: false, createdAt: ++t, ...o });
  const s = (rows) => { const x = D.summarizeAttribution(rows); return [x.people, x.applied, x.arrivedFirst]; };
  // 同じ会員の2件
  assert.deepEqual(s([row("たろう", { memberId: "m1", heardFrom: "instagram" }), row("タロウ改", { memberId: "m1", checkedIn: true, repVisit: "first" })]), [1, 1, 1]);
  // Web予約(Instagram)と、当日のタグ受付(表記ゆれ・未回答)
  assert.deepEqual(s([row("Ｔａｒｏ", { heardFrom: "instagram" }), row("taro", { checkedIn: true, repVisit: "first" })]), [1, 1, 1]);
  // 会員と、同じニックネームの非会員
  assert.deepEqual(s([row("はな", { checkedIn: true, repVisit: "first" }), row("はな", { memberId: "m2", heardFrom: "instagram" })]), [1, 1, 1]);
  // 同行者として書かれた人が、自分でも申し込んだ: 本人の回答が優先
  assert.deepEqual(s([row("A", { heardFrom: "instagram", members: ["B"] }), row("B", { heardFrom: "friend", checkedIn: true, repVisit: "first" })]), [2, 1, 0]);
  // 同じ代表者の二重申込の同行者は1人
  assert.deepEqual(s([row("A", { heardFrom: "instagram", members: ["つれ"] }), row("A", { members: ["つれ"] })]), [2, 2, 0]);
  // 別の代表者の同じ名前の同行者、同じ申込の中の同名は、別の人
  assert.deepEqual(s([row("A", { heardFrom: "instagram", members: ["ゆう"] }), row("C", { heardFrom: "instagram", members: ["ゆう"] })]), [4, 4, 0]);
  assert.deepEqual(s([row("A", { heardFrom: "instagram", members: ["A", "ゆう", "ゆう"] })]), [4, 4, 0]);
  // 同じ申込の同名2人は、同じ名前の代表者がいても1人にまとめない
  assert.deepEqual(s([row("A", { heardFrom: "instagram", members: ["ゆう", "ゆう"] }), row("ゆう")]), [3, 3, 0]);
  // 受付済みの記録どうしで印が食い違えば参加済み(初参加を多く数えない)。未受付の申込の印は使わない
  assert.deepEqual(s([row("D", { heardFrom: "instagram", checkedIn: true, repVisit: "first" }), row("D", { checkedIn: true, repVisit: "returning" })]), [1, 1, 0]);
  assert.deepEqual(s([row("D", { heardFrom: "instagram", checkedIn: true, repVisit: "first" }), row("D", { repVisit: "returning" })]), [1, 1, 1]);
});

test("既存データは不明のまま(過去分を推定しない)", async () => {
  seed();
  put("events/e1/registrations/old1", { nickname: "むかし", members: ["つれ"], partySize: 2, status: "confirmed", feeYen: 500, checkedIn: true, createdAt: 1, source: "web" });
  const r = (await RC.listRegs("e1"))[0];
  assert.deepEqual([r.heardFrom, r.repVisit, D.visitOf(r, 1)], [null, null, null]);
  const s = await sum();
  assert.deepEqual([s.people, s.unknownSource, s.applied, s.arrivedFirst], [2, 2, 0, 0]);
});

test("会員の申込(Server Action): 任意の回答を保存し、未回答・不正な値でも申し込める", async () => {
  seed();
  for (const [id, nickname] of [["m1", "いち"], ["m2", "に"], ["m3", "さん"]]) put(`members/${id}`, { nickname });
  for (const [id, value, expected] of [["m1", "instagram", "instagram"], ["m2", "", undefined], ["m3", "<script>", undefined]]) {
    jar.clear(); jar.set("playce_member", (await createMemberSession(id)).token);
    const fd = new FormData();
    fd.set("_t", newFormToken(Date.now() - 5000)); fd.set("heardFrom", value);
    await assert.rejects(applyAction("e1", fd), (e) => { assert.equal(decodeURIComponent(e.to), "/events/e1/mine?new=1"); return true; });
    assert.equal(regsOf().find((r) => r.memberId === id).heardFrom, expected);
  }
});

test("ゲスト予約(API): 回答を保存し、項目がなくても予約できる。参加者向けの応答に流入元を含めない", async () => {
  seed();
  const post = async (body) => (await guestRoute.POST(new Request("https://app.test/api/guest/reserve", { method: "POST", headers: { origin: "https://app.test", "x-requested-with": "guest" }, body: JSON.stringify({ eventId: "e1", ...body }) }))).json();
  const a = await post({ nickname: "インスタ", key: "k".repeat(24), heardFrom: "instagram" });
  const b = await post({ nickname: "無回答", key: "m".repeat(24) });
  assert.equal(a.ok, true); assert.equal(b.ok, true);
  assert.equal(regByName("インスタ").heardFrom, "instagram");
  assert.equal("heardFrom" in regByName("無回答"), false);
  const again = await post({ nickname: "インスタ", key: "k".repeat(24), heardFrom: "friend" }); // 再送は1件のまま・回答は変えない
  assert.deepEqual([again.replay, regsOf().length, regByName("インスタ").heardFrom], [true, 2, "instagram"]);
  assert.match(a.path, /^\/g\/e1\/m\/[A-Za-z0-9_-]+$/, "予約確認のURLの形は変わらない");
  const mine = await G.getGuestReservation("e1", a.path.split("/").pop());
  assert.doesNotMatch(JSON.stringify([a, mine]), /heardFrom|instagram|Visit/i);
});

test("公開データ・参加者本人の画面向けのデータに、流入元・初参加・集計が出ない", async () => {
  seed();
  put("members/m1", { nickname: "会員" });
  const a = await apply("会員", ["つれ"], "instagram", { id: "m1" });
  await arrive("会員"); await mark("会員", 0, "first"); await mark("会員", 1, "first");
  const cal = await (await calendarRoute.GET(new Request("https://app.test/api/public/calendar"))).json();
  const out = JSON.stringify([await P.listPublicParticipants(["e1"]), await P.listParticipantsWithRoster(["e1"]), await getMyRegistration("e1", a.token), await getMemberRegistration("e1", "m1"), cal]);
  assert.match(out, /会員/);
  assert.doesNotMatch(out, /heardFrom|instagram|repVisit|companionVisits|arrivedFirst/i);
  // 画面のコード: 集計・印を扱うのは管理画面だけ
  const files = (d) => readdirSync(d).flatMap((n) => (statSync(`${d}/${n}`).isDirectory() ? files(`${d}/${n}`) : [`${d}/${n}`]));
  const users = files("src/app").filter((f) => /summarizeAttribution|visitOf|HEARD_FROM_LABEL|\.repVisit/.test(readFileSync(f, "utf8")));
  assert.deepEqual(users, ["src/app/admin/(protected)/events/[id]/reception/page.tsx"]);
});

test("印の操作は主催者側だけ(未ログイン・参加者のログインでは変えられない)", async () => {
  seed();
  put("members/m1", { nickname: "参加者" });
  await apply("参加者", [], "instagram", { id: "m1" });
  const id = regByName("参加者").id;
  const fd = new FormData(); fd.set("visit", "first");
  for (const cookie of [null, (await createMemberSession("m1")).token]) {
    jar.clear(); if (cookie) jar.set("playce_member", cookie);
    if (cookie) assert.ok(await getMemberBySession(cookie), "参加者としては本当にログインできている");
    await assert.rejects(actions.visitAction("e1", id, 0, [], fd), (e) => e.to === "/admin/login");
    assert.equal("repVisit" in regByName("参加者"), false);
  }
  assert.match(readFileSync("src/app/admin/(protected)/events/[id]/reception/page.tsx", "utf8"), /await requireAdmin\(\)/);
});

test("次回の開催: 競技別に、これから始まる公開中の回だけを開始の早い順で", () => {
  const now = Date.parse("2026-12-16T00:00:00+09:00");
  const e = (id, day, o = {}) => ({ id, sport: "badminton", status: "published", startAt: `2026-12-${day}T13:00:00+09:00`, ...o });
  const list = [e("late", "27"), e("past", "10"), e("soon", "20"), e("draft", "18", { status: "draft" }), e("cancel", "19", { status: "cancelled" }), e("vb", "17", { sport: "volleyball" }), e("third", "30"), e("fourth", "31")];
  assert.deepEqual(D.nextEvents(list, "badminton", now).map((x) => x.id), ["soon", "late", "third"]);
  assert.deepEqual(D.nextEvents(list, "volleyball", now).map((x) => x.id), ["vb"]);
});

test("一緒に受付した中の欠席者は、来場にも初参加にも数えない(申込人数には残る)", async () => {
  seed();
  await apply("代表", ["来た", "欠席"], "instagram");
  await arrive("代表");
  await mark("代表", 0, "returning"); await mark("代表", 1, "first"); await mark("代表", 2, "absent");
  const s = await sum();
  assert.deepEqual([s.applied, s.arrivedFirst, s.arrivedReturning, s.arrivedUnmarked], [3, 1, 1, 0]);
});

test("会員が後で改名しても、過去の回の集計は変わらない", async () => {
  seed();
  put("members/m1", { nickname: "たろう" });
  await apply("代表", ["たろう"], "instagram");
  await apply("たろう", [], null, { id: "m1" });
  await arrive("たろう"); await mark("たろう", 0, "first");
  const before = await sum();
  put("members/m1", { nickname: "改名後" });
  assert.deepEqual(await sum(), before);
  assert.equal(before.people, 2);
});

test("同行者を消して同じ名前を足し直しても、前の印は付かない。残った人の印は残る", async () => {
  seed();
  const a = await apply("代表", ["ゆう", "けい"], "instagram");
  await mark("代表", 1, "first"); await mark("代表", 2, "returning");
  assert.equal(await changeRegistration("e1", a.token, "edit", { nickname: "代表", members: ["けい"] }), "ok");
  assert.equal(await changeRegistration("e1", a.token, "edit", { nickname: "代表", members: ["けい", "ゆう"] }), "ok");
  const r = (await RC.listRegs("e1"))[0];
  assert.deepEqual([D.visitOf(r, 1), D.visitOf(r, 2)], ["returning", null]);
});

test("改名後に申込の同行者を変更しても、申込時の名前で照合する。同名の人数が変わった古い画面からの印は拒否する", async () => {
  seed();
  put("members/m1", { nickname: "たろう" });
  await apply("代表", ["たろう", "ゆう", "ゆう"], "instagram");
  await apply("たろう", [], null, { id: "m1" });
  const before = await sum();
  put("members/m1", { nickname: "改名後" });
  assert.equal(await changeRegistration("e1", "x".repeat(43), "keep"), "not_found");
  const mine = regsOf().find((r) => r.memberId === "m1");
  const { changeRegistrationById } = await import("@/lib/repo/registrations");
  assert.equal(await changeRegistrationById("e1", mine.id, "edit", { nickname: "改名後", members: [] }, "m1"), "ok");
  assert.deepEqual(await sum(), before);
  const rep = regByName("代表");
  put(`events/e1/registrations/${rep.id}`, { ...store.get(`events/e1/registrations/${rep.id}`), members: ["ゆう"] });
  assert.equal(await RC.setVisit("e1", rep.id, 1, ["ゆう", "ゆう"], "first", "受付"), "invalid");
});
