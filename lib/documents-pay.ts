// 급여명세서 / 사업소득명세서 / 각종 증명서 템플릿

import { won, wonUnit, ymd, ymdKo, josa, hoursLabel } from "./format";
import { INCOME_TYPE_LABEL } from "./constants";
import { logoImg, stampImg, type DocCompany, type DocEmployee } from "./documents";
import { carryoverNotice, type CarryoverInfo } from "./leave-payout";
import { countLabel } from "./incentive-tiers";
import { headcountSubject } from "./student-headcount";
import { ratioPctLabel } from "./non-compete";
import { recordSplit, type BizPayer } from "./ratio-employee";
import {splitNonCompeteStatement,NON_COMPETE_STATEMENT_NAME,type NonCompeteHistory} from './non-compete-statement';
import { certDateLabel, daysLabel, type LeaveCertSnapshot } from "./leave-certificate";
import {
  readUnpaidLeaveMeta,
  unpaidSpansLabelKo,
  leaveSpansByKind,
  leaveWordOf,
  leavePayRows,
  leavePayDetailLines,
  hasWorkdayBasis,
  LEAVE_WORKDAY_PAYSLIP_NOTE,
  LEAVE_KIND_LABEL,
} from "./unpaid-leave";
import { readProbationMeta } from "./probation-pay";
import { certHours } from "./work-schedule-text";
import {
  summarizeIncentive,
  summarizeRevenueShare,
  isRevenueRoster,
  STUDENT_STATUS_LABEL,
  type RosterStudent,
} from "./incentive";

export interface DocPayroll {
  year: number;
  month: number;
  incomeType: string;
  payScheme?: string;
  workedHours?: number | null;
  extraHours?: number;
  overtimeHours?: number;
  nightHours?: number;
  holidayHours?: number;
  holidayOverHours?: number;
  baseP: number;
  extraP: number;
  overtimeP: number;
  nightP: number;
  holidayP: number;
  weeklyHolidayP: number;
  positionP: number;
  mealP: number;
  carP: number;
  /** 경업금지 보상금 — 월 지급 총액 안에서 임금 항목과 구분한 몫(근로계약서 제8조). 통상시급·퇴직급여 산정에는 넣지 않는다. 없으면 0 */
  nonCompeteP?: number;
  incentiveP: number;
  bonusP: number;
  /**
   * 유급휴직 급여·휴업수당 — 휴직·휴업 기간에 정상 급여 대신 따로 지급한 몫(없던 기록은 0).
   * 줄 이름(휴업수당 / 유급휴직 급여)과 계산식은 산정 때 남긴 근거(`breakdown.unpaidLeave`)에서 읽는다.
   */
  leavePayP?: number;
  unusedLeaveP: number;
  /** 연차미사용수당 일수 — 명세서 각주에 계산식을 적기 위해서만 쓴다. 음수 = 초과 사용 정산 */
  unusedLeaveDays?: number | null;
  gross: number;
  pensionD: number;
  employmentD: number;
  healthD: number;
  longTermD: number;
  incomeTaxD: number;
  localTaxD: number;
  retentionD: number;
  parkingD: number;
  /** 직원 정보의 월 정기주차 비용 — 명세서에 '× 50%' 근거를 적기 위해서만 쓴다 */
  parkingFee?: number | null;
  expenseD: number;
  otherD: number;
  otherItems?: string | null; // 기타공제 세부 항목 JSON [{name, amount}]
  totalDeduct: number;
  net: number;
  hourlyWage: number;
  prorationRatio?: number;
  weeklyHolidayHours?: number | null; // 시급제 주휴시간(월 합계, 시간기록표 기반)
  breakdown?: string | null; // 산출 근거 JSON {notes, baseApplied, blend}
  /** 정정 발급 차수 — 0 이면 원본. 1 이상이면 명세서에 '정정 발급' 을 찍는다 */
  reissueCount?: number | null;
  /** 최초 발급일 — 정정본에 함께 찍어 앞서 교부된 것과 대조할 수 있게 한다 */
  firstSentAt?: Date | string | null;
  /** 그 달에 수당 대신 다음 기간으로 이월한 미사용 연차 — 있으면 명세서에 그 사실을 적는다 */
  leaveCarryover?: CarryoverInfo | null;
  /** 비율제 근로계약으로 산정한 기록 — 기본급 자리를 '비율급' 으로 적는다 */
  ratioEmployee?: boolean | null;
  /**
   * 비율제 근로자의 근로소득 상한 초과분 — `gross` 안의 일부지만 이 회사의 임금이 아니다.
   * 임금명세서에서는 빼고, 별도 사업장의 「사업소득 지급명세서」(bizIncomeSlipHtml)에 싣는다.
   */
  bizIncomeP?: number | null;
  bizTaxD?: number | null;
  bizLocalTaxD?: number | null;
}

