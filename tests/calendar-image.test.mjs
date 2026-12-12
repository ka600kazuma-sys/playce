import test from "node:test";
import assert from "node:assert/strict";
import { buildCalendarModel, layoutDay, wrapVenue, textWidth, timeRange, calendarImageFileName, COMPACT_ROW_H, COMPACT_GAP } from "../src/lib/domain/calendarImage.ts";
import { renderCalendarSvg, IMG_W, IMG_H } from "../src/lib/domain/calendarImageSvg.ts";

const ev = (day, o = {}) => ({ sport: "badminton", venue: "大和工業アリーナ", status: "published", startAt: `2026-12-${day}T19:00:00+09:00`, endAt: `2026-12-${day}T21:00:00+09:00`, ...o });
const cells = (m) => m.weeks.flat();

test("グリッド: 2026年12月は5週(29,30日は前月・1,2日は翌月)、2027年5月は6週", () => {
  const m = buildCalendarModel(2026, 12, []);
  assert.equal(m.weeks.length, 5);
  assert.deepEqual(m.weeks[0].slice(0, 3).map((c) => [c.day, c.inMonth]), [[29, false], [30, false], [1, true]]);
  assert.deepEqual(m.weeks[4].slice(4).map((c) => [c.day, c.inMonth, c.key]), [[31, true, "2026-12-31"], [1, false, "2027-01-01"], [2, false, "2027-01-02"]]);
  assert.equal(buildCalendarModel(2027, 5, []).weeks.length, 6);
  assert.equal(buildCalendarModel(2026, 2, []).weeks.length, 4); // 2026年2月は日曜始まり28日
  assert.ok(m.weeks.every((w) => w.length === 7 && w.every((c, i) => c.col === i)));
});

test("イベントの配置: 日本時間の日付のセルに入る。月外の日付には入らない", () => {
  const m = buildCalendarModel(2026, 12, [ev("02"), ev("22"), { ...ev("01"), startAt: "2026-12-01T20:00:00Z" } /* JST 12/2 05:00 */, ev("08", { startAt: "2026-11-30T23:30:00+09:00", endAt: "2026-12-01T01:00:00+09:00" })]);
  const at = (k) => cells(m).find((c) => c.key === k && c.inMonth).events;
  assert.equal(at("2026-12-02").length, 2);
  assert.equal(at("2026-12-22").length, 1);
  assert.equal(cells(m).filter((c) => !c.inMonth).flatMap((c) => c.events).length, 0);
});

test("公開中のイベントだけ載る(下書き・非表示・中止・延期は除外)", () => {
  const m = buildCalendarModel(2026, 12, ["draft", "hidden", "cancelled", "postponed", "published"].map((status, i) => ev(`0${i + 2}`, { status })));
  assert.equal(cells(m).flatMap((c) => c.events).length, 1);
  assert.equal(cells(m).find((c) => c.events.length).key, "2026-12-06");
});

test("時刻の表示: Asia/Tokyo の 19:00 〜 21:00。UTCで渡しても日本時間", () => {
  assert.equal(timeRange("2026-12-02T10:00:00Z", "2026-12-02T12:30:00Z"), "19:00 〜 21:30");
  assert.equal(timeRange("2026-12-02T00:05:00+09:00", "2026-12-02T09:00:00+09:00"), "00:05 〜 09:00");
  assert.equal(calendarImageFileName(2026, 12), "playce-calendar-2026-12.png");
  assert.equal(calendarImageFileName(2027, 3), "playce-calendar-2027-03.png");
});

