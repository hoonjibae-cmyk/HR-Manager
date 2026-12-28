// 근로시간표(요일별 시업·종업·휴게)를 한 줄의 글로 줄인다 (순수 함수)
//
// 2026-12 요청(v1.84.0): 「재직증명서 양식에 직원 근로시간(계약서에 명시된 근로시간)도 기입」.
// 근로계약서 제3조는 근로시간을 요일 × 시업·종업·휴게·소정근로시간 **표**로 적는다(lib/documents.ts 의 scheduleTable).
// 증명서는 한 장짜리 서류라 표를 그대로 옮기지 않고 같은 내용을 한 줄로 적는다 —
// 「월~금 14:00~22:00 (휴게 30분)」. 원본은 계약서와 같은 직원 정보의 근로시간표(`Employee.schedule`)다.
//
//  · 시각이 같은 요일끼리 묶는다. 요일은 월→일 차례로 세우고, 사흘 이상 이어지면 「월~금」, 그 밖에는 「월·수·금」.
//  · 휴게는 모든 근무일이 같으면 끝에 한 번, 요일마다 다르면 묶음마다 붙인다.
//  · **읽을 수 없는 근로시간표는 글로 만들지 않는다**(null) — 시각이 비었거나 종업이 시업보다 이르면 회사 도장이 찍혀
//    밖으로 나가는 서류에 틀린 시간을 적게 된다. 근무일이 하나도 없어도 null 이다. 부르는 쪽은 그 줄을 통째로 뺀다
//    (빈 칸을 남기면 받은 쪽이 채워 넣을 수 있는 서류가 된다).
//  · 1주 소정근로시간은 급여 엔진과 **같은 값**이다(`computeWeeklyHours` — 휴게 제외, 1일 8시간·1주 40시간 한도).
//    연차·주휴 판정이 쓰는 그 숫자라 화면·명세서와 증명서가 서로 다른 시간을 말하지 않는다.

import { DAY_KO, isContractorContract, parseSchedule, type ScheduleDay } from "./constants";
import { computeWeeklyHours } from "./payroll";

const ORDER = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** "HH:MM" → 분. 못 읽으면 null */
function minutesOf(hhmm: unknown): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 24 || mi > 59) return null;
  return h * 60 + mi;
}

/**
 * 요일 묶음의 표기 — 월→일 차례로 세우고 **사흘 이상 이어지면 「월~금」**, 그 밖에는 가운뎃점으로 잇는다.
 *   [월,화,수,목,금] → 「월~금」 · [월,수,금] → 「월·수·금」 · [월,화] → 「월·화」 · [월,화,수,금] → 「월~수·금」
 * 모르는 요일 값은 버린다.
 */
export function dayRangeLabel(days: readonly string[]): string {
  const idx = [...new Set(days.map((d) => ORDER.indexOf(d as (typeof ORDER)[number])).filter((i) => i >= 0))].sort(
    (a, b) => a - b
  );
  const parts: string[] = [];
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1] === idx[j] + 1) j++;
    const ko = (k: number) => DAY_KO[ORDER[idx[k]]];
    if (j - i >= 2) parts.push(`${ko(i)}~${ko(j)}`);
    else for (let k = i; k <= j; k++) parts.push(ko(k));
    i = j + 1;
  }
  return parts.join("·");
}

/** 휴게시간(시간 단위 소수) → 「30분」·「1시간」·「1시간 30분」. 0 이하는 빈 문자열 */
export function breakLabel(breakH: number | null | undefined): string {
  const min = Math.round((Number(breakH) || 0) * 60);
  if (min <= 0) return "";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return [h ? `${h}시간` : "", m ? `${m}분` : ""].filter(Boolean).join(" ");
}

export interface WorkScheduleText {
  /**
   * 요일·시각·휴게를 한 줄로 — 「월~금 14:00~22:00 (휴게 30분)」. 요일마다 시각이 다르면 쉼표로 잇고,
   * 휴게는 모두 같으면 끝에 한 번, 다르면 묶음마다 붙인다.
   */
  slotsWithBreak: string;
  /**
   * 위 글의 **조각** — 서식이 조각마다 줄바꿈을 막을 때 쓴다(「목」과 「13:30~21:30」 사이에서 줄이 갈리지 않게).
   * ", " 로 잇고 `breakNote` 가 있으면 뒤에 「 (breakNote)」를 붙이면 `slotsWithBreak` 다.
   */
  breakSlotList: string[];
  /** 모든 근무일의 휴게가 같을 때 끝에 한 번 적는 말 — 「휴게 30분」·「각 휴게 30분」. 휴게가 없거나 묶음마다 다르면 null */
  breakNote: string | null;
  /** 1주 근무일수 — 근로계약서 제3조의 「근로일은 1주 N일」과 같은 셈(근무일로 표시된 요일 수) */
  days: number;
  /** 1주 소정근로시간 — 급여 엔진과 같은 값(휴게 제외, 1일 8시간·1주 40시간 한도) */
  weeklyHours: number;
}