function esc(s: any): string {
  if (s == null) return "";
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function head(c: DocCompany, extra = ""): string {
  return `<div class="company-head">
    <div class="cbrand">${logoImg(c)}
      <div><div class="cname">${esc(c.name)}</div>
        <div class="cmeta">대표 ${esc(c.ceo)} · 사업자등록번호 ${esc(c.bizNo)}<br/>${esc(c.address)}${c.phone ? ` · ${esc(c.phone)}` : ""}</div></div>
    </div>
    <div style="text-align:right">${extra}</div>
  </div>`;
}

/**
 * 비율제 근로계약 기록의 **그 달 비율급 전체**(근로계약서 제4조 ① 산식 금액 또는 §47 보장급 — 식대·차량유지비와
 * 별도 사업장 몫을 가르기 전).
 *
 * v1.58.2 부터 식대·차량유지비(비과세)는 비율급 **안에서** 떼므로 기록의 `baseP` 는 그만큼 준 나머지이고,
 * 전체는 산정이 남긴 `breakdown.ratioPay.total` 에 있다. 그 값이 없는 옛 기록은 식대를 비율급 위에 얹던
 * 때의 것이라 `baseP` 가 곧 비율급 전체다.
 */
export function ratioPayTotalOf(p: Pick<DocPayroll, "baseP" | "breakdown">): number {
  try {
    const t = p.breakdown ? JSON.parse(p.breakdown)?.ratioPay?.total : null;
    if (typeof t === "number" && Number.isFinite(t)) return t;
  } catch {}
  return p.baseP;
}

/**
 * 명세서의 통상시급 각주(비율제 근로계약) — 근로계약서 제4조 ③ 과 **같은 식을 금액 그대로** 적는다:
 * 「통상시급 X원 = (비율급 + 식대 = Y원) ÷ 월 소정근로시간 N시간」.
 *
 * 수당의 기준이 되는 금액은 **이 회사가 그 달 지급하는 임금**(이 회사 몫 비율급 — 식대·차량유지비 포함)이다.
 * **경업금지 보상금은 식에 넣지 않는다**(2026-11 결정 — v1.59.2): 보상금은 근로의 대가가 아니라 경업금지 의무의
 * 대가라, 어떤 경우에도 임금(근로소득)의 모양으로 적지 않는다. 연장·휴일수당 같은 수당 자체도 들지 않는다.
 *  · 식의 항은 **위 표의 줄 이름과 금액 그대로**다 — 명세서만 보고 검산할 수 있고, 어느 줄이 기준에 드는지
 *    (보상금·수당 줄은 들지 않는다)가 그대로 읽힌다.
 *  · 줄의 합이 산정이 남긴 분자와 맞을 때만 그렇게 적는다. 어긋나면 분자만 적는다 — 맞지 않는 식을 문서에 남기지
 *    않는다. 보상금을 분자에 넣던 때(v1.59.1)에 산정한 기록이 여기에 든다(다시 산정하면 새 식으로 나온다).
 *  · 산정 근거가 없는 옛 기록(v1.59.0 이하)은 식을 숫자 없이 적는다(예전 문장 그대로).
 */
function ratioHourlyNote(p: DocPayroll, bizPart: number): string {
  const use = `연장·휴일·야간수당과 연차수당의 기준입니다.`;
  const basis = ratioHourlyBasisOf(p);
  if (!basis)
    return `통상시급 ${won(p.hourlyWage)}원은 그 달 임금 ÷ 월 소정근로시간 환산이며(근로기준법 시행령 §6②6), ${use}`;
  // 줄 이름은 짧게(「비율급(근로소득분)」의 꼬리표는 뗀다 — 괄호가 겹쳐 읽기 어렵다)
  const parts: [string, number][] = [
    ["비율급", p.baseP - bizPart],
    ["식대", p.mealP || 0],
    ["차량유지비", p.carP || 0],
  ];
  const shown = parts.filter(([, v]) => v > 0);
  const sum = shown.reduce((a, [, v]) => a + v, 0);
  const terms = shown.map(([k, v]) => `${k} ${won(v)}원`).join(" + ");
  const numerator =
    sum !== basis.wage || !shown.length
      ? `이 달 산정 기준액 ${won(basis.wage)}원`
      : shown.length > 1
        ? `(${terms} = ${won(basis.wage)}원)`
        : terms;
  // 보상금 줄이 식에 없는 까닭은 아래 「경업금지 보상금」 각주가 적는다(근로의 대가가 아니라 통상시급에 넣지 않는다)
  return `통상시급 ${won(p.hourlyWage)}원 = ${numerator} ÷ 월 소정근로시간 ${hoursLabel(
    basis.hours
  )}시간(주휴시간 포함)이며(근로계약서 제4조 · 근로기준법 시행령 §6②6), ${use}`;
}

/**
 * 비율제 근로자의 **통상시급 산정 근거** — 급여 산정이 남긴 분자(`wage`: 그 달 이 회사가 지급하는 임금 = 이 회사 몫
 * 비율급[식대 포함]. 경업금지 보상금은 들어가지 않는다)와 분모(`hours`: 월 환산시간).
 * 근로계약서 제4조 ③ 이 적는 식이고, 명세서가 「통상시급 = X원 ÷ N시간」을 다시 짓지 않고 이 값을 적는다.
 * 근거가 없는 옛 기록(v1.59.0 이하)이나 값이 어긋난 기록은 null — 그때는 식을 숫자 없이 적는다.
 */
export function ratioHourlyBasisOf(p: Pick<DocPayroll, "breakdown">): { wage: number; hours: number } | null {
  try {
    const rp = p.breakdown ? JSON.parse(p.breakdown)?.ratioPay : null;
    const wage = rp?.hourlyBase;
    const hours = rp?.hourlyHours;
    if (typeof wage === "number" && typeof hours === "number" && wage > 0 && hours > 0) return { wage, hours };
  } catch {}
  return null;
}

/** 식대·차량유지비가 비율급 **안에** 든 기록인가(v1.58.2 부터의 비율제 근로계약 기록) — 명세서 각주가 갈린다 */
function ratioNonTaxInside(p: Pick<DocPayroll, "breakdown">): boolean {
  try {
    return typeof (p.breakdown ? JSON.parse(p.breakdown)?.ratioPay?.total : null) === "number";
  } catch {
    return false;
  }
}

/**
 * 비율급 **안에서** 비과세로 구분해 실은 식대·차량유지비의 합 — 산정 내역서가 「이 비율급에는 식대가 포함되어
 * 있다」고 적는 데 쓴다. 식대를 비율급 위에 얹던 옛 기록이나 비과세분이 없는 달은 0.
 */
export function ratioNonTaxInsideOf(p: Pick<DocPayroll, "mealP" | "carP" | "breakdown">): number {
  return ratioNonTaxInside(p) ? Math.max((p.mealP || 0) + (p.carP || 0), 0) : 0;
}

/**
 * 그 달 근로소득 상한의 기준 — 급여 산정이 남긴 값(`breakdown.wageCap`)을 쓴다(나중에 계약이 바뀌어도 그 달
 * 기준이 남는다). 그 값이 없는 옛 기록(v1.58.0 이전 — 상한이 비율급에만 걸렸다)은 비율급 − 별도 사업장 몫으로 되짚는다.
 * 별도 사업장 몫이 없는 달은 null.
 */
export function wageCapOf(
  p: Pick<DocPayroll, "bizIncomeP" | "baseP" | "breakdown">
): { cap: number; withNonCompete: boolean } | null {
  const biz = Math.max(Math.round(p.bizIncomeP ?? 0), 0);
  if (!biz) return null;
  let wc: any = null;
  try {
    wc = p.breakdown ? JSON.parse(p.breakdown)?.wageCap ?? null : null;
  } catch {
    wc = null;
  }
  if (wc && typeof wc.cap === "number" && wc.cap > 0) return { cap: wc.cap, withNonCompete: wc.withNonCompete === true };
  return { cap: ratioPayTotalOf(p) - biz, withNonCompete: false };
}

/** 시급제 휴일근로 날짜별 근거 — 산정 때 저장한 breakdown.holidayWork 를 그대로 편다 */
function holidayWorkNote(bd: any): string {
  const days: Array<{ date: string; kind: string; hours: number; overHours: number }> = bd?.holidayWork?.days ?? [];
  if (!days.length) return "";
  const n = (x: number) => (Number.isInteger(x) ? String(x) : String(Math.round(x * 100) / 100));
  const items = days.map(
    (d) =>
      `${Number(d.date.slice(5, 7))}/${Number(d.date.slice(8))}(${d.kind === "HOLIDAY" ? "공휴일" : "일"}) ${n(d.hours)}시간` +
      (d.overHours ? ` + 8시간 초과 ${n(d.overHours)}시간` : "")
  );
  return `<div class="small">· 휴일근로 내역: ${esc(items.join(" · "))}</div>`;
}

/* ============================ 급여명세서 / 사업소득명세서 ============================ */
export function payslipHtml(args: {
  employee: DocEmployee;
  payroll: DocPayroll;
  company: DocCompany;
  payDate?: Date;
  /** 별도 사업장 — 근로소득 상한을 넘은 비율급을 사업소득으로 지급하는 곳(있을 때 상호를 적는다) */
  bizPayer?: BizPayer | null;
  /** 보상금은 별도 명세서로 발급하고 이 명세서의 항목·합계에서 제외한다. */
  separateNonCompete?:boolean;
}): string {
  const { employee: e, payroll: p, company: c } = args;
  const isFree = p.incomeType === "FREELANCE";
  const title = isFree ? "사업소득 지급명세서" : args.separateNonCompete ? "근로소득 지급명세서" : "임금명세서";
  const payDate = args.payDate ?? new Date();
  // 비율제 근로계약 — 기본급 자리가 비율급(성과급)이다. 근로소득 상한을 넘은 몫은 이 회사의 임금이
  // 아니므로 이 명세서에서 빼고(합계도 근로분만) 별도 사업장의 사업소득 지급명세서로 넘긴다.
  const ratioWorker = p.payScheme === "RATIO" && p.ratioEmployee === true;
  const split = recordSplit(p);
  const separated=args.separateNonCompete?splitNonCompeteStatement(p):null;
  const displayed=separated?.main ?? split.wage;
  const bizPart = split.biz?.gross ?? 0;
  const baseLabel = ratioWorker ? (bizPart ? "비율급(근로소득분)" : "비율급") : "기본급";
  // 보상금의 회계 분류와 공제 설정을 문서의 항목명에 섞지 않는다.
  const ncLabel = "경업금지 보상금";

  // 유급휴직 급여·휴업수당 — 기본급 바로 아래에 구분별로 적는다(그 기간의 기본급 대신 나간 돈이다).
  // 줄 이름은 산정 때 남긴 근거에서 읽고, 근거와 금액이 맞지 않으면 한 줄로 적는다(`leavePayRows`)
  const leaveRows = leavePayRows(readUnpaidLeaveMeta(p.breakdown), p.leavePayP ?? 0);

  const payRows = (
    [
      [baseLabel, p.baseP - bizPart],
      ...leaveRows,
      ["추가근로수당", p.extraP],
      ["연장근로수당", p.overtimeP],
      ["야간근로수당", p.nightP],
      // 시급제는 휴일근로시간의 기본 시급분이 기본급에 이미 들어 있어 이 칸은 가산분뿐이다
      [p.payScheme === "HOURLY" ? "휴일근로 가산수당" : "휴일근로수당", p.holidayP],
      ["주휴수당", p.weeklyHolidayP],
      ["직책수당", p.positionP],
      ["식대(비과세)", p.mealP],
      ["차량유지비(비과세)", p.carP],
      [ncLabel, args.separateNonCompete?0:p.nonCompeteP ?? 0],
      ["인센티브", p.incentiveP],
      ["상여금", p.bonusP],
      ["연차미사용수당", p.unusedLeaveP],
    ] as [string, number][]
  ).filter(([, v]) => v && v !== 0);

  // 기타공제: 세부 항목이 있으면 이름별로, 없으면 합계 한 줄로 표시
  let otherDedRows: [string, number][] = p.otherD ? [["기타공제", p.otherD]] : [];
  try {
    const arr = p.otherItems ? JSON.parse(p.otherItems) : null;
    if (Array.isArray(arr) && arr.length) {
      otherDedRows = arr.map(
        (it: any) =>
          [String(it?.name || "기타공제"), Math.round(Number(it?.amount) || 0)] as [string, number]
      );
    }
  } catch {}

  const commonDed: [string, number][] = [
    ["퇴직유보금(별도통장)", p.retentionD],
    ["주차비 공제", p.parkingD],
    ["실비 정산", p.expenseD],
    ...otherDedRows,
  ];
  const dedRows: [string, number][] = (
    isFree
      ? ([
          ["소득세(3%)", p.incomeTaxD-(separated?.nonCompete.tax || 0)],
          ["지방소득세(0.3%)", p.localTaxD-(separated?.nonCompete.local || 0)],
          ...commonDed,
        ] as [string, number][])
      : ([
          ["국민연금", p.pensionD],
          ["건강보험", p.healthD],
          ["장기요양보험", p.longTermD],
          ["고용보험", p.employmentD],
          ["근로소득세", p.incomeTaxD],
          ["지방소득세", p.localTaxD],
          ...commonDed,
        ] as [string, number][])
  ).filter(([, v]) => v && v !== 0);

  const maxRows = Math.max(payRows.length, dedRows.length);
  let bodyRows = "";
  for (let i = 0; i < maxRows; i++) {
    const pr = payRows[i];
    const dr = dedRows[i];
    bodyRows += `<tr>
      <td>${pr ? esc(pr[0]) : ""}</td><td class="num">${pr ? won(pr[1]) : ""}</td>
      <td>${dr ? esc(dr[0]) : ""}</td><td class="num">${dr ? won(dr[1]) : ""}</td></tr>`;
  }

  // 시급제: 총 근로시간 = 기본(실입력 또는 기본급÷시급 역산) + 추가 + 연장 + 휴일
  //         야간은 타 시간과 중복되는 '가산'이므로 합계에 미포함(참고 표기만)
  const isHourly = p.payScheme === "HOURLY";
  // 소수 시간 → "39시간 30분" 표기 (분은 반올림, 60분 올림 처리)
  const hm = (n: number) => {
    let h = Math.floor(n);
    let m = Math.round((n - h) * 60);
    if (m === 60) {
      h += 1;
      m = 0;
    }
    return m > 0 ? `${h.toLocaleString("ko-KR")}시간 ${m}분` : `${h.toLocaleString("ko-KR")}시간`;
  };
  let hoursRow = "";
  let holidayNote = "";
  let timeNote = "";

  // 산출 근거(breakdown)는 여러 곳에서 쓰므로 한 번만 읽는다
  let bd: any = null;
  try {
    bd = p.breakdown ? JSON.parse(p.breakdown) : null;
  } catch {}

  // 보강 오버타임 — 첨부 내역서를 보기 전에도 몇 시간이 어떤 구분으로 잡혔는지 명세서 1장에서 알 수 있게.
  // 배수를 항목마다 붙여 두면 내역서가 없는 달에도 어떻게 계산됐는지 스스로 설명이 된다.
  const otParts = [
    (p.extraHours ?? 0) > 0 ? `연장 ${p.extraHours}시간(×1.0)` : "",
    (p.overtimeHours ?? 0) > 0 ? `연장(법정가산) ${p.overtimeHours}시간(×1.5)` : "",
    (p.holidayHours ?? 0) > 0 ? `휴일 ${p.holidayHours}시간(×1.5)` : "",
    (p.holidayOverHours ?? 0) > 0 ? `휴일 8시간초과 ${p.holidayOverHours}시간(×2.0)` : "",
    (p.nightHours ?? 0) > 0 ? `야간 ${p.nightHours}시간(+0.5 가산)` : "",
  ].filter(Boolean);
  // **내역서가 실제로 첨부될 때만** 별첨이라고 적는다.
  // 첨부는 보강 신청 → 실근무 확정을 거친 건(breakdown.overtime.lines)에만 붙는다 —
  // 급여 화면에서 관리자가 시간을 직접 넣은 달은 산정 원장이 없어 붙일 내역서가 없다.
  // 예전엔 이 문구가 조건 없이 찍혀 **없는 별첨을 가리켰다**.
  const hasOtDetail = (bd?.overtime?.lines?.length ?? 0) > 0;
  const otRow =
    !isHourly && otParts.length
      ? `<tr><th>오버타임</th><td colspan="3">${otParts.join(" · ")}${
          hasOtDetail
            ? ` <span class="muted">(산정 근거는 별첨 「보강 오버타임 산정 내역서」)</span>`
            : ` <span class="muted">(통상시급 ${won(p.hourlyWage)}원 기준)</span>`
        }</td></tr>`
      : "";
  // 시간기록표 근거 (체류/휴게/순 근로/연차) — 있으면 명세서에 나눠 적는다
  const ts: any = bd?.timesheet ?? null;

  if (isHourly) {
    const baseHours =
      p.workedHours != null && p.workedHours > 0
        ? p.workedHours
        : p.hourlyWage > 0
        ? p.baseP / p.hourlyWage
        : 0;
    const exH = p.extraHours ?? 0;
    const otH = p.overtimeHours ?? 0;
    const holH = (p.holidayHours ?? 0) + (p.holidayOverHours ?? 0);
    const nightH = p.nightHours ?? 0;
    // 휴일근로시간은 기본 근로시간 **안에** 이미 들어 있다(출퇴근 기록 그대로) — 더하면 두 번 센다
    const total = baseHours + exH + otH;
    const parts = [
      `기본 ${hm(baseHours)}`,
      exH ? `추가 ${hm(exH)}` : "",
      otH ? `연장 ${hm(otH)}` : "",
      holH ? `그중 휴일근로 ${hm(holH)}(가산)` : "",
      nightH ? `야간 ${hm(nightH)}(가산)` : "",
    ].filter(Boolean);
    hoursRow = `<tr><th>총 근로시간</th><td colspan="3"><b>${hm(total)}</b> <span class="muted">( ${parts.join(" · ")} )</span></td></tr>`;

    // 체류시간과 순 근로시간을 나눠 보여 준다 — 출퇴근 기록과 급여 시간이 왜 다른지가 한눈에 보이게
    if (ts) {
      hoursRow =
        `<tr><th>학원 체류시간</th><td>${hm(ts.stayHours)} <span class="muted">(출근~퇴근 ${ts.workedDays}일)</span></td>` +
        `<th>휴게시간</th><td>− ${hm(ts.breakHours)} <span class="muted">(${ts.breakPaid ? "유급" : "무급"})</span></td></tr>` +
        `<tr><th>순 근로시간</th><td><b>${hm(ts.netHours)}</b> <span class="muted">(체류 − 휴게)</span></td>` +
        `<th>연차 유급시간</th><td>${ts.leaveHours > 0 ? `${hm(ts.leaveHours)} <span class="muted">(${ts.leaveDays}일 × ${hm(ts.dailyContractual)})</span>` : "-"}</td></tr>` +
        hoursRow;

      timeNote =
        `<div class="small">· <b>학원 체류시간</b>은 출근~퇴근 기록 그대로이고, 여기서 휴게시간을 뺀 것이 <b>순 근로시간</b>입니다.</div>` +
        `<div class="small">· 휴게시간은 근무일마다 30분이며, 근로계약에 따라 <b>${
          ts.breakPaid ? "유급(급여에 포함)" : "무급(급여에서 제외)"
        }</b>으로 처리됩니다 — 이 명세서의 기본급은 <b>${
          ts.breakPaid ? "체류시간" : "순 근로시간"
        }</b> 기준으로 산정되었습니다.</div>` +
        (ts.leaveHours > 0
          ? `<div class="small">· 연차를 사용한 날은 출근 기록이 없지만 <b>1일 소정근로시간(${hm(
              ts.dailyContractual
            )})을 근무한 것으로 보아 유급</b>으로 산정합니다 (근로기준법 제60조 — 연차휴가는 유급휴가).</div>`
          : "");
    }

    // 주휴수당 계산 과정 표기
    if (p.weeklyHolidayP > 0 && p.hourlyWage > 0) {
      const whHours =
        p.weeklyHolidayHours != null && p.weeklyHolidayHours > 0
          ? p.weeklyHolidayHours
          : p.weeklyHolidayP / p.hourlyWage;
      holidayNote = `<div class="small">· 주휴수당 = 주휴시간 <b>${hm(whHours)}</b> × 시급 ${won(p.hourlyWage)}원 = <b>${won(p.weeklyHolidayP)}원</b>
        &nbsp;(<b>1주 단위</b>로 판정합니다 — 근로기준법 제55조·시행령 제30조·제18조제3항.
        <b>주5일 계약</b>은 계약서에 정해진 근무요일을 모두 채운 주에, <b>주2~4일 계약</b>은
        그 주 근로시간이 15시간 이상인 주에 부여하며, 어느 쪽이든 그 주 내내 근로관계가 있어야 합니다.
        휴게시간 30분은 유급·무급과 관계없이 소정근로시간에서 제외해 판정하므로 아래 급여 산정시간과
        다를 수 있고, 연차 사용일은 1일 소정근로시간을 채운 것으로 봅니다.
        주휴시간 = 1주 소정근로시간 ÷ 5, 주당 최대 8시간)</div>`;
    } else if (p.weeklyHolidayP === 0) {
      holidayNote = `<div class="small">· 주휴수당: 요건(계약 근무요일 개근 또는 주 15시간 이상 근로 +
        1주간 근로관계 존속)을 갖춘 주가 없어 미발생 — 근로기준법 제55조·시행령 제30조·제18조제3항</div>`;
    }
  }

  // ── 기본급 산출 근거 (월중 입·퇴사 일할 / 월중 계약변경 가중) ──
  const blend =
    bd?.blend && Array.isArray(bd.blend.segments) && bd.blend.segments.length >= 2
      ? bd.blend
      : null;
  const baseApplied: number | null =
    typeof bd?.baseApplied === "number" ? bd.baseApplied : null;
  const ratio = p.prorationRatio ?? 1;
  const isMonthlyLike = p.payScheme === "MONTHLY" || p.payScheme === "INCENTIVE";
  // 휴직·휴업 — **이 달 산정에 실제로 쓴** 기간·일수와 유급 구간의 지급 조건(급여 기록에 남긴 근거).
  // 지금의 등록을 다시 읽지 않는다 — 산정한 뒤에 기간·비율을 고쳤어도 이 명세서의 금액은 산정 때의 것이라,
  // 문구도 그때 것이어야 식이 맞는다.
  const unpaid = readUnpaidLeaveMeta(bd);
  // 유급휴직·휴업이 낀 달인가 — 무급휴직만인 달은 v1.63 의 문구 그대로 적는다
  const hasPaidLeave = !!unpaid?.spans.some((sp) => sp.kind);
  const leaveWord = leaveWordOf(unpaid);

  // 수습기간 급여 — **이 달 산정에 남긴 근거**(breakdown.probation. 지금의 계약을 다시 읽지 않는다).
  // 수습기간의 급여를 원래 급여와 다르게 정한 계약만 있다(lib/probation-pay.ts) — 없는 달은 아래가 예전 그대로다.
  const probation = readProbationMeta(bd);
  // 이 달의 가중이 '수습이 끝나 원래 급여로 넘어간 것' 하나뿐인가 — 그때는 계약이 바뀐 것이 아니므로 그렇게 적는다
  const probationBlend =
    !!blend && blend.segments.length === 2 && blend.segments[0].probation === true && !blend.segments[1].probation;

  const basisLines: string[] = [];
  if (blend && p.payScheme !== "RATIO") {
    const segTxt = blend.segments
      .map((s: any) => `${s.probation ? "수습 " : ""}${s.days}일 × ${won(s.baseWage)}원`)
      .join(" &nbsp;+&nbsp; ");
    basisLines.push(
      `<b>${probationBlend ? "수습 종료에 따른 급여 변경" : "월중 계약 변경"}</b> — 적용 ${isHourly ? "시급" : "월 기본급"}(역일수 가중평균): ( ${segTxt} ) ÷ ${blend.totalDays}일 = <b>${won(blend.baseWage)}원</b>` +
        // 수습이 언제 끝났는지 — 그 날까지가 수습기간 급여다(근로계약서 제4조)
        (probationBlend && probation
          ? ` <span class="muted">(근로계약서 제4조 — 수습기간 ${esc(probation.to)} 까지 수습기간 급여, 그 다음 날부터 원래 급여)</span>`
          : "") +
        // 무급휴직이 낀 달의 일수는 '급여가 지급된 날' 이다 — 그 말이 없으면 구간 일수의 합이 왜 한 달이 아닌지 알 수 없다
        (unpaid
          ? ` <span class="muted">(${
              hasPaidLeave ? `${leaveWord}일을 뺀, 정상 급여가 지급된 날 기준` : "무급휴직일을 뺀, 급여가 지급된 날 기준"
            })</span>`
          : "")
    );
  } else if (!blend && p.payScheme !== "RATIO" && Array.isArray(bd?.notes)) {
    // 구조화 데이터가 없는 과거 기록: 산정 당시 남긴 가중 노트를 그대로 표시
    const legacy = bd.notes.find(
      (n: any) => typeof n === "string" && n.startsWith("월중 계약변경")
    );
    if (legacy) {
      basisLines.push(
        `<b>월중 계약 변경</b> — ${esc(String(legacy).replace(/^월중 계약변경 일할가중 적용:\s*/, ""))}`
      );
    }
  }
  // 수습기간 급여로 산정한 달 — 이 달의 지급액이 왜 계약의 원래 급여보다 적은지를 명세서만 보고 알 수 있어야 한다.
  // 수습이 이 달 안에서 끝난 달은 위의 가중 줄이 이미 적었다.
  if (probation && !probationBlend && p.payScheme !== "RATIO") {
    basisLines.push(
      `<b>수습기간 급여</b> — 근로계약서 제4조에 따라 수습기간(${esc(probation.from)} ~ ${esc(probation.to)}) 중에는 ${
        isHourly ? "시급" : "월 급여총액"
      } <b>${won(probation.wage)}원</b>을 적용합니다 <span class="muted">(수습이 끝난 다음 날부터 ${won(
        probation.regular
      )}원)</span>.`
    );
  }
  // 포괄임금(고정OT) — 연장·야간수당 중 얼마가 계약상 약정분인지 밝힌다.
  const fx = bd?.fixed;
  if (isMonthlyLike && fx && (fx.otHours || fx.nightHours)) {
    const hrs = (n: number) => String(Number(n.toFixed(4)));
    const parts = [
      fx.otHours ? `시간외 ${hrs(fx.otHours)}시간` : "",
      fx.nightHours ? `야간 ${hrs(fx.nightHours)}시간` : "",
    ].filter(Boolean);
    basisLines.push(
      `<b>포괄임금(고정) 약정</b> — 근로계약서 제4조에 따라 월 ${parts.join(
        " · "
      )}의 가산수당이 급여에 미리 포함되어 있습니다` +
        (fx.baseHours ? ` (기본급 산정 ${hrs(fx.baseHours)}시간)` : "") +
        `. 약정시간을 초과한 실근로만 통상시급 ${won(p.hourlyWage)}원 기준으로 추가 가산됩니다.`
    );
  }
  /**
   * 월급제 일할의 식 두 줄 — 월중 입·퇴사와 무급휴직이 **같은 식**을 쓴다(머리말만 다르다).
   * `lead` 는 「…(N일/M일」 까지 — 닫는 괄호와 그 뒤는 여기서 붙인다.
   *
   * 곱하는 값(계약 월 급여총액)과 결과(기본급 항목)를 한 등식에 적으면 안 된다 —
   * 포괄임금·식대 포함 체계에서는 총액을 일할한 뒤 약정 연장·야간·식대를 갈라 실으므로
   * "기본급 4,600,000 × 28/31 = 3,704,399" 처럼 **수학적으로 틀린 식**이 찍혔다.
   * 일할 결과는 총액대로 적고, 기본급은 '항목을 가른 잔액' 임을 따로 밝힌다.
   * 총액이 그대로 기본급이 되는 경우(가를 항목이 없음)에만 예전 한 줄 표기를 쓴다.
   */
  const proratedLines = (lead: string, activeDays: number, daysInMonth: number, ratioWord: string) => {
    const baseForCalc = baseApplied ?? (blend ? blend.baseWage : null);
    if (baseForCalc != null) {
      const prorated = Math.round((baseForCalc * activeDays) / daysInMonth);
      if (prorated === p.baseP) {
        basisLines.push(
          `${lead}): ${blend ? "적용 " : ""}기본급 ${won(baseForCalc)}원 × ${activeDays}/${daysInMonth} = <b>${won(p.baseP)}원</b>`
        );
      } else {
        // 총액에서 갈라져 나간 항목들 — 실제로 있는 것만 적는다
        const carved = [
          fx?.otHours ? "약정 연장근로수당" : "",
          fx?.nightHours ? "약정 야간근로수당" : "",
          p.mealP ? "식대(비과세)" : "",
          p.carP ? "차량유지비(비과세)" : "",
          p.nonCompeteP ? "경업금지 보상금" : "",
        ].filter(Boolean);
        basisLines.push(
          `${lead}): ` +
            `${blend ? "적용 " : ""}월 급여총액 ${won(baseForCalc)}원 × ${activeDays}/${daysInMonth} = <b>${won(prorated)}원</b>` +
            (carved.length ? ` <span class="muted">(${carved.join("·")} 포함)</span>` : "")
        );
        basisLines.push(
          `이 총액에서 ${carved.length ? carved.join("·") + "을(를) " : ""}각 항목으로 갈라 실은 잔액이 기본급 <b>${won(p.baseP)}원</b>입니다 — 항목 합계는 일할한 총액과 일치합니다.`
        );
      }
    } else {
      basisLines.push(
        `${lead}, ${ratioWord} ${(ratio * 100).toFixed(1)}%) → 기본급 <b>${won(p.baseP)}원</b>`
      );
    }
    basisLines.push(
      `직책수당 등 월 정액 수당도 동일 비율(${activeDays}/${daysInMonth})로 일할 지급됩니다.`
    );
  };

  if (unpaid) {
    // ── 휴직·휴업 — 역일수 일할. 기간과 일수를 그대로 적어 명세서만 보고 검산할 수 있게 한다 ──
    // 사유는 적지 않는다(내부 기록이다). 월중 입·퇴사와 겹친 달은 재직일수를 함께 적는다.
    // 구분이 섞인 달은 구분마다 기간을 갈라 적는다 — 「무급휴직 11월 3일(1일), 휴업 11월 16일 ~ 11월 30일(15일)」
    const groups = leaveSpansByKind(unpaid.spans);
    const what = groups.length
      ? groups
          .map(
            (g) =>
              `${LEAVE_KIND_LABEL[g.kind]} ${unpaidSpansLabelKo(g.spans)}(${
                groups.length === 1 ? unpaid.days : g.days
              }일)`
          )
          .join(", ")
      : `무급휴직 ${unpaid.days}일`;
    const within =
      unpaid.employedDays < unpaid.daysInMonth ? `이 달 재직 ${unpaid.employedDays}일 중 ` : "";
    const hasUnpaidKind = unpaid.spans.some((sp) => !sp.kind);
    if (isMonthlyLike) {
      proratedLines(
        `<b>${leaveWord} 일할계산</b> — ${within}${what}을 뺀 지급 대상 (${unpaid.paidDays}일/${unpaid.daysInMonth}일`,
        unpaid.paidDays,
        unpaid.daysInMonth,
        "지급 비율"
      );
      basisLines.push(
        !hasPaidLeave
          ? `무급휴직 기간에는 급여가 지급되지 않으며, 달력의 날 수(역일수)로 일할합니다 — 월중 입·퇴사와 같은 방식입니다.`
          : `${leaveWord} 기간의 기본급·수당은 달력의 날 수(역일수)로 일할해 빼고(월중 입·퇴사와 같은 방식), ` +
              (hasUnpaidKind ? `무급휴직 기간에는 급여가 없으며 ` : "") +
              `${hasUnpaidKind ? "유급휴직·휴업 " : "그 "}기간의 급여는 아래와 같이 따로 지급합니다.`
      );
    } else if (isHourly) {
      basisLines.push(
        `<b>${leaveWord}</b> — ${within}${what}. 시급제는 실제 근로시간으로 지급하므로 이 기간에는 지급되는 시간이 없고, ` +
          `월 정액 수당이 있으면 ${unpaid.paidDays}/${unpaid.daysInMonth} 로 일할 지급됩니다.` +
          (hasPaidLeave ? ` 그 기간의 급여는 아래와 같이 따로 지급합니다.` : "")
      );
    } else {
      // 완전비율제(근로계약) — 그 달 수강료 입금액으로 정해지는 급여라 일할하지 않는다
      basisLines.push(
        `<b>${leaveWord}</b> — ${within}${what}. 비율급은 그 달 수강료 입금액을 기준으로 산정하므로 일할하지 않습니다.` +
          (hasPaidLeave ? ` 그 기간의 급여는 아래와 같이 따로 지급합니다.` : "")
      );
    }
    // 유급 구간의 계산식 — 구간마다 한 줄(원급여 × 비율 = 지급액, 또는 지정한 금액)
    for (const line of leavePayDetailLines(unpaid)) {
      const cut = line.indexOf(" — ");
      basisLines.push(cut > 0 ? `<b>${esc(line.slice(0, cut))}</b>${esc(line.slice(cut))}` : esc(line));
    }
    // 소정근로일 기준 — 「통상임금」「평일 n일」이 무엇인지 한 번 풀어 적는다(식만으로는 왜 날 수가 다른지 모른다)
    if (hasWorkdayBasis(unpaid)) basisLines.push(esc(LEAVE_WORKDAY_PAYSLIP_NOTE));
  } else if (isMonthlyLike && ratio < 1) {
    // 재직기간 재구성 — 기록 당시 비율과 일치할 때만 일수·기간을 표기
    const monthStart = new Date(Date.UTC(p.year, p.month - 1, 1));
    const monthEnd = new Date(Date.UTC(p.year, p.month, 0));
    const daysInMonth = monthEnd.getUTCDate();
    const hire = new Date(e.hireDate);
    const resign = e.resignDate ? new Date(e.resignDate) : null;
    const from = hire > monthStart ? hire : monthStart;
    const to = resign && resign < monthEnd ? resign : monthEnd;
    const activeDays =
      from <= to ? Math.floor((to.getTime() - from.getTime()) / 86400000) + 1 : 0;
    const matches =
      activeDays > 0 && Math.abs(activeDays / daysInMonth - ratio) < 0.005;
    if (matches) {
      const period = `${p.month}월 ${from.getUTCDate()}일 ~ ${p.month}월 ${to.getUTCDate()}일`;
      proratedLines(
        `<b>월중 입·퇴사 일할계산</b> — 재직 ${period} (${activeDays}일/${daysInMonth}일`,
        activeDays,
        daysInMonth,
        "재직비율"
      );
    } else {
      basisLines.push(
        `<b>일할계산 적용</b> — 재직비율 ${(ratio * 100).toFixed(1)}% → 기본급 <b>${won(p.baseP)}원</b> (월 정액 수당 동일 비율 적용)`
      );
    }
  }
  const basisBlock = basisLines.length
    ? `<div style="border:1px solid #cbd5e1;border-radius:8px;padding:6px 10px;margin:8px 0 2px;background:#f8fafc">
        <div class="small" style="color:#334155"><b>◾ ${hasPaidLeave ? "급여 산출 근거" : "기본급 산출 근거"}</b></div>
        ${basisLines.map((l) => `<div class="small">· ${l}</div>`).join("\n        ")}
      </div>`
    : "";

  // 정정 발급 — 이미 보낸 명세서를 고쳐 다시 낸 건이면 그 사실을 문서에 남긴다.
  // 직원 메일함에는 옛 명세서가 그대로 남아 있으므로, 어느 것이 최종본인지
  // 종이만 보고도 가려낼 수 있어야 한다(근로기준법 §48 교부).
  const fix = (p.reissueCount ?? 0) > 0;
  const fixNote = fix
    ? `<p style="text-align:center;margin-top:-2px">
        <span class="badge" style="border-color:#b91c1c;color:#b91c1c">정정 발급 (제${p.reissueCount}차)</span>
        <span class="small muted">${p.firstSentAt ? ` · 최초 발급일 ${ymd(p.firstSentAt)}` : ""} · 이 명세서가 최종본이며 앞서 교부된 명세서는 무효입니다</span>
      </p>`
    : "";

  return `${head(c, `<div class="small">지급일: ${ymdKo(payDate)}</div><div class="badge">${esc(INCOME_TYPE_LABEL[p.incomeType] ?? "")}</div>`)}
  <div class="doc-title" style="letter-spacing:0.2em">${esc(title)}</div>
  <p style="text-align:center" class="muted">${p.year}년 ${p.month}월분</p>
  ${fixNote}
  <table class="kv">
    <tr><th>성명</th><td>${esc(e.name)}</td><th>소속</th><td>${esc(e.department ?? "")}</td></tr>
    <tr><th>직책</th><td>${esc(e.position ?? "")}</td><th>입사일자</th><td>${ymd(e.hireDate)}</td></tr>
    <tr><th>${isHourly ? "시급" : "통상시급"}</th><td>${wonUnit(p.hourlyWage)}</td><th>구분</th><td>${esc(INCOME_TYPE_LABEL[p.incomeType] ?? "")}</td></tr>
    ${hoursRow}
    ${otRow}
  </table>
  <table class="pay">
    <thead><tr><th colspan="2">지 급</th><th colspan="2">공 제</th></tr>
    <tr><th>${
      // 경업금지 보상금은 경업금지 의무의 대가라 '임금 항목' 머리글 아래 두면 성격이 흐려진다 —
      // 그 달만 '지급 항목' 으로 적는다(없는 달은 예전 명세서와 한 글자도 다르지 않게 둔다)
      p.nonCompeteP && !args.separateNonCompete ? "지급 항목" : isFree?'지급 항목':"임금 항목"
    }</th><th>지급 금액</th><th>공제 항목</th><th>공제 금액</th></tr></thead>
    <tbody>${bodyRows}
      <tr class="total"><td>지급액 계</td><td class="num">${won(displayed.gross)}</td><td>공제액 계</td><td class="num">${won(displayed.totalDeduct)}</td></tr>
      <tr class="total"><td colspan="3" style="text-align:right">실수령액</td><td class="num">${won(displayed.net)}</td></tr>
    </tbody>
  </table>
  ${basisBlock}
  <div class="clause" style="margin-top:10px">
    ${isHourly ? `<div class="small">· 기본급 = 기본 근로시간 × 시급</div>` : ""}
    ${
      ratioWorker
        ? `<div class="small">· 비율급 = 담당 원생 수강료 입금액 × 근로계약서 제4조의 비율(성과급)로, 소정근로와 주휴일 임금이 포함되어 있습니다. ${ratioHourlyNote(
            p,
            bizPart
          )}</div>`
        : ""
    }
    ${(() => {
      // 식대·차량유지비(비과세)는 비율급 **안에** 든 금액이다(근로계약서 제4조) — 항목을 나눠 적었을 뿐 얹어 주는
      // 돈이 아니라는 것을 밝힌다. 안 적으면 '비율급' 줄이 매출 × 비율과 달라 보인다.
      // 식대를 비율급 위에 얹던 옛 기록(v1.58.1 이하)에는 적지 않는다 — 그때는 실제로 더해 지급했다.
      if (!ratioWorker || !ratioNonTaxInside(p)) return "";
      const parts = [
        p.mealP ? `식대(비과세) ${won(p.mealP)}원` : "",
        p.carP ? `차량유지비(비과세) ${won(p.carP)}원` : "",
      ].filter(Boolean);
      if (!parts.length) return "";
      return `<div class="small">· ${parts.join(" · ")}은 근로계약서 제4조에 따라 비율급에 <b>포함된</b> 금액입니다 — 비과세 항목이라 나누어 적었을 뿐 따로 더해 지급하는 돈이 아니며, 위 ${esc(
        baseLabel
      )}과 합한 금액이 이 달 이 회사가 지급하는 비율급입니다.</div>`;
    })()}
    ${(() => {
      if (!bizPart) return "";
      // 상한은 비율급(과, 보상금이 있으면 보상금을 합친 금액)에 걸리고 넘는 만큼 비율급에서 빠진다 — 그 달 기준을 그대로 적는다
      // 비율급 전체 — 기록의 baseP 는 식대·차량유지비를 뗀 나머지라 산정이 남긴 전체 금액을 쓴다
      const ratioTotal = ratioPayTotalOf(p);
      const wc = wageCapOf(p) ?? { cap: ratioTotal - bizPart, withNonCompete: false };
      const ncp = p.nonCompeteP ?? 0;
      const payerTxt = args.bizPayer ? `(${esc(args.bizPayer.name)})` : "";
      const basis =
        wc.withNonCompete && ncp > 0
          ? `이 달 비율급 ${won(ratioTotal)}원과 경업금지 보상금 ${won(ncp)}원의 합계 중`
          : `이 달 비율급 ${won(ratioTotal)}원 중`;
      // 보상금까지 합쳐 재는 상한은 '근로소득 상한' 이라고 적지 않는다 — 보상금이 근로소득으로 읽힌다(v1.59.2)
      const capName = wc.withNonCompete && ncp > 0 ? "근로계약서 제4조의 상한" : "근로소득 상한";
      return `<div class="small">· ${basis} ${capName} <b>${won(wc.cap)}원</b>을 넘는 <b>${won(bizPart)}원</b>은${
        wc.withNonCompete && ncp > 0 ? " 비율급에서 빼어" : ""
      } 이 명세서의 임금이 아니며, 별도 사업장${payerTxt}이 사업소득으로 지급합니다. 별도로 발급되는 「사업소득 지급명세서」에서 확인할 수 있습니다.</div>`;
    })()}
    <div class="small">· 추가근로수당(연장) = 연장근로시간 × 통상시급 <span class="muted">(주 40시간 이내 — 가산 없음)</span> &nbsp; · 연장근로수당(법정초과) = 1일 8시간·주 40시간 초과시간 × 통상시급 × 1.5</div>
    ${
      isHourly
        ? `<div class="small">· 휴일근로 가산수당 = 일요일(주휴일)·공휴일 근로시간 × 시급 × 0.5 <span class="muted">(1일 8시간 초과분은 × 1.0)</span> — 그 시간의 기본 시급분은 기본급에 이미 포함되어 합계 × 1.5(초과분 × 2.0)가 됩니다 (근로기준법 §56②). 근로시간은 휴게 30분을 뺀 순 근로시간입니다.</div>${holidayWorkNote(bd)} &nbsp;<div class="small">· 야간근로수당 = 야간근로시간 × 통상시급 × 0.5</div>`
        : `<div class="small">· 휴일근로수당 = 휴일근로시간 × 통상시급 × 1.5 <span class="muted">(1일 8시간 초과분은 × 2.0)</span> &nbsp; · 야간근로수당 = 야간근로시간 × 통상시급 × 0.5</div>`
    }
    ${timeNote}
    ${holidayNote}
    ${isFree
      ? `<div class="small">· 사업소득 원천징수: 지급총액의 3.3%(소득세 3% + 지방소득세 0.3%) 공제</div>`
      : `<div class="small">· 4대보험 및 근로소득세는 관계법령·간이세액표(또는 세무대리인 산정액)에 따릅니다.</div>`}
    ${(() => {
      // 연차미사용수당 산출 근거 — 금액이 있을 때만 적는다(없는 항목의 식을 늘어놓지 않는다).
      // **음수(초과 사용 정산)는 문구가 갈린다** — 양수 문구 그대로면 '미사용 −N일' 이라는
      // 말이 안 되는 글이 되고, 왜 급여가 깎였는지 명세서만 봐서는 알 수 없게 된다.
      if (!p.unusedLeaveP) return "";
      const d = p.unusedLeaveDays ?? 0;
      // 실제 곱해진 1일 시간은 저장된 금액에서 **역산**한다 — 옛 기록(×8)과 새 기록(×1일
      // 소정근로시간)이 섞여 있어도 식과 금액이 어긋나지 않는다. 휴게시간은 근로시간이
      // 아니므로(§54) 14~22시·휴게 30분 체계는 7.5시간으로 나온다.
      const hrs =
        d && p.hourlyWage > 0
          ? Math.round((Math.abs(p.unusedLeaveP) / (Math.abs(d) * p.hourlyWage)) * 100) / 100
          : 0;
      const daysTxt = d && hrs ? `${Math.abs(d)}일 × ${won(p.hourlyWage)}원 × ${hrs}시간 = ` : "";
      if (p.unusedLeaveP > 0)
        return `<div class="small">· 연차미사용수당 = 미사용 연차일수 × 통상시급 × 1일 소정근로시간(휴게 제외) — ${daysTxt}<b>${won(p.unusedLeaveP)}원</b></div>`;
      return `<div class="small">· 연차미사용수당(차감) = 초과 사용한 연차일수 × 통상시급 × 1일 소정근로시간(휴게 제외) — ${daysTxt}<b>−${won(Math.abs(p.unusedLeaveP))}원</b>. 퇴직일까지 발생한 연차보다 초과 사용한 일수를 임금공제 동의서에 따라 마지막 급여에서 정산한 금액입니다.</div>`;
    })()}
    ${
      // 수당 대신 이월한 달 — 수당 항목이 비어 있는 이유와 그 일수가 어디로 갔는지를 문서에 남긴다
      p.leaveCarryover ? `<div class="small">· ${esc(carryoverNotice(p.leaveCarryover))}</div>` : ""
    }
    ${(() => {
      if (!p.nonCompeteP) return "";
      if(args.separateNonCompete)return `<div class="small">· 경업금지보상금 ${wonUnit(p.nonCompeteP)}은 이 명세서의 지급액 계와 실수령액에서 제외했으며, 별도 「경업금지보상금 명세서」에 당월 금액과 누적액을 기재했습니다.</div>`;
      // 완전비율제는 매출 × 비율로 수수료·비율급과 **별도로** 주는 돈이다 — 위탁은 강의위탁계약서 제5조·제7조
      // (사업소득 3.3%), 비율제 근로자는 근로계약서 제8조(상한은 비율급과 합쳐 잰다). 월급제는 월 급여 총액
      // 안에서 기본급과 구분한 몫이다(근로계약서 제8조).
      // 회계 분류는 판관비이며, 명세서에서 별도의 세무 성격을 단정하지 않는다.
      if (p.payScheme === "RATIO") {
        const nc = bd?.nonCompete;
        const formula =
          nc && typeof nc.ratio === "number" && typeof nc.revenue === "number"
            ? ` — 수강료 입금액 ${won(nc.revenue)}원 × ${ratioPctLabel(nc.ratio)} = <b>${won(p.nonCompeteP)}원</b>`
            : "";
        if (p.ratioEmployee)
          // 임금(근로소득)의 모양으로 적지 않는다(v1.59.2) — '근로의 대가가 아니다 · 통상시급에 넣지 않는다' 를 밝히고,
          // 보상금까지 합쳐 재는 상한을 '근로소득 상한' 이라고 부르지 않는다
          return `<div class="small">· 경업금지 보상금: 근로계약서 제8조의 경업금지 의무에 대한 대가로 비율급과 별도로 지급하는 금액입니다${formula}. 근로의 대가가 아니므로 통상시급(수당 산정 기준)에 포함하지 않습니다(근로계약서 제4조).${
            (p.bizIncomeP ?? 0) > 0
              ? " 근로계약서 제4조의 상한은 비율급과 이 보상금을 합친 금액에 걸리고, 넘는 만큼은 비율급에서 빠져 별도 사업장이 지급합니다(보상금은 이 회사가 지급)."
              : ""
          } 경업금지 의무를 위반하면 지급받은 보상금 전액을 반환해야 합니다(같은 조).</div>`;
        return `<div class="small">· 경업금지 보상금: 강의위탁계약서 제5조·제7조에 따라 경업금지 의무의 대가로 용역수수료와 별도로 지급하는 금액입니다${formula}. 수수료와 함께 사업소득세(3.3%)를 원천징수하며, 경업금지 의무를 위반하면 지급받은 보상금 전액을 반환해야 합니다(같은 계약서 제7조).</div>`;
      }
      // 월급제 — 월 지급 총액 안에서 임금 항목과 구분한 몫. 임금(근로소득)의 모양으로 적지 않는다(v1.59.3):
      // '근로의 대가가 아니다 · 통상시급에 넣지 않는다' 를 밝힌다(통상시급 = 총액에서 보상금을 뺀 금액 기준)
      return `<div class="small">· 경업금지 보상금: 근로계약서 제8조의 경업금지 의무에 대한 대가로, 월 지급 총액 중 임금과 구분해 지급하는 금액입니다. 근로의 대가가 아니므로 통상시급(수당 산정 기준)에 포함하지 않습니다(근로계약서 제4조). 경업금지 의무를 위반하면 지급받은 보상금 전액을 반환해야 합니다(같은 조).</div>`;
    })()}
    ${(() => {
      const note = incentiveBasisNote(bd);
      return note ? `<div class="small">· ${esc(note)}</div>` : "";
    })()}
    ${p.retentionD ? `<div class="small">· 퇴직유보금: 인센티브 원천액의 8.3%(1/12)로, 확인서에 따라 별도 통장으로 송금·적립됩니다.</div>` : ""}
    ${
      p.parkingD > 0
        ? `<div class="small">· 주차비 공제: 월 정기주차 비용의 <b>50%</b>(본인 부담분)입니다${
            p.parkingFee ? ` — 월 ${won(p.parkingFee)}원 × 50% = <b>${won(p.parkingD)}원</b>` : ""
          }. 나머지 50%는 회사가 부담합니다.</div>`
        : p.parkingD < 0
        ? `<div class="small">· 주차비 정산: 앞달 과다공제분 등을 <b>${won(
            Math.abs(p.parkingD)
          )}원</b> 환급하여 공제에서 차감했습니다 — 그만큼 실수령액이 늘어납니다.</div>`
        : ""
    }
    <div class="small">· 본 명세서는 근로기준법 제48조에 따라 교부됩니다.</div>
  </div>`;
}

/* ============ 사업소득 지급명세서 — 별도 사업장 (비율제 근로자의 근로소득 상한 초과분) ============ */
/**
 * 비율제 근로자의 비율급 중 **근로소득 상한을 넘은 몫**을 별도 사업장이 사업소득(3.3%)으로 지급한 명세.
 *
 * 머리글·지급자는 **이 회사가 아니라 별도 사업장**이다 — 한 사업장에서 같은 사람에게 근로·사업소득을
 * 함께 처리하지 않는다는 세무대리인 의견에 따라 지급처를 갈랐으므로, 문서도 지급처별로 낸다.
 * 이 회사의 임금명세서와 같은 PDF 에 함께 묶어 보낸다(받는 사람은 한 사람이다).
 */
export function bizIncomeSlipHtml(args: {
  employee: DocEmployee;
  payroll: DocPayroll;
  /** 지급하는 별도 사업장 */
  payer: BizPayer;
  /** 근로계약을 맺은 회사 — 무엇의 초과분인지 적는 데만 쓴다 */
  company: DocCompany;
  payDate?: Date;
  /** 지급처 단독 명세서: 다른 사업장의 회사 정보·근로계약 문구를 싣지 않는다. */
  standalone?: boolean;
}): string {
  const { employee: e, payroll: p, payer } = args;
  const split = recordSplit(p);
  const biz = split.biz ?? { gross: 0, tax: 0, local: 0, totalDeduct: 0, net: 0 };
  const payDate = args.payDate ?? new Date();
  // 그 달 실제로 가른 상한 — 보상금이 있으면 비율급과 보상금의 합에 걸렸다(근로계약서 제4조)
  const wc = wageCapOf(p);
  const cap = wc?.cap ?? ratioPayTotalOf(p) - biz.gross;
  const withNc = !!wc?.withNonCompete && (p.nonCompeteP ?? 0) > 0;
  const basisTxt = withNc ? "비율급과 경업금지 보상금의 합계" : "비율급";
  const head2 = head({ name: payer.name, ceo: payer.ceo, bizNo: payer.bizNo, address: payer.address, phone: payer.phone }, `<div class="small">지급일: ${ymdKo(payDate)}</div><div class="badge">사업소득(3.3%)</div>`);
  return `${head2}
  <div class="doc-title" style="letter-spacing:0.2em">사업소득 지급명세서</div>
  <p style="text-align:center" class="muted">${p.year}년 ${p.month}월분</p>
  <table class="kv">
    <tr><th>성명</th><td>${esc(e.name)}</td><th>지급자</th><td>${esc(payer.name)}</td></tr>
    <tr><th>지급 내용</th><td colspan="3">${args.standalone ? '용역위탁계약에 따른 해당 월 사업소득' : `용역위탁계약에 따른 용역수수료 — ${basisTxt} 중 월 ${won(cap)}원을 넘는 부분${
      withNc ? "(비율급에서 지급)" : ""
    }`}</td></tr>
  </table>
  <table class="pay">
    <thead><tr><th colspan="2">지 급</th><th colspan="2">공 제</th></tr>
    <tr><th>지급 항목</th><th>지급 금액</th><th>공제 항목</th><th>공제 금액</th></tr></thead>
    <tbody>
      <tr><td>사업소득</td><td class="num">${won(biz.gross)}</td><td>소득세(3%)</td><td class="num">${won(biz.tax)}</td></tr>
      <tr><td></td><td class="num"></td><td>지방소득세(0.3%)</td><td class="num">${won(biz.local)}</td></tr>
      <tr class="total"><td>지급액 계</td><td class="num">${won(biz.gross)}</td><td>공제액 계</td><td class="num">${won(biz.totalDeduct)}</td></tr>
      <tr class="total"><td colspan="3" style="text-align:right">차인지급액</td><td class="num">${won(biz.net)}</td></tr>
    </tbody>
  </table>
  <div class="clause" style="margin-top:10px">
    ${args.standalone ? `<div class="small">· ${esc(josa(payer.name, '은', '는'))} 용역위탁계약에 따라 위 사업소득을 지급합니다. 지급대상액의 계산 근거는 별첨 비율급 산정 내역서에서 확인할 수 있습니다.</div>` : `<div class="small">· 이 금액은 ${esc(josa(args.company.name, "과", "와"))}의 근로계약(제4조)에서 ${
      withNc ? "정한 상한" : "근로소득 상한"
    }(월 ${won(cap)}원${withNc ? " — 비율급과 경업금지 보상금의 합계 기준" : ""})을 넘는 비율급으로, ${esc(e.name)}님과 ${esc(payer.name)} 사이의 용역위탁계약(제3조)에 따라 ${esc(josa(payer.name, "이", "가"))} 지급합니다. 근로소득이 아니므로 4대보험료·근로소득세를 공제하지 않습니다.</div>`}
    <div class="small">· 사업소득 원천징수: 지급액의 3.3%(소득세 3% + 지방소득세 0.3%) — 「소득세법」 제127조. 다른 소득과 합산하여 다음 해 5월 종합소득세 신고 대상이 될 수 있습니다.</div>
  </div>`;
}

/** 직원용 보상금 명세서는 학원 표시명만 쓰며 실제 지급처는 세무자료에 구분한다. */
export function nonCompeteStatementHtml({employee:e,payroll:p,company:c,history}:{
  employee:DocEmployee;payroll:DocPayroll;company:DocCompany;history:NonCompeteHistory;
}):string {
  const part=splitNonCompeteStatement(p).nonCompete;
  const bd=(()=>{try{return p.breakdown?JSON.parse(p.breakdown):null;}catch{return null;}})();
  const nc=bd?.nonCompete;
  const formula=nc && typeof nc.ratio==='number' && typeof nc.revenue==='number'
    ?`매출 기준액 ${wonUnit(nc.revenue)} × ${ratioPctLabel(nc.ratio)}`:'해당 월 급여 산정 기록의 경업금지보상금';
  return `${head({...c,name:NON_COMPETE_STATEMENT_NAME,logo:null},'<div class="small">경업금지보상금 명세서 발급</div>')}
    <div class="doc-title" style="letter-spacing:0.12em">경업금지보상금 명세서</div>
    <p class="muted" style="text-align:center">${p.year}년 ${p.month}월분 · ${esc(e.name)}</p>
    ${(p.reissueCount || 0)>0?`<p style="text-align:center" class="small">정정 발급 (제${p.reissueCount}차)${p.firstSentAt?` · 최초 발급일 ${ymd(p.firstSentAt)}`:''} · 앞서 발급한 같은 월 보상금 명세서를 대체합니다.</p>`:''}
    <table class="kv">
      <tr><th>성명</th><td>${esc(e.name)}</td><th>산정월</th><td>${p.year}년 ${p.month}월</td></tr>
      <tr><th>발급 명의</th><td colspan="3">${NON_COMPETE_STATEMENT_NAME}</td></tr>
    </table>
    <table class="pay" style="margin-top:14px">
      <thead><tr><th>구분</th><th>금액</th></tr></thead><tbody>
      <tr><td>이번 달 경업금지보상금</td><td class="num"><b>${wonUnit(part.gross)}</b></td></tr>
      <tr><td>이전 월까지 누적액</td><td class="num">${wonUnit(history.priorAmount)}</td></tr>
      <tr class="total"><td>누적액 (이번 달 포함)</td><td class="num">${wonUnit(history.cumulative)}</td></tr>
      ${p.incomeType==='FREELANCE'?`<tr><td>소득세·지방소득세 (배분액)</td><td class="num">${wonUnit(part.totalDeduct)}</td></tr><tr><td>이번 달 차인지급액</td><td class="num">${wonUnit(part.net)}</td></tr>`:''}
      </tbody></table>
    <div class="clause" style="margin-top:12px">
      <div class="small">· 당월 산정 근거: ${esc(formula)} = ${wonUnit(part.gross)}.</div>
      <div class="small">· 누적 기간: ${history.firstMonth} ~ ${history.throughMonth} (${history.months}개 산정월). 기존 급여 산정 기록을 기준으로 당월 금액을 한 번 포함한 누적액입니다.</div>
      <div class="small">· 이 금액은 근로소득·사업소득 지급명세서의 지급액과 구분하여 기재했습니다.</div>
      ${p.incomeType==='FREELANCE'?'<div class="small">· 원천징수액은 저장된 당월 소득세·지방소득세를 보상금 비율로 배분한 금액이며, 나머지 원천징수액은 별도 사업소득 명세서에 기재했습니다. 총 공제액은 변경하지 않았습니다.</div>':''}
    </div>`;
}

/* ============================ 재직증명서 ============================ */
/**
 * 재직증명서.
 *
 * **근로시간**과 **사업장 전화번호** 줄(2026-12 요청 — v1.84.0: 「재직증명서 양식에 ① 사업장 전화번호 ② 직원
 * 근로시간(계약서에 명시된 근로시간)도 추가」. 테스트 lib/cert-employment.test.ts):
 *  · 근로시간 — 근로계약서 제3조의 근로시간표와 **같은 재료**(직원 정보의 근로시간표)를 한 줄로 적는다
 *    (`certHours` → `workScheduleText` — 「월~금 14:00~22:00 (휴게 30분) · 주 5일 · 1주 소정근로 37.5시간」). 실제 출퇴근이 아니라
 *    계약서에 정한 시간이라 「근로계약서 기준」을 함께 적는다(조교팀은 통보된 스케줄이 근로시간표를 갈음한다).
 *  · **위탁계약자에게는 「근로시간」이라고 적지 않는다** — 회사 도장이 찍혀 밖으로 나가는 서류가 위탁계약자의
 *    '근로시간·휴게·소정근로' 를 적으면 회사가 스스로 근로자성을 적는 셈이 된다(서약서·동의서의 낱말을 가른 것과
 *    같은 원칙). 위탁계약서가 쓰는 말(「위탁 업무의 수행 일정」·「용역 서비스 제공 일정 및 시간」)대로
 *    「업무 수행 일정」에 요일·시각만 적는다.
 *  · 근로시간표가 없거나 읽을 수 없으면 **줄을 통째로 뺀다** — 빈 칸을 남기면 받은 쪽이 채워 넣을 수 있다.
 *  · 사업장 전화번호 — 설정 → 회사 정보의 전화번호(`Company.phone`). 번호를 코드에 두지 않는다(바뀌면 설정에서
 *    고친다). 비어 있으면 줄을 뺀다.
 */
export function certEmploymentHtml(args: {
  employee: DocEmployee;
  company: DocCompany;
  purpose?: string;
  serial?: string;
  issueDate?: Date;
}): string {
  const { employee: e, company: c } = args;
  const issue = args.issueDate ?? new Date();
  const { kind, text: hours } = certHours(e);
  // 조각마다 줄바꿈을 막는다 — 요일마다 시각이 다른 긴 일정에서 「목」과 「13:30~21:30」 사이로 줄이 갈리지 않게
  const nb = (t: string, cls = "") => `<span${cls ? ` class="${cls}"` : ""} style="white-space:nowrap">${esc(t)}</span>`;
  const hoursRow = !hours
    ? ""
    : kind === "SERVICE"
      ? `
    <tr><th>업무 수행 일정</th><td colspan="3">${hours.slotList.map((t) => nb(t)).join(", ")} ${nb("(위탁계약서 기준)", "muted")}</td></tr>`
      : `
    <tr><th>근로시간</th><td colspan="3">${hours.breakSlotList.map((t) => nb(t)).join(", ")}${
          hours.breakNote ? ` ${nb(`(${hours.breakNote})`)}` : ""
        } · ${nb(`주 ${hours.days}일`)} · ${nb(`1주 소정근로 ${hoursLabel(hours.weeklyHours)}시간`)} ${nb("(근로계약서 기준)", "muted")}</td></tr>`;
  const phone = String(c.phone ?? "").trim();
  const phoneRow = phone
    ? `
    <tr><th>사업장 전화번호</th><td colspan="3">${esc(phone)}</td></tr>`
    : "";
  return `${head(c, `<div class="small">발급번호: ${esc(args.serial ?? "-")}</div>`)}
  <div class="doc-title" style="letter-spacing:0.3em">재 직 증 명 서</div>
  <table class="kv" style="margin-top:20px">
    <tr><th>성명</th><td>${esc(e.name)}</td><th>생년월일</th><td>${esc(e.birth ?? "-")}</td></tr>
    <tr><th>소속</th><td>${esc(e.department ?? "-")}</td><th>직책</th><td>${esc(e.position ?? "-")}</td></tr>
    <tr><th>담당업무</th><td colspan="3">${esc(e.duty ?? "-")}</td></tr>
    <tr><th>입사일자</th><td>${ymd(e.hireDate)}</td><th>재직상태</th><td>${e.resignDate ? "퇴직(" + ymd(e.resignDate) + ")" : "재직중"}</td></tr>${hoursRow}
    <tr><th>주소</th><td colspan="3">${esc(e.address ?? "-")}</td></tr>${phoneRow}
    <tr><th>용도</th><td colspan="3">${esc(args.purpose ?? "제출용")}</td></tr>
  </table>
  <p style="text-align:center;margin:30px 0;font-size:12pt">위 사람은 상기와 같이 <b>${esc(c.name)}</b>에 재직하고 있음을 증명합니다.</p>
  <div class="doc-foot" style="align-items:center;text-align:center">
    <div class="date-center">${ymdKo(issue)}</div>
    <div style="margin-top:18px;font-size:13pt">
      <div style="font-weight:800;font-size:16pt;letter-spacing:0.02em">${esc(c.name)}</div>
      <div style="margin-top:6px">대표이사 ${esc(c.ceo)} ${c.stamp ? stampImg(c) : '<span class="seal">(직인)</span>'}</div>
      <div class="small" style="margin-top:3px">${esc(c.address)}${phone ? ` · ${esc(phone)}` : ""}</div>
    </div>
  </div>`;
}

/* ============================ 경력증명서 ============================ */
export function certCareerHtml(args: {
  employee: DocEmployee;
  company: DocCompany;
  careers?: { period: string; department: string; position: string; duty: string }[];
  purpose?: string;
  serial?: string;
  issueDate?: Date;
}): string {
  const { employee: e, company: c } = args;
  const issue = args.issueDate ?? new Date();
  const careers =
    args.careers ??
    [
      {
        period: `${ymd(e.hireDate)} ~ ${e.resignDate ? ymd(e.resignDate) : "현재"}`,
        department: e.department ?? "-",
        position: e.position ?? "-",
        duty: e.duty ?? "-",
      },
    ];
  return `${head(c, `<div class="small">발급번호: ${esc(args.serial ?? "-")}</div>`)}
  <div class="doc-title" style="letter-spacing:0.3em">경 력 증 명 서</div>
  <table class="kv" style="margin-top:16px">
    <tr><th>성명</th><td>${esc(e.name)}</td><th>생년월일</th><td>${esc(e.birth ?? "-")}</td></tr>
    <tr><th>주소</th><td colspan="3">${esc(e.address ?? "-")}</td></tr>
  </table>
  <table class="pay" style="margin-top:10px">
    <thead><tr><th>근무기간</th><th>소속</th><th>직책</th><th>담당업무</th></tr></thead>
    <tbody>${careers
      .map(
        (c2) =>
          `<tr><td>${esc(c2.period)}</td><td>${esc(c2.department)}</td><td>${esc(c2.position)}</td><td>${esc(c2.duty)}</td></tr>`
      )
      .join("")}</tbody>
  </table>
  <p style="text-align:center;margin:26px 0 6px;font-size:12pt">위 사람은 상기와 같이 근무하였음을 증명합니다.</p>
  <p class="small" style="text-align:center">용도: ${esc(args.purpose ?? "제출용")}</p>
  <div class="doc-foot" style="align-items:center;text-align:center">
    <div class="date-center">${ymdKo(issue)}</div>
    <div style="margin-top:18px;font-size:13pt">
      <div style="font-weight:800;font-size:16pt;letter-spacing:0.02em">${esc(c.name)}</div>
      <div style="margin-top:6px">대표이사 ${esc(c.ceo)} ${c.stamp ? stampImg(c) : '<span class="seal">(직인)</span>'}</div>
    </div>
  </div>`;
}

/* ============================ 퇴직증명서 ============================ */
export function certRetirementHtml(args:{employee:DocEmployee;company:DocCompany;purpose?:string;serial?:string;issueDate?:Date}):string {
  const {employee:e,company:c}=args;
  return `${head(c,`<div class="small">발급번호: ${esc(args.serial ?? '-')}</div>`)}
    <div class="doc-title" style="letter-spacing:0.3em">퇴 직 증 명 서</div>
    <table class="kv" style="margin-top:24px">
      <tr><th>성명</th><td>${esc(e.name)}</td><th>생년월일</th><td>${esc(e.birth ?? '-')}</td></tr>
      <tr><th>소속</th><td>${esc(e.department ?? '-')}</td><th>직책</th><td>${esc(e.position ?? '-')}</td></tr>
      <tr><th>담당업무</th><td colspan="3">${esc(e.duty ?? '-')}</td></tr>
      <tr><th>근무기간</th><td>${ymd(e.hireDate)} ~ ${ymd(e.resignDate)}</td><th>퇴직일자</th><td>${ymd(e.resignDate)}</td></tr>
      <tr><th>용도</th><td colspan="3">${esc(args.purpose ?? '제출용')}</td></tr>
    </table>
    <p style="text-align:center;margin:36px 0;font-size:12pt">위 사람은 상기 기간 동안 ${esc(c.name)}에 근무하고,<br/>${ymdKo(e.resignDate)}자로 퇴직하였음을 증명합니다.</p>
    <div class="doc-foot" style="text-align:center"><div class="date-center">${ymdKo(args.issueDate ?? new Date())}</div>
      <div style="font-weight:800;font-size:16pt;margin-top:22px">${esc(c.name)}</div>
      <div style="margin-top:8px;font-size:13pt">대표 ${esc(c.ceo)} ${c.stamp?stampImg(c):'<span class="seal">(직인)</span>'}</div>
      <div class="small" style="margin-top:5px">${esc(c.address)} · ${esc(c.phone)}</div></div>`;
}

/* ============================ 해촉증명서 ============================ */
/**
 * 사용자 지정 분류에 따라 3.3% 사업소득 계약의 퇴직자에게 발급한다.
 * 발급 조건은 doc-service 의 certificateBlockReason에서 검사하며 여기서는 서식만 그린다.
 *
 * 주 용도는 건강보험공단 제출(프리랜서 계약 종료 후 지역가입자 보험료 조정)이라
 * **주민등록번호를 그대로 싣는다** — 공단이 대조하는 값이라 마스킹하면 반려된다.
 * 계약이 끝난 사실의 증명이므로 **해촉일(resignDate)이 있어야** 발급된다(doc-service 검사).
 */
export function certReleaseHtml(args: {
  employee: DocEmployee;
  company: DocCompany;
  purpose?: string;
  /** 해촉 사유 — 입력한 경우에만 기재한다. */
  reason?: string;
  serial?: string;
  issueDate?: Date;
}): string {
  const { employee: e, company: c } = args;
  const issue = args.issueDate ?? new Date();
  const end = e.resignDate ? ymd(e.resignDate) : "-";
  return `${head(c, `<div class="small">발급번호: ${esc(args.serial ?? "-")}</div>`)}
  <div class="doc-title" style="letter-spacing:0.3em">해 촉 증 명 서</div>
  <table class="kv" style="margin-top:20px">
    <tr><th>성명</th><td>${esc(e.name)}</td><th>주민등록번호</th><td>${esc(e.rrn ?? "-")}</td></tr>
    <tr><th>주소</th><td colspan="3">${esc(e.address ?? "-")}</td></tr>
    <tr><th>위촉 업무</th><td colspan="3">${esc(e.duty ?? e.position ?? "-")}</td></tr>
    <tr><th>위촉 기간</th><td>${ymd(e.hireDate)} ~ ${end}</td><th>해촉일자</th><td>${end}</td></tr>
    ${args.reason?`<tr><th>해촉 사유</th><td colspan="3">${esc(args.reason)}</td></tr>`:''}
    <tr><th>용도</th><td colspan="3">${esc(args.purpose ?? "제출용")}</td></tr>
  </table>
  <p style="text-align:center;margin:30px 0;font-size:12pt">
    위 사람은 <b>${esc(c.name)}</b>와 계약을 체결하고 상기 기간 동안 활동하였으나,<br/>
    ${e.resignDate ? ymdKo(e.resignDate) : "-"}자로 해촉되었음을 증명합니다.
  </p>
  <div class="doc-foot" style="align-items:center;text-align:center">
    <div class="date-center">${ymdKo(issue)}</div>
    <div style="margin-top:18px;font-size:13pt">
      <div style="font-weight:800;font-size:16pt;letter-spacing:0.02em">${esc(c.name)}</div>
      <div style="margin-top:6px">대표이사 ${esc(c.ceo)} ${c.stamp ? stampImg(c) : '<span class="seal">(직인)</span>'}</div>
      <div class="small" style="margin-top:3px">${esc(c.address)} · ${esc(c.phone)}</div>
    </div>
  </div>`;
}

/* ============================ 휴가 사용 확인서 ============================ */
/**
 * 연차·반차 등 **휴가를 사용했다는 회사의 확인서**(보험사 제출 등 — 2026-12 요청).
 *
 * 무엇을 싣는지는 `lib/leave-certificate.ts` 가 정하고 여기는 **발급 기록(스냅샷)을 그대로 그린다** —
 * 관리자 화면에서 뽑은 것과 본인이 슬랙 링크로 다시 받는 것이 같은 문서여야 하기 때문이다.
 *
 *  · 회사가 날인하는 서류라 **법인 인감이 등록돼 있으면 저절로 찍힌다**(재직증명서와 같은 자리 — `.doc-foot` 의
 *    대표이사 줄. 없으면 `(직인)` 글자).
 *  · **제출처는 적었을 때만 줄이 생긴다.** 빈 칸을 남기면 받은 쪽이 채워 넣을 수 있는 서류가 된다.
 *  · **사유를 싣지 않는다** — 회사가 확인할 수 있는 것은 휴가를 사용했다는 사실뿐이다(열 이름에도 없다. 테스트).
 *  · 재직상태는 **발급일 기준**이다(퇴사 예정일이 잡혀 있어도 그날 전에는 재직 중이다).
 */
export function certLeaveUseHtml(args: { snapshot: LeaveCertSnapshot; company: DocCompany }): string {
  const { snapshot: s, company: c } = args;
  const e = s.employee;
  const day = (d: string | null) => (d ? ymd(d) : "") || "-";
  const resigned = !!e.resignDate && e.resignDate <= s.issueDate;
  // 줄이 많으면 칸의 위아래 여백을 줄여 **한 장에 담는다** — 인감이 찍히는 서명란이 사용 내역과 다른 장으로 떨어지면
  // 내역 쪽 장에는 회사의 날인이 없는 서류가 된다(몇 줄까지 담는지는 LEAVE_CERT_MAX_ROWS — 실측으로 정했다).
  const pad = s.rows.length > 8 ? "padding:3.5px 9px;" : "";
  // 날짜·구분·일수는 줄을 바꾸지 않는다(칸이 모자라면 비고 칸이 양보한다) — 날짜가 두 줄로 꺾이면 기간으로 안 읽힌다
  const rows = s.rows
    .map(
      (r) =>
        `<tr><td style="${pad}white-space:nowrap">${esc(certDateLabel(r.from, r.to))}</td>` +
        `<td style="${pad}text-align:center;white-space:nowrap">${esc(r.kindLabel)}</td>` +
        `<td style="${pad}text-align:center;white-space:nowrap">${esc(daysLabel(r.days))}</td>` +
        `<td style="${pad}">${r.time ? `사용시간 ${esc(r.time)}` : ""}</td></tr>`
    )
    .join("");
  return `${head(c, `<div class="small">발급번호: ${esc(s.serial)}</div>`)}
  <div class="doc-title" style="letter-spacing:0.16em;padding-right:0.16em">${esc(s.title)}</div>
  <table class="kv" style="margin-top:20px">
    <tr><th>성명</th><td>${esc(e.name)}</td><th>생년월일</th><td>${esc(e.birth ?? "-")}</td></tr>
    <tr><th>소속</th><td>${esc(e.department ?? "-")}</td><th>직책</th><td>${esc(e.position ?? "-")}</td></tr>
    <tr><th>입사일자</th><td>${day(e.hireDate)}</td><th>재직상태</th><td>${resigned ? `퇴직(${day(e.resignDate)})` : "재직중"}</td></tr>
  </table>
  <table class="pay" style="margin-top:12px">
    <colgroup><col style="width:40%"/><col style="width:12%"/><col style="width:12%"/><col style="width:36%"/></colgroup>
    <thead><tr><th>사용 일자</th><th>구분</th><th>사용 일수</th><th>비고</th></tr></thead>
    <tbody>${rows}
      <tr class="total"><td style="text-align:center">합계</td><td colspan="3">${esc(s.totalsLabel)}</td></tr>
    </tbody>
  </table>
  ${s.hasHalf ? `<p class="small" style="margin:5px 0 0">※ 반차는 연차유급휴가 0.5일로 차감됩니다.</p>` : ""}
  <table class="kv" style="margin-top:12px">
    ${s.submitTo ? `<tr><th>제출처</th><td>${esc(s.submitTo)}</td></tr>` : ""}
    <tr><th>용도</th><td>${esc(s.purpose)}</td></tr>
  </table>
  <p style="text-align:center;margin:30px 0;font-size:12pt">${esc(s.statement)}</p>
  <div class="doc-foot" style="align-items:center;text-align:center">
    <div class="date-center">${ymdKo(s.issueDate)}</div>
    <div style="margin-top:18px;font-size:13pt">
      <div style="font-weight:800;font-size:16pt;letter-spacing:0.02em">${esc(c.name)}</div>
      <div style="margin-top:6px">대표이사 ${esc(c.ceo)} ${c.stamp ? stampImg(c) : '<span class="seal">(직인)</span>'}</div>
      <div class="small" style="margin-top:3px">${esc(c.address)}${c.phone ? ` · ${esc(c.phone)}` : ""}</div>
    </div>
  </div>`;
}

/**
 * 명세서 각주 — **구간표** 또는 **매월 15일 현재 인원**으로 산정한 달의 인센티브 근거.
 * 급여 기록에 남긴 값(`breakdown.incentiveTier`·`breakdown.headcount`)을 그대로 적는다 — 다시 계산하지 않는다.
 * 그래야 나중에 계약의 구간표가 바뀌어도 그 달 명세서가 따라 바뀌지 않는다. 둘 다 없는 달은 null(각주 없음 —
 * 예전 명세서와 한 글자도 다르지 않다).
 *   · 「인센티브 산정: 12월 15일 현재 담당 재원생 47명(학생카드 기준) → 구간표 45명 이상 50명 미만 500,000원」
 *   · 구간표 없이 15일 인원만: 「인센티브 산정 인원: 12월 15일 현재 담당 재원생 43명(학생카드 기준)」
 */
export function incentiveBasisNote(bd: any): string | null {
  const tier = bd?.incentiveTier;
  // 받은 인원이 있어도 직접 넣은 학생 수로 산정한 달(override)은 '학생카드 기준' 이 아니다
  const hc = bd?.headcount?.received && bd.headcount.override == null ? bd.headcount : null;
  const validTier =
    tier && typeof tier.count === "number" && typeof tier.amount === "number" && typeof tier.label === "string";
  if (!validTier && !hc) return null;
  const subject = hc ? `${headcountSubject(hc.scope === "ACADEMY" ? "ACADEMY" : "OWN", String(hc.asOf))} ` : "학생 ";
  const source = hc ? "(학생카드 기준)" : "";
  if (validTier)
    return `인센티브 산정: ${subject}${countLabel(tier.count)}명${source} → 구간표 ${tier.label} ${won(tier.amount)}원`;
  return `인센티브 산정 인원: ${subject}${countLabel(Number(hc.count))}명${source}`;
}

/* ==================== 인센티브 산정 내역서 (명세서 첨부) ==================== */
/**
 * 월급+인센티브 강사의 학생 명단별 인센티브 산정 근거.
 * 엑셀 '인센티브 계산' 양식과 동일하게 좌·우 2개 블록으로 학생을 나열한다.
 */
export function incentiveDetailHtml(args: {
  employee: DocEmployee;
  company: DocCompany;
  year: number;
  month: number;
  students: RosterStudent[];
  threshold: number;
  perStudent: number;
  monthlyPay?: number | null; // 월급여 (교차확인용)
  retention?: number | null; // 퇴직유보금
}): string {
  const { employee: e, company: c, students } = args;
  const s = summarizeIncentive(students, {
    threshold: args.threshold,
    perStudent: args.perStudent,
  });

  const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, ""));
  const md = (d?: Date | null) =>
    d ? `${new Date(d).getUTCMonth() + 1}/${new Date(d).getUTCDate()}` : "";
  const sessTxt = (r: (typeof s.rows)[number]) =>
    r.sessions == null ? `${s.standardSessions}회` : `${num(r.sessions)}회`;
  // 환산 학생수는 관리시트 표기 그대로 소수 셋째자리 — 0 은 '-' (0회 퇴원)
  const unitsTxt = (w: number) => (w > 0 ? w.toFixed(3) : "-");

  // 좌/우 2개 블록으로 분할 (엑셀 양식과 동일한 배치)
  const half = Math.ceil(s.rows.length / 2);
  const blocks = [s.rows.slice(0, half), s.rows.slice(half)];
  // **학생별 열은 금액이 아니라 「환산 학생수」다** — 관리시트(환산인원 양식)와 같은 모양.
  // 인센티브는 학생별로 배분되는 것이 아니라 (TOTAL 환산 − 기준 인원) × 기준금액 한 번으로
  // 정해지므로, 학생 옆에 금액을 적으면 그 학생 몫처럼 읽혀 시트와도 우리 산정과도 어긋난다.
  const rowHtml = (r: (typeof s.rows)[number], i: number, offset: number) => {
    const dim = r.weight <= 0; // 그 달 수업이 없던 학생 (0회 퇴원 등)
    return `<tr class="${dim ? "dim" : ""}">
      <td class="c">${r.seq ?? offset + i + 1}</td>
      <td class="c">${esc(STUDENT_STATUS_LABEL[r.status] ?? "재원")}</td>
      <td>${esc(r.name)}</td>
      <td class="sm">${esc(r.className ?? "")}</td>
      <td class="c sm">${md(r.enrollDate)}</td>
      <td class="c sm">${md(r.withdrawDate)}</td>
      <td class="c">${sessTxt(r)}</td>
      <td class="num">${unitsTxt(r.weight)}</td>
    </tr>`;
  };
  const tableHtml = (rows: typeof s.rows, offset: number, foot = "") =>
    rows.length
      ? `<table class="pay roster">
      <thead><tr><th>번호</th><th>상태</th><th>이름</th><th>반</th><th>입학</th><th>퇴원</th><th>회차</th><th>환산 학생수</th></tr></thead>
      <tbody>${rows.map((r, i) => rowHtml(r, i, offset)).join("")}${foot}</tbody></table>`
      : "";
  // 시트의 마지막 줄 그대로 — 둘째 단(없으면 첫째 단) 끝에 TOTAL 을 붙인다
  const totalFoot =
    `<tr class="total"><td colspan="7" style="text-align:right">TOTAL 환산 학생수</td>` +
    `<td class="num"><b>${num(s.units)}</b></td></tr>`;

  const payable = s.amount - (args.retention ?? 0);

  return `<div class="compact">${head(
    c,
    `<div class="small">${args.year}년 ${args.month}월분</div>`
  )}
  <div class="doc-title" style="letter-spacing:0.2em">인센티브 산정 내역서</div>
  <p style="text-align:center" class="muted">${args.year}년 ${args.month}월 · ${esc(e.name)} ${esc(e.position ?? "선생님")}</p>

  <table class="kv">
    <tr><th>기준 인원수</th><td>${s.threshold}명</td><th>1인당 기준금액</th><td>${wonUnit(s.perStudent)}</td></tr>
    <tr><th>1회당 단가</th><td>${wonUnit(s.perSession)} <span class="muted">(기준금액 ÷ ${s.standardSessions}회)</span></td><th>월 표준 수업</th><td>${s.standardSessions}회 (만근)</td></tr>
    <tr><th>학생 인원</th><td>총 ${s.totalCount}명 <span class="muted">(만근 ${s.fullCount}명 · 중도 ${s.partialCount}명)</span></td><th>TOTAL 환산 학생수</th><td><b>${num(s.units)}명</b></td></tr>
    <tr><th>기준 초과</th><td><b>${num(s.over)}명</b> <span class="muted">(환산 ${num(s.units)} − 기준 ${s.threshold})</span></td><th>인센티브 합계</th><td><b>${wonUnit(s.amount)}</b></td></tr>
    ${
      args.retention
        ? `<tr><th>퇴직유보금</th><td>${wonUnit(args.retention)} <span class="muted">(인센티브 × 1/12, 별도통장)</span></td><th>인센티브 지급액</th><td><b>${wonUnit(payable)}</b></td></tr>`
        : ""
    }
    ${args.monthlyPay ? `<tr><th>월급여(기본급)</th><td>${wonUnit(args.monthlyPay)}</td><th>급여 + 인센티브</th><td><b>${wonUnit(args.monthlyPay + s.amount)}</b></td></tr>` : ""}
  </table>

  <div class="roster-grid">
    <div>${tableHtml(blocks[0], 0, blocks[1].length ? "" : totalFoot)}</div>
    <div>${tableHtml(blocks[1], half, totalFoot)}</div>
  </div>

  <div class="clause" style="margin-top:8px">
    <div class="small">· 산정식: <b>인센티브 = (TOTAL 환산 학생수 − 기준 인원수) × 1인당 기준금액</b> — (${num(s.units)} − ${s.threshold}) × ${won(s.perStudent)}원 = <b>${won(s.amount)}원</b></div>
    <div class="small">· 환산 학생수 = 해당 월 수업 회차 ÷ ${s.standardSessions}회(만근), 최대 1.000 — 월 중간 입학·전출·퇴원 학생은 실제 회차에 비례합니다 (0회는 '-').</div>
    <div class="small">· 본 내역서는 급여명세서의 <b>인센티브</b> 항목 산출 근거로 첨부됩니다.</div>
  </div>
  </div>`;
}

