// 月間カレンダー画像(ポスター)の計算部分(純粋関数)。描画は calendarImageSvg.ts。
// 公開イベント(status=published)だけを対象にし、参加者名などの非公開情報は扱わない。
import { daysInMonth, monthGrid, shiftYm, toKey } from "./calendar.ts";

export type ImgEvent = { sport: string; venue: string; startAt: string; endAt: string; status: string };
export type DayEvent = { sport: "badminton" | "volleyball" | "other"; sportLabel: string; venue: string; time: string; startTime: string; startAt: string };
export type DayCell = { day: number; inMonth: boolean; key: string; col: number; events: DayEvent[] };
export type CalendarModel = { year: number; month: number; weeks: DayCell[][] };

const TZ = "Asia/Tokyo";
const LABEL: Record<string, string> = { badminton: "バドミントン", volleyball: "バレーボール", other: "その他" };

const fmt = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const parts = (iso: string) => Object.fromEntries(fmt.formatToParts(new Date(iso)).map((p) => [p.type, p.value])) as Record<string, string>;
// 日本時間の日付キー "YYYY-MM-DD" と "HH:mm"
export const jstDayKey = (iso: string) => { const p = parts(iso); return `${p.year}-${p.month}-${p.day}`; };
export const jstHm = (iso: string) => { const p = parts(iso); return `${p.hour}:${p.minute}`; };
export const timeRange = (startAt: string, endAt: string) => `${jstHm(startAt)} 〜 ${jstHm(endAt)}`;

export const calendarImageFileName = (y: number, m: number) => `playce-calendar-${y}-${String(m).padStart(2, "0")}.png`;

// 公開中(published)のイベントだけを日付セルに割り当てる。月外の日付・中止/延期/下書き/非表示は含めない。
export function buildCalendarModel(year: number, month: number, events: ImgEvent[]): CalendarModel {
  const byDay = new Map<string, DayEvent[]>();
  for (const e of events) {
    if (e.status !== "published") continue;
    const k = jstDayKey(e.startAt);
    const sport = e.sport === "badminton" || e.sport === "volleyball" ? e.sport : "other";
    const list = byDay.get(k) ?? [];
    list.push({ sport, sportLabel: LABEL[sport], venue: e.venue, time: timeRange(e.startAt, e.endAt), startTime: jstHm(e.startAt), startAt: e.startAt });
    byDay.set(k, list);
  }
  for (const l of byDay.values()) l.sort((a, b) => a.startAt.localeCompare(b.startAt));

  const prev = shiftYm(year, month, -1), next = shiftYm(year, month, 1);
  const prevDays = daysInMonth(prev.y, prev.m);
  const weeks = monthGrid(year, month).map((w, wi) => {
    const lead = w.filter((d) => d === null).length;
    return w.map((d, col): DayCell => {
      if (d !== null) { const key = toKey(year, month, d); return { day: d, inMonth: true, key, col, events: byDay.get(key) ?? [] }; }
      if (wi === 0) { const day = prevDays - (lead - 1 - col); return { day, inMonth: false, key: toKey(prev.y, prev.m, day), col, events: [] }; }
      const day = col - (w.findIndex((x) => x === null)) + 1; // 最終週の末尾(翌月の1日から)
      return { day, inMonth: false, key: toKey(next.y, next.m, day), col, events: [] };
    });
  });
  return { year, month, weeks };
}

// --- 1日に複数イベントがあるときの表示ルール ---
// 1件: 詳細カード(会場2行まで+時間)。 2件: 2枚の縮小カード(競技・時間・会場1行)。
// 3件以上: 1行ずつの簡易表示。入りきらないときは最後の行を「他N件」にする。
export type DayLayout = { mode: "none" | "full" | "split" | "compact"; shown: number; more: number };
export const FULL_MIN_SCALE = 0.75; // 詳細カードを縮める下限(これ未満なら縮小カードにする)
export const COMPACT_ROW_H = 28, COMPACT_GAP = 4, SPLIT_MIN_H = 44;
export function layoutDay(count: number, areaH: number, fullH: number): DayLayout {
  if (count <= 0) return { mode: "none", shown: 0, more: 0 };
  if (count === 1 && areaH >= fullH * FULL_MIN_SCALE) return { mode: "full", shown: 1, more: 0 };
  if (count <= 2 && (areaH - COMPACT_GAP) / count >= SPLIT_MIN_H) return { mode: "split", shown: count, more: 0 };
  const cap = Math.max(1, Math.floor((areaH + COMPACT_GAP) / (COMPACT_ROW_H + COMPACT_GAP)));
  if (count <= cap) return { mode: "compact", shown: count, more: 0 };
  return { mode: "compact", shown: cap - 1, more: count - (cap - 1) };
}

// 文字幅の見積もり(全角=1em、半角=0.56em)。折り返し・省略に使う。
export const textWidth = (s: string, px: number) => [...s].reduce((w, c) => w + (c.charCodeAt(0) < 0x250 || (c.charCodeAt(0) >= 0xff61 && c.charCodeAt(0) <= 0xff9f) ? 0.56 : 1) * px, 0);

// 会場名を最大 maxLines 行に折り返す(空白・括弧の前で優先して改行。入らなければ「…」で省略)。
export function wrapVenue(venue: string, maxW: number, px: number, maxLines: number): string[] {
  const tokens = venue.trim().replace(/\s+/g, " ").split(/(?<= )|(?=[（(])/).map((t) => t.trim() === "" ? "" : t).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  const push = () => { if (cur.trim()) lines.push(cur.trim()); cur = ""; };
  for (const tok of tokens) {
    if (textWidth((cur + tok).trim(), px) <= maxW) { cur += tok; continue; }
    push();
    let t = tok;
    while (textWidth(t.trim(), px) > maxW) { // 1語が長すぎるときは文字単位で切る
      let n = t.length;
      while (n > 1 && textWidth(t.slice(0, n), px) > maxW) n--;
      lines.push(t.slice(0, n).trim()); t = t.slice(n);
    }
    cur = t;
  }
  push();
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines), rest = lines.slice(maxLines).length > 0;
  if (rest) kept[maxLines - 1] = ellipsize(kept[maxLines - 1] + lines.slice(maxLines).join(""), maxW, px);
  return kept;
}
export function ellipsize(s: string, maxW: number, px: number): string {
  if (textWidth(s, px) <= maxW) return s;
  let n = s.length;
  while (n > 0 && textWidth(s.slice(0, n) + "…", px) > maxW) n--;
  return s.slice(0, n) + "…";
}
