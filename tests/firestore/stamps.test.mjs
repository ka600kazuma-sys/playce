// スタンプカード: ポイントの付与・二重付与の防止・OFF・本人以外の分離・廃止した会場タグ/停止中の付け忘れQR・メンバー削除での消去。
// 実Firestore+実Next.jsで確認する(npm run test:firestore)。テスト用のデータは zz_test_ で始め、終わりに削除する。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

if (process.env.RUN_FIRESTORE_TESTS !== "1" || process.env.FIRESTORE_EMULATOR_HOST) {
  test("スタンプカード", { skip: "npm run test:firestore で実行" }, () => {});
} else {
  const { db } = await import("@/lib/firebase/admin");
  const Mem = await import("@/lib/repo/members");
  const R = await import("@/lib/repo/registrations");
  const S = await import("@/lib/repo/stamps");
  const { hashSecret } = await import("@/lib/domain/registration");

  const rnd = () => randomBytes(4).toString("hex");
  const nick = (t = "") => `zz_test_${t}${rnd()}`.slice(0, 20);
  const PW = "テスト用パスワード-12345";
  const memberIds = [], eventIds = [], sessionHashes = [];
  const PORT = 3241, BASE = `http://127.0.0.1:${PORT}`;
  const startedAt = Date.now();
  const cfgBefore = await db().collection("stampConfig").doc("default").get();
  const proc = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", String(PORT), "-H", "127.0.0.1"], { stdio: "ignore", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });
  after(async () => {
    proc.kill("SIGTERM");
    for (const id of memberIds) {
      const m = await db().collection("members").doc(id).get();
      if (m.exists) { await db().collection("nicknames").doc(m.data().nicknameKey).delete(); await m.ref.delete(); }
      for (const sp of ["badminton", "volleyball"]) await db().collection("stampCards").doc(`${id}_${sp}`).delete().catch(() => {});
      const cs = await db().collection("coupons").where("memberId", "==", id).get(); for (const c of cs.docs) await c.ref.delete();
    }
    for (const h of sessionHashes) await db().collection("memberSessions").doc(h).delete().catch(() => {});
    for (const id of eventIds) { await db().recursiveDelete(db().collection("events").doc(id)); }
    // 設定の復元(テストで書き換えた場合)
    const cfg = db().collection("stampConfig").doc("default");
    if (cfgBefore.exists) await cfg.set(cfgBefore.data()); else await cfg.delete().catch(() => {});
    const hist = await cfg.collection("history").where("at", ">=", startedAt).get(); for (const d of hist.docs) await d.ref.delete();
    const dl = await db().collection("memberDeletions").get(); for (const d of dl.docs) if (String(d.data().nickname).startsWith("zz_test_")) await d.ref.delete();
  });

  const mkMember = async (t) => { const n = nick(t); const r = await Mem.createMember(n, PW, "self"); assert.ok(r.ok, JSON.stringify(r)); memberIds.push(r.id); return { id: r.id, nickname: n }; };
  const sessionFor = async (m) => { const h = await Mem.getMemberPasswordHash(m.id); const { token } = await Mem.createMemberSession(m.id, h); sessionHashes.push(hashSecret(token)); return token; };
  const iso = (d) => d.toISOString().replace("Z", "+00:00");
  // 申込は、開始前でないとできない。そこで、最初は(これから開催)で作り、申込のあとで、ほしい時刻(offsetHours: 開始が現在から何時間後か)に直す。
  const want = {};
  const setTimes = (id, h) => { const start = new Date(Date.now() + h * 3600e3), end = new Date(start.getTime() + 2 * 3600e3); return db().collection("events").doc(id).update({ startAt: iso(start), endAt: iso(end) }); };
  const mkEvent = async ({ sport = "badminton", offsetHours = -1, status = "published", fee = 500 } = {}) => {
    const id = `zz_test_${rnd()}`; want[id] = offsetHours;
    const h = offsetHours > 0 ? offsetHours : 2, start = new Date(Date.now() + h * 3600e3), end = new Date(start.getTime() + 2 * 3600e3);
    await db().collection("events").doc(id).set({ title: "【自動テスト】スタンプ", sport, venue: "テスト会場", startAt: iso(start), endAt: iso(end), feeYen: fee, capacity: 20, belongings: "", notes: "", status });
    eventIds.push(id); return id;
  };
  const apply = async (eid, m, members = []) => {
    const r = await R.createRegistration(eid, { nickname: m.nickname, members, confirmDuplicate: true }, `b-${rnd()}${rnd()}`, { id: m.id });
    assert.ok(r.ok, JSON.stringify(r));
    return r;
  };
  // 申込がすんだら、ほしい時刻に直す(複数人が申し込んだあとに、1回だけ)。
  const settled = new Set();
  const settle = async (e) => { if (!settled.has(e)) { settled.add(e); await setTimes(e, want[e]); } };
  // 付与は受付精算で行う: 受付済み+支払い済みにしてから確定する。戻り値は SettleResult。
  const tp = async (m, e) => {
    await settle(e); const r = await regOf(e, m);
    await db().collection("events").doc(e).collection("registrations").doc(r.id).update({ checkedIn: true, paidYen: r.feeYen * r.partySize });
    return S.settleVisitStamp(e, r.id);
  };
  const regOf = async (eid, m) => { const s = await db().collection("events").doc(eid).collection("registrations").where("memberId", "==", m.id).get(); return { id: s.docs[0].id, ...s.docs[0].data() }; };
  const pts = async (m, sport = "badminton") => (await S.getCards(m.id))[sport].points;
  const T = { timeout: 120_000 };

  const { QR_STAMP_ENABLED } = await import("@/lib/domain/stamps");

  test("付け忘れ用QRは停止中: 正しい署名でも付かず、OFFのカードもONにならない", { ...T, skip: QR_STAMP_ENABLED }, async () => {
    const { qrToken } = await import("@/lib/domain/stamps");
    const { formSecret } = await import("@/lib/repo/formtoken");
    const m = await mkMember("QS"), e = await mkEvent(); await apply(e, m); await settle(e); await S.setEnabled(m.id, "badminton", false);
    assert.deepEqual(await S.tapQr(m.id, e, 2, qrToken(formSecret(), e, 2)), { result: "retired" });
    assert.equal(await pts(m), 0);
    assert.equal((await S.getCards(m.id)).badminton.enabled, false);
    assert.equal((await db().collection("events").doc(e).collection("stampTaps").doc(m.id).get()).exists, false);
    assert.equal(S.adminQrTokens(e), null, "管理画面にQRを出さない");
  });

  test("付け忘れ用QR: 1個・2個が付く(申込なし・OFFでも付き、ONになる)。1イベント1回(受付で付いた人・同時読み取りも二重にならない)。署名違い・範囲外は付かない", { ...T, skip: !QR_STAMP_ENABLED }, async () => {
    const { qrToken } = await import("@/lib/domain/stamps");
    const { formSecret } = await import("@/lib/repo/formtoken");
    const q = (e, n) => qrToken(formSecret(), e, n);
    const a = await mkMember("QA"), e1 = await mkEvent({ offsetHours: -48 }); await apply(e1, a); await settle(e1);
    assert.equal((await S.tapQr(a.id, e1, 2, q(e1, 1))).result, "bad", "1個用の署名を2個として使えない");
    assert.equal((await S.tapQr(a.id, e1, 1, "x".repeat(32))).result, "bad");
    assert.equal((await S.tapQr(a.id, e1, 3, q(e1, 1))).result, "invalid");
    assert.equal(await pts(a), 0);
    const r = await S.tapQr(a.id, e1, 2, q(e1, 2));
    assert.deepEqual(r, { result: "ok", sport: "badminton", points: 2, count: 2 });
    assert.equal((await S.tapQr(a.id, e1, 2, q(e1, 2))).result, "already");
    assert.equal((await S.tapQr(a.id, e1, 1, q(e1, 1))).result, "already", "同じイベントは、1個用でも付かない");
    assert.equal(await tp(a, e1), "already", "受付精算でも、もう付かない");
    assert.equal(await pts(a), 2);
    const t = (await db().collection("events").doc(e1).collection("stampTaps").doc(a.id).get()).data();
    assert.ok(t.via === "qr" && t.count === 2 && t.totalBefore === 0 && t.pointsAfter === 2);
    // 受付で付いた人には、QRは付かない
    const b = await mkMember("QB"), e2 = await mkEvent(); await apply(e2, b); await settle(e2); await S.setEnabled(b.id, "badminton", true);
    assert.equal(await tp(b, e2), "awarded");
    assert.equal((await S.tapQr(b.id, e2, 2, q(e2, 2))).result, "already");
    assert.equal(await pts(b), 1);
    // 同時に何回読んでも1回だけ
    const c = await mkMember("QC"), e3 = await mkEvent(); await apply(e3, c); await settle(e3); await S.setEnabled(c.id, "badminton", true);
    const rs = await Promise.all([1, 2, 3, 4].map(() => S.tapQr(c.id, e3, 2, q(e3, 2))));
    assert.equal(rs.filter((x) => x.result === "ok").length, 1);
    assert.equal(await pts(c), 2);
    // 申込なし・別イベント・範囲外(終了から90日より後)・開始前
    const d = await mkMember("QD");
    assert.deepEqual(await S.tapQr(d.id, e1, 1, q(e1, 1)), { result: "ok", sport: "badminton", points: 1, count: 1 }, "申込がなくても付く");
    assert.equal((await S.getCards(d.id)).badminton.enabled, true);
    d.points = 1;
    const old = await mkEvent({ offsetHours: -24 * 100 }), fut = await mkEvent({ offsetHours: 24 });
    await apply(old, d); await apply(fut, d); await settle(old); await settle(fut);
    assert.equal((await S.tapQr(d.id, old, 1, q(old, 1))).result, "late");
    assert.equal((await S.tapQr(d.id, fut, 1, q(fut, 1))).result, "early");
    assert.equal((await S.tapQr(d.id, "zz_test_not_exist", 1, q("zz_test_not_exist", 1))).result, "invalid");
    assert.equal(await pts(d), 1, "付いたのは、申込なしの1件だけ");
    // アプリを使っていない(カードがまだない)人も、QRで作られて付く
    const nw = await mkMember("QN");
    assert.equal((await S.getCards(nw.id)).badminton.points, 0);
    assert.equal((await S.tapQr(nw.id, e3, 2, q(e3, 2))).points, 2);
    assert.equal((await S.getCards(nw.id)).badminton.enabled, true);
    // いったんOFFにした人(ポイントは残る)も、QRで加算されてONに戻る
    const off = await mkMember("QO"); await S.setEnabled(off.id, "badminton", true);
    const eo1 = await mkEvent(); await apply(eo1, off); assert.equal(await tp(off, eo1), "awarded");
    await S.setEnabled(off.id, "badminton", false);
    const eo2 = await mkEvent({ offsetHours: -48 }); await settle(eo2);
    assert.equal((await S.tapQr(off.id, eo2, 1, q(eo2, 1))).points, 2);
    assert.equal((await S.getCards(off.id)).badminton.enabled, true);
    // 5の次は1に戻る(4ポイント+2個 → 1)
    const w = await mkMember("QW"); await S.setEnabled(w.id, "badminton", true);
    for (let i = 0; i < 4; i++) { const e = await mkEvent(); await apply(e, w); assert.equal(await tp(w, e), "awarded"); }
    assert.equal(await pts(w), 4);
    const ew = await mkEvent({ offsetHours: -48 }); await apply(ew, w); await settle(ew);
    assert.equal((await S.tapQr(w.id, ew, 2, q(ew, 2))).points, 1);
  });

  test("OFFでは貯まらない。ONにすると貯まり、同じイベントでは2回目は付かない", T, async () => {
    const m = await mkMember("A"), e = await mkEvent(); await apply(e, m);
    assert.equal((await S.getCards(m.id)).badminton.enabled, true, "初期はON");
    await S.setEnabled(m.id, "badminton", false);
    assert.equal(await tp(m, e), "off", "明示的にOFF");
    assert.equal(await pts(m), 0);
    assert.equal((await db().collection("events").doc(e).collection("stampTaps").doc(m.id).get()).exists, false, "OFFでは記録も残らない");
    await S.setEnabled(m.id, "badminton", true);
    assert.equal(await tp(m, e), "awarded");
    assert.equal(await tp(m, e), "already");
    assert.equal(await pts(m), 1);
    await S.setEnabled(m.id, "badminton", false);
    assert.equal(await pts(m), 1, "OFFにしても、これまでのポイントは残る");
  });

  test("同時に何回確定しても、付くのは1回だけ(二重付与なし)", T, async () => {
    const m = await mkMember("B"), e = await mkEvent(); await apply(e, m);
    await settle(e); const reg = await regOf(e, m); // 準備を1回だけ済ませて、確定だけを同時に実行する
    await db().collection("events").doc(e).collection("registrations").doc(reg.id).update({ checkedIn: true, paidYen: reg.feeYen });
    const rs = await Promise.all(Array.from({ length: 6 }, () => S.settleVisitStamp(e, reg.id)));
    assert.equal(rs.filter((r) => r === "awarded").length, 1, JSON.stringify(rs));
    assert.equal(rs.filter((r) => r === "already").length, 5);
    assert.equal(await pts(m), 1);
  });

  test("キャンセル済み・待ちの申込、対象外の競技には付かない", T, async () => {
    const m = await mkMember("C"), e = await mkEvent(); await apply(e, m); const reg = await regOf(e, m);
    for (const status of ["cancelled", "waitlisted"]) {
      await db().collection("events").doc(e).collection("registrations").doc(reg.id).update({ status });
      assert.equal(await tp(m, e), "skip", status);
    }
    const other = await mkEvent({ sport: "other" }); await apply(other, m);
    assert.equal(await tp(m, other), "skip");
    assert.equal(await pts(m), 0);
  });

  test("5ポイントの次は0に戻って、1ポイント目から貯め直す(競技ごとに別々)", T, async () => {
    const m = await mkMember("E");
    const got = [];
    for (let i = 0; i < 6; i++) { const e = await mkEvent(); await apply(e, m); await tp(m, e); got.push(await pts(m)); }
    // 5ポイントに届くと次の周へ(周内は0)。
    assert.deepEqual(got, [1, 2, 3, 4, 0, 1]);
    const v = await mkEvent({ sport: "volleyball" }); await apply(v, m); await tp(m, v);
    assert.equal(await pts(m, "volleyball"), 1, "バレーボールは別の台紙");
    assert.equal(await pts(m, "badminton"), 1);
  });

  test("本人以外の分離: 他人のポイントは変わらず、チケットにも他人の情報は出ない", T, async () => {
    const a = await mkMember("F1"), b = await mkMember("F2"), e = await mkEvent();
    await apply(e, a); await apply(e, b); await S.setEnabled(a.id, "badminton", true); await S.setEnabled(b.id, "badminton", true);
    await tp(a, e);
    assert.equal(await pts(a), 1); assert.equal(await pts(b), 0, "Bのポイントは変わらない");
    const tb = (await S.getTickets(b.id)).find((t) => t.sport === "badminton");
    assert.equal(tb.tapped, false); assert.equal(tb.points, 0);
    const ta = (await S.getTickets(a.id)).find((t) => t.sport === "badminton");
    assert.equal(ta.tapped, true);
    assert.ok(!JSON.stringify(tb).includes(a.id) && !JSON.stringify(tb).includes(a.nickname), "Bのチケットに、Aの情報がない");
  });

  test("チケットの内容: 申込のある開催(会場・参加費)が出る。申込がなければ参加予定なし", T, async () => {
    const m = await mkMember("G"), e = await mkEvent({ offsetHours: 2, fee: 700 });
    assert.equal((await S.getTickets(m.id)).find((t) => t.sport === "badminton").event, null, "申込前は参加予定なし");
    await apply(e, m, ["ともだち"]);
    const t = (await S.getTickets(m.id)).find((x) => x.sport === "badminton");
    assert.deepEqual([t.event?.id, t.event?.venue, t.feeYen, t.partySize], [e, "テスト会場", 700, 2]);
    assert.equal((await S.getTickets(m.id)).find((x) => x.sport === "volleyball").event, null, "別の競技には出ない");
  });

  test("割引額の設定: 不正な値は拒否(保存しない)。正しい値は保存され履歴が残る(本番の設定は変えないよう、いまと同じ値で確認)", T, async () => {
    assert.equal(await S.setTiers({ badminton: { 3: -1, 5: 200 }, volleyball: { 3: 100, 5: 200 } }, "test"), "invalid");
    assert.equal(await S.setTiers({ badminton: { 3: 100 } }, "test"), "invalid");
    assert.equal(await S.setTiers("x", "test"), "invalid");
    const before = await S.getTiers();
    assert.equal(await S.setTiers(before, "test"), "ok");
    assert.deepEqual(await S.getTiers(), before);
    const hist = await db().collection("stampConfig").doc("default").collection("history").where("at", ">=", startedAt).get();
    assert.ok(hist.size >= 1, "履歴が残る");
  });

  test("メンバーを削除すると、スタンプカードと参加スタンプの記録も消える", T, async () => {
    const m = await mkMember("I"), e = await mkEvent(); await apply(e, m); await S.setEnabled(m.id, "badminton", true); await tp(m, e);
    const tapRef = db().collection("events").doc(e).collection("stampTaps").doc(m.id), cardRef = db().collection("stampCards").doc(`${m.id}_badminton`);
    assert.equal((await tapRef.get()).exists && (await cardRef.get()).exists, true);
    assert.equal(await Mem.deleteMemberRecord(m.id, "test", 0), "ok");
    assert.equal((await tapRef.get()).exists, false); assert.equal((await cardRef.get()).exists, false);
  });

  test("メンバーがいなければ、カードも記録も作らない(削除と同時の設定・精算で残らない)", T, async () => {
    const m = await mkMember("O"), e = await mkEvent(); await apply(e, m); await S.setEnabled(m.id, "badminton", true); await settle(e);
    const reg = await regOf(e, m);
    await db().collection("events").doc(e).collection("registrations").doc(reg.id).update({ checkedIn: true, paidYen: reg.feeYen });
    assert.equal(await Mem.deleteMemberRecord(m.id, "test", 0), "ok");
    assert.equal(await S.setEnabled(m.id, "badminton", true), false, "削除後は、カードを作れない");
    assert.equal(await S.settleVisitStamp(e, reg.id), "skip", "削除後は、付与できない");
    assert.equal((await db().collection("stampCards").doc(`${m.id}_badminton`).get()).exists, false);
    assert.equal((await db().collection("events").doc(e).collection("stampTaps").doc(m.id).get()).exists, false);
  });

  test("HTTP: 廃止した会場タグのURLは何も付けない。受付で付いた分はチケットに出る。画面は本人の分だけ", { timeout: 240_000 }, async () => {
    for (let i = 0; i < 60; i++) { try { const r = await fetch(`${BASE}/`, { redirect: "manual" }); if (r.status === 200) break; } catch {} await sleep(1000); }
    const get = (path, cookie) => fetch(`${BASE}${path}`, { redirect: "manual", headers: cookie ? { cookie } : {} });
    const m = await mkMember("J"), e = await mkEvent(); await apply(e, m); await settle(e);
    const cookie = `playce_member=${await sessionFor(m)}`;
    const paths = [`/stamp/t/badminton/1.${"A".repeat(32)}`, ...(QR_STAMP_ENABLED ? [] : [`/stamp/q/${e}/1/${"A".repeat(32)}`])];
    for (const path of paths) for (const c of [undefined, cookie]) {
      const r = await get(path, c);
      assert.equal(r.status, 307, path);
      assert.match(r.headers.get("location"), /^\/stamp\?tap=retired$/);
      assert.equal(r.headers.get("referrer-policy"), "no-referrer");
    }
    assert.equal(await pts(m), 0);
    assert.equal(await tp(m, e), "awarded");
    const page = await get("/stamp?tap=ok&sport=badminton", cookie);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(html.includes("PLAYCE STAMP TICKET") && html.includes("THANK"), "付いた後のチケット");
    assert.ok(!html.includes(m.id), "画面にメンバーIDを出さない");
    // アドレスを書き換えても、押されたことにはならない
    const other = await mkMember("K"); const oc = `playce_member=${await sessionFor(other)}`;
    const faked = await (await get("/stamp?tap=ok&sport=badminton", oc)).text();
    assert.ok(!faked.includes("THANK"), "押されていない人のチケットにハンコは出ない");
    // ?tap= に変な値(継承プロパティ名・配列)を入れても、エラーにならない
    for (const q of ["__proto__", "constructor", "toString", "x&tap=y"]) { const r = await get(`/stamp?tap=${q}`, cookie); assert.equal(r.status, 200, q); }
    // 未ログインの画面
    const out = await (await get("/stamp")).text();
    assert.ok(out.includes("ログイン") && !out.includes("PLAYCE STAMP TICKET"));
    // 設定画面は未ログインだとログインを促す
    assert.equal((await get("/stamp/settings")).status, 200);
    // 管理画面は未ログインでログインへ
    assert.equal((await get("/admin/stamp")).status, 307);
  });
}

if (process.env.RUN_FIRESTORE_TESTS === "1" && !process.env.FIRESTORE_EMULATOR_HOST) {
  test("直接値引きは廃止(クーポンのみ)", async () => {
    const S2 = await import("@/lib/repo/stamps");
    assert.equal(await S2.applyStampDiscount("x", "y", "t"), "retired");
    assert.deepEqual(await S2.stampDiscounts("x"), {});
  });
}
