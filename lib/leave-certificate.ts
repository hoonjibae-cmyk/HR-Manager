/**
 * **휴가 사용 확인서**(연차·반차 사용 증빙) — 판정과 구성 (순수 함수, DB 무관. 테스트 lib/leave-certificate.test.ts).
 *
 * 직원이 사고 등으로 연차·반차를 쓴 뒤 보험사 같은 곳에서 「그날 휴가를 썼다」는 회사 확인을 요구할 때 관리자가 발급한다.
 * 법인 인감이 찍혀 **밖으로 나가는 서류**라서 내용을 손으로 적게 두지 않는다:
 *
 *  · **기록에 있는 것만 싣는다.** 화면은 열쇠(key)만 보내고, 서버가 그 직원의 연차 기록에서 날짜·종류·일수를 다시 만든다.
 *    기록에 없는 휴가를 확인해 줘야 하면 먼저 *+ 연차 반영* 으로 기록부터 남긴다.
 *  · **끝난 것만 싣는다.** 승인 대기·취소 요청 중인 신청, 아직 오지 않은 날짜는 고를 수 없다 — '사용하였음' 을 확인하는
 *    서류다. 오늘까지는 된다(반차를 쓰고 돌아온 날 바로 떼러 오는 경우).
 *  · **연차 달력과 같은 재료를 쓴다**(`buildLeaveCalendar` 의 결과 — 신청서는 근무일로 펼치고, 원장은 신청서에 매이지 않은
 *    줄만). 달력에는 보이는데 확인서에는 다르게 나오면 안 된다.
 *  · **사유는 싣지 않는다** — 문서에도, 발급 기록에도, 슬랙에도. 화면에서 어느 휴가인지 알아보는 데만 쓴다.
 *    병원·가족 일 같은 사유를 회사가 확인해 줄 수도 없고(회사가 아는 것은 휴가를 썼다는 사실뿐이다) 본인 사정이기도 하다.
 *
 * 관리자가 적는 것은 셋뿐이다 — **제출처 · 용도 · 반차 사용시간**(기록에 없거나 다르게 적혀 있을 때).
 */

import type { LeaveDay } from "./leave-calendar";
import { halfTimeNoteOf, timeRangeIn } from "./half-day-time";

/** 발급 이력(`Document.type`) */
export const LEAVE_CERT_DOC_TYPE = "CERT_LEAVE_USE";
/** 화면·이력에 쓰는 이름 — 문서 제목은 고른 휴가에 따라 갈린다(`leaveCertTitle`) */
export const LEAVE_CERT_LABEL = "휴가 사용 확인서";
/** 한 장의 확인서에 실을 수 있는 휴가일 수 — 그 이상이면 나눠 발급한다 */
export const LEAVE_CERT_MAX_ITEMS = 62;
/**
 * 한 장의 확인서에 실을 수 있는 **줄 수**(연달은 종일 휴가는 한 줄로 묶인다 — `certRows`).
 *
 * **확인서는 언제나 한 장이다.** 인감은 맨 아래 서명란에 찍히는데, 줄이 넘쳐 서명란만 다음 장으로 가면 사용 내역이 적힌
 * 장에는 회사의 날인이 없다(갈아 끼워도 모른다). 그래서 한 장에 담기는 만큼만 받고 넘으면 나눠 발급하게 한다.
 * 실측(2026-12 · 서버리스 글꼴 · 줄여 담기 포함): 보통은 17줄, 가장 불리한 조합(로고 · 긴 상호와 주소 · 60자 제출처와 용도 ·
 * 긴 합계)은 16줄까지 한 장이었다 — 한 줄 여유를 두고 15줄. 서식(lib/documents-pay.ts 의 certLeaveUseHtml)을 고치면 다시 잰다.
 * 발급할 때 만든 PDF 의 장수도 한 번 더 본다(lib/leave-certificate-service.ts) — 이 숫자는 화면이 미리 알려 주는 용도다.
 */