/* ============ 사업소득·인센티브 산정 내역서 (매출 기준, 명세서 첨부) ============ */
/**
 * 완전비율제(사업소득)·매출비율 인센티브의 학생별 산출 근거.
 *
 * 인원 기준 내역서(`incentiveDetailHtml`)와 **같은 골격·같은 2단 배치**를 쓴다 —
 * 자동산정으로 붙는 문서와 엑셀 업로드로 붙는 문서가 서로 다르게 생기면
 * 받는 사람이 같은 회사 문서로 읽지 못한다. 표의 7·8열만 회차·인센티브 대신
 * 수강료 매출·배분액으로 바뀐다.
 *
 * 월중 입·퇴원 비례는 **매출 금액에 이미 반영**돼 있어(신규 6회 → 380,000 이 아니라 266,000)
 * 재원계수를 따로 곱하지 않는다. 회차는 근거로만 함께 적는다.
 */
export function revenueDetailHtml(args: {
  employee: DocEmployee;
  company: DocCompany;
  year: number;
  month: number;
  students: RosterStudent[];
  /** 배분율 — **계약**의 값(완전비율제 ratioPercent / 인센티브 incRevenuePercent) */
  percent: number;
  /** 사업소득(위탁 완전비율제) · 비율급(비율제 근로계약) · 인센티브(월급+인센티브) */
  kind: "BUSINESS" | "WAGE" | "INCENTIVE";
  /** 비율제 근로계약의 근로소득 상한 — 넘는 몫이 별도 사업장으로 간다는 것을 적는다 */
  wageCap?: number | null;
  /** 그 달 실제로 별도 사업장 몫이 된 금액(급여 기록의 bizIncomeP) — 있으면 다시 계산하지 않고 이 값을 적는다 */
  bizIncome?: number | null;
  /** 상한이 비율급과 경업금지 보상금의 합에 걸렸는가 */
  wageCapWithNonCompete?: boolean;
  /** 비율급 안에서 비과세로 구분해 실은 식대·차량유지비 — 임금명세서의 '비율급' 줄이 이만큼 적은 이유를 적는다 (WAGE) */
  nonTaxInside?: number | null;
  monthlyPay?: number | null; // 월급여 (인센티브 계약자 교차확인용)
  retention?: number | null; // 퇴직유보금
  /** 명단에 적혀 있던 배분율 — 계약과 다르면 경고를 적는다 */
  sheetPercent?: number | null;
  /** 별도 지급처의 단독 비율급 내역서. 확정 산정값과 지급대상 제외액을 명시한다. */
  businessSettlement?: { revenue:number; ratioAmount:number; additionalAmount:number; additionalPercent:number|null; excluded:number; payable:number;
    allocationCap?:number|null;separateNonCompete?:number };
}): string {
  const { employee: e, company: c } = args;
  const calculated = summarizeRevenueShare(args.students, { percent: args.percent });
  const bs=args.businessSettlement;
  const s = bs ? {...calculated,revenue:bs.revenue,amount:bs.ratioAmount} : calculated;
  const isBiz = args.kind === "BUSINESS";
  const isWage = args.kind === "WAGE";
  const label = bs ? "비율급" : isBiz ? "사업소득" : isWage ? "비율급" : "인센티브";
  // 근로소득 상한을 넘은 몫 — 이 회사의 임금이 아니라 별도 사업장의 사업소득이다. 급여 기록에 실제로 가른
  // 금액이 있으면 그대로 쓴다(보상금까지 합쳐 상한을 잰 달은 명단만으로는 다시 지을 수 없다)
  const overCap = !isWage
    ? 0
    : args.bizIncome != null
      ? Math.max(Math.round(args.bizIncome), 0)
      : args.wageCap && s.amount > args.wageCap
        ? s.amount - args.wageCap
        : 0;

  const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, ""));
  const md = (d?: Date | null) =>
    d ? `${new Date(d).getUTCMonth() + 1}/${new Date(d).getUTCDate()}` : "";
  const pctTxt = (p: number) => `${(p * 100).toFixed(2).replace(/\.?0+$/, "")}%`;

  const half = Math.ceil(s.rows.length / 2);
  const blocks = [s.rows.slice(0, half), s.rows.slice(half)];
  // 번호는 명단에 적힌 것을 그대로 쓰고, 없으면 '-' 로 둔다 — 관리시트가 퇴원·휴원 학생을
  // 번호 없이 '-' 로 적기 때문. 자리 순번을 지어내면 그 학생이 재원 명부의 몇 번째인 것처럼 보인다.
  const rowHtml = (r: (typeof s.rows)[number]) => {
    const dim = r.revenue <= 0; // 그 달 수업이 없던 학생 (월초 퇴원 등)
    return `<tr class="${dim ? "dim" : ""}">
      <td class="c">${r.seq ?? "-"}</td>
      <td class="c">${esc(STUDENT_STATUS_LABEL[r.status] ?? "재원")}</td>
      <td>${esc(r.name)}</td>
      <td class="sm">${esc(r.className ?? "")}</td>
      <td class="c sm">${md(r.enrollDate)}</td>
      <td class="c sm">${md(r.withdrawDate)}</td>
      <td class="num">${r.revenue ? won(r.revenue) : "-"}</td>
      <td class="num">${r.amount ? won(r.amount) : "-"}</td>
    </tr>`;
  };
  const tableHtml = (rows: typeof s.rows) =>
    rows.length
      ? `<table class="pay roster rev">
      <thead><tr><th>번호</th><th>상태</th><th>이름</th><th>반</th><th>입학</th><th>퇴원</th><th>① 매출</th><th>② ${esc(label)}</th></tr></thead>
      <tbody>${rows.map(rowHtml).join("")}</tbody></table>`
      : "";

  const payable = s.amount - (args.retention ?? 0);
  const mismatch =
    args.sheetPercent != null && Math.abs(args.sheetPercent - args.percent) > 0.0001;

  return `<div class="compact">${head(
    c,
    `<div class="small">${args.year}년 ${args.month}월분</div>`
  )}
  <div class="doc-title" style="letter-spacing:0.2em">${esc(label)} 산정 내역서</div>
  <p style="text-align:center" class="muted">${args.year}년 ${args.month}월 · ${esc(e.name)} ${esc(e.position ?? "선생님")}</p>

  <table class="kv">
    <tr><th>학생 인원</th><td>총 ${s.totalCount}명 <span class="muted">(수업 있음 ${s.activeCount}명 · 없음 ${s.zeroCount}명)</span></td><th>배분율</th><td><b>${pctTxt(s.percent)}</b></td></tr>
    <tr><th>① 수강료 매출 합계</th><td><b>${wonUnit(s.revenue)}</b></td><th>② ${esc(label)}</th><td><b>${wonUnit(s.amount)}</b> <span class="muted">(① × ${pctTxt(s.percent)})</span></td></tr>
    ${bs ? `${bs.additionalAmount ? `<tr><th>③ 계약 기준 추가 산정액</th><td colspan="3">${wonUnit(bs.additionalAmount)}${bs.additionalPercent ? ` <span class="muted">(① × ${pctTxt(bs.additionalPercent)})</span>` : ''}</td></tr>` : ''}
      <tr><th>타 사업장 지급대상 제외액</th><td colspan="3">${wonUnit(bs.excluded)}</td></tr>
      ${bs.payable !== s.amount+bs.additionalAmount-bs.excluded ? `<tr><th>확정 산정 조정액</th><td colspan="3">${wonUnit(bs.payable-(s.amount+bs.additionalAmount-bs.excluded))}</td></tr>` : ''}
      <tr><th>사업소득 지급대상액</th><td colspan="3"><b>${wonUnit(bs.payable)}</b> <span class="muted">(비율급 + 추가 산정액 - 타 사업장 지급대상 제외액${bs.payable !== s.amount+bs.additionalAmount-bs.excluded ? ' + 확정 산정 조정액' : ''})</span></td></tr>` : ''}
    ${
      !bs && args.retention
        ? `<tr><th>퇴직유보금</th><td>${wonUnit(args.retention)} <span class="muted">(${esc(label)} × 1/12, 별도통장)</span></td><th>${esc(label)} 지급액</th><td><b>${wonUnit(payable)}</b></td></tr>`
        : ""
    }
    ${!bs && args.monthlyPay ? `<tr><th>월급여(기본급)</th><td>${wonUnit(args.monthlyPay)}</td><th>급여 + ${esc(label)}</th><td><b>${wonUnit(args.monthlyPay + s.amount)}</b></td></tr>` : ""}
  </table>

  <div class="roster-grid">
    <div>${tableHtml(blocks[0])}</div>
    <div>${tableHtml(blocks[1])}</div>
  </div>

  <div class="clause" style="margin-top:8px">
    <div class="small">· 산정식: <b>${esc(label)} = Σ 수강료 매출 × ${pctTxt(s.percent)}</b></div>
    <div class="small">· 월 중간에 입학·전출·퇴원한 학생은 <b>실제 수업 회차에 비례한 수강료</b>가 ① 에 잡혀 있습니다 (그 달 수업이 없으면 0원).</div>
    ${
      bs
        ? `<div class="small">· 본 내역서는 ${esc(c.name)}의 사업소득 지급명세서에 기재한 <b>지급대상액 ${wonUnit(bs.payable)}</b>의 산정 근거입니다.</div>
          <div class="small">· 산정 기준액 중 <b>${wonUnit(bs.excluded)}</b>은 타 사업장의 근로소득에 포함되는 금액으로, <b>당초부터 ${esc(c.name)}의 사업소득 지급대상에 포함되지 않습니다.</b> 본 지급처가 지급할 사업소득에서 사후 공제하는 금액이 아닙니다.</div>
          ${bs.separateNonCompete?`<div class="small">· 기존 합산 산정 기준 ${wonUnit(bs.allocationCap ?? bs.excluded+bs.separateNonCompete)} 중 경업금지보상금 ${wonUnit(bs.separateNonCompete)}은 별도 명세서로 구분했습니다. 실제 근로소득 배정액은 ${wonUnit(bs.excluded)}이며, 이 사업소득 지급대상액에는 별도 보상금이 포함되지 않습니다.</div>`:''}
          ${!args.students.length ? '<div class="small">· 이 달은 학생별 산정 명단 없이 확정된 월 매출 합계 기준으로 표시합니다.</div>' : calculated.revenue!==bs.revenue ? `<div class="small">· 현재 명단 매출 합계 ${wonUnit(calculated.revenue)}와 확정 산정 기준 매출 ${wonUnit(bs.revenue)}가 다릅니다. 지급대상액은 확정 산정 기록을 사용합니다.</div>` : ''}`
        : isBiz
        ? `<div class="small">· 본 내역서는 사업소득 지급명세서의 <b>지급총액</b> 산출 근거로 첨부됩니다. 위탁계약이므로 주휴·연차·퇴직금·4대보험은 적용되지 않습니다.</div>`
        : isWage
        ? `<div class="small">· 본 내역서는 임금명세서의 <b>비율급</b>(근로계약서 제4조) 산출 근거로 첨부됩니다.${
            overCap
              ? ` 이 중 ${args.wageCapWithNonCompete ? "근로계약서 제4조의 상한" : "근로소득 상한"}(월 ${won(
                  args.wageCap ?? 0
                )}원${args.wageCapWithNonCompete ? " — 경업금지 보상금과 합친 금액 기준" : ""})을 넘는 <b>${won(overCap)}원</b>은 별도 사업장의 「사업소득 지급명세서」에 실립니다.`
              : ""
          }${
            // 식대·차량유지비(비과세)는 이 비율급 안에 든 금액이다 — 명세서는 그만큼을 따로 적으므로 두 문서의
            // '비율급' 숫자가 왜 다른지 여기서 밝힌다
            (args.nonTaxInside ?? 0) > 0
              ? ` 이 비율급에는 식대 등 비과세 <b>${won(args.nonTaxInside!)}원</b>이 포함되어 있어, 임금명세서에는 그만큼을 비과세 항목으로 나누어 적습니다.`
              : ""
          }</div>`
        : `<div class="small">· 본 내역서는 급여명세서의 <b>인센티브</b> 항목 산출 근거로 첨부됩니다.</div>`
    }
    ${
      mismatch
        ? `<div class="small" style="color:#b91c1c">· ⚠️ 명단에 적힌 배분율(${pctTxt(args.sheetPercent!)})과 계약상 배분율(${pctTxt(s.percent)})이 다릅니다 — <b>계약 기준</b>으로 산정했습니다.</div>`
        : ""
    }
    <div class="small">· 학생별 금액은 원 단위로 반올림하며, 반올림 잔차는 합계가 <b>① × ${pctTxt(s.percent)}</b> 와 정확히 일치하도록 조정됩니다.</div>
  </div>
  </div>`;
}