/**
 * 근로시간표를 한 줄의 글로 줄인다. 근무일이 없거나 **읽을 수 없는 날이 하나라도 있으면 null**
 * (시각이 비었거나 형식이 다르거나, 종업이 시업보다 이르거나, 휴게가 근무시간 이상인 날).
 */
export function workScheduleText(schedule: ScheduleDay[] | null | undefined): WorkScheduleText | null {
  if (!Array.isArray(schedule)) return null;
  // 같은 요일이 두 번 들어 있으면 뒤의 것을 쓴다(계약서의 근로시간표와 같은 규칙)
  const byDay = new Map<string, ScheduleDay>();
  for (const s of schedule) if (s && typeof s.day === "string") byDay.set(s.day, s);

  const groups: { key: string; days: string[]; start: string; end: string; breakMin: number }[] = [];
  const valid: ScheduleDay[] = [];
  for (const day of ORDER) {
    const s = byDay.get(day);
    if (!s || !s.work) continue;
    const from = minutesOf(s.start);
    const to = minutesOf(s.end);
    const breakMin = Math.max(0, Math.round((Number(s.breakH) || 0) * 60));
    if (from == null || to == null || to <= from || to - from - breakMin <= 0) return null;
    const start = String(s.start).trim();
    const end = String(s.end).trim();
    const key = `${start}|${end}|${breakMin}`;
    const g = groups.find((x) => x.key === key);
    if (g) g.days.push(day);
    else groups.push({ key, days: [day], start, end, breakMin });
    valid.push(s);
  }
  if (!groups.length) return null;

  const slot = (g: (typeof groups)[number]) => `${dayRangeLabel(g.days)} ${g.start}~${g.end}`;
  const slotList = groups.map(slot);
  const sameBreak = groups.every((g) => g.breakMin === groups[0].breakMin);
  let breakSlotList = slotList;
  let breakNote: string | null = null;
  if (sameBreak) {
    const b = breakLabel(groups[0].breakMin / 60);
    // 묶음이 여럿이면 「각」을 붙인다 — 붙이지 않으면 마지막 묶음에만 딸린 휴게로 읽힌다
    breakNote = b ? `${groups.length > 1 ? "각 " : ""}휴게 ${b}` : null;
  } else {
    breakSlotList = groups.map((g) => {
      const b = breakLabel(g.breakMin / 60);
      return b ? `${slot(g)}(휴게 ${b})` : slot(g);
    });
  }
  return {
    slotsWithBreak: breakSlotList.join(", ") + (breakNote ? ` (${breakNote})` : ""),
    breakSlotList,
    breakNote,
    days: valid.length,
    weeklyHours: computeWeeklyHours(valid).weeklyContractual,
  };
}

/**
 * 재직증명서에 근로시간이 **적히는가** — 서식(`certEmploymentHtml`)과 화면 안내가 같은 판정을 쓴다.
 *  · `WORK`       — 근로계약자. 「근로시간」 줄에 요일·시각·휴게·주 근무일수·1주 소정근로시간.
 *  · `CONTRACTOR` — 위탁계약자. **적지 않는다**(2026-12 결정 — v1.84.1: 「위탁은 일정 빼기」). 근로시간표가 있어도 같다.
 *                   회사 도장이 찍혀 밖으로 나가는 서류가 위탁계약자의 정해진 요일·시각을 적으면 회사가 근무시간을
 *                   지정해 왔다는 표지(근로자성 판단 요소)로 읽힐 수 있다.
 *  · `NONE`       — 근로계약자인데 근로시간표가 없거나 읽을 수 없다. 줄이 통째로 빠진다(근로시간표를 넣으면 적힌다).
 * 위탁 여부는 `isContractorContract` 로 가린다(세무구분으로 가르지 않는다 — 3.3% 근로계약자는 근로자다).
 * 빠지는 까닭이 다르므로 화면은 둘을 갈라 알린다 — 위탁계약자에게 '근로시간표를 넣으면 적힌다' 고 하면 틀린 말이다.
 */
export type CertHoursKind = "WORK" | "CONTRACTOR" | "NONE";
export function certHours(e: {
  schedule?: string | null;
  payScheme?: string | null;
  isContractor?: boolean | null;
  ratioEmployee?: boolean | null;
}): { kind: CertHoursKind; text: WorkScheduleText | null } {
  if (isContractorContract(e)) return { kind: "CONTRACTOR", text: null };
  const text = workScheduleText(parseSchedule(e.schedule));
  return text ? { kind: "WORK", text } : { kind: "NONE", text: null };
}