export const LEAVE_CERT_MAX_ROWS = 15;
/** 제출처·용도의 길이 상한 */
export const LEAVE_CERT_TEXT_MAX = 60;
/** 반차 사용시간의 길이 상한 */
export const LEAVE_CERT_TIME_MAX = 30;
export const LEAVE_CERT_DEFAULT_PURPOSE = "제출용";
/** 본인 슬랙 DM 의 *확인서 받기* 버튼 */
export const LEAVE_CERT_ACTION = "leave_cert_doc";

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const DAY_MS = 86400000;
const toDate = (s: string) => new Date(`${s}T00:00:00Z`);
const isYmd = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** `0.5` → `0.5일`, `2` → `2일` */
export function daysLabel(n: number): string {
  return `${Number(n.toFixed(3))}일`;
}

/* ───────────────────────── 발급 대상이 되는 휴가일 ───────────────────────── */

export interface LeaveCertDay {
  /** 연차 달력의 열쇠 — `req-<신청 id>-<날짜>` · `txn-<원장 id>` */
  key: string;
  /** YYYY-MM-DD */
  date: string;
  /** 문서에 적는 종류 — 연차 · 반차 · 대체휴가 · 병가 · 경조휴가 */
  kindLabel: string;
  /** 그날 쓴 일수 — 반차 0.5 */
  days: number;
  /** 연차유급휴가에서 차감되는 휴가인가(연차·반차) */
  annual: boolean;
  half: boolean;
  /** 반차 사용시간 — 기록에서 **시각으로 읽힌 것만**. 없으면 null */
  time: string | null;
  /** 슬랙 신청서(REQUEST)인가, 관리자 직접 반영·시트 가져오기(RECORDED)인가 */
  source: "REQUEST" | "RECORDED";
  requestId: number | null;
  /** 확인서에 넣을 수 있는가 */
  selectable: boolean;
  /** 넣을 수 없는 까닭 */
  blocked: string | null;
  /** 사유·메모 — **화면에서 어느 휴가인지 알아보는 용도**. 문서·기록·슬랙에는 싣지 않는다 */
  memo: string | null;
}

/** 숫자만 적은 범위(`14~18`) — 사용시간 칸에 적힌 것이면 시각이다 */
function bareHourRange(text: string): string | null {
  const m = /^\s*(\d{1,2})\s*[~\-–—∼〜～]\s*(\d{1,2})\s*$/.exec(text);
  if (!m) return null;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a <= 24 && b <= 24 ? `${a}시~${b}시` : null;
}

/**
 * 반차 사용시간 — 확인서에 적을 값.
 *
 * 운영진 일일 안내(`halfDayTimeOf`)는 신청서 칸에 적은 말을 **적은 그대로** 내지만, 여기는 밖으로 나가는 서류라
 * **시각으로 읽히는 것만** 싣는다(「수업 끝나고 바로」는 싣지 않는다). 못 읽은 것은 관리자가 화면에서 직접 적는다.
 */
function certTimeOf(d: Pick<LeaveDay, "leaveType" | "note">): string | null {
  const tagged = halfTimeNoteOf(d.note);
  if (tagged) return foldOrNull(timeRangeIn(tagged)) ?? bareHourRange(tagged);
  const range = foldOrNull(timeRangeIn(d.note));
  if (range) return range;
  if (d.leaveType === "HALF_AM") return "오전";
  if (d.leaveType === "HALF_PM") return "오후";
  return null;
}

/**
 * 전각 글자(（）＆～ＡＢＣ…)와 물결표 변형(∼ 〜)을 반각으로 접는다.
 *
 * 문서에 심는 글꼴(NanumGothic 과 보강본)에 **전각 구간(U+FF01–FF5E)이 통째로 없고 ∼·〜 도 없다** — 서버리스에는
 * 대신 그릴 시스템 글꼴도 없어 「14시～18시」가 「14시 18시」로, 「（주）」가 「주」로 찍힌다(로컬은 시스템 글꼴이 메워
 * 멀쩡해 보인다). 인감이 찍혀 나가는 서류에 글자가 빠지면 안 되므로, 관리자가 적은 글과 기록에서 읽은 사용시간을
 * 모두 이 함수로 다듬는다. 한글·보통 글자는 건드리지 않는다(NFKC 는 낱자모까지 바꿔 버려 쓰지 않는다).
 */