/**
 * 명단 모양에 맞는 내역서를 고른다 — 매출 열이 있으면 매출 기준, 없으면 인원 기준.
 * 첨부하는 쪽(doc-service)은 이 함수만 부르면 된다.
 */
export function rosterDetailHtml(args: {
  employee: DocEmployee;
  company: DocCompany;
  year: number;
  month: number;
  students: RosterStudent[];
  kind: "BUSINESS" | "WAGE" | "INCENTIVE";
  /** 비율제 근로계약의 근로소득 상한 (WAGE) */
  wageCap?: number | null;
  /** 그 달 별도 사업장 몫(급여 기록의 bizIncomeP) — WAGE */
  bizIncome?: number | null;
  /** 상한이 비율급과 경업금지 보상금의 합에 걸렸는가 — WAGE */
  wageCapWithNonCompete?: boolean;
  /** 비율급 안에서 비과세로 구분해 실은 식대·차량유지비 — WAGE */
  nonTaxInside?: number | null;
  /** 매출 기준 — 계약상 배분율 */
  percent?: number | null;
  sheetPercent?: number | null;
  /** 인원 기준 — 계약상 기준 인원·기준금액 */
  threshold?: number | null;
  perStudent?: number | null;
  monthlyPay?: number | null;
  retention?: number | null;
}): string | null {
  if (!args.students.length) return null;
  if (isRevenueRoster(args.students)) {
    if (!args.percent) return null; // 배분율이 계약에 없으면 산정할 수 없다
    return revenueDetailHtml({
      employee: args.employee,
      company: args.company,
      year: args.year,
      month: args.month,
      students: args.students,
      percent: args.percent,
      kind: args.kind,
      wageCap: args.wageCap ?? null,
      bizIncome: args.bizIncome ?? null,
      wageCapWithNonCompete: args.wageCapWithNonCompete ?? false,
      nonTaxInside: args.nonTaxInside ?? null,
      sheetPercent: args.sheetPercent ?? null,
      monthlyPay: args.monthlyPay ?? null,
      retention: args.retention ?? null,
    });
  }
  return incentiveDetailHtml({
    employee: args.employee,
    company: args.company,
    year: args.year,
    month: args.month,
    students: args.students,
    threshold: args.threshold ?? 0,
    perStudent: args.perStudent ?? 0,
    monthlyPay: args.monthlyPay ?? null,
    retention: args.retention ?? null,
  });
}

