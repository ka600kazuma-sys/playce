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
    if (e.status !== "published" || !Number.isFinite(Date.parse(e.startAt)) || !Number.isFinite(Date.parse(e.endAt))) continue;
    const k = jstDayKey(e.startAt);
    const sport = e.sport === "badminton" || e.sport === "volleyball" ? e.sport : "other";
    const list = byDay.get(k) ?? [];
    list.push({ sport, sportLabel: LABEL[sport], venue: e.venue, time: timeRange(e.startAt, e.endAt), startTime: jstHm(e.startAt), startAt: e.startAt });
    byDay.set(k, list);
  }
  for (const l of byDay.values()) l.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));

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
// 1件: 詳細カード(会場3行まで+時間)。 2件: 2枚の縮小カード(競技・時間・会場1行)。
// 3件以上: 1行ずつの簡易表示。入りきらないときは最後の行を「他N件」にする。
export type DayLayout = { mode: "none" | "full" | "split" | "compact"; shown: number; more: number };
export const FULL_MIN_SCALE = 0.75; // 詳細カードを縮める下限(これ未満なら縮小カードにする)
export const COMPACT_ROW_H = 19, COMPACT_GAP = 3, SPLIT_MIN_H = 30;
export function layoutDay(count: number, areaH: number, fullH: number): DayLayout {
  if (count <= 0) return { mode: "none", shown: 0, more: 0 };
  if (count === 1 && areaH >= fullH * FULL_MIN_SCALE) return { mode: "full", shown: 1, more: 0 };
  if (count <= 2 && (areaH - (count - 1) * COMPACT_GAP) / count >= SPLIT_MIN_H) return { mode: "split", shown: count, more: 0 };
  const cap = Math.floor((areaH + COMPACT_GAP) / (COMPACT_ROW_H + COMPACT_GAP));
  if (cap < 1) return { mode: "none", shown: 0, more: 0 };
  if (count <= cap) return { mode: "compact", shown: count, more: 0 };
  return { mode: "compact", shown: cap - 1, more: count - (cap - 1) };
}

// Estimate glyph advances for the poster's bold system fonts.
const glyphWidth = (c: string) => {
  if (/\p{Mark}/u.test(c)) return 0;
  if (/[ MWmw@%&]/.test(c)) return c === " " ? 0.34 : 1;
  if (/[ilI1.,:;!'|()]/.test(c)) return 0.42;
  if (/^[\x20-\x7e\uff61-\uff9f]$/.test(c)) return 0.68;
  return 1;
};
export const textWidth = (s: string, px: number) => [...s].reduce((w, c) => w + glyphWidth(c) * px, 0);

export function ellipsize(s: string, maxW: number, px: number): string {
  if (textWidth(s, px) <= maxW) return s;
  if (maxW < px) return "";
  let width = px, kept = "";
  for (const c of s) {
    width += glyphWidth(c) * px;
    if (width > maxW) break;
    kept += c;
  }
  return kept.trimEnd() + "…";
}

export function wrapVenue(venue: string, maxW: number, px: number, maxLines: number): string[] {
  if (maxLines <= 0 || maxW < px) return [];
  const tokens = venue.trim().replace(/\s+/g, " ").split(/(?<= )|(?=[（(])/u);
  const lines: string[] = [];
  let line = "";
  for (const token of tokens) {
    if (line && textWidth((line + token).trimEnd(), px) > maxW) {
      lines.push(line.trim());
      line = "";
    }
    for (const c of token) {
      if (textWidth((line + c).trimEnd(), px) > maxW) {
        lines.push(line.trim());
        line = "";
      }
      if (line || c !== " ") line += c;
    }
  }
  if (line.trim()) lines.push(line.trim());
  if (lines.length <= maxLines) return lines;

  const visible = lines.slice(0, maxLines);
  visible[maxLines - 1] = ellipsize(visible[maxLines - 1] + "…", maxW, px);
  return visible;
}