export function foldWidth(s: string): string {
  return s
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, " ")
    .replace(/[∼〜]/g, "~");
}

const foldOrNull = (s: string | null): string | null => (s == null ? null : foldWidth(s));

function kindOf(d: LeaveDay): { kindLabel: string; annual: boolean } {
  const half = d.days === 0.5;
  if (d.pool === "COMP") return { kindLabel: "대체휴가", annual: false };
  if (d.pool === "UNPAID_POOL")
    return { kindLabel: d.leaveType === "SICK" ? "병가" : d.leaveType === "SPECIAL" ? "경조휴가" : "휴가", annual: false };
  return { kindLabel: half ? "반차" : "연차", annual: true };
}

/**
 * 연차 달력의 날짜별 목록 → 확인서에 넣을 수 있는 휴가일(최근 날짜부터).
 *
 * `requestDays` 는 신청 id → 그 신청으로 차감된 일수. 달력이 펼친 근무일 수와 다르면(신청 뒤에 공휴일 표가 바뀐 경우)
 * **그 신청은 통째로 못 고르게 한다** — 차감된 일수와 다른 날짜를 회사 이름으로 확인해 줄 수 없다.
 */
export function certDaysOf(
  days: LeaveDay[],
  opts: { today: string; requestDays?: Record<number, number> }
): LeaveCertDay[] {
  const spread = new Map<number, number>();
  for (const d of days)
    if (d.requestId != null && d.pool !== "DAYOFF") spread.set(d.requestId, (spread.get(d.requestId) ?? 0) + d.days);

  const out: LeaveCertDay[] = [];
  for (const d of days) {
    if (d.pool === "DAYOFF") continue; // 평일 휴무는 근무일을 옮긴 것이지 휴가가 아니다
    const { kindLabel, annual } = kindOf(d);
    const half = d.days === 0.5;
    const booked = d.requestId != null ? opts.requestDays?.[d.requestId] : undefined;
    const drawn = d.requestId != null ? spread.get(d.requestId) ?? 0 : 0;

    let blocked: string | null = null;
    if (d.status === "PENDING") blocked = "승인 대기 중 — 승인된 뒤에 발급할 수 있습니다";
    else if (d.status === "CANCEL_PENDING") blocked = "취소 요청 처리 중 — 처리가 끝난 뒤에 발급할 수 있습니다";
    else if (booked != null && Math.abs(booked - drawn) > 0.001)
      blocked = `신청 일수(${daysLabel(booked)})와 달력의 근무일 수(${daysLabel(drawn)})가 달라 확인이 필요합니다 — 공휴일 표와 신청 내역을 확인해 주세요`;
    else if (!(d.days > 0) || d.days > 1)
      blocked = `하루에 ${daysLabel(d.days)}로 적힌 기록이라 날짜별로 확인할 수 없습니다 — 날짜별로 다시 반영한 뒤 발급해 주세요`;
    else if (d.date > opts.today) blocked = "아직 지나지 않은 날짜 — 휴가를 사용한 뒤에 발급할 수 있습니다";

    out.push({
      key: d.key,
      date: d.date,
      kindLabel,
      days: d.days,
      annual,
      half,
      time: half ? certTimeOf(d) : null,
      source: d.requestId != null ? "REQUEST" : "RECORDED",
      requestId: d.requestId,
      selectable: !blocked,
      blocked,
      memo: (d.note ?? "").trim() || null,
    });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
}

/* ───────────────────────── 관리자가 적는 글 ───────────────────────── */

/** 앞뒤 공백·줄바꿈·제어문자를 다듬고 전각 글자를 반각으로 접는다(`foldWidth`). 글이 아니면 빈 글 */
export function cleanCertText(v: unknown): string {
  if (typeof v !== "string") return "";
  return foldWidth(v)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 발급 전 검사 — 화면과 서버가 같은 함수를 쓴다(화면이 통과시킨 것을 서버가 거절하지 않게) */
export function leaveCertInputError(v: { count: number; submitTo: unknown; purpose: unknown }): string | null {
  if (!(v.count > 0)) return "확인서에 넣을 휴가 사용일을 하나 이상 골라 주세요.";
  if (v.count > LEAVE_CERT_MAX_ITEMS)
    return `한 장의 확인서에는 ${LEAVE_CERT_MAX_ITEMS}일까지 넣을 수 있습니다 — 기간을 나눠 발급해 주세요.`;
  if (cleanCertText(v.submitTo).length > LEAVE_CERT_TEXT_MAX) return `제출처는 ${LEAVE_CERT_TEXT_MAX}자 이내로 적어 주세요.`;
  if (cleanCertText(v.purpose).length > LEAVE_CERT_TEXT_MAX) return `용도는 ${LEAVE_CERT_TEXT_MAX}자 이내로 적어 주세요.`;
  return null;
}

/* ───────────────────────── 고른 것 검증 ───────────────────────── */

export interface LeaveCertPick {
  key: string;
  /** 반차 사용시간 — 보내면 기록의 값을 대신한다(빈 글이면 사용시간 없이). 안 보내면 기록의 값 */
  time?: string | null;
}

/**
 * 화면이 보낸 열쇠 → 확인서에 실을 휴가일(날짜 순).
 *
 * **화면이 보낸 것은 열쇠와 반차 사용시간뿐이다.** 날짜·종류·일수는 `all`(서버가 기록에서 다시 만든 목록)에서 가져온다 —
 * 기록에 없는 열쇠, 고를 수 없는 날은 까닭과 함께 막는다.
 */
export function pickCertDays(
  all: LeaveCertDay[],
  picks: LeaveCertPick[]
): { ok: true; days: LeaveCertDay[] } | { ok: false; error: string } {
  const count = new Set(picks.map((p) => p.key)).size;
  const basic = leaveCertInputError({ count, submitTo: "", purpose: "" });
  if (basic) return { ok: false, error: basic };

  const byKey = new Map(all.map((d) => [d.key, d]));
  const seen = new Set<string>();
  const out: LeaveCertDay[] = [];
  for (const p of picks) {
    if (seen.has(p.key)) continue;
    seen.add(p.key);
    const d = byKey.get(p.key);
    if (!d)
      return { ok: false, error: "고른 휴가 기록을 찾지 못했습니다 — 화면을 새로 고친 뒤 다시 골라 주세요." };
    if (!d.selectable) return { ok: false, error: `${d.date} ${d.kindLabel}: ${d.blocked}` };
    let time = d.time;
    if (d.half && p.time != null) {
      const typed = cleanCertText(p.time);
      if (typed.length > LEAVE_CERT_TIME_MAX)
        return { ok: false, error: `${d.date} 반차의 사용시간은 ${LEAVE_CERT_TIME_MAX}자 이내로 적어 주세요.` };
      time = typed || null;
    }
    out.push({ ...d, time: d.half ? time : null });
  }

  // 같은 날짜에 1일을 넘게 실리면 중복 기록이다(신청서와 직접 반영이 겹친 경우) — 그대로 확인해 주지 않는다
  const perDate = new Map<string, number>();
  for (const d of out) perDate.set(d.date, (perDate.get(d.date) ?? 0) + d.days);
  for (const [date, sum] of perDate)
    if (sum > 1 + 1e-9)
      return {
        ok: false,
        error: `${date}에 ${daysLabel(sum)}이 선택되었습니다 — 하루에 1일을 넘을 수 없습니다. 중복 기록인지 확인해 주세요.`,
      };

  const rows = certRows(out).length;
  if (rows > LEAVE_CERT_MAX_ROWS)
    return {
      ok: false,
      error: `한 장의 확인서에는 ${LEAVE_CERT_MAX_ROWS}줄까지 넣을 수 있습니다(지금 ${rows}줄 — 연달은 종일 휴가는 한 줄로 묶입니다). 기간을 나눠 발급해 주세요.`,
    };

  return { ok: true, days: out.sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key)) };
}