/* ==================== 보강 오버타임 산정 내역서 ==================== */

/** 산정 결과 한 줄 (lib/overtime.ts 의 OtLine 과 같은 모양) */
export interface OvertimeDetailLine {
  date: string; // YYYY-MM-DD
  timeLabel: string; // "19:00~22:00"
  category: string;
  kind: string; // OVERTIME | HOLIDAY
  night: boolean;
  over?: boolean;
  hours: number;
  countedHours: number;
  multiplier: number;
  reason?: string;
}

const WEEK_KO = ["일", "월", "화", "수", "목", "금", "토"];

/**
 * 급여명세서에 첨부되는 「보강 오버타임 산정 내역서」.
 * 어떤 보강이 어떤 구분(연장/휴일)으로 몇 시간 인정됐는지, 왜 깎였는지까지
 * 한 장에 남겨 직원이 명세서만 보고도 확인할 수 있게 한다.
 */
/**
 * 시간대 표기를 분 단위로 다듬는다 — 「08:30~12:49.98000000000002」 → 「08:30~12:50」.
 * 산정 엔진은 고쳤지만(lib/overtime.ts) 그 전에 산정해 **급여 기록에 저장된 줄**은 옛 표기를
 * 그대로 갖고 있고, 발송(SENT)된 달은 재산정하지 않는다. 그래서 그리는 자리에서도 바로잡는다.
 */
