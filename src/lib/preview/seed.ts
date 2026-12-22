// プレビュー用のダミーデータ(名前・会場・金額はすべて架空)。
type Data = Record<string, unknown>;

export function seedStore(now = Date.now()): Map<string, Data> {
  const s = new Map<string, Data>();
  const day = (offset: number) => new Date(now + offset * 864e5 + 9 * 3600e3).toISOString().slice(0, 10);
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const name = (i: number) => `テスト参加者${letters[i % 26]}`;
  for (let i = 0; i < 12; i++) s.set(`members/pm${i}`, { nickname: name(i), createdAt: now - 1000 + i });

  const event = (id: string, offset: number, sport: string, fee: number) => s.set(`events/${id}`, {
    title: sport === "badminton" ? "バドミントン練習会" : "バレーボール練習会", sport, venue: "テスト体育館", startAt: `${day(offset)}T19:00:00+09:00`, endAt: `${day(offset)}T21:00:00+09:00`,
    feeYen: fee, capacity: 24, belongings: "", notes: "", status: "published", stampMultiplier: 1,
  });
  let n = 0;
  const reg = (eventId: string, id: string, fee: number, d: Data) => s.set(`events/${eventId}/registrations/${id}`, {
    members: [], partySize: 1, status: "confirmed", feeYen: fee, paidYen: 0, checkedIn: false, source: "web", offerExpiresAt: null, createdAt: now - 100_000 + n++, updatedAt: now, ...d,
  });
  const pay = (eventId: string, regId: string, person: string, amountYen: number, method: string | null) => {
    const id = `pay${n++}`;
    s.set(`events/${eventId}/payments/${id}`, { at: now - 5000 + n, by: "プレビュー", amountYen, allocations: [{ regId, amountYen, ...(method ? { person } : {}) }], ...(method ? { method } : {}), voided: false });
    const r = s.get(`events/${eventId}/registrations/${regId}`)!;
    r.paidYen = (r.paidYen as number) + amountYen;
  };
  const expense = (eventId: string, description: string, amountYen: number) => s.set(`events/${eventId}/expenses/ex${n++}`, { at: now - n, by: "プレビュー", category: "その他", description, amountYen, voided: false });

  // 今日: アプリ・Web・同行者・手動追加、支払い状況いろいろ、スタンプ付与済み/未付与
  event("pv-today", 0, "badminton", 500);
  // 開催中にする(いつ確認しても、支払い→受付→スタンプの流れを試せるように)。
  const jstAt = (ms: number) => `${new Date(ms + 9 * 3600e3).toISOString().slice(0, 19)}+09:00`;
  Object.assign(s.get("events/pv-today")!, { startAt: jstAt(now), endAt: jstAt(now + 2 * 3600e3) });
  reg("pv-today", "r1", 500, { nickname: name(0), memberId: "pm0", ops: { rep: { host: true } } });
  reg("pv-today", "r2", 500, { nickname: name(1), memberId: "pm1", checkedIn: true });
  pay("pv-today", "r2", "rep", 500, "cash");
  s.set("events/pv-today/stampTaps/pm1", { memberId: "pm1", eventId: "pv-today", sport: "badminton", regId: "r2", at: now, via: "ops", earned: 1 });
  s.set("stampCards/pm1_badminton", { memberId: "pm1", sport: "badminton", enabled: true, points: 1, lap: 1, model: 2, visits: 1, createdAt: now, updatedAt: now });
  reg("pv-today", "r3", 500, { nickname: name(2), memberId: "pm2" });
  pay("pv-today", "r3", "rep", 500, "paypay");
  reg("pv-today", "r4", 500, { nickname: name(3), memberId: "pm3" });
  reg("pv-today", "r5", 500, { nickname: "テストWeb申込E", source: "guest_web", members: ["テスト同行者F"], partySize: 2 });
  reg("pv-today", "r6", 500, { nickname: "テスト手動追加G", source: "ops", publicHidden: true, ops: { rep: { special: true } } });

  event("pv-past1", -5, "volleyball", 600);
  for (let i = 0; i < 9; i++) { reg("pv-past1", `a${i}`, 600, { nickname: name(i), memberId: `pm${i}` }); if (i < 7) pay("pv-past1", `a${i}`, "rep", 600, i % 2 ? "paypay" : "cash"); }
  expense("pv-past1", "体育館代", 3200); expense("pv-past1", "ボール代", 1800);

  event("pv-past2", -12, "badminton", 500);
  for (let i = 0; i < 6; i++) { reg("pv-past2", `b${i}`, 500, { nickname: name(i), memberId: `pm${i}` }); pay("pv-past2", `b${i}`, "rep", 500, i === 0 ? null : "cash"); }
  expense("pv-past2", "体育館代", 1600);
  expense("pv-today", "体育館代", 2400);

  event("pv-next", 7, "volleyball", 600);
  reg("pv-next", "c1", 600, { nickname: name(4), memberId: "pm4" });
  return s;
}