/* ───────────────────────── 문서에 적을 줄 ───────────────────────── */

export interface LeaveCertRow {
  /** YYYY-MM-DD */
  from: string;
  to: string;
  kindLabel: string;
  days: number;
  /** 반차 사용시간 */
  time: string | null;
}

/**
 * 날짜 순으로 늘어놓되 **달력으로 이어진 종일 휴가는 한 줄로 묶는다**(같은 종류일 때).
 * 주말을 사이에 두면 묶지 않는다 — 「금 ~ 월 · 2일」은 읽는 사람이 나흘로 읽는다. 반차는 묶지 않는다(사용시간이 다르다).
 */
export function certRows(days: LeaveCertDay[]): LeaveCertRow[] {
  const rows: LeaveCertRow[] = [];
  let lastFull = false;
  for (const d of [...days].sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key))) {
    const full = d.days === 1;
    const prev = rows[rows.length - 1];
    if (
      prev &&
      lastFull &&
      full &&
      prev.kindLabel === d.kindLabel &&
      toDate(prev.to).getTime() + DAY_MS === toDate(d.date).getTime()
    ) {
      prev.to = d.date;
      prev.days += 1;
    } else {
      rows.push({ from: d.date, to: d.date, kindLabel: d.kindLabel, days: d.days, time: d.half ? d.time : null });
    }
    lastFull = full;
  }
  return rows;
}

