/**
 * 매월 15일자 학생 수 — 학생카드에서 받아 인센티브를 자동 산정한다 (순수 함수 · 약속).
 *
 * 인원 기준 인센티브의 학생 수는 두 가지 방식으로 정해진다(`Contract.incCountMethod`).
 *   · 회차 비례 가중 인원(null/"WEIGHTED") — 학생카드의 부원장 확인 명단(lib/student-card-incentive.ts)
 *   · **매월 15일 현재 인원("SNAPSHOT15")** — 이 파일. 그 달 15일 하루의 인원이 그 달의 학생 수다.
 *
 * 15일자 인원은 대상이 둘이다(`Contract.incScope`).
 *   · 담당 원생(null/"OWN") — 그 선생님이 15일에 맡고 있던 학생 수
 *   · 학원 전체("ACADEMY") — 15일의 학원 전체 재원생 수(교수부장)
 *
 * **세는 규칙은 학생카드가 정한다.** HR 은 받은 숫자를 그대로 쓰고 다시 세지 않는다 — 누가 재원생인지
 * (정규반·담임 배정·응시반 제외…)를 두 곳에 적어 두면 반드시 어긋난다. 그래서 응답에 실려 오는
 * `basis`(무엇을 셌는지)를 함께 저장해 화면에 보여 준다.
 *
 * **HR 이 받으러 간다**(학생카드가 보내오지 않는다). 15일이 지난 뒤(16일부터) 크론이 한 번 받아 두고,
 * 급여를 산정할 때 저장된 값이 없으면 그 자리에서 받는다. 사람이 누르는 버튼도 같은 길이다.
 * 부원장 확인을 거치는 명단 연동과 달리 사람 손이 들어가지 않는 숫자라 확인 절차가 없다.
 */
import { z } from "zod";

/** 인원을 세는 날 — 매월 15일 */
export const SNAPSHOT_DAY = 15;
/** 학생카드의 창구 — 서명에도 이 경로가 들어간다(학생카드 쪽 상수와 같아야 한다) */
export const HEADCOUNT_PATH = "/api/integrations/hr-incentive/headcount";

export type HeadcountScope = "ACADEMY" | "OWN";

const pad2 = (n: number) => String(n).padStart(2, "0");
export const monthKey = (year: number, month: number) => `${year}-${pad2(month)}`;
/** 그 달의 기준일 — YYYY-MM-15 */
export const snapshotAsOf = (year: number, month: number) => `${monthKey(year, month)}-${pad2(SNAPSHOT_DAY)}`;

/**
 * 받아 올 수 있는가 — **15일이 지나야** 한다(오늘 > 기준일, KST).
 * 15일 당일의 숫자는 그날 입·퇴원 처리가 끝나기 전이라 아직 움직인다. 그 값을 받아 두면 다음 날의 숫자와 달라진다.
 */
export const snapshotReady = (year: number, month: number, todayYmd: string) => todayYmd > snapshotAsOf(year, month);

/** 15일자 인원으로 산정하는 계약인가 — 월급+인센티브이고 산정 방식이 "매월 15일 현재 인원" */
export function usesSnapshot15(terms: { payScheme?: string | null; incCountMethod?: string | null }): boolean {
  return terms.payScheme === "INCENTIVE" && terms.incCountMethod === "SNAPSHOT15";
}

export const snapshotScopeOf = (terms: { incScope?: string | null }): HeadcountScope =>
  terms.incScope === "ACADEMY" ? "ACADEMY" : "OWN";

/** 저장 열쇠 — 학원 전체는 한 줄, 담당 원생은 직원마다 한 줄 */
export const headcountKey = (scope: HeadcountScope, employeeId: number) =>
  scope === "ACADEMY" ? "ACADEMY" : `T:${employeeId}`;

export const headcountKeyOf = (emp: { id: number; incScope?: string | null }) =>
  headcountKey(snapshotScopeOf(emp), emp.id);

/* ── 계약 저장값 정리 ─────────────────────────────────────────────────────── */

/**
 * 인센티브의 산정 대상·방식을 저장할 모양으로 정리한다 — 신규 계약·조건 수정·직원 등록이 같은 함수를 쓴다.
 *   · 월급+인센티브가 아니면 둘 다 비운다(뜻 없는 값이 남지 않게).
 *   · 학원 전체(ACADEMY)는 방식을 안 고르면 "매월 15일"(예전부터의 기본값).
 *   · 담당 원생은 "매월 15일" 을 고른 때만 남기고, 그 밖에는 비운다(= 회차 비례 가중 — 명단).
 */
export function normalizeIncCount(input: {
  incentive: boolean;
  incScope?: unknown;
  incCountMethod?: unknown;
}): { incScope: string | null; incCountMethod: string | null } {
  if (!input.incentive) return { incScope: null, incCountMethod: null };
  const academy = input.incScope === "ACADEMY";
  const method = input.incCountMethod === "SNAPSHOT15" || input.incCountMethod === "WEIGHTED" ? input.incCountMethod : null;
  if (academy) return { incScope: "ACADEMY", incCountMethod: method ?? "SNAPSHOT15" };
  return { incScope: null, incCountMethod: method === "SNAPSHOT15" ? "SNAPSHOT15" : null };
}