export function cleanTimeLabel(label: string): string {
  return String(label ?? "").replace(/(\d{1,2}):(\d{1,2}\.\d+)/g, (_m, h: string, m: string) => {
    let hh = Number(h);
    let mm = Math.round(Number(m));
    if (mm >= 60) {
      hh += Math.floor(mm / 60);
      mm %= 60;
    }
    return `${String(hh % 24).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  });
}

export function overtimeDetailHtml(args: {
  employee: DocEmployee;
  company: DocCompany;
  year: number;
  month: number;
  hourlyWage: number;
  lines: OvertimeDetailLine[];
  excluded?: OvertimeDetailLine[];
  categoryLabel: Record<string, string>;
}): string {
  const { employee: e, company: c, hourlyWage } = args;
  const num = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
  const dow = (d: string) => WEEK_KO[new Date(`${d}T00:00:00Z`).getUTCDay()];
  const kindOf = (l: OvertimeDetailLine) =>
    l.kind === "HOLIDAY"
      ? l.over
        ? "휴일(8h초과)"
        : "휴일근로"
      : l.kind === "OVERTIME"
      ? "연장(법정가산)"
      : "연장근로";

  const rowHtml = (l: OvertimeDetailLine) => {
    const amount = Math.round(l.countedHours * hourlyWage * l.multiplier);
    return `<tr>
      <td class="c sm">${esc(l.date.slice(5))}(${dow(l.date)})</td>
      <td class="c sm">${esc(cleanTimeLabel(l.timeLabel))}</td>
      <td class="sm">${esc(args.categoryLabel[l.category] ?? l.category)}</td>
      <td class="c sm">${kindOf(l)}${l.night ? " +야간" : ""}</td>
      <td class="c">${num(l.countedHours)}h</td>
      <td class="c">×${l.multiplier}</td>
      <td class="num">${won(amount)}</td>
    </tr>`;
  };

  const total = args.lines.reduce(
    (a, l) => a + Math.round(l.countedHours * hourlyWage * l.multiplier),
    0
  );
  const sumH = (f: (l: OvertimeDetailLine) => boolean) =>
    Math.round(args.lines.filter(f).reduce((a, l) => a + l.countedHours, 0) * 100) / 100;

  const cut = (args.excluded ?? []).filter((l) => l.hours > 0);

  return `<div class="compact">${head(c, `<div class="small">${args.year}년 ${args.month}월분</div>`)}
  <div class="doc-title" style="letter-spacing:0.2em">보강 오버타임 산정 내역서</div>
  <p style="text-align:center" class="muted">${args.year}년 ${args.month}월 · ${esc(e.name)} ${esc(e.position ?? "선생님")}</p>

  <table class="kv">
    <tr><th>통상시급</th><td>${wonUnit(hourlyWage)}</td><th>연장근로</th><td>${num(sumH((l) => l.kind === "EXTRA"))}시간 <span class="muted">(가산 없음)</span>${
      sumH((l) => l.kind === "OVERTIME") > 0
        ? ` · 법정가산 ${num(sumH((l) => l.kind === "OVERTIME"))}시간`
        : ""
    }</td></tr>
    <tr><th>휴일근로</th><td>${num(sumH((l) => l.kind === "HOLIDAY" && !l.over))}시간 <span class="muted">(8시간 초과 ${num(sumH((l) => !!l.over))}시간)</span></td><th>야간근로</th><td>${num(sumH((l) => l.night))}시간 <span class="muted">(가산 +0.5)</span></td></tr>
    <tr><th>수당 합계</th><td colspan="3"><b>${wonUnit(total)}</b></td></tr>
  </table>

  ${
    args.lines.length
      ? `<table class="pay">
      <thead><tr><th>일자</th><th>시간대</th><th>보강종류</th><th>구분</th><th>인정시간</th><th>배수</th><th>금액</th></tr></thead>
      <tbody>${args.lines.map(rowHtml).join("")}
        <tr class="total"><td colspan="6">합계</td><td class="num">${won(total)}</td></tr>
      </tbody></table>`
      : `<p class="muted" style="text-align:center">이 달에 수당으로 인정된 보강 근무가 없습니다.</p>`
  }

  ${
    cut.length
      ? `<div class="clause" style="margin-top:8px">
      <div class="small"><b>수당에 반영되지 않은 근무</b></div>
      ${cut
        .map(
          (l) =>
            `<div class="small">· ${esc(l.date.slice(5))}(${dow(l.date)}) ${esc(cleanTimeLabel(l.timeLabel || ""))} ${num(
              l.hours
            )}시간 — ${esc(l.reason ?? "수당 대상 아님")}</div>`
        )
        .join("")}
    </div>`
      : ""
  }

  <div class="clause" style="margin-top:8px">
    <div class="small">· <b>연장근로</b>: 평일 소정근로시간 밖 또는 토요일 근무 — 주 소정근로가 40시간 미만이라
      법정 가산 대상이 아니며 통상시급 ×1.0 으로 지급합니다 (1일 8시간·주 40시간을 넘는 부분은 ×1.5).</div>
    <div class="small">· <b>휴일근로</b>: 일요일·공휴일 근무 — 8시간까지 ×1.5, 초과분 ×2.0 (근로기준법 §56②)</div>
    <div class="small">· <b>야간근로</b>: 22시~06시 사이 근무에 +0.5 가산 (해당 항목이 있을 때만 표시)</div>
    <div class="small">· 소정근로시간 안에서 진행된 보강은 월 급여에 이미 포함되어 별도 수당이 발생하지 않습니다.</div>
    <div class="small">· 내신의무보강은 내신 기간별 인정 상한이 있으며, 수당이 큰 근무부터 상한을 채웁니다.</div>
    <div class="small">· 본 내역서는 급여명세서의 <b>연장·휴일·야간근로수당</b> 항목 산출 근거로 첨부됩니다.</div>
  </div>
  </div>`;
}