/** `2026년 12월 9일 (수)` · `2026년 12월 10일 (목) ~ 12월 11일 (금)` */
export function certDateLabel(from: string, to: string): string {
  const a = toDate(from);
  const b = toDate(to);
  const md = (d: Date) => `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 (${WEEK[d.getUTCDay()]})`;
  const head = `${a.getUTCFullYear()}년 ${md(a)}`;
  if (from === to) return head;
  return `${head} ~ ${a.getUTCFullYear() === b.getUTCFullYear() ? "" : `${b.getUTCFullYear()}년 `}${md(b)}`;
}

/* ───────────────────────── 합계 · 제목 · 확인 문구 ───────────────────────── */

export interface LeaveCertTotals {
  /** 연차유급휴가에서 차감된 일수(연차 + 반차) */
  annual: number;
  /** 종류별 합계 — 연차·반차는 「연차유급휴가」 한 줄로 합친다 */
  groups: { label: string; days: number }[];
  total: number;
  /** 고른 것이 전부 연차·반차인가 */
  allAnnual: boolean;
}

const ANNUAL_GROUP = "연차유급휴가";

export function certTotals(days: LeaveCertDay[]): LeaveCertTotals {
  const groups: { label: string; days: number }[] = [];
  const add = (label: string, n: number) => {
    const g = groups.find((x) => x.label === label);
    if (g) g.days += n;
    else groups.push({ label, days: n });
  };
  // 연차유급휴가를 맨 앞에 — 이 서류를 받는 쪽이 가장 먼저 찾는 수다
  for (const d of days) if (d.annual) add(ANNUAL_GROUP, d.days);
  for (const d of [...days].sort((a, b) => a.date.localeCompare(b.date))) if (!d.annual) add(d.kindLabel, d.days);
  const annual = groups.find((g) => g.label === ANNUAL_GROUP)?.days ?? 0;
  return {
    annual,
    groups,
    total: groups.reduce((a, g) => a + g.days, 0),
    allAnnual: days.length > 0 && days.every((d) => d.annual),
  };
}

/** `연차유급휴가 2.5일 · 병가 1일` */
export function totalsLabel(t: LeaveCertTotals): string {
  return t.groups.map((g) => `${g.label} ${daysLabel(g.days)}`).join(" · ");
}

/** 연차·반차만이면 「연차휴가 사용 확인서」, 다른 휴가가 섞이면 「휴가 사용 확인서」 */
export function leaveCertTitle(days: LeaveCertDay[]): string {
  return certTotals(days).allAnnual ? "연차휴가 사용 확인서" : LEAVE_CERT_LABEL;
}