/* ── 학생카드 응답 ────────────────────────────────────────────────────────── */

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const studentRow = z.object({
  studentId: z.number().int().positive(),
  name: z.string().min(1).max(100),
  className: z.string().max(300).default(""),
  school: z.string().max(100).default(""),
});
const teacherRow = z.object({
  teacher: z.string().min(1).max(100),
  /** 그 이름의 담임이 학생카드에 있는가 — 없으면 0명이 '학생이 없다' 가 아니라 '이름이 안 맞는다' 일 수 있다 */
  found: z.boolean(),
  count: z.number().int().min(0).max(100000),
  students: z.array(studentRow).max(5000),
});
export const headcountResponseSchema = z.object({
  ok: z.literal(true),
  version: z.literal(1),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  asOf: ymd,
  /** 기준일이 지났는가(학생카드의 오늘 기준) */
  final: z.boolean(),
  generatedAt: z.string().min(1).max(40),
  /** 무엇을 셌는지 — 그대로 저장해 화면에 보여 준다 */
  basis: z.object({ academy: z.string().max(1000), teacher: z.string().max(1000) }),
  academy: z.object({ count: z.number().int().min(0).max(1000000) }).nullable(),
  teachers: z.array(teacherRow).max(500),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
});
export type HeadcountResponse = z.infer<typeof headcountResponseSchema>;

/** 서명·대조에 쓰는 본문 — 학생카드가 같은 모양으로 해시한다(키 순서와 무관하게 정렬해 직렬화한다) */
export const headcountHashSource = (r: Pick<HeadcountResponse, "month" | "asOf" | "academy" | "teachers">) => ({
  month: r.month,
  asOf: r.asOf,
  academy: r.academy,
  teachers: r.teachers,
});

export interface HeadcountRequest {
  month: string;
  /** 담당 원생 수를 물을 선생님 이름(HR 명부의 성명) */
  teachers: string[];
  /** 학원 전체 인원도 물을 것인가 */
  academy: boolean;
}

/**
 * 응답이 **물은 것에 대한 답인지** 본다 — 달·기준일·선생님 목록이 요청과 같아야 하고, 인원은 명단 수와 같아야 한다.
 * 다른 달의 숫자나 일부만 온 답으로 급여를 산정하지 않는다. 문제가 있으면 까닭을 돌려준다(없으면 null).
 */
export function headcountResponseProblem(req: HeadcountRequest, res: HeadcountResponse, asOf: string): string | null {
  if (res.month !== req.month || res.asOf !== asOf) return "학생카드가 다른 달의 자료를 돌려주었습니다.";
  if (!res.final) return "학생카드 기준으로 아직 15일이 지나지 않았습니다.";
  if (req.academy && !res.academy) return "학원 전체 인원이 응답에 없습니다.";
  const asked = [...new Set(req.teachers)].sort();
  const got = res.teachers.map((t) => t.teacher).sort();
  if (asked.length !== got.length || asked.some((t, i) => t !== got[i])) return "요청한 선생님 목록과 응답이 다릅니다.";
  for (const t of res.teachers) {
    if (t.count !== t.students.length) return `${t.teacher} 선생님의 인원과 명단 수가 다릅니다.`;
    if (new Set(t.students.map((s) => s.studentId)).size !== t.students.length)
      return `${t.teacher} 선생님 명단에 같은 학생이 두 번 있습니다.`;
  }
  return null;
}

/* ── 화면·명세서 문구 ─────────────────────────────────────────────────────── */

export interface HeadcountInfo {
  scope: HeadcountScope;
  asOf: string;
  count: number;
  /** 받은 때(KST 표기) */
  fetchedAt?: string | null;
  basis?: string | null;
  /** 학생카드에 그 이름의 담임이 없었다 */
  notFound?: boolean;
}

const mdKo = (asOf: string) => `${Number(asOf.slice(5, 7))}월 ${Number(asOf.slice(8, 10))}일`;

/** 「12월 15일 현재 담당 재원생」 · 「12월 15일 현재 학원 전체 재원생」 */
export const headcountSubject = (scope: HeadcountScope, asOf: string) =>
  `${mdKo(asOf)} 현재 ${scope === "ACADEMY" ? "학원 전체 재원생" : "담당 재원생"}`;

/** 급여 화면의 칩 — 「15일 43명」 */
export const headcountChip = (count: number) => `${SNAPSHOT_DAY}일 ${count.toLocaleString("ko-KR")}명`;

/** 아직 받지 못한 달의 안내 — 왜 없는지 갈라 적는다 */
export function headcountMissingText(year: number, month: number, todayYmd: string): string {
  return snapshotReady(year, month, todayYmd)
    ? `${SNAPSHOT_DAY}일자 인원 미수신 — 「학생카드 ${SNAPSHOT_DAY}일자 인원」으로 받아 오세요`
    : `${month}월 ${SNAPSHOT_DAY}일이 지난 뒤(${month}월 ${SNAPSHOT_DAY + 1}일부터) 받아 올 수 있습니다`;
}