test("同じ日に複数: 同日は開始順。1件=詳細、2件=縮小カード、3件以上=1行表示+「他N件」", () => {
  const m = buildCalendarModel(2026, 12, [ev("02", { startAt: "2026-12-02T11:00:00Z", endAt: "2026-12-02T12:00:00Z" }), ev("02")]);
  assert.deepEqual(cells(m).find((c) => c.key === "2026-12-02").events.map((e) => e.startTime), ["19:00", "20:00"]);
  assert.equal(layoutDay(0, 130, 120).mode, "none");
  assert.deepEqual(layoutDay(1, 134, 128), { mode: "full", shown: 1, more: 0 });
  assert.equal(layoutDay(1, 90, 136).mode, "split"); // 詳細カードが入らないほど狭い
  assert.deepEqual(layoutDay(2, 134, 128), { mode: "split", shown: 2, more: 0 });
  assert.deepEqual(layoutDay(3, 134, 128), { mode: "compact", shown: 3, more: 0 });
  // 入りきらない分は、入る行数-1 だけ見せて残りを「他N件」(5週: 102pxに4行 → 3行+他2件。6週: 67pxに3行 → 2行+他3件)
  assert.deepEqual(layoutDay(5, 102, 102), { mode: "compact", shown: 3, more: 2 });
  assert.deepEqual(layoutDay(5, 67, 102), { mode: "compact", shown: 2, more: 3 });
  for (const area of [60, 90, 108, 134]) for (const count of [1, 2, 3, 4, 8, 30]) {
    const l = layoutDay(count, area, 128), rows = l.shown + (l.more ? 1 : 0);
    if (l.mode === "compact") { assert.ok(rows * COMPACT_ROW_H + (rows - 1) * COMPACT_GAP <= area + 0.001, `${count}件/${area}px`); assert.equal(l.shown + l.more >= count, true); }
    if (l.mode === "split") assert.ok((area - (count - 1) * COMPACT_GAP) / count >= 30);
  }
});

test("会場名の折り返し: 2行まで・はみ出さない・長すぎれば「…」", () => {
  const w = 192;
  assert.deepEqual(wrapVenue("大和工業アリーナ サブアリーナ（2分の1)", w, 17, 2), ["大和工業アリーナ", "サブアリーナ（2分の1)"]);
  assert.deepEqual(wrapVenue("総合スポーツ会館 競技場", 300, 17, 2), ["総合スポーツ会館 競技場"]);
  const long = wrapVenue("とても長い名前の体育館 第一競技場 メインアリーナ 北側 コート A 面 全面貸切", w, 17, 2);
  assert.equal(long.length, 2);
  assert.ok(long[1].endsWith("…"));
  for (const l of [...long, ...wrapVenue("あ".repeat(60), w, 17, 2)]) assert.ok(textWidth(l, 17) <= w + 0.001, l);
});

test("SVG: 1920x1280、公開イベントだけを含み、会場の記号はエスケープされ、外部参照がない", () => {
  const svg = renderCalendarSvg(2026, 12, [ev("02", { venue: "A&B <館> \"x\"" }), ev("03", { status: "draft", venue: "非公開会場" })]);
  assert.ok(svg.includes(`width="${IMG_W}" height="${IMG_H}"`));
  assert.equal(IMG_W / IMG_H, 1.5);
  assert.ok(svg.includes("A&amp;B &lt;館&gt;"));
  assert.ok(!svg.includes("非公開会場"));
  assert.ok(svg.includes("19:00 〜 21:00") && svg.includes("DECEMBER 2026"));
  assert.match(svg, />12<tspan[^>]*>月<\/tspan>/);
  const artwork = [...svg.matchAll(/<image[^>]*xlink:href="data:image\/jpeg;base64,([A-Za-z0-9+/=]+)"/g)];
  assert.equal(artwork.length, 2);
  for (const [, jpeg] of artwork) {
    const bytes = Buffer.from(jpeg, "base64");
    assert.equal(bytes.readUInt16BE(0), 0xffd8);
    assert.ok(bytes.length < 300_000);
  }
  assert.equal([...svg.matchAll(/href=/g)].length, artwork.length);
  assert.doesNotMatch(svg, /url\(http|@import|<script|foreignObject/);

  const january = renderCalendarSvg(2027, 1, []);
  assert.ok(january.includes("JANUARY 2027"));
  assert.match(january, />1<tspan[^>]*>月<\/tspan>/);
  assert.doesNotMatch(january, /DECEMBER 2026/);
});


test("Malformed dates are skipped, and XML-invalid venue characters are replaced", () => {
  const events = [
    ev("02", { startAt: "invalid" }),
    ev("02", { endAt: "invalid" }),
    ev("02", { venue: "体育館\u0000\ud800" }),
  ];
  const model = buildCalendarModel(2026, 12, events);
  assert.equal(cells(model).flatMap((cell) => cell.events).length, 1);
  assert.match(renderCalendarSvg(2026, 12, events), /体育館��/u);
  assert.deepEqual(wrapVenue("🏸🏸🏸🏸🏸", 30, 15, 2), ["🏸🏸", "🏸…"]);
  assert.deepEqual(wrapVenue("🏸", 5, 15, 2), []);
});