/**
 * 확인 문구 — 회사가 확인하는 것은 **휴가를 사용했다는 사실**뿐이다(사유·유급 여부를 덧붙이지 않는다.
 * 연차·반차는 법이 정한 이름이 「연차유급휴가」라 그렇게 적는다).
 */
export function leaveCertStatement(days: LeaveCertDay[]): string {
  const t = certTotals(days);
  return t.allAnnual
    ? `위 사람은 위와 같이 연차유급휴가 ${daysLabel(t.annual)}을 사용하였음을 확인합니다.`
    : "위 사람은 위와 같이 휴가를 사용하였음을 확인합니다.";
}

/* ───────────────────────── 발급 기록(스냅샷) ───────────────────────── */

/** 발급번호 — 발급 이력(Document)의 번호로 만든다. 문서에 적힌 번호로 어느 발급이었는지 되짚는다 */
export function leaveCertSerial(issueDate: string, documentId: number): string {
  return `${issueDate.slice(0, 4)}-L${String(documentId).padStart(5, "0")}`;
}

export interface LeaveCertEmployee {
  name: string;
  /** YYYY-MM-DD */
  birth: string | null;
  department: string | null;
  position: string | null;
  /** YYYY-MM-DD */
  hireDate: string | null;
  resignDate: string | null;
}

/**
 * 발급한 확인서의 내용 — `Document.meta` 에 그대로 남긴다.
 *
 * 본인이 슬랙에서 확인서를 다시 받을 때 **이 기록으로 같은 문서를 다시 만든다**(PDF 파일은 저장하지 않는다 — 서버리스에
 * 쓸 수 있는 경로가 없다). 그래서 문서에 찍히는 것은 전부 여기 있어야 하고, 발급 뒤에 휴가 기록·직원 정보가 바뀌어도
 * 이미 발급한 확인서는 그때의 내용으로 나온다. 회사 정보·인감은 그때그때 설정에서 읽는다.
 */
export interface LeaveCertSnapshot {
  v: 1;
  title: string;
  serial: string;
  /** YYYY-MM-DD (KST) */
  issueDate: string;
  submitTo: string | null;
  purpose: string;
  employee: LeaveCertEmployee;
  rows: LeaveCertRow[];
  totalsLabel: string;
  statement: string;
  /** 반차가 들어 있는가 — 「반차는 연차유급휴가 0.5일」 풀이를 붙인다 */
  hasHalf: boolean;
  /** 무엇을 골랐는가 — 어느 기록이었는지 되짚는 용도(사유는 남기지 않는다) */
  items: { key: string; date: string; kindLabel: string; days: number; time: string | null }[];
}

export function buildLeaveCertSnapshot(args: {
  employee: LeaveCertEmployee;
  picked: LeaveCertDay[];
  submitTo: unknown;
  purpose: unknown;
  serial: string;
  issueDate: string;
}): LeaveCertSnapshot {
  const totals = certTotals(args.picked);
  return {
    v: 1,
    title: leaveCertTitle(args.picked),
    serial: args.serial,
    issueDate: args.issueDate,
    submitTo: cleanCertText(args.submitTo) || null,
    purpose: cleanCertText(args.purpose) || LEAVE_CERT_DEFAULT_PURPOSE,
    employee: args.employee,
    rows: certRows(args.picked),
    totalsLabel: totalsLabel(totals),
    statement: leaveCertStatement(args.picked),
    hasHalf: args.picked.some((d) => d.half && d.annual),
    items: args.picked.map((d) => ({ key: d.key, date: d.date, kindLabel: d.kindLabel, days: d.days, time: d.time })),
  };
}

/** 저장해 둔 기록 → 스냅샷. 모양이 다르면 null(다른 문서의 기록으로 확인서를 만들지 않는다) */
export function readLeaveCertSnapshot(meta: unknown): LeaveCertSnapshot | null {
  let m: any = meta;
  if (typeof meta === "string") {
    try {
      m = JSON.parse(meta);
    } catch {
      return null;
    }
  }
  if (!m || typeof m !== "object" || m.v !== 1) return null;
  const text = (x: unknown) => typeof x === "string";
  if (!text(m.title) || !text(m.serial) || !isYmd(m.issueDate) || !text(m.purpose)) return null;
  if (!text(m.totalsLabel) || !text(m.statement)) return null;
  if (m.submitTo != null && !text(m.submitTo)) return null;
  if (!m.employee || !text(m.employee.name)) return null;
  if (!Array.isArray(m.rows) || !m.rows.length) return null;
  for (const r of m.rows)
    if (!r || !isYmd(r.from) || !isYmd(r.to) || !text(r.kindLabel) || typeof r.days !== "number") return null;
  return {
    v: 1,
    title: m.title,
    serial: m.serial,
    issueDate: m.issueDate,
    submitTo: m.submitTo ?? null,
    purpose: m.purpose,
    employee: {
      name: m.employee.name,
      birth: m.employee.birth ?? null,
      department: m.employee.department ?? null,
      position: m.employee.position ?? null,
      hireDate: m.employee.hireDate ?? null,
      resignDate: m.employee.resignDate ?? null,
    },
    rows: m.rows.map((r: any) => ({ from: r.from, to: r.to, kindLabel: r.kindLabel, days: r.days, time: r.time ?? null })),
    totalsLabel: m.totalsLabel,
    statement: m.statement,
    hasHalf: m.hasHalf === true,
    items: Array.isArray(m.items)
      ? m.items.map((i: any) => ({
          key: String(i?.key ?? ""),
          date: String(i?.date ?? ""),
          kindLabel: String(i?.kindLabel ?? ""),
          days: Number(i?.days ?? 0),
          time: i?.time ?? null,
        }))
      : [],
  };
}

/* ───────────────────────── 본인 슬랙 DM ───────────────────────── */

/** `2026년 12월 9일 (수) 반차 0.5일 (14시~18시)` */
export function certRowLine(r: LeaveCertRow): string {
  return `${certDateLabel(r.from, r.to)} ${r.kindLabel} ${daysLabel(r.days)}${r.time ? ` (${r.time})` : ""}`;
}

/** DM 에 늘어놓는 줄 수 — 넘치면 「외 N건」으로 접는다 */
const DM_ROWS = 6;

// 관리자가 적은 글(반차 사용시간)이 슬랙 명령으로 읽히지 않게 한다
const slackText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * 발급 안내 — 본인에게만 간다.
 *
 * **제출처·용도는 싣지 않는다.** 슬랙은 국외 서버를 거치는 곳이고(개인정보 처리위탁 안내의 이전 항목은 「연차 신청 내역」
 * 까지다), 어느 보험사에 내는지는 문서에만 있으면 된다. 휴가 날짜는 어느 확인서인지 알아보라고 적는다.
 */
export function leaveCertDmText(s: LeaveCertSnapshot): string {
  const lines = s.rows.slice(0, DM_ROWS).map((r) => `• ${slackText(certRowLine(r))}`);
  if (s.rows.length > DM_ROWS) lines.push(`• 외 ${s.rows.length - DM_ROWS}건`);
  return [
    `📄 *${s.title}가 발급되었습니다*`,
    ...lines,
    `_발급일 ${s.issueDate.replace(/-/g, ".")} · 발급번호 ${s.serial}_`,
    "",
    "아래 버튼을 누르면 PDF 를 받을 수 있는 링크를 이 대화방으로 보내 드립니다(본인 전용 · 15분간 유효). 필요할 때 다시 눌러도 됩니다.",
  ].join("\n");
}

export function leaveCertDmBlocks(s: LeaveCertSnapshot, documentId: number): any[] {
  return [
    { type: "section", text: { type: "mrkdwn", text: leaveCertDmText(s) } },
    {
      type: "actions",
      elements: [
        {
          type: "button",
          style: "primary",
          text: { type: "plain_text", text: "확인서 받기 (PDF)" },
          action_id: LEAVE_CERT_ACTION,
          value: String(documentId),
        },
      ],
    },
  ];
}

/** 버튼을 누른 본인에게 보내는 링크 */
export function leaveCertLinkText(s: LeaveCertSnapshot, url: string): string {
  return `📄 ${s.title} (발급번호 ${s.serial})\n<${url}|PDF 열기> — 본인 전용 링크이며 15분 뒤 만료됩니다. 만료되면 위의 *확인서 받기* 버튼을 다시 눌러 주세요.`;
}

/* ───────────────────────── 본인 슬랙 전달 — 보낼 수 있는가 ───────────────────────── */

export type LeaveCertSlackStatus = "SENT" | "OFF" | "NOT_LINKED" | "NOT_CONFIGURED" | "NO_LINK" | "FAILED";
export interface LeaveCertSlackResult {
  status: LeaveCertSlackStatus;
  /** 실패했을 때 — 무엇을 하면 되는지(슬랙 오류를 풀어 쓴 말) */
  hint?: string;
}

/**
 * 발급 안내 DM 을 보낼 것인가.
 *
 * **PDF 를 슬랙에 올리지 않는다** — 파일을 올리려면 앱에 권한(`files:write`)을 더하고 다시 설치해야 하고, 개인정보가 든
 * 문서가 슬랙(국외 서버)에 남는다. 대신 지금 권한(`chat:write`)으로 **버튼이 달린 DM** 을 보내고, 본인이 누르면
 * 15분짜리 본인 전용 링크를 준다(방학 신청 문서와 같은 방식). 그래서 **링크를 만들 수 없으면 DM 도 보내지 않는다** —
 * 눌러도 열리지 않는 버튼이 된다.
 */
export function leaveCertSlackPlan(v: {
  /** 관리자가 '본인 슬랙으로 보내기' 를 골랐는가 */
  notify: boolean;
  slackUserId: string | null | undefined;
  /** 앱에 슬랙이 연결돼 있는가 */
  configured: boolean;
  /** 본인용 링크를 서명할 수 있는가(SESSION_SECRET) */
  linkReady: boolean;
}): "SEND" | Exclude<LeaveCertSlackStatus, "SENT" | "FAILED"> {
  if (!v.notify) return "OFF";
  if (!(v.slackUserId ?? "").trim()) return "NOT_LINKED";
  if (!v.configured) return "NOT_CONFIGURED";
  if (!v.linkReady) return "NO_LINK";
  return "SEND";
}

const HAND_OVER = "열린 PDF 를 직접 전달해 주세요.";

/** 발급 결과에 덧붙이는 안내 — 관리자 화면에 띄운다. 보내지 않기로 한 것(OFF)은 안내하지 않는다 */
export function leaveCertSlackNotice(r: LeaveCertSlackResult, name: string): string | null {
  switch (r.status) {
    case "OFF":
      return null;
    case "SENT":
      return `${name}님의 슬랙 DM 으로 확인서 안내를 보냈습니다 — 본인이 버튼을 눌러 PDF 를 받습니다.`;
    case "NOT_LINKED":
      return `${name}님은 슬랙 연동이 없어 DM 을 보내지 못했습니다. ${HAND_OVER}`;
    case "NOT_CONFIGURED":
      return `슬랙이 연결돼 있지 않아 DM 을 보내지 못했습니다. ${HAND_OVER}`;
    case "NO_LINK":
      return `본인용 링크를 만들 수 없어(서버 설정 필요) DM 을 보내지 않았습니다. ${HAND_OVER}`;
    case "FAILED":
      return `확인서는 발급되었습니다. 다만 슬랙 DM 발송에 실패했습니다${r.hint ? ` — ${r.hint}` : "."} ${HAND_OVER}`;
  }
}

/** `연차휴가사용확인서_홍길동.pdf` */
export function leaveCertFilename(s: Pick<LeaveCertSnapshot, "title" | "employee">): string {
  return `${s.title.replace(/\s+/g, "")}_${s.employee.name}.pdf`;
}
