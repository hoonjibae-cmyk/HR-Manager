// 유쌤에듀 문서 HTML 템플릿 (→ PDF)
// 엑셀의 실제 계약서/서약서/동의서/명세서 법적 문구를 원문 그대로 재현.

import { won, wonUnit, ymd, ymdKo, maskRRN } from "./format";
import { normalizeTiers, tierRangeLabel } from "./incentive-tiers";
import { DAY_KO, PAY_SCHEME_LABEL, parseSchedule, isContractorContract, type ScheduleDay } from "./constants";
import { computeWeeklyHours, inclusiveWageBreakdown, WEEKS_PER_MONTH } from "./payroll";
import type { DocGroup, PdfOptions } from "./pdf";
import { paySchemeOfTemplate } from "./contracts";
import {
  NON_COMPETE_MONTHS,
  NON_COMPETE_RADIUS_KM,
  NON_COMPETE_RETURN_DAYS,
  ratioPctLabel,
} from "./non-compete";
import { bizPayerMissingMessage, DEFAULT_BIZ_PAYER_SERVICE, hasSplitIncome } from "./ratio-employee";
import {
  insuredWageApplies,
  insuredMonthlyApplies,
  insuredMonthlyTotal,
  bizIncomeConfirmApplies,
  type BizIncomeConfirmVariant,
} from "./insured-wage";
import { serviceContractApplies, serviceDutyOf, SERVICE_CONTRACT_TITLE } from "./service-contract";
import { probationPayOf } from "./probation-pay";

/**
 * 부서가 정하는 서류 정책 — 어떤 서류를 발급할지.
 * 실제 값은 DB(`Department`)에서 오지만, 문서 모듈이 DB 를 끌어오지 않도록 모양만 여기 둔다
 * (구조적 타이핑이라 `lib/departments.ts` 의 DeptRow 가 그대로 들어맞는다).
 */
export interface DeptDocPolicy {
  docPledgeServiceII: boolean;
  docPromotion: boolean;
  docHealth: boolean;
  docNonCompete: boolean;
}

export interface DocCompany {
  name: string;
  ceo: string;
  bizNo: string;
  phone: string;
  address: string;
  payday?: number;
  /** 학원 로고 (data URI). 없으면 문서 머리에 회사명만 나온다 */
  logo?: string | null;
  /** 법인 인감/직인 (data URI). 없으면 `(인)`·`(직인)` 글자만 찍힌다 */
  stamp?: string | null;
  /**
   * 별도 사업장 상호 — 비율제 근로계약의 근로소득 상한 조항에 적는다(넘는 부분을 지급하는 사업자).
   * 비어 있으면 '별도 사업자' 로만 적는다. lib/ratio-employee.ts
   */
  bizPayerName?: string | null;
  /**
   * 별도 사업장 — 필수 항목(상호·사업자등록번호·대표자·주소)이 다 있을 때만. 근로소득 상한을 둔
   * 비율제 근로계약의 계약서 세트에 이 사업장 명의의 **용역위탁계약서**가 함께 나간다(`contractGroups`).
   */
  bizPayer?: DocBizPayer | null;
  /** 별도 사업장 정보 중 비어 있는 필수 항목(라벨) — 위탁계약서를 못 만들 때 안내에 쓴다 */
  bizPayerMissing?: string[];
}

/** 별도 사업장(사업소득 지급처) — lib/ratio-employee.ts 의 BizPayer 와 같은 모양 */
export interface DocBizPayer {
  name: string;
  bizNo: string;
  ceo: string;
  address: string;
  phone: string;
  /** 위탁 용역 내용(설정 화면) — 비우면 기본 문구(DEFAULT_BIZ_PAYER_SERVICE) */
  service?: string | null;
}
export interface DocEmployee {
  name: string;
  rrn?: string | null;
  birth?: string | null;
  department?: string | null;
  position?: string | null;
  duty?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  hireDate: Date;
  resignDate?: Date | null;
  incomeType: string;
  payScheme: string;
  /** 위탁계약(프리랜서) — 카드의 거울. 문서가 4대보험·연차 문구를 가릴 때 쓴다(isContractorContract) */
  isContractor?: boolean | null;
  /** 비율제 근로계약 — RATIO 지만 근로자(lib/ratio-employee.ts) */
  ratioEmployee?: boolean | null;
  baseWage: number;
  positionAllow: number;
  mealAllow: number;
  carAllow: number;
  schedule: string;
  breakPaid?: boolean;
  /** 퇴직유보금 전용 통장 — 퇴직유보금 확인서에 적는다 */
  retentionBank?: string | null;
  retentionAccount?: string | null;
}
export interface DocContract {
  stage: string;
  templateKey: string;
  startDate: Date;
  endDate?: Date | null;
  isProbation: boolean;
  probationMonths: number;
  /**
   * 수습기간 급여 — 수습기간의 급여를 원래 급여와 **다르게 정한 계약만**(v1.83.0. lib/probation-pay.ts).
   * 월급제·월급+인센티브는 월 급여 총액(`baseWage` 와 같은 기준), 시급제는 시급. 값이 있으면 제1조의 「수습기간 중
   * 급여는 100% 지급한다」가 「제4조에서 따로 정한다」로 바뀌고 제4조 ① 아래에 수습기간 급여가 찍힌다.
   * 없으면(또는 수습이 없는 계약·위탁·비율급이면) 계약서는 예전과 한 글자도 다르지 않다.
   */
  probationWage?: number | null;
  baseWage: number;
  positionAllow: number;
  mealAllow: number;
  carAllow: number;
  ratioPercent?: number | null;
  /** 최저보장액(월) — 비율제 근로계약이면 근로기준법 §47 보장급으로 제4조에 적는다 */
  ratioMinGuarantee?: number | null;
  /** 비율제 근로계약 — 강의위탁계약서가 아니라 근로계약서(비율급)가 나간다 */
  ratioEmployee?: boolean | null;
  /** 근로소득 상한(월) — 넘는 부분은 별도 사업장의 위탁계약에 따른다고 제4조에 적는다 */
  ratioWageCap?: number | null;
  incThreshold?: number | null;
  incPerStudent?: number | null;
  /** 매출 비율 인센티브 (0.15 = 15%) — 인원 기준과 다른 갈래 */
  incRevenuePercent?: number | null;
  /** 인원 기준 인센티브 산정 대상 — null/"OWN"=담당 원생, "ACADEMY"=학원 전체 재원생(교수부장) */
  incScope?: string | null;
  /** 재원생 수 산정 방식 (ACADEMY) — "SNAPSHOT15"=매월 15일 기준, null/"WEIGHTED"=가중인원 */
  incCountMethod?: string | null;
  /** 구간표(lib/incentive-tiers.ts) — 있으면 별지 제3조가 구간표로 바뀐다 */
  incTiers?: unknown;
  /** 위탁계약(프리랜서) — 개인사업자 지위 확인서가 함께 나간다 */
  isContractor?: boolean | null;
  /**
   * 이 계약의 세무구분 — EMPLOYEE(4대보험) | FREELANCE(사업소득 3.3%). 없는 옛 계약은 카드의 값으로 본다.
   * 카드는 '오늘' 의 거울이라, 미리 만든 계약·지난 계약의 서식은 계약의 값을 봐야 한다.
   */
  incomeType?: string | null;
  /**
   * 4대보험 기준 시급 — **조교팀의 3.3% 시급제 근로계약**에만. 값이 있으면 제4조 ① 아래에 「위 시급은 3.3% 기준
   * 시급이며 4대보험으로 진행할 경우의 시급은 아래 기준을 따른다」와 함께 찍힌다. 없으면(또는 조교팀이 아니면)
   * 계약서는 예전 그대로다. lib/insured-wage.ts
   */
  insuredHourlyWage?: number | null;
  /**
   * 4대보험 기준 월 급여 총액 — **교수부의 3.3% 월급제·월급+인센티브 근로계약**에만(v1.78.0). 값이 있으면 제4조 ① 의
   * 임금 항목 표 아래에 「위 기준급여는 3.3% 기준 월 지급 총액이다. … 4대보험에 가입(전환)하는 경우 또는 사유를
   * 불문하고 4대보험이 소급하여 적용되는 경우에는 위 금액이 아니라 아래의 4대보험 기준 월 지급 총액을 기준급여로
   * 하여 진행한다」와 그 금액(직책수당을 더한 기준급여 꼴)이 찍힌다. 없으면(또는 교수부가 아니면) 계약서는 예전
   * 그대로다. lib/insured-wage.ts
   */
  insuredMonthlyWage?: number | null;
  /** 포괄임금 — 기본급 산정시간(월). 없으면 근로시간표에서 환산 */
  fixedBaseHours?: number | null;
  /** 포괄임금 — 약정(고정) 시간외근로시간(월) */
  fixedOtHours?: number | null;
  /** 포괄임금 — 약정(고정) 야간근로시간(월) */
  fixedNightHours?: number | null;
  /**
   * 경업금지 보상금(월) — 값이 있으면 제4조에 따로 적고 「경업금지 및 경업금지 보상금」 조항이
   * 들어간다(월급제·인센티브 근로계약서만). 없으면 계약서는 예전 그대로다.
   */
  nonCompetePay?: number | null;
  /**
   * 경업금지 보상금 비율(0.03 = 3%) — 완전비율제. 값이 있을 때만 조항이 붙고, 없으면 예전 그대로다.
   *  · 강의위탁계약서: 제5조에 보상금 비율, 제7조에 전액 반환·별도 법적 조치
   *  · 비율급 근로계약서: 제4조에 보상금 한 줄, 제8조 「경업금지 및 경업금지 보상금」(월급제와 같은 틀)
   */
  nonCompeteRatio?: number | null;
}

function esc(s: any): string {
  if (s == null) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const CIRC = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫", "⑬", "⑭", "⑮"];

/** 빈칸(자필 기재용 밑줄) */
function blank(width = 16): string {
  return `<span class="fill">${"&nbsp;".repeat(width)}</span>`;
}

/** 본문 우측 자필 서명 유도줄 (원문 양식의 '동 의 자 :' / '확 인 자 :') */
function inlineSign(label: string): string {
  return `<p class="inline-sign">${esc(label)} : ${blank(12)} (인)</p>`;
}

/** 로고가 등록돼 있으면 회사명 왼쪽에 함께 찍는다 */
export function logoImg(c: DocCompany): string {
  return c.logo ? `<img class="clogo" src="${c.logo}" alt=""/>` : "";
}

/**
 * 법인 인감(직인) — 등록돼 있으면 `(인)`·`(직인)` 글자 자리에 도장을 찍는다.
 *
 * **자리를 차지하지 않게 절대배치**한다(`.stamp-anchor` 가 0×0). 실물 도장처럼 이름 위에
 * 살짝 겹쳐 찍히면서도 줄 높이를 밀지 않아, 2페이지로 맞춰 둔 계약서가 3페이지로 늘어나지 않는다.
 * 크기는 A4 인쇄 기준 20mm(계약서 축소본 17mm) — 법인인감은 가로·세로 1cm 초과 3cm 이내다
 * (인감증명법 시행령 §11). 없으면 예전처럼 글자만 남아 손도장을 찍을 자리가 된다.
 */
export function stampImg(c: DocCompany, alt = "직인"): string {
  return c.stamp
    ? `<span class="stamp-anchor"><img class="stamp-img" src="${c.stamp}" alt="${esc(alt)}"/></span>`
    : "";
}

/** 회사 날인 자리 — 도장이 있으면 도장, 없으면 `(인)` 글자 */
function companySeal(c: DocCompany, label = "(인)"): string {
  return c.stamp ? stampImg(c) : `<span class="seal">${label}</span>`;
}

function companyHead(c: DocCompany, tag?: string): string {
  return `<div class="company-head">
    <div class="cbrand">${logoImg(c)}
      <div><div class="cname">${esc(c.name)}</div>
        <div class="cmeta">대표 ${esc(c.ceo)} · 사업자등록번호 ${esc(c.bizNo)}<br/>${esc(c.address)}${
          c.phone ? ` · ${esc(c.phone)}` : ""
        }</div>
      </div>
    </div>
    ${tag ? `<div class="doc-tag">${esc(tag)}</div>` : ""}
  </div>`;
}

/**
 * 서명 필드 (라벨 + 값/밑줄).
 * `stamp` 를 주면 `(인)` 자리에 법인 인감을 찍는다 — **"갑"(회사) 쪽에만** 준다.
 * "을"(직원) 칸은 본인이 직접 날인할 자리라 언제나 글자로 남긴다.
 */
function sigField(
  label: string,
  value?: string | null,
  seal = false,
  stamp?: DocCompany | null
): string {
  const mark = seal ? ` ${stamp ? companySeal(stamp) : '<span class="seal">(인)</span>'}` : "";
  if (value) {
    return `<div class="f"><span class="lbl">${esc(label)}</span><b>${esc(value)}</b>${mark}</div>`;
  }
  return `<div class="f"><span class="lbl">${esc(label)}</span><span class="fill">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span>${mark}</div>`;
}

/**
 * 계약 당사자 서명 박스 (갑/을 나란히) — 원문 양식 필드 순서.
 * `partyA` 는 갑의 지위 — 기본 '사용자'. 별도 사업장 용역위탁계약서는 '위탁자' 를 준다
 * (위탁계약서에 '사용자' 라고 적으면 갑이 스스로 근로관계의 사용자임을 적는 셈이 된다).
 */
function signDuo(c: DocCompany, e: DocEmployee, partyB: string, partyA = "사용자"): string {
  return `<div class="sign-area"><div class="sign-duo">
      <div>
        <div class="sign-party">"갑" (${esc(partyA)})</div>
        <div class="sign-box"><div class="sign-grid one">
          ${sigField("회사명", c.name)}
          ${sigField("주소지", c.address)}
          ${sigField("대표자", c.ceo, true, c)}
          ${sigField("전화번호", c.phone)}
        </div></div>
      </div>
      <div>
        <div class="sign-party">"을" (${esc(partyB)})</div>
        <div class="sign-box"><div class="sign-grid one">
          ${sigField("생년월일", e.birth)}
          ${sigField("주소지", e.address)}
          ${sigField("성명", e.name, true)}
          ${sigField("전화번호", e.phone)}
        </div></div>
      </div>
    </div></div>`;
}

/** 계약서 교부 확인 문구 (원문 말미) */
function handoverConfirm(): string {
  return `<div class="handover">
    <p>계약자 본인 ( ${blank(10)} ) 은/는 상기와 같이 작성된 계약서를 <span class="trace">교부</span> 받았기에 이에 <span class="trace">확인</span>합니다. &nbsp;&nbsp; 확인자 : ${blank(10)} (인)</p>
    <p class="small">** 자필로 회색 글씨를 따라서 기입 후, 날인 요망</p>
  </div>`;
}

function scheduleTable(schedule: ScheduleDay[]): string {
  const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const byDay: Record<string, ScheduleDay | undefined> = {};
  schedule.forEach((s) => (byDay[s.day] = s));
  const cell = (fn: (s?: ScheduleDay) => string) =>
    days.map((d) => `<td style="text-align:center">${fn(byDay[d])}</td>`).join("");
  const dur = (s?: ScheduleDay) => {
    if (!s || !s.work) return "-";
    const [sh, sm] = s.start.split(":").map(Number);
    const [eh, em] = s.end.split(":").map(Number);
    const h = eh + em / 60 - (sh + sm / 60) - (s.breakH || 0);
    return h > 0 ? h.toFixed(1) : "-";
  };
  return `<table class="kv sched"><tbody>
    <tr><th>구분</th>${days.map((d) => `<td style="text-align:center;font-weight:700;background:#f7f9ff">${DAY_KO[d]}</td>`).join("")}</tr>
    <tr><th>시업시각</th>${cell((s) => (s?.work ? s.start : "-"))}</tr>
    <tr><th>종업시각</th>${cell((s) => (s?.work ? s.end : "-"))}</tr>
    <tr><th>휴게시간</th>${cell((s) => (s?.work ? String(s.breakH ?? 0) : "-"))}</tr>
    <tr><th>소정근로시간</th>${cell(dur)}</tr>
  </tbody></table>`;
}

/** 사직(해지) 통보 기한: 교수부 60일 / 그 외 30일 */
function resignNoticeDays(e: DocEmployee): number {
  return (e.department ?? "").includes("교수부") ? 60 : 30;
}

/**
 * **기간제(계약기간을 정한) 근로계약의 중도해지 통보 기한** — 퇴직 희망일 2개월 전.
 *
 * 부서별로 갈리는 `resignNoticeDays()`(의원사직)와 **별개**다. 기간제 계약은 만료로 끝나는
 * 것이 원칙이고 중도해지는 예외라, 부서와 무관하게 같은 기간을 둔다.
 * (교수부는 어차피 60일이라 같고, 그 외 부서는 30일 → 2개월로 길어진다.)
 */
export const FIXED_TERM_NOTICE_LABEL = "2개월";

/**
 * 기간제 계약의 계약종료·중도해지 조항.
 *
 * 계약기간을 정한 계약은 **만료로 종료함이 원칙**이고, 중도해지는 민법 제661조
 * (고용기간의 약정이 있는 경우에도 부득이한 사유가 있으면 해지할 수 있다)의
 * 부득이한 사유가 있을 때 또는 당사자 합의가 있을 때에 한한다.
 * 학원은 학사일정이 있어 종료 시점을 아무 때나 잡을 수 없으므로 정규·내신 종료일을 원칙으로 둔다.
 */
function fixedTermEndClauses(): string[] {
  return [
    `본 계약은 <b>계약기간 만료로 종료함을 원칙</b>으로 하며, 당사자는 「민법」 제661조에 정한 부득이한 사유가 있는 경우에 한하여 중도해지할 수 있다.`,
    `제①항에도 불구하고 당사자가 합의하는 경우 계약을 중도 종료할 수 있다. 이 경우 종료일은 <b>학사일정을 고려하여 협의</b>로 정하되, 원칙적으로 <b>정규 또는 내신 종료일</b>로 한다.`,
    `제①항·제②항에 따라 계약을 중도 종료하고자 하는 당사자는 <b>퇴직(종료) 희망일의 ${FIXED_TERM_NOTICE_LABEL} 이전</b>에 그 뜻을 서면으로 상대방에게 통지한다. "을"이 사직하고자 하는 경우 같은 기한까지 사직서를 제출한다.`,
    `"을"은 종료일까지 담당 수업을 수행하고, "갑"이 정한 인수인계 기준에 따라 후임자에게 인계한다.`,
  ];
}

/**
 * 계약서 서명란 위 **작성일자** — 1순위 발급(출력)일, 단 발급일이 계약 시작일보다
 * **뒤**면 계약 시작일로 되돌린다. 즉 `min(발급일, 시작일)`.
 *
 * 미래 시작 계약(예: 내년 1/1 발효)을 미리 뽑으면 실제로 서명하는 날(오늘)이 찍혀야 하고,
 * 이미 시작된 계약을 재발급하면 원래 계약일이 그대로 찍혀야 한다 — 재발급본에 오늘 날짜가
 * 찍히면 서명본 원본과 날짜가 달라져 다른 계약서처럼 보인다.
 *
 * 제1조(계약기간)·별지 제2조(약정기간)의 시작일 표기와는 무관하다 — 그쪽은 언제나 계약 시작일.
 */
export function contractSignDate(startDate: Date, printedAt: Date): Date {
  return printedAt.getTime() > startDate.getTime() ? startDate : printedAt;
}

/** KST 오늘 — 앱의 날짜 저장 규칙(KST 벽시계를 UTC 필드에 담는다)에 맞춘 기본 발급일 */
function kstNow(): Date {
  return new Date(Date.now() + 9 * 3600_000);
}

/** 시간 표기 — 209 / 4.345 / 172.062 처럼 불필요한 0 없이 */
function hoursText(h: number): string {
  const s = h.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  return `${s}시간`;
}

/**
 * 근로계약서 제8조 「경업금지 및 경업금지 보상금」 — 보상금이 있을 때만 들어간다.
 *  · 범위(퇴직 후 6개월 · 반경 2km · 원생/학부모/강사 유인 금지)는 보안서약서 제3항과 같은 값이다.
 *  · 반환(③)은 '이행하지 않은 의무의 대가를 돌려받는 것' 으로 적는다 — 위약금·손해배상액의
 *    예정으로 읽히면 근로기준법 §20(위약 예정의 금지)에 걸린다. 실손해 배상·금지 청구는 별도로 남긴다(④).
 *  · `payLine` 은 ② 지급 문구(월급제 금액 / 비율급 비율), `basis` 는 ⑤ 의 '보상금의 금액·비율'.
 */
function nonCompeteArticleHtml(payLine: string, basis: "금액" | "비율"): string {
  return `<div class="clause"><h3>제 8조 (경업금지 및 경업금지 보상금)</h3>
    <p class="sub">① "을"은 재직 중은 물론 근로계약 종료일로부터 <b>${NON_COMPETE_MONTHS}개월간</b> "갑"의 사업장으로부터 반경 <b>${NON_COMPETE_RADIUS_KM}km</b> 이내에서 "갑"과 동일한 직종(학원·교습소 등 교습업)에 취업하거나 이를 경영(개설·운영)하여서는 아니 되며, 같은 기간 동안 장소와 관계없이 "갑"의 원생·학부모 또는 강사를 유인하여 본인 또는 제3자의 이익을 취득하여서는 아니 된다.</p>
    <p class="sub">② ${payLine}</p>
    <p class="sub">③ "을"이 제①항을 위반한 경우 "을"은 그때까지 지급받은 경업금지 보상금 <b>전액</b>을 "갑"의 서면 청구일로부터 ${NON_COMPETE_RETURN_DAYS}일 이내에 "갑"에게 반환하여야 한다.</p>
    <p class="sub">④ 제③항의 반환은 이행되지 않은 의무에 대하여 지급된 대가를 돌려받는 것으로서 위약금이나 손해배상액의 예정이 아니며, "갑"은 이와 별도로 "을"의 위반으로 발생한 손해의 배상 청구, 위반행위의 금지 청구(가처분 포함) 등 관계 법령에 따른 민·형사상 법적 조치를 취할 수 있다.</p>
    <div class="avoid"><p class="sub">⑤ "을"은 본 조의 경업금지 기간·지역·범위와 보상금의 ${basis} 및 반환 의무에 관하여 충분히 설명을 듣고 이해하였으며, 이에 동의한다.</p>
    ${inlineSign("동 의 자")}</div></div>`;
}

/* ============================ 근로/위탁 계약서 ============================ */
export function contractHtml(args: {
  employee: DocEmployee;
  contract: DocContract;
  company: DocCompany;
  /** 발급(출력) 시각 — 작성일자 산정용. 생략하면 KST 오늘 */
  printedAt?: Date;
}): string {
  const { employee: e, contract: ct, company: c } = args;
  const isRatio = ct.templateKey === "RATIO" || e.payScheme === "RATIO";
  // 비율제 **근로계약**(4대보험)은 강의위탁계약서가 아니라 근로계약서(비율급)다 — 계약이 진실이고,
  // 계약이 RATIO 가 아닌데 카드만 RATIO 인 옛 자료면 카드의 표시를 본다.
  const ratioWorker =
    isRatio && (ct.templateKey === "RATIO" ? ct.ratioEmployee === true : e.ratioEmployee === true);
  if (isRatio && !ratioWorker) return ratioContractHtml(args);
  // 시급제 위탁(프리랜서)은 근로계약서가 아니라 위탁용역업무계약서다(v1.76.0 — 조교팀의 새 계약). 계약이 진실이고
  // (급여형태·위탁 여부), 계약에 값이 없는 옛 자료만 카드로 물러난다. 시급제 근로계약(3.3% 포함)은 아래 근로계약서 그대로다.
  if (
    serviceContractApplies({
      payScheme: paySchemeOfTemplate(ct.templateKey) ?? e.payScheme,
      isContractor: ct.isContractor ?? e.isContractor,
      ratioEmployee: ct.ratioEmployee ?? e.ratioEmployee,
    })
  )
    return serviceContractHtml(args);
  const signDate = contractSignDate(ct.startDate, args.printedAt ?? kstNow());

  const sched = parseSchedule(e.schedule);
  const workDays = sched.filter((s) => s.work).length;
  const isHourly = !ratioWorker && (ct.templateKey === "HOURLY" || e.payScheme === "HOURLY");
  const isIncentive = !ratioWorker && (ct.templateKey === "INCENTIVE" || e.payScheme === "INCENTIVE");
  const title = `근로계약서 (${ratioWorker ? "비율급" : PAY_SCHEME_LABEL[e.payScheme] ?? "월급제"})`;
  const payday = c.payday ?? 7;
  const resignDays = resignNoticeDays(e);

  // 제1조 — 계약기간. 종료일 미지정 시 공란(자필 기재)으로 출력.
  const endPart = ct.endDate ? `<b>${ymdKo(ct.endDate)}</b>` : blank(18);
  const art1: string[] = [
    `<b>${ymdKo(ct.startDate)}</b> 부터 ${endPart} 까지 근로계약을 체결한 것으로 한다. <span class="muted">(정규직 근로자의 경우 입사일만 기재)</span>`,
    `"을"의 근로조건이 변경된 경우 새로이 근로계약서를 체결하여 변경된 근로조건을 고지하기로 한다.`,
    `상기 근로계약기간이 종료되는 경우 근로계약은 자동 종료되는 것으로 한다. 다만 계약종료 전 30일 이전에 당사자 간의 합의로 그 기간을 연장할 수 있다.`,
  ];
  // 제7조 — 계약기간을 정한 계약(기간제)이면 '만료가 원칙, 중도해지는 예외' 를 앞세운다.
  // 기간의 정함이 없는 계약(정규직)에는 만료도 중도해지도 없으므로 예전 그대로 의원사직만 둔다.
  const isFixedTerm = !!ct.endDate;
  const art7Title = isFixedTerm ? "계약의 종료 및 의원사직" : "의원사직";
  const art7Head: string[] = isFixedTerm
    ? fixedTermEndClauses()
    : [
        `"을"이 사직하고자 할 경우 사직하고자 하는 날의 <b>${resignDays}일 이전</b>에 사직서를 제출하고, 후임자를 선임할 때까지 업무의 인수인계를 비롯하여 성실히 근로한다.`,
      ];

  // 수습기간 급여 — 수습기간의 급여를 원래 급여와 **다르게 정한 계약만**(v1.83.0 — 「수습기간에 급여가 원래 급여와
  // 다른 조건으로 계약한 경우를 초기계약서에 반영」). 급여 산정과 **같은 함수**로 읽는다(`probationPayOf` — 수습이 없는
  // 계약·위탁·비율급에 남은 값은 쓰지 않는다). 값이 없으면 아래 문구가 모두 예전 그대로다(테스트로 못박음).
  //  · 제1조: 「(수습기간 중 급여는 100% 지급한다.)」 → 「(수습기간 중의 급여는 제4조에서 따로 정한다.)」
  //  · 제4조 ①: 수습기간·수습기간 급여와 그 구성항목(근로기준법 §17 — 임금의 구성항목·계산방법 서면 명시),
  //    수습이 끝난 다음 날부터 원래 급여를 적용한다는 것과 일할 계산. **① 에 딸린 문단**으로 둔다 — 항을 늘리면
  //    ②~ 의 번호가 밀려 값이 없는 계약서까지 손대게 된다(4대보험 기준 금액과 같은 방식).
  const probationPay = ratioWorker
    ? null
    : probationPayOf({
        startDate: ct.startDate,
        endDate: ct.endDate ?? null,
        templateKey: ct.templateKey,
        baseWage: ct.baseWage,
        isContractor: ct.isContractor ?? e.isContractor,
        ratioEmployee: ct.ratioEmployee ?? e.ratioEmployee,
        isProbation: ct.isProbation,
        probationMonths: ct.probationMonths,
        probationWage: ct.probationWage ?? null,
      });
  // 수습기간 — 제1조의 「최초 근로 개시일로부터 N개월」을 날짜로 적는다(계약 시작일 ~ 수습 마지막 날, 민법 §160)
  const probationSpan = probationPay
    ? `<b>${ymdKo(ct.startDate)} ~ ${ymdKo(new Date(`${probationPay.endYmd}T00:00:00.000Z`))}</b>`
    : "";

  // 수습 조항 — 신규 계약서에만 포함(갱신 계약은 isProbation=false 로 제외)
  if (ct.isProbation) {
    art1.push(
      `최초 근로 개시일로부터 <b>${ct.probationMonths}개월간</b> 수습기간으로 하며, 수습기간 중 업무 적격성을 판단하여 부족하다고 판단되면 계약을 해지할 수 있다. ${
        probationPay ? "(수습기간 중의 급여는 제4조에서 따로 정한다.)" : "(수습기간 중 급여는 100% 지급한다.)"
      }`
    );
  }

  // 제3조 — 근로시간·휴게시간 (시급제는 토요일 당번제·재택근무 조항 제외)
  const art3Pre: string[] = [
    `"을"의 소속은 <b>${esc(e.department ?? "")}</b> (으)로 한다.`,
    `"을"의 근로일은 1주 <b>${workDays}일</b>로 하며 근로일 및 근로시간의 변경이 필요한 경우 근로일 중 "을"의 소정근로시간은 1일 8시간 1주 40시간 범위 내로 한다.`,
  ];
  const art3Post: string[] = [];
  // 조교팀: 스케줄이 수시로 변경되므로, 통보된 스케줄이 근로시간표를 갈음함을
  // 명시해 스케줄 변경 근무가 초과근무로 해석될 소지를 차단한다.
  if ((e.department ?? "").includes("조교")) {
    art3Post.push(
      `근로일 및 근로시간의 변경이 필요한 경우 "갑"은 1일 8시간, 1주 40시간 범위 내에서 변경된 스케줄을 사전에 "을"에게 통보하며, 통보된 스케줄은 본 계약서 제2항의 근로시간표를 갈음한다.`
    );
  }
  if (!isHourly) {
    // 토요일 당번제는 **교육운영팀의 제도**다 — 교수부 등 다른 부서 계약서에 넣으면
    // 실제로 시키지 않는 토요일 근무·수요일 면제를 근로조건으로 명시하는 셈이 된다.
    // 부서 이름 부분일치는 위 조교팀 조항과 같은 방식(부서 이름을 바꾸면 여기도 고친다).
    if ((e.department ?? "").includes("교육운영")) {
      art3Post.push(
        `상기 근로시간에 표기되어 있지 않은 토요일 근무의 경우 당번제로 실시하며 토요일 근무시간은 오전 10시 ~ 오후 4시까지로 한다. 토요일 근무 시 해당 주 수요일 근무는 면제된다.`
      );
    }
    art3Post.push(
      `"을"의 상기 표시된 근로시간은 학원에 출근하여 근로하는 시간에 해당하며 그 외의 시간은 1일 8시간, 1주 40시간 범위 내에서 재택에서 근무할 수 있도록 한다.`
    );
  }
  art3Post.push(
    `"을"의 상기 휴게시간은 식사시간으로 하며, "을"은 해당 시간 범위 내에서 자유롭게 운영하기로 한다.`,
    `"갑"은 제2항에 따른 근로시간 외 연장, 야간, 무급휴무일 근로를 지시할 수 있으며, "을"은 성실히 이행할 것에 동의한다.`
  );
  const art3Html =
    art3Pre.map((t, i) => `<p class="sub">${CIRC[i]} ${t}</p>`).join("\n    ") +
    scheduleTable(sched) +
    art3Post.map((t, i) => `<p class="sub">${CIRC[art3Pre.length + i]} ${t}</p>`).join("\n    ");

  // 경업금지 보상금 — 월급제·인센티브 **근로**계약만(시급제는 떼어 낼 월 총액이 없고, 위탁은 서식이 따로다).
  // 값이 있을 때만 제4조에 따로 적고 제8조(경업금지 및 경업금지 보상금)를 넣는다 — 없으면 계약서는 예전 그대로다.
  let nonCompetePaid = 0;
  // 비율급 근로계약의 보상금 **비율** — 금액 대신 매출에 곱하는 비율이고 비율급과 별도로 준다(v1.58).
  // 제4조에 한 줄, 제8조는 월급제와 같은 틀(② 지급 문구만 다르다). 없으면 예전 그대로다.
  let nonCompeteRate = 0;

  // 제4조 — 임금
  let wageClause = "";
  if (ratioWorker) {
    // ── 비율급(성과급) 근로계약 ──
    //  · 산정식은 강의위탁계약서 제5조와 같은 매출 기준(수강료 입금액 × 비율)이고 각주 (가)도 같다.
    //  · 보장급: 도급(성과급)제 근로자에게는 근로시간에 따른 일정액을 보장해야 한다(근로기준법 §47).
    //    최저임금은 어느 경우에도 지킨다.
    //  · 주휴일 임금은 비율급에 포함된 것으로 약정하고, 소정근로를 넘는 연장·야간·휴일근로는 통상시급으로 따로 준다.
    //    통상시급 = 그 달 **갑이 지급하는 제①항의 임금**(이 회사 몫 비율급 — 식대 포함) ÷ 월 소정근로시간(주휴 포함)
    //    환산 — 시행령 §6②6. **경업금지 보상금은 넣지 않는다**. 급여 엔진(`ratioHourlyBasis`)과 같은 식이다.
    //  · 근로소득 상한이 있으면 넘는 부분은 이 계약의 임금이 아니라 별도 사업자의 계약에 따른다고 적는다 —
    //    갑이 실제로 주는 임금과 계약서가 어긋나지 않게(숨기면 갑이 전액을 임금으로 약속한 것이 된다).
    const pctNum = (ct.ratioPercent ?? 0) * 100;
    const pct = pctNum % 1 === 0 ? pctNum.toFixed(0) : pctNum.toFixed(1);
    const guarantee = ct.ratioMinGuarantee && ct.ratioMinGuarantee > 0 ? ct.ratioMinGuarantee : 0;
    const cap = ct.ratioWageCap && ct.ratioWageCap > 0 ? ct.ratioWageCap : 0;
    const payer = (c.bizPayerName ?? "").trim();
    nonCompeteRate = ct.nonCompeteRatio && ct.nonCompeteRatio > 0 ? ct.nonCompeteRatio : 0;
    // 식대·차량유지비(비과세) — 제①항의 임금 **안에** 있다(2026-11 정정. 월급제가 월 급여 총액 안에 두는 것과
    // 같다). 급여 엔진도 비율급에서 떼어 비과세로 구분할 뿐 얹지 않는다 — '별도로 지급한다' 고 적으면 갑이
    // 비율급 위에 식대를 더 주기로 약속한 계약서가 된다. 직책수당만 비율급과 별도로 얹는다(월급제와 같다).
    const insideParts = [
      ct.mealAllow > 0 ? `식대(비과세) 월 ${wonUnit(ct.mealAllow)}` : "",
      ct.carAllow > 0 ? `차량유지비(비과세) 월 ${wonUnit(ct.carAllow)}` : "",
    ].filter(Boolean);
    const fixedLines = [
      insideParts.length ? `제①항의 임금에는 <b>${insideParts.join(" · ")}</b>이 포함되어 있다.` : "",
      ct.positionAllow > 0
        ? `"갑"은 제①항의 임금과 별도로 매월 <b>직책수당 ${wonUnit(ct.positionAllow)}</b>을 지급한다.`
        : "",
    ].filter(Boolean);
    // 항 번호를 먼저 센다 — 제③항(통상시급)이 뒤에 오는 식대·보상금·상한 항을 번호로 가리킨다(①②③ 다음부터).
    let nextItem = 3;
    const fixedItem = fixedLines.length ? nextItem++ : -1;
    const ncItem = nonCompeteRate ? nextItem++ : -1;
    const capItem = cap ? nextItem++ : -1;

    // 통상시급의 기준 — **그 달 갑이 을에게 지급하는 제①항의 임금**(갑이 주는 비율급 — 식대 포함)이고,
    // **경업금지 보상금은 넣지 않는다**(2026-11 결정 — v1.59.2). 보상금은 근로의 대가가 아니라 경업금지 의무의 대가라는
    // 것이 이 계약의 입장이라(제⑤항 「임금과 별도로」·제8조), 통상시급에 넣으면 계약서가 스스로 보상금을 임금(근로소득)으로
    // 다루는 셈이 된다 — 어떤 경우에도 보상금이 근로소득의 모양으로 읽히지 않게 **넣지 않는다고 못박아 적는다**.
    // 급여 엔진이 같은 식으로 나눈다(`ratioHourlyBasis`).
    //  · v1.59.1 은 「임금 + 보상금을 합한 금액(상한이 걸린 달은 월 500만원)」이라고 적었다 — 그 문구는 보상금을
    //    수당 산정의 기준에 넣어 임금처럼 보이게 했다. 보상금이 있는 계약에는 그 금액도 적지 않는다: 상한이 걸린 달의
    //    기준은 상한액이 아니라 상한액 − 보상금이고, 보상금은 매출에 따라 달라 한 금액으로 적을 수 없다.
    //  · 보상금이 없는 계약은 상한이 걸린 달의 기준이 정확히 상한액이라 그 금액을 적는다 — 단 그 말이 **정확히 맞는
    //    계약에만**. 보장급(§47)이 상한보다 높게 잡힌 계약은 보장급으로 올려 준 몫이 상한 밖의 임금이라 합계가 상한액을
    //    넘는다(엔진 `ownWage`).
    //  · 식대를 가리키는 말은 식대·차량유지비가 있을 때만(그 항이 없으면 가리킬 번호가 없다).
    const insideNames = [ct.mealAllow > 0 ? "식대" : "", ct.carAllow > 0 ? "차량유지비" : ""].filter(Boolean).join("·");
    const insideRef = insideNames ? `제${CIRC[fixedItem]}항의 ${insideNames}를 포함` : "";
    const capExact = cap > 0 && !nonCompeteRate && (!guarantee || guarantee <= cap);
    const capRef = capExact ? `제${CIRC[capItem]}항이 적용되는 달은 월 ${wonUnit(cap)}` : "";
    const hourlyBase = `제①항의 임금${
      insideRef && capRef ? `(${insideRef}하며, ${capRef})` : insideRef ? `(${insideRef}한다)` : capRef ? `(${capRef})` : ""
    }`;
    const hourlyRule =
      `통상시급은 그 달 "갑"이 "을"에게 지급하는 ${hourlyBase}을 월 소정근로시간(주휴시간 포함)으로 나누어 산정` +
      (nonCompeteRate
        ? `하며, 제${CIRC[ncItem]}항의 경업금지 보상금은 근로의 대가가 아니므로 통상시급의 산정에 포함하지 아니한다.`
        : `한다.`);
    const items: string[] = [
      `"을"의 임금은 매월 초일부터 말일까지 "을"이 담당한 원생의 수강료(가) 입금액에 <b>${pct}%</b>를 곱하여 산정하는 비율급(성과급)으로 한다.`,
      (guarantee
        ? `"갑"은 근로기준법 제47조에 따라 "을"이 그 달의 소정근로일을 모두 근무한 경우 제①항의 금액이 <b>월 ${wonUnit(
            guarantee
          )}</b>에 미치지 못하더라도 이를 보장하여 지급한다. `
        : "") +
        `어느 경우에도 "을"의 임금은 「최저임금법」에 따른 최저임금 이상으로 하며, 미치지 못하는 경우 "갑"은 그 차액을 지급한다.`,
      `제①항의 임금에는 소정근로와 주휴일(제5조)에 대한 임금이 포함되어 있다. 소정근로시간을 넘는 연장·야간·휴일근로에 대하여는 통상시급을 기준으로 근로기준법에 따른 수당을 별도 지급한다. ${hourlyRule}`,
    ];
    if (fixedLines.length) items.push(fixedLines.join(" "));
    // 경업금지 보상금(비율) — 비율급과 **별도로** 같은 매출에 곱한다. 상한 조항이 이 항을 가리키므로 그보다 앞에 둔다.
    if (nonCompeteRate)
      items.push(
        `"갑"은 제①항의 임금과 별도로, 제8조에 따른 경업금지 의무의 대가로 매월 제①항의 수강료 입금액에 <b>${ratioPctLabel(
          nonCompeteRate
        )}</b>를 곱한 금액을 <b>경업금지 보상금</b>으로 지급한다.`
      );
    // 근로소득 상한 — 보상금이 있으면 **비율급과 보상금을 합한 금액**에 건다(2026-11 결정). 넘는 만큼 비율급(①)에서
    // 빼 별도 사업자가 지급하고, 보상금은 언제나 갑이 지급한다(경업금지 약정의 당사자). 급여 엔진·용역위탁계약서 제3조와 같은 식.
    // **공제 문장에는 보상금을 적지 않는다**(2026-11 요청) — 「임금과 경업금지 보상금에 대하여만 공제한다」고 적으면
    // 보상금에서 4대보험·근로소득세를 뗀다고 계약서가 못박는 셈인데, 보상금의 세무 처리는 세무대리인과 따로 정한다.
    // 이 문장이 말할 것은 '별도 사업자가 주는 돈에서는 떼지 않는다' 하나라 보상금이 없는 계약과 같은 문장을 쓴다.
    if (cap)
      items.push(
        (ncItem >= 0
          ? `제①항에 따라 산정한 금액과 제${CIRC[ncItem]}항의 경업금지 보상금을 합한 금액이 <b>월 ${wonUnit(
              cap
            )}</b>을 넘는 경우 그 넘는 부분은 제①항의 금액에서 빼어 이 계약에 따른 임금에 포함하지 아니하며, "을"과 별도 사업자${
              payer ? `(<b>${esc(payer)}</b>)` : ""
            } 사이의 계약에 따라 그 사업자가 지급한다. 4대보험료와 근로소득세는 이 계약에 따른 임금에 대하여만 공제한다.`
          : `제①항에 따라 산정한 금액 중 <b>월 ${wonUnit(cap)}</b>을 넘는 부분은 이 계약에 따른 임금에 포함하지 아니하며, "을"과 별도 사업자${
              payer ? `(<b>${esc(payer)}</b>)` : ""
            } 사이의 계약에 따라 그 사업자가 지급한다. 4대보험료와 근로소득세는 이 계약에 따른 임금에 대하여만 공제한다.`)
      );
    items.push(
      `위 급여는 제2, 3조에 따라 책정된 임금이며, 이에 관한 사항이 변경 시 변경된 업무, 직책, 근무장소 및 근로시간 등에 따라 급여가 변경됨에 동의한다.`,
      `"을"의 임금은 매월 초일부터 말일까지 기산하여, 익월 ${payday}일에 "을"의 통장으로 법정 공제액을 공제한 후 지급하며, 산정 내역(담당 원생별 수강료 입금액)을 임금명세서에 첨부한다. (휴일 전일 당일 지급)`,
      `"을"의 퇴직 시 근속기간 중 1주 평균 근로시간이 15시간 이상인 주가 1년 이상인 경우 퇴직급여보장법에 따른 법정 퇴직금을 지급한다.`
    );
    wageClause = `<div class="clause"><h3>제 4조 (임금)</h3>
    ${items.map((t, i) => `<p class="sub">${CIRC[i]} ${t}</p>`).join("\n    ")}
    <p class="footnote">(가) : 수강료는 D.C를 통해 공제된 금액 기준이며, D.C의 경우 쌍둥이 및 세자녀 5%, 직원 30% 할인을 기본 원칙으로 하며, 그 외 할인은 사전에 미리 협의한다. 카드수수료는 별도로 공제하지 아니한다.</p></div>`;
  } else if (isHourly) {
    const breakLine = e.breakPaid
      ? "유급으로 하여 근로시간에 포함한다"
      : "무급으로 하여 근로시간에서 제외한다";
    // **조교팀**의 3.3%(사업소득 원천징수) 시급제 근로계약 — 4대보험으로 진행할 때의 시급을 ① 아래에 따로 적는다
    // (2026-11 요청: 「위 시급은 3.3% 기준 시급이며 4대보험으로 진행할 경우의 시급은 아래 기준을 따른다」).
    //  · **① 에 딸린 문단**으로 둔다 — 항을 하나 늘리면 ②~⑥ 과 ④ 의 '제③항' 참조가 밀려, 값이 없는 계약서까지
    //    손대게 된다. 값이 없으면 아래는 빈 문자열이라 계약서가 **예전과 한 글자도 다르지 않다**(테스트로 못박음).
    //  · 세무구분은 **계약의 값**이 진실이다(없는 옛 계약만 카드로 물러난다). 4대보험 계약·위탁계약에는 적지 않는다.
    //  · **조교팀이 아니면 값이 남아 있어도 적지 않는다**(v1.67.1 — 전환 시 시급이 낮아지는 것은 조교팀에만 적용한다.
    //    다른 부서 조항(토요일 당번제·스케줄 통보)처럼 부서 이름으로 가른다).
    //  · 낮춰 적은 시급이 해가 바뀌어 최저임금 밑으로 내려가도 계약서가 스스로 막는다(최저임금법 §6③).
    const insured =
      insuredWageApplies(e.department, {
        payScheme: "HOURLY",
        incomeType: ct.incomeType ?? e.incomeType,
        isContractor: ct.isContractor ?? e.isContractor,
      }) && (ct.insuredHourlyWage ?? 0) > 0
        ? ct.insuredHourlyWage ?? 0
        : 0;
    const insuredNote = insured
      ? `
    <p class="sub" style="text-indent:0">위 시급은 "을"의 요청에 따라 사업소득세(3.3%)를 원천징수하는 것을 전제로 한 <b>3.3% 기준 시급</b>이며, 4대보험으로 진행할 경우의 시급은 아래 기준을 따른다.</p>
    <table class="kv" style="margin-left:15px;width:calc(100% - 15px)"><tr><th>4대보험 기준 시급</th><td><b>${wonUnit(
      insured
    )}</b> <span class="muted">— 4대보험에 가입하여 진행하는 경우에 적용하며, 「최저임금법」에 따른 최저임금에 미달하는 때에는 최저임금을 적용한다.</span></td></tr></table>`
      : "";
    // 수습기간 시급 — ① 에 딸린 문단(값이 없으면 빈 문자열)
    const probationNote = probationPay
      ? `
    <p class="sub" style="text-indent:0">다만, 수습기간(${probationSpan}) 중의 시간급 임금은 <b>${wonUnit(
          probationPay.wage
        )}</b>으로 하고 그 다음 날부터 위 시간급 임금을 적용한다.</p>`
      : "";
    wageClause = `<div class="clause"><h3>제 4조 (임금)</h3>
    <p class="sub">① "을"의 시간급 임금은 <b>${wonUnit(ct.baseWage)}</b>으로 하며, 실근로시간(30분 단위 포함)에 따라 산정하여 지급한다.</p>${insuredNote}${probationNote}
    <p class="sub">② 1일 근로 중 휴게시간 30분을 부여하며, 휴게시간은 ${breakLine}.</p>
    <p class="sub">③ 주휴수당은 1주 실근로시간(휴게시간 제외)이 15시간을 초과하는 주에 대하여 지급한다. 계약상 소정근로시간이 1주 15시간 미만인 경우에도 실근로시간이 15시간을 초과한 주는 주휴수당을 지급한다.</p>
    <p class="sub">④ 제③항에 따라 주휴수당이 지급되는 경우, 계약상 소정근로시간을 초과한 근로에 대한 별도의 초과(가산)수당은 지급하지 아니하며 해당 근로는 시급(100%)으로 산정한다. 다만 1일 8시간 또는 1주 40시간을 초과하는 근로 및 야간(22~06시)·휴일근로에는 근로기준법에 따른 가산수당을 지급한다.</p>
    <p class="sub">⑤ "을"의 임금은 매월 초일부터 말일까지 기산하여, 익월 ${payday}일에 "을"의 통장으로 법정 공제액을 공제한 후 지급한다. (휴일 전일 당일 지급)</p>
    <p class="sub">⑥ "을"의 퇴직 시 근속기간 중 1주 평균 근로시간이 15시간 이상인 주가 1년 이상인 경우 퇴직급여보장법에 따른 법정 퇴직금을 지급한다.</p></div>`;
  } else {
    // 식대·차량유지비(비과세)는 기본급 총액 '안에' 포함된 금액이라 따로 더하지 않는다.
    const totalWage = ct.baseWage + ct.positionAllow;
    // 포괄임금 분해 — 급여 엔진과 같은 함수를 써서 계약서·명세서 금액이 어긋나지 않게 한다.
    const { weeklyContractual, weeklyHoliday } = computeWeeklyHours(sched);
    const baseHours =
      ct.fixedBaseHours ||
      Math.max(weeklyContractual + weeklyHoliday, 0) * WEEKS_PER_MONTH;
    const iw = inclusiveWageBreakdown({
      baseWage: ct.baseWage,
      mealAllow: ct.mealAllow,
      carAllow: ct.carAllow,
      baseHours,
      otHours: ct.fixedOtHours,
      nightHours: ct.fixedNightHours,
      // 급여 엔진과 같은 자리에서 뗀다 — 계약서 기본급과 명세서 기본급이 원 단위까지 같아야 한다
      nonCompetePay: ct.isContractor ? 0 : ct.nonCompetePay,
    });
    nonCompetePaid = iw.nonCompetePay;

    // 임금 항목 표 — 약정 시간외·야간이 있으면 시간과 함께 별도 행으로 표기한다.
    const rows: Array<[string, number]> = [
      [`기본급 <span class="muted">(${hoursText(iw.baseHours)})</span>`, iw.basePay],
    ];
    if (iw.otHours > 0)
      rows.push([
        `시간외근로(고정) <span class="muted">(${hoursText(iw.otHours)})</span>`,
        iw.overtimePay,
      ]);
    if (iw.nightHours > 0)
      rows.push([
        `야간근로(고정) <span class="muted">(${hoursText(iw.nightHours)})</span>`,
        iw.nightPay,
      ]);
    rows.push(["직책수당", ct.positionAllow]);
    rows.push(["식대(비과세)", ct.mealAllow]);
    rows.push(["차량유지비(비과세)", ct.carAllow]);
    const cells: string[] = [];
    for (let i = 0; i < rows.length; i += 2) {
      const a = rows[i];
      const b = rows[i + 1];
      cells.push(
        `<tr><th>${a[0]}</th><td>${wonUnit(a[1])}</td>` +
          (b ? `<th>${b[0]}</th><td>${wonUnit(b[1])}</td>` : `<th></th><td></td>`) +
          `</tr>`
      );
    }
    // 경업금지 보상금은 임금 항목과 섞지 않고 **선을 그어 따로** 적는다 — 옆 칸에 월 지급 총액을 둬
    // 위의 임금 항목 + 보상금 = 총액이 표만 보고 맞아떨어지게 한다.
    if (nonCompetePaid > 0)
      cells.push(
        `<tr class="nc-row"><th>경업금지 보상금 <span class="muted">(제8조)</span></th><td><b>${wonUnit(
          nonCompetePaid
        )}</b></td><th>월 지급 총액</th><td>${wonUnit(totalWage)}</td></tr>`
      );

    // 포괄임금 합의 조항 — 약정시간이 있을 때만.
    const fixedParts = [
      iw.otHours > 0 ? `시간외근로 ${hoursText(iw.otHours)}` : "",
      iw.nightHours > 0 ? `야간근로 ${hoursText(iw.nightHours)}` : "",
    ].filter(Boolean);
    const fixedLabel = [
      iw.otHours > 0 ? "시간외근로수당" : "",
      iw.nightHours > 0 ? "야간근로수당" : "",
    ]
      .filter(Boolean)
      .join("·");
    const inclusiveClause = iw.hasFixed
      ? `제①항의 ${fixedLabel}은 월 ${fixedParts.join(
          " · "
        )}의 약정근로에 대한 근로기준법 제56조의 가산수당을 미리 포함하여 지급하는 것으로 하며, "을"은 이에 동의한다. 위 약정시간을 초과하여 실제 근로한 시간에 대하여는 통상시급 <b>${won(
          iw.hourlyWage
        )}원</b>을 기준으로 법정 가산수당을 별도 지급한다.`
      : "";

    const items: string[] = [];
    if (inclusiveClause) items.push(inclusiveClause);
    items.push(
      `위 급여는 제2, 3조에 따라 책정된 임금이며, 이에 관한 사항이 변경 시 변경된 업무, 직책, 근무장소 및 근로시간 등에 따라 급여가 변경됨에 동의한다.`,
      `"을"의 임금은 매월 초일부터 말일까지 기산하여, 익월 ${payday}일에 "을"의 통장으로 법정 공제액을 공제한 후 지급한다. (휴일 전일 당일 지급)`,
      `"을"의 퇴직 시 근속기간 중 1주 평균 근로시간이 15시간 이상인 주가 1년 이상인 경우 퇴직급여보장법에 따른 법정 퇴직금을 지급한다.`,
      `"갑"은 "을"이 복무서약에 따라 성실하게 근무한 경우 "을"에게 인센티브를 지급할 수 있으며, 이는 호혜적인 금품에 해당하므로 근로기준법상 임금에 해당하지 아니한다.`,
      `직책수당의 경우 해당 임금 산정기간 중 5일 이상 근무한 자에 한하여 이를 일할지급하며, 통상임금 산정 시 제외한다.`
    );
    if (isIncentive)
      items.push(
        `"을"의 인센티브 산정·지급 및 퇴직유보금에 관한 세부 사항은 별지 「인센티브 산정 계약서」에 따른다.`
      );

    const nonTaxNote =
      ct.mealAllow + ct.carAllow > 0
        ? `<p class="footnote">※ 식대·차량유지비는 위 기준급여에 포함된 금액이며, 소득세법상 비과세 항목으로 구분하여 지급한다.</p>`
        : "";

    // ① — 보상금이 있으면 **기준급여(총액)는 그대로** 두고 그 안의 보상금을 임금 항목과 구분한다고 적는다.
    // **통상시급은 총액에서 보상금을 뺀 금액으로 낸다**(2026-11 결정 — v1.59.3. 그 전에는 총액 그대로 나눴다):
    // 보상금은 근로의 대가가 아니라 경업금지 의무의 대가라, 어떤 경우에도 임금(근로소득)의 모양으로 다루지 않는다.
    // 그래서 「통상시급의 산정에 포함하지 아니한다」고 **못박아 적는다** — 안 적으면 기준급여 안에 든 돈이라 통상임금에
    // 드는 것으로 읽히고, 아래 포괄임금 조항의 통상시급(총액 − 보상금 기준)과 기준급여가 왜 어긋나는지 알 수 없다.
    // 비율급 근로계약서 제4조 ③ 과 같은 문장이다. 약정 시간외·야간 금액도 그 통상시급으로 낸다(`inclusiveWageBreakdown`).
    const head1 =
      nonCompetePaid > 0
        ? `① "을"의 급여 산정 및 지급은 <b>${wonUnit(totalWage)}</b>을 기준급여로 하여 아래와 같은 항목으로 포괄하여 지급하며, 이 중 <b>경업금지 보상금 ${wonUnit(
            nonCompetePaid
          )}</b>은 제8조에 따른 경업금지 의무의 대가로서 임금 항목과 구분하여 지급하고, 근로의 대가가 아니므로 통상시급의 산정에 포함하지 아니한다.`
        : `① "을"의 급여 산정 및 지급은 <b>${wonUnit(totalWage)}</b>을 기준급여로 하여 아래와 같은 임금 항목으로 포괄하여 지급한다.`;
    // **교수부**의 3.3%(사업소득 원천징수) 월급제·월급+인센티브 근로계약 — 4대보험이 적용될 때의 월 지급 총액을
    // ① 의 임금 항목 표 아래에 따로 적는다(2026-12 요청 — v1.78.0: 「3.3% 대상일 때 받는 월지급총액과 별개로, 추후에
    // 4대보험으로 소급 적용을 원할 경우에는 그 금액이 아닌 다른 금액으로 진행한다는 내용과 얼마로 진행할 건지」).
    // 조교팀 시급제의 「4대보험 기준 시급」과 같은 틀이다.
    //  · **① 에 딸린 문단**으로 둔다 — 항을 하나 늘리면 ②~ 와 그 번호를 가리키는 말이 밀려, 값이 없는 계약서까지
    //    손대게 된다. 값이 없으면 아래는 빈 문자열이라 계약서가 **예전과 한 글자도 다르지 않다**(테스트로 못박음).
    //  · 금액은 ① 의 기준급여와 **같은 꼴**(월 급여 총액 + 직책수당)로 적는다 — 두 금액을 나란히 견줄 수 있게.
    //    경업금지 보상금이 있으면 그 금액도 보상금을 포함한 것임을 적는다(① 의 기준급여가 그렇다).
    //  · 전환(앞으로)과 **소급 적용**을 함께 적되, 소급은 「을이 원하면」이 아니라 「사유를 불문하고 소급하여 적용되는
    //    경우」로 적는다 — 함께 서명하는 사업소득세(3.3%) 신청 확인서가 「지나간 기간은 소급 적용을 요청할 수 없음」이라
    //    적고 부담 조항이 같은 말을 쓴다(한 사람이 서명한 두 문서의 말이 갈리지 않게). 을이 원해서 소급 적용되는 경우도
    //    여기에 든다.
    //  · 차액의 정산·반환은 적지 않는다 — 요청에 없던 의무이고, 임금 전액불(§43)에 걸려 다투어지기 쉬운 대목이라
    //    넣을지는 회사가 정한다(lib/insured-wage.ts 의 주의).
    //  · 세무구분·위탁 여부는 **계약의 값**이 진실이다(없는 옛 계약만 카드로 물러난다). 4대보험 계약·위탁계약·다른
    //    부서의 계약에는 값이 남아 있어도 적지 않는다.
    const insuredMonthly = insuredMonthlyApplies(e.department, {
      payScheme: isIncentive ? "INCENTIVE" : "MONTHLY",
      incomeType: ct.incomeType ?? e.incomeType,
      isContractor: ct.isContractor ?? e.isContractor,
    })
      ? insuredMonthlyTotal(ct.insuredMonthlyWage, ct.positionAllow)
      : 0;
    const insuredMonthlyNote = insuredMonthly
      ? `
    <p class="sub" style="text-indent:0">위 기준급여는 "을"의 요청에 따라 사업소득세(3.3%)를 원천징수하는 것을 전제로 한 <b>3.3% 기준 월 지급 총액</b>이다. "을"의 요청에 따라 4대보험에 가입(전환)하는 경우 또는 사유를 불문하고 4대보험이 소급하여 적용되는 경우에는 위 금액이 아니라 아래의 <b>4대보험 기준 월 지급 총액</b>을 기준급여로 하여 진행한다.</p>
    <table class="kv" style="margin-left:15px;width:calc(100% - 15px)"><tr><th>4대보험 기준 월 지급 총액</th><td><b>${wonUnit(
      insuredMonthly
    )}</b>${
      nonCompetePaid > 0 ? ` <span class="muted">(위 경업금지 보상금 포함)</span>` : ""
    } <span class="muted">— 4대보험이 적용되는 기간(소급하여 적용되는 기간을 포함한다)의 기준급여로 하며, 「최저임금법」에 따른 최저임금에 미달하는 때에는 최저임금을 적용한다.</span></td></tr></table>`
      : "";
    // 수습기간 급여 — ① 의 임금 항목 표 아래에 딸린 문단(값이 없으면 빈 문자열).
    //  · 금액은 ① 의 기준급여와 **같은 꼴**(월 급여 총액 + 직책수당)로 적고, 그 구성항목을 급여 엔진과 같은 함수로
    //    분해해 함께 적는다 — 수습기간에는 총액만 다르고 식대·보상금·약정시간·직책수당은 같으므로 기본급(과
    //    그 통상시급으로 내는 약정 시간외·야간)이 달라진다. 명세서의 금액과 원 단위까지 같다.
    //  · 포괄임금 약정이 있으면 수습기간의 통상시급도 적는다(② 의 통상시급은 원래 급여 기준이다).
    //  · ⚠ **문단의 길이를 늘리지 않는다.** 이 서식은 2장에 맞춰 둔 것이고(fitPages), 가장 긴 조합(인센티브·포괄임금·
    //    보상금·직책수당 + 교수부 3.3% 의 4대보험 기준 금액 + 이 문단)은 가장 작은 배율에서 **한 줄의 여유도 없이**
    //    2장에 든다(실측 — 표로 따로 세운 판·구성항목을 다 늘어놓은 판·말을 풀어 쓴 판은 모두 서명란이 3장째로
    //    밀렸다). 문구를 고치면 그 조합을 다시 뽑아 장수를 볼 것.
    let probationNote = "";
    if (probationPay) {
      const piw = inclusiveWageBreakdown({
        baseWage: probationPay.wage,
        mealAllow: ct.mealAllow,
        carAllow: ct.carAllow,
        baseHours,
        otHours: ct.fixedOtHours,
        nightHours: ct.fixedNightHours,
        nonCompetePay: ct.isContractor ? 0 : ct.nonCompetePay,
      });
      // 구성항목 — **수습기간에 달라지는 항목만** 적는다(기본급과, 그 통상시급으로 내는 약정 시간외·야간). 직책수당·
      // 식대·차량유지비·경업금지 보상금은 위 표와 같은 금액이라 「그 밖의 항목은 위와 같다」로 가리킨다 — 다 늘어놓으면
      // 문단이 한두 줄 길어지고, 이 서식은 2장에 맞춰 둔 것이라 그 한두 줄에 서명란이 3장째로 밀린다(실측).
      const parts = [
        `기본급 ${wonUnit(piw.basePay)}`,
        piw.otHours > 0 ? `시간외근로(고정) ${wonUnit(piw.overtimePay)}` : "",
        piw.nightHours > 0 ? `야간근로(고정) ${wonUnit(piw.nightPay)}` : "",
        piw.hasFixed ? `통상시급 ${won(piw.hourlyWage)}원` : "",
      ].filter(Boolean);
      // 위 표와 같은 금액으로 남는 항목이 있는가 — 없으면(식대·수당·보상금이 없는 계약) 덧붙일 말이 없다
      const sameRest = ct.positionAllow > 0 || ct.mealAllow > 0 || ct.carAllow > 0 || piw.nonCompetePay > 0;
      // **표를 두지 않고 한 문단에 적는다** — 표로 따로 세우면 줄을 더 차지한다. 금액은 굵게 적는다.
      probationNote = `
    <p class="sub" style="text-indent:0">다만, 수습기간(${probationSpan}) 중의 기준급여는 <b>${wonUnit(
      probationPay.wage + ct.positionAllow
    )}</b>(${parts.join(" · ")}${
        sameRest ? ", 그 밖의 항목은 위와 같다" : ""
      })으로 하고 그 다음 날부터 위 기준급여를 적용하며, 수습기간이 일부인 달은 일할 계산한다.</p>`;
    }
    wageClause = `<div class="clause"><h3>제 4조 (임금)</h3>
    <p class="sub">${head1}</p>
    <table class="kv">${cells.join("\n    ")}</table>
    ${nonTaxNote}${insuredMonthlyNote}${probationNote}
    ${items
      .map((t, i) => `<p class="sub">${CIRC[i + 1]} ${t}</p>`)
      .join("\n    ")}</div>`;
  }

  // 제8조 — 경업금지 및 경업금지 보상금 (보상금이 있을 때만. 그 뒤 기타사항이 제9조로 밀린다)
  //  · 월급제·인센티브는 금액(총액 안에서 구분한 몫), 비율급은 비율(비율급과 별도) — ② 의 지급 문구만 갈린다.
  const nonCompeteClause =
    nonCompetePaid > 0
      ? nonCompeteArticleHtml(
          `"갑"은 제①항의 의무에 대한 대가로 "을"에게 매월 <b>경업금지 보상금 ${wonUnit(
            nonCompetePaid
          )}</b>을 제4조의 임금 항목과 구분하여 임금 지급일에 함께 지급한다. 근무 기간이 1개월에 미치지 못하는 달은 일할 계산한다.`,
          "금액"
        )
      : nonCompeteRate > 0
        ? nonCompeteArticleHtml(
            `"갑"은 제①항의 의무에 대한 대가로 "을"에게 매월 제4조 제①항의 수강료 입금액에 <b>${ratioPctLabel(
              nonCompeteRate
            )}</b>를 곱한 금액을 <b>경업금지 보상금</b>으로 제4조의 임금과 구분하여 임금 지급일에 함께 지급한다.`,
            "비율"
          )
        : "";
  const etcNo = nonCompeteClause ? 9 : 8;

  // 제5조 — 휴일 (시급제는 주휴 요건을 '실근로 15시간 초과' 기준으로 표기)
  const holidayNo1 = isHourly
    ? `1. 주휴일 (1주 실근로시간이 15시간을 초과하는 주에 유급 부여)`
    : `1. 주휴일 (해당 주 소정근로일 만근 및 소정근로시간 15시간 이상인 경우 유급 부여)`;

  return `<div class="compact">${companyHead(c)}
  <div class="doc-title">근 로 계 약 서</div>
  <p class="doc-sub">${esc(title)}</p>
  <p><b>${esc(c.name)}</b> (이하 "갑"이라 한다) 과(와) 근로자 <b>${esc(e.name)}</b> (이하 "을"이라 한다) 은(는) 다음과 같은 조건으로 근로계약을 체결하고, 상호 신의의 원칙 하에 성실하게 이행, 준수할 것을 합의한다.</p>
  <p style="text-align:center" class="muted">- 다&nbsp;&nbsp;음 -</p>

  <div class="clause"><h3>제 1조 (근로계약기간)</h3>
    ${art1.map((t, i) => `<p class="sub">${CIRC[i]} ${t}</p>`).join("\n    ")}</div>

  <div class="clause"><h3>제 2조 (근무장소 및 종사할 업무)</h3>
    <p class="sub">① 근무장소: "갑"의 사업장 및 관할 장소 (${esc(c.address)})</p>
    <p class="sub">② 직책 / 업무내용: <b>${esc(e.position ?? "")}</b> / <b>${esc(e.duty ?? "")}</b></p>
    <div class="avoid"><p class="sub">③ 제1항 및 제2항에 따른 근무장소, 직책, 업무내용, 임금 등 근로조건은 "갑"의 업무상 필요성에 따라 변경이 가능함을 확인하며, 성실히 이행할 것에 동의한다.</p>
    ${inlineSign("동 의 자")}</div></div>

  <div class="clause"><h3>제 3조 (근로시간 및 휴게시간)</h3>
    ${art3Html}</div>

  ${wageClause}

  <div class="clause"><h3>제 5조 (휴일)</h3>
    <p class="sub">① 다음 각 호의 날 중 주휴일과 중복되지 아니하는 날을 유급휴일로 한다.</p>
    <p class="hosub">${holidayNo1}</p>
    <p class="hosub">2. 근로자의 날 &nbsp;&nbsp; 3. 관공서 공휴일 (일요일 제외)</p>
    <p class="sub">② 제①항의 주휴일은 근로자의 해당 주 첫 번째 비번일로 한다. 단, 업무사정에 따라 주휴일은 변경할 수 있다.</p></div>

  <div class="clause"><h3>제 6조 (연차휴가)</h3>
    <p class="sub">① "을"의 소정근로시간이 1주 15시간을 초과하는 경우 연차유급휴가를 <b>입사일 기준</b>으로 산정 및 부여한다.</p>
    <p class="sub">② "을"이 연차유급휴가를 사용하는 경우 적절한 업무 분장을 위하여 사용 희망일로부터 1주일 전 "갑"에게 사용 사실을 알리고 이에 대한 승인을 득한다.</p>
    <p class="sub">③ "갑" 사업장의 방학, 휴원 등 "갑"이 지정한 휴무일의 경우 해당 일을 연차사용으로 대체함에 동의한다.</p></div>

  <div class="clause"><h3>제 7조 (${art7Title})</h3>
    ${art7Head.map((t, i) => `<p class="sub">${CIRC[i]} ${t}</p>`).join("\n    ")}
    <p class="sub">${CIRC[art7Head.length]} "을"은 본인이 담당하는 반의 해당 학기 수업이 종료될 때까지 근무를 지속하여야 하며, "갑"이 서면으로 인정하는 불가피한 사유가 없는 한 해당 학기 종료 이전에 사직할 수 없다.</p>
    <div class="avoid"><p class="sub">${CIRC[art7Head.length + 1]} "을"이 퇴직하는 경우 퇴직 월 임금 및 발생 퇴직금은 익월 임금지급일에 일괄 지급하기로 한다.</p>
    ${inlineSign("동 의 자")}</div></div>
${nonCompeteClause ? `\n  ${nonCompeteClause}\n` : ""}
  <div class="clause"><h3>제 ${etcNo}조 (기타사항)</h3>
    <p class="sub">① "을"은 맡은 바 임무를 수행함에 있어 근면, 성실, 친절과 공정을 기하여야 한다.</p>
    <p class="sub">② "을"은 근무기간 중은 물론 근로계약종료 후에도 업무상 취득한 "갑"의 기밀을 유지하여야 한다.</p>
    <div class="avoid"><p class="sub">③ "을"은 급여액을 포함한 근로조건을 누설하지 아니하며 이를 위반할 경우 인사상 불이익을 받을 수 있음을 확인한다.</p>
    ${inlineSign("확 인 자")}</div>
    <p class="sub">④ "을"이 본 계약기간 동안 생산한 교재, 수업자료, 동영상 자료 등에 대한 지적재산권은 "갑"에게 귀속된다.</p>
    <p class="sub">⑤ "을"의 개인 사정으로 인해 영업일 기준 5일 이상 연속적으로 정상적인 수업이 불가하고, 이로 인해 "갑"이 "을"을 대체할 새로운 계약을 체결한 경우 "갑"은 본 계약을 해지할 수 있다.</p>
    <p class="sub">⑥ "을"이 고의 또는 과실로 "을"에게 할당된 수업을 진행하지 않았을 경우, 이로 인해 발생되는 모든 비용 및 손해에 대한 책임은 "을"에게 있다.</p>
    <div class="avoid"><p class="sub">⑦ 급여명세서를 이메일로 교부 받는 것에 동의한다.</p>
    ${inlineSign("동 의 자")}</div></div>

  <div class="doc-foot">
    <p style="text-align:center">"갑"과 "을"은 상기와 같이 근로계약을 체결하고, 계약서 2부를 작성하여 '사용자'와 '근로자' 각 1부씩 보관한다.</p>
    <div class="date-center">${ymdKo(signDate)}</div>
    ${signDuo(c, e, "근로자")}
    ${handoverConfirm()}
  </div></div>`;
}

/* ===================== 강의위탁계약서 (비율제) — 원문 전문 ===================== */
function ratioContractHtml(args: {
  employee: DocEmployee;
  contract: DocContract;
  company: DocCompany;
  /** 발급(출력) 시각 — 작성일자 산정용. 생략하면 KST 오늘 */
  printedAt?: Date;
}): string {
  const { employee: e, contract: ct, company: c } = args;
  const signDate = contractSignDate(ct.startDate, args.printedAt ?? kstNow());
  const payday = c.payday ?? 7;
  const pctNum = (ct.ratioPercent ?? 0) * 100;
  const pct = pctNum % 1 === 0 ? pctNum.toFixed(0) : pctNum.toFixed(1);
  const noticeDays = resignNoticeDays(e);

  const sched = parseSchedule(e.schedule).filter((s) => s.work);
  const dayLabel = sched.length ? sched.map((s) => DAY_KO[s.day]).join("·") : null;
  const timeLabel = sched.length ? `${sched[0].start} ~ ${sched[0].end}` : null;
  const svcSlot = `[요일 : ${dayLabel ?? "&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;"}] [시간 : ${timeLabel ?? "&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;"}]`;

  const endPart = ct.endDate ? `<b>${ymdKo(ct.endDate)}</b>` : blank(18);

  // 경업금지 보상금 비율 — 값이 있을 때만 제5조·제7조에 덧붙인다. 없으면 아래는 **원문 그대로**다
  // (실제로 서명해 온 서식이라 보상금 없는 계약은 한 글자도 바뀌면 안 된다 — 테스트로 못박음).
  //  · 제5조: 수수료와 **별도로** 같은 매출에 비율을 곱해 지급(③), 지급일·3.3% 공제와 '수수료 외 요구 불가'
  //    문구가 보상금도 함께 가리키게 고친다(④⑤ — 그대로 두면 보상금이 '수수료 외 금품' 이 되어 서로 어긋난다).
  //  · 제7조: 위반 시 받은 보상금 전액 반환(⑤), 그것이 제④항 위약금과 별개이며 손해배상·금지 청구가 따로
  //    남는다는 것(⑥), 설명·동의(⑦). 경업금지 범위(6개월·미사지구)는 원문 그대로 둔다.
  const ncr = ct.nonCompeteRatio && ct.nonCompeteRatio > 0 ? ct.nonCompeteRatio : 0;
  const art5 = ncr
    ? `<p class="sub">③ "갑"은 제②항의 수수료와 별도로, 제7조 제②항·제③항에 따른 경업금지 의무의 대가로 수강료 입금액의 (월) <b>${ratioPctLabel(
        ncr
      )}</b>를 「<b>경업금지 보상금</b>」으로 "을"에게 지급한다.</p>
    <p class="sub">④ "갑"은 매월 01일부터 말일까지의 용역위탁수수료 및 경업금지 보상금을 다음 달 ${payday}일에 사업소득세(3.0%)와 주민세(0.3%)를 공제한 후 "을"에게 지급한다.</p>
    <p class="sub">⑤ "을"은 독립된 자격으로 강의용역을 제공하는 것이므로 본 계약에 따른 용역위탁수수료 및 경업금지 보상금 외 수당, 퇴직금 등을 "갑"에게 요구할 수 없으며, "갑" 또한 이를 제공할 의무가 없다.</p>`
    : `<p class="sub">③ "갑"은 매월 01일부터 말일까지의 용역위탁수수료를 다음 달 ${payday}일에 사업소득세(3.0%)와 주민세(0.3%)를 공제한 후 "을"에게 지급한다.</p>
    <p class="sub">④ "을"은 독립된 자격으로 강의용역을 제공하는 것이므로 본 계약에 따른 용역위탁수수료 외 수당, 퇴직금 등을 "갑"에게 요구할 수 없으며, "갑" 또한 이를 제공할 의무가 없다.</p>`;
  const art7Extra = ncr
    ? `
    <p class="sub">⑤ "을"이 제②항 또는 제③항을 위반한 경우 "을"은 그때까지 지급받은 경업금지 보상금 <b>전액</b>을 "갑"의 서면 청구일로부터 ${NON_COMPETE_RETURN_DAYS}일 이내에 "갑"에게 반환하여야 한다.</p>
    <p class="sub">⑥ 제⑤항의 반환은 이행되지 않은 의무에 대하여 지급된 대가를 돌려받는 것으로서 제④항의 위약금·위약벌과 별개이며, "갑"은 이와 별도로 "을"의 위반으로 발생한 손해의 배상 청구, 위반행위의 금지 청구(가처분 포함) 등 관계 법령에 따른 민·형사상 법적 조치를 취할 수 있다.</p>
    <div class="avoid"><p class="sub">⑦ "을"은 본 조의 경업금지 범위와 경업금지 보상금의 비율 및 반환 의무에 관하여 충분히 설명을 듣고 이해하였으며, 이에 동의한다.</p>
    ${inlineSign("동 의 자")}</div>`
    : "";

  return `<div class="compact">${companyHead(c)}
  <div class="doc-title">강의위탁계약서</div>
  <p class="doc-sub">강의위탁계약서 (비율제)</p>
  <p><b>${esc(c.name)}</b> (이하 "갑"이라 한다) 과 <b>${esc(e.name)}</b> (이하 "을"이라 한다) 은(는) 다음과 같은 조건으로 강의 위탁 계약을 체결하고, 상호 신의의 원칙 하에 성실하게 이행, 준수할 것을 합의한다.</p>
  <p style="text-align:center" class="muted">- 다&nbsp;&nbsp;음 -</p>

  <div class="clause"><h3>제 1조 (위탁계약기간)</h3>
    <p class="sub">① <b>${ymdKo(ct.startDate)}</b> 부터 ${endPart} 까지 강의 위탁 계약을 체결한 것으로 한다.</p>
    <p class="sub">② "을"의 용역조건이 변경된 경우 새로이 위탁계약서를 체결하여 변경된 용역조건을 고지하기로 한다.</p>
    <p class="sub">③ 상기 위탁 계약기간이 종료되는 경우 위탁 계약은 자동 종료되는 것으로 하며 계약 종료일 1개월 내에 쌍방이 합의함으로써 추가 연장할 수 있다.</p>
    <p class="sub">④ "갑" 또는 "을"이 제①항의 계약 유효 기간 중 본 용역 계약을 해지하려는 경우 정당한 사유와 절차에 따라야 한다. 또한, 해지성립일 <b>${noticeDays}일 전</b>에 서면으로 그 뜻을 상대방에게 통지하여야 한다.</p></div>

  <div class="clause"><h3>제 2조 (용역내용)</h3>
    <p class="sub">① "갑"은 "을"에게 강의와 수강생 유지에 필요한 상담업무 및 학사 운영에 있어 필요한 각종 제반 업무를 일괄 용역하고, "을"은 이를 신의와 성실로써 수행한다.</p>
    <p class="sub">② 원활한 서비스 제공과 용역의 수행 및 완료를 위해 "갑"과 "을"이 상호 협의하에 결정한 "용역 서비스 제공 일정 및 시간"은 다음과 같다. &nbsp;<b>${svcSlot}</b></p>
    <p class="sub">③ 용역 서비스 중 "강의"와 관련된 내용에 대한 서비스 시간은 다음과 같다. &nbsp;<b>${svcSlot}</b></p>
    <p class="sub">④ 상기 협의된 요일과 시간은 "갑"과 "을"의 상호 협의에 따라 변동될 수 있다.</p>
    <p class="sub">⑤ "을"은 "갑"으로부터 위탁받은 업무를 수행하는 독립된 사업자(Freelance)로서 근로기준법상 근로자의 지위에 해당되지 않는다. 이에 따라 "갑"의 임직원을 위한 취업 규칙 및 기타 인사/복지 관련 규정 적용을 받지 아니하며, 기타 근로자에 대한 제반 법령상 책임(가) 및 위 법령에서 정하는 보험(나)에 가입하는 비용 등은 "을"의 부담 및 책임으로 한다.</p>
    <p class="footnote">(가) : 근로기준법, 산업안전보건법, 산업재해보상보호법, 직업안정법, 고용보험법, 국민건강보험법, 기타 근로자에 대한 제반 법령상의 책임 및 위 법령</p>
    <p class="footnote">(나) : 국민건강보험, 국민연금, 고용보험, 산재보험</p></div>

  <div class="clause"><h3>제 3조 (상호약정)</h3>
    <p class="sub">① "갑"과 "을"은 본 용역 계약을 함에 있어 학생의 성적 향상, 재원생의 증대 그리고 교육서비스의 질을 높이기 위한 노력이라는 공동의 목표를 가진 수평적 관계로 규정한다.</p>
    <p class="sub">② "갑"과 "을"은 ①항에 명시한 공동의 목표를 달성하기 위해 상호 간에 활발한 소통과 건설적 제안을 통해 서로의 발전을 도모하는 관계를 유지한다.</p>
    <p class="sub">③ "갑"은 "을"이 위탁 업무 수행에 필요한 교육 시설(교실 및 교구) 제공, 사무 행정 담당, 시설 유지와 보수 관리 및 냉난방, 청소, 소모품, 공과금 등을 지원하고, "을"은 "갑"에게 원활한 서비스 제공을 위한 업무 협조를 해야 한다.</p>
    <p class="sub">④ "을"의 용역 제공 장소는 "갑"의 사업장 및 관할장소로 한정하며 상황에 따라 용역 제공 장소는 변동될 수 있다.</p>
    <p class="sub">⑤ "갑"과 "을"은 상호 협의하에 강의 방법과 강의 내용을 구성하며, "을"의 교재와 연간 강의 커리큘럼을 바탕으로 학생 및 학부모에게 "을"의 강좌를 원활하게 안내한다.</p>
    <p class="sub">⑥ "갑"은 "을"의 강의 및 교재 구성에 필요한 자료들을 합리적인 선에서 지원하며, ⑤항에 의거하여 "갑"은 "을"의 계약 기간 동안 강좌의 연간 강의 커리큘럼을 유지하기 위해 "을"의 수업 교재와 커리큘럼을 함께 공유한다.</p>
    <p class="sub">⑦ "갑"은 "을"이 담당할 수업에 대한 결정 권한을 갖고 있다.</p>
    <p class="sub">⑧ "갑"은 학원의 신입생 배정 업무에 대한 권한을 가지되 "을"에게 상호 신뢰할 수 있을 만한 공정하고, 합리적 기준으로 배정을 진행한다.</p></div>

  <div class="clause"><h3>제 4조 (의무)</h3>
    <p class="sub">① "을"은 본 계약에서 정한 용역 내용을 성실히 이행하여야 한다.</p>
    <p class="sub">② "을"은 해당 계약서 상에 기재된 "[제7조] 기밀유지 및 경업금지" 조항을 반드시 엄수해야 한다.</p></div>

  <div class="clause"><h3>제 5조 (용역수수료)</h3>
    <p class="sub">① 계약기간동안 "을"의 용역 제공 완료에 따라 지급되는 용역수수료로 "을"이 담당하는 학생의 수강료(가) 입금액을 기준으로 지급함을 원칙으로 한다.</p>
    <p class="sub">② "을"의 수수료는 수강료 입금액에서 (월) <b>${pct}%</b>를 적용한다.</p>
    ${art5}
    <p class="footnote">(가) : 수강료는 D.C를 통해 공제된 금액 기준이며, D.C의 경우 쌍둥이 및 세자녀 5%, 직원 30% 할인을 기본 원칙으로 하며, 그 외 할인은 사전에 미리 협의한다. 카드수수료는 별도로 공제하지 아니한다.</p></div>

  <div class="clause"><h3>제 6조 (계약해지)</h3>
    <p class="sub">① 아래 사항에 해당 시 "갑"은 용역위탁계약을 해지할 수 있으며, "을"은 일체 이의를 제기하지 아니한다.</p>
    <p class="hosub">㉮ "을"이 제공한 용역서비스로 인해 "갑"의 고객들로부터 심각한 불만사항이 제기된 경우</p>
    <p class="hosub">㉯ "을"이 용역제공과 관련한 "갑"의 정당한 요구사항을 합의 없이 거부 또는 위반한 경우</p>
    <p class="hosub">㉰ "을"이 용역서비스를 제공하면서 "갑"의 고객 및 잠재 고객을 타 학원으로 유인 및 개인교습을 한 경우</p>
    <p class="hosub">㉱ "을"의 비행(폭행, 폭언, 성추행, 범죄 등), 질병, 사생활 문제, 기타 일신상의 사유로 "을"이 용역서비스제공자로서 해당 업무를 수행하기 곤란하다 인정될 경우</p>
    <p class="sub">② 해지 사유 중 "을"이 고의나, 중대한 과실 또는 과도한 체벌, 성추행 등으로 "갑"이 운영하는 학원에 손해를 끼쳤을 경우 "갑"은 "을"에게 계약해지 및 손해배상을 청구할 수 있다.</p></div>

  <div class="clause"><h3>제 7조 (기밀유지 및 경업금지)</h3>
    <p class="sub">① "을"은 계약 기간 중 또는 기간 만료 후에도 '계약 기간 중 취득한 업무상 비밀'을 일체 누설하지 아니한다. 이때 '계약 기간 중 취득한 업무상 비밀'은 영업에 즉시 활용 가능한 세부정보 및 누설 시 "갑"의 영업장에 직·간접적으로 피해를 끼칠 수 있는 정보로서 용역 계약 내용 및 수입, 원생의 학교, 학년, 학업수준, 지금까지 수강한 강좌 내용 등 원생 정보, 학부모 연락처, 상담 내용 및 이에 준하는 정보 일체를 의미한다.</p>
    <p class="sub">② "을"은 계약상의 의무를 준수하고, 다음 각호의 행위를 해서는 안된다.</p>
    <p class="hosub">㉮ '계약 기간 중 취득한 업무상 비밀'을 제3자에게 "갑"의 동의 없이 유출 또는 제공(유/무상 불문)하거나, 이용하여 "갑"의 학원생을 타 학원 또는 과외 수강생으로 모집 유인하는 행위</p>
    <p class="hosub">㉯ "갑"의 교육, 영업 컨텐츠(유/무형 자료 일체 포함)를 도용하여 타 학원 등에서 활용하는 행위</p>
    <p class="sub">③ "갑"의 영업권 보호를 위하여 "을"은 계약 종료 직후 6개월 간 하남시 미사지구에서 학원(교습소)을 개원(운영)하거나 다른 학원에서 근무를 하지 않아야 한다. "갑"의 영업권 보호 근거로 제7조 ①, ②항을 제시한다.</p>
    <p class="sub">④ 만약 "을"이 제7조 ①, ②, ③항 위반 시 "갑"의 영업권을 침해하는 것으로 보며, 위약금과 위약벌로 "갑"에게 3,000만원을 지급하여야 한다.</p>${art7Extra}</div>

  <div class="clause"><h3>제 8조 (기타사항)</h3>
    <p class="sub">① "을"은 맡은 바 임무를 수행함에 있어 근면, 성실, 친절과 공정을 기하여야 한다.</p>
    <p class="sub">② "을"은 본 위탁계약내용을 누설하지 아니하며 이를 위반하여 "갑"의 사업장 내에 분쟁을 일으킬 경우 "갑"은 "을"에게 손해배상을 청구할 수 있다.</p>
    <p class="sub">③ "을"이 본 계약기간 동안 생산한 교재 및 수업 자료 등에 대한 관리 주체는 "갑"에게 있다.</p></div>

  <div class="doc-foot">
    <p style="text-align:center">"갑"과 "을"은 상기와 같이 강의위탁계약을 체결하고, 계약서 2부를 작성하여 각각 서명 날인 후 각 1부씩 보관한다.</p>
    <div class="date-center">${ymdKo(signDate)}</div>
    ${signDuo(c, e, "수탁자", "위탁자")}
    ${handoverConfirm()}
  </div></div>`;
}

/* ============== 위탁용역업무계약서 — 시급제 위탁(조교팀 등) · v1.76.0 ============== */
/**
 * 시급제 위탁(프리랜서) 계약의 계약서 — 「앞으로 신규 계약하는 조교팀 계약은 단시간 근로계약서가 아닌
 * 위탁용역업무계약서로」(2026-12 요청). 그 전에는 시급제에 위탁 체크를 켜도 근로계약서(주휴·퇴직금·연차 조항까지)가
 * 그대로 나가, 급여(주휴·가산·연차·4대보험을 싣지 않는다)와 계약서가 서로 다른 말을 했다.
 *
 *  · **급여 엔진과 같은 식으로 적는다** — 시간당 용역대금 × 그 달 실제 수행시간(시간기록표). 휴게 30분은 직원 정보의
 *    「휴게 30분 유급」(`breakPaid`)과 같은 규칙이다(해제면 수행한 날마다 30분을 뺀다 — lib/timesheet.ts). 주휴·
 *    가산수당·연차·퇴직금·4대보험은 없다(위탁 — `isContractorContract`). 사업소득세 3.0% + 지방소득세 0.3% 공제.
 *  · 근로자성 표지를 스스로 남기지 않는다 — 서명란의 갑은 '위탁자', 을은 '수탁자'. 수행 방법을 스스로 정하고 지휘·
 *    감독을 받지 않는다는 것, 취업규칙을 적용받지 않는다는 것을 적는다(강의위탁계약서 제2조 ⑤와 같은 문구).
 *    ⚠ 적었다고 실질이 바뀌지는 않는다 — 출퇴근·업무 지시·근무시간 통제가 근로계약 때와 같으면 근로자로 판단될 수
 *    있다(대법원 2006.12.7. 2004다29736 — 계약의 형식이 아니라 실질).
 *  · **경업금지·위약금을 두지 않는다** — 위약금은 근로자로 판단되면 근로기준법 §20(위약 예정의 금지)에 걸리고,
 *    조교 업무에 경업금지를 걸 정당한 이익을 세우기도 어렵다. 비밀유지·개인정보 보호·손해배상만 둔다.
 *  · 수습 조항이 없다(위탁). 4대보험 기준 시급 문구도 없다(근로계약에만 — `insuredWageApplies`).
 *  · 양자가 서명하는 이 회사의 계약서라 근로계약서와 같은 조판(간인·각 장 이니셜란·쪽번호·2장 맞춤)으로 나간다.
 */
function serviceContractHtml(args: {
  employee: DocEmployee;
  contract: DocContract;
  company: DocCompany;
  /** 발급(출력) 시각 — 작성일자 산정용. 생략하면 KST 오늘 */
  printedAt?: Date;
}): string {
  const { employee: e, contract: ct, company: c } = args;
  const signDate = contractSignDate(ct.startDate, args.printedAt ?? kstNow());
  const payday = c.payday ?? 7;
  const noticeDays = resignNoticeDays(e);
  const endPart = ct.endDate ? `<b>${ymdKo(ct.endDate)}</b>` : blank(18);
  const duty = serviceDutyOf(e);

  // 계약 체결 때 협의한 수행 일정 — 직원 정보의 근로시간표. 요일마다 시간이 같으면 한 번만, 다르면 요일별로 적는다
  // (강의위탁계약서는 첫 요일의 시간만 적는다 — 요일마다 다른 조교 일정에서는 틀린 시간이 된다). 비면 자필 기재칸.
  const days = parseSchedule(e.schedule).filter((s) => s.work);
  const times = Array.from(new Set(days.map((s) => `${s.start} ~ ${s.end}`)));
  const slot = !days.length
    ? `[요일 : ${"&nbsp;".repeat(6)}] [시간 : ${"&nbsp;".repeat(8)}]`
    : times.length === 1
      ? `[요일 : ${days.map((s) => DAY_KO[s.day]).join("·")}] [시간 : ${times[0]}]`
      : `[${days.map((s) => `${DAY_KO[s.day]} ${s.start} ~ ${s.end}`).join(" · ")}]`;
  const hoursRule = e.breakPaid
    ? `수행 시간은 "을"이 기록한 업무 수행 시작 시각부터 종료 시각까지의 시간으로 산정한다.`
    : `수행 시간은 "을"이 기록한 업무 수행 시작 시각부터 종료 시각까지의 시간에서 업무를 수행한 날마다 30분(식사 등 업무를 수행하지 아니한 시간)을 제외하여 산정한다.`;

  return `<div class="compact">${companyHead(c)}
  <div class="doc-title">${SERVICE_CONTRACT_TITLE}</div>
  <p class="doc-sub">${SERVICE_CONTRACT_TITLE} (시간제 용역대금)</p>
  <p><b>${esc(c.name)}</b> (이하 "갑"이라 한다) 과(와) <b>${esc(e.name)}</b> (이하 "을"이라 한다) 은(는) 다음과 같은 조건으로 위탁용역업무계약을 체결하고, 상호 신의의 원칙 하에 성실하게 이행, 준수할 것을 합의한다.</p>
  <p style="text-align:center" class="muted">- 다&nbsp;&nbsp;음 -</p>

  <div class="clause"><h3>제 1조 (계약기간)</h3>
    <p class="sub">① <b>${ymdKo(ct.startDate)}</b> 부터 ${endPart} 까지 위탁용역업무계약을 체결한 것으로 한다.</p>
    <p class="sub">② "을"의 용역조건이 변경된 경우 새로이 계약서를 작성하여 변경된 용역조건을 정하기로 한다.</p>
    <p class="sub">③ 상기 계약기간이 종료되는 경우 본 계약은 자동 종료되는 것으로 하며, 계약 종료일 1개월 내에 쌍방이 합의함으로써 연장할 수 있다.</p>
    <p class="sub">④ "갑" 또는 "을"이 계약기간 중 본 계약을 해지하려는 경우 해지성립일 <b>${noticeDays}일 전</b>에 서면으로 그 뜻을 상대방에게 통지하여야 한다.</p></div>

  <div class="clause"><h3>제 2조 (위탁 업무)</h3>
    <p class="sub">① "갑"은 "을"에게 다음의 업무(이하 "위탁 업무"라 한다)를 위탁하고, "을"은 이를 신의와 성실로써 수행한다.</p>
    <table class="kv"><tr><th>위탁 업무</th><td colspan="3"><b>${esc(duty)}</b></td></tr></table>
    <p class="sub">② 위탁 업무의 수행 장소는 "갑"의 사업장(${esc(c.address)}) 등 업무의 성질상 필요한 장소로 한다.</p>
    <p class="sub">③ 위탁 업무의 수행 일정은 "갑"과 "을"이 상호 협의하여 정하며, 계약 체결 시 협의한 일정은 다음과 같다. &nbsp;<b>${slot}</b> 협의한 일정은 학사 일정 등을 고려하여 상호 협의로 변경할 수 있다.</p>
    <p class="sub">④ "을"은 위탁 업무의 구체적인 수행 방법을 스스로 정하며, "갑"의 지휘·감독을 받지 아니한다. 다만 원생의 안전과 학습 환경, 시설 이용에 관하여 필요한 사항은 "갑"과 "을"이 협의하여 정한다.</p>
    <p class="sub">⑤ "을"은 "갑"으로부터 업무를 위탁받아 수행하는 독립된 사업자(Freelance)로서 근로기준법상 근로자의 지위에 해당하지 아니한다. 이에 따라 "갑"의 임직원을 위한 취업규칙 및 기타 인사·복지 관련 규정을 적용받지 아니하며, 근로자에 대한 제반 법령상 책임(가) 및 그 법령에서 정하는 보험(나)에 가입하는 비용 등은 "을"의 부담 및 책임으로 한다.</p>
    <p class="footnote">(가) : 근로기준법, 산업안전보건법, 산업재해보상보호법, 직업안정법, 고용보험법, 국민건강보험법, 기타 근로자에 대한 제반 법령상의 책임 및 위 법령</p>
    <p class="footnote">(나) : 국민건강보험, 국민연금, 고용보험, 산재보험</p></div>

  <div class="clause"><h3>제 3조 (용역대금)</h3>
    <p class="sub">① "갑"이 "을"에게 지급하는 용역대금은 위탁 업무를 수행한 시간 1시간당 <b>${wonUnit(ct.baseWage)}</b>으로 하며, 매월 1일부터 말일까지 실제로 위탁 업무를 수행한 시간을 합산하여 산정한다.</p>
    <p class="sub">② ${hoursRule}</p>
    <p class="sub">③ "갑"은 매월 1일부터 말일까지의 용역대금을 다음 달 ${payday}일에 사업소득세(3.0%)와 지방소득세(0.3%)를 공제한 후 "을"에게 지급하고, 지급명세서를 함께 교부한다. (지급일이 휴일인 경우 그 전일 지급)</p>
    <p class="sub">④ "을"은 독립된 자격으로 용역을 제공하는 것이므로 본 계약에 따른 용역대금 외에 각종 수당(주휴수당, 연장·야간·휴일근로 가산수당 등)과 퇴직금 등을 "갑"에게 요구할 수 없으며, "갑" 또한 이를 제공할 의무가 없다.</p></div>

  <div class="clause"><h3>제 4조 (업무 수행 환경 및 협조)</h3>
    <p class="sub">① "갑"은 "을"이 위탁 업무를 수행하는 데 필요한 시설(교실·교구 등)과 자료를 제공하고, "을"은 이를 선량한 관리자의 주의로 사용한다.</p>
    <p class="sub">② "갑"과 "을"은 위탁 업무의 원활한 수행을 위하여 필요한 정보를 공유하고 상호 협조한다.</p></div>

  <div class="clause"><h3>제 5조 (비밀유지 및 개인정보 보호)</h3>
    <p class="sub">① "을"은 계약기간 중은 물론 계약 종료 후에도 위탁 업무를 수행하면서 알게 된 "갑"의 업무상 비밀과 개인정보(원생·학부모의 인적사항과 연락처, 성적·상담 내용, 본 계약의 내용 및 용역대금 등)를 누설하거나 위탁 업무 외의 목적으로 이용하여서는 아니 된다.</p>
    <p class="sub">② "을"은 본 계약이 종료되거나 해지된 때에는 위탁 업무와 관련하여 보관하던 자료와 개인정보를 지체 없이 "갑"에게 반환하거나 파기한다.</p>
    <p class="sub">③ "을"이 제①항 또는 제②항을 위반하여 "갑"에게 손해를 끼친 경우 "갑"은 그 손해의 배상을 청구할 수 있다.</p></div>

  <div class="clause"><h3>제 6조 (계약해지)</h3>
    <p class="sub">① "갑" 또는 "을"은 상대방이 본 계약을 위반하고 상당한 기간을 정한 서면 시정 요구에도 이를 시정하지 아니한 경우 본 계약을 해지할 수 있다.</p>
    <p class="sub">② "을"이 원생에 대한 폭행·폭언·성희롱 등 비위행위를 하거나 고의 또는 중대한 과실로 "갑"에게 손해를 끼친 경우 "갑"은 제1조 제④항에도 불구하고 즉시 본 계약을 해지하고 그 손해의 배상을 청구할 수 있다.</p>
    <p class="sub">③ 본 계약이 해지되거나 종료된 경우 해지·종료일까지 수행한 위탁 업무의 용역대금은 제3조에 따라 정산하여 지급한다.</p></div>

  <div class="clause"><h3>제 7조 (기타사항)</h3>
    <p class="sub">① "을"이 위탁 업무를 수행하면서 작성한 자료와 "갑"이 제공한 자료의 관리 주체는 "갑"에게 있다.</p>
    <p class="sub">② 본 계약에서 정하지 아니한 사항은 「민법」 등 관계 법령과 일반 상관례에 따른다.</p>
    <p class="sub">③ 본 계약에 관한 분쟁은 상호 협의하여 해결하되, 협의가 이루어지지 아니하는 경우 "갑"의 소재지를 관할하는 법원을 관할 법원으로 한다.</p>
    <div class="avoid"><p class="sub">④ 지급명세서를 이메일로 교부 받는 것에 동의한다.</p>
    ${inlineSign("동 의 자")}</div></div>

  <div class="doc-foot">
    <p style="text-align:center">"갑"과 "을"은 상기와 같이 위탁용역업무계약을 체결하고, 계약서 2부를 작성하여 각각 서명 날인 후 각 1부씩 보관한다.</p>
    <div class="date-center">${ymdKo(signDate)}</div>
    ${signDuo(c, e, "수탁자", "위탁자")}
    ${handoverConfirm()}
  </div></div>`;
}

/**
 * 계약서의 이름 — 파일 이름·발급 기록에 쓴다. 근로계약서 / 강의위탁계약서(완전비율제 위탁) / 위탁용역업무계약서(시급제 위탁).
 * 판정은 `contractHtml` 과 같다(계약이 진실, 없는 옛 자료만 카드).
 */
export function contractDocTitle(
  contract: Pick<DocContract, "templateKey" | "isContractor" | "ratioEmployee">,
  employee: Pick<DocEmployee, "payScheme" | "isContractor" | "ratioEmployee">
): string {
  const terms = {
    payScheme: paySchemeOfTemplate(contract.templateKey) ?? employee.payScheme,
    isContractor: contract.isContractor ?? employee.isContractor,
    ratioEmployee: contract.ratioEmployee ?? employee.ratioEmployee,
  };
  if (terms.payScheme === "RATIO" && isContractorContract(terms)) return "강의위탁계약서";
  if (serviceContractApplies(terms)) return SERVICE_CONTRACT_TITLE;
  return "근로계약서";
}

/* ============ 별도 사업장 용역위탁계약서 — 근로소득 상한을 둔 비율제 근로계약의 짝 ============ */
/**
 * 근로소득 상한(`ratioWageCap`)을 둔 비율제 근로계약에서 **상한을 넘는 비율급을 지급하는 근거**.
 * 근로계약서 제4조가 「월 X원을 넘는 부분은 "을"과 별도 사업자(B) 사이의 계약에 따라 그 사업자가 지급한다」고
 * 적으므로, 그 '계약' 이 이 서류다(2026-11 요청 — 세무대리인 의견대로 사업장을 둘로 나눈다).
 *
 *  · **수수료 산식은 급여 엔진과 어긋나지 않게 적는다** — 「수강료 입금액 × N% 중 월 X원을 초과하는
 *    금액」. 근로계약에 경업금지 보상금 비율(M%)이 있으면 상한이 둘의 합에 걸리므로 「× N% 와 × M% 를 합한 금액 중
 *    X원 초과분」이다. '43%' 처럼 한 번에 곱한다고 적지 않는다 — 엔진은 두 금액을 따로
 *    반올림해 더하므로 1원이 갈릴 수 있다. 실제로 주는 돈과 계약서가 다르면 지급 근거가 없는 돈이 된다
 *    (`splitRatioPay`, lib/payroll.ts).
 *    **「단, × N% 를 곱한 금액을 넘지 아니한다」 단서는 적지 않는다**(v1.59 요청 — 그 전에는 적었다). 엔진은
 *    별도 사업장 몫을 비율급(× N%) 한도로 묶지만, 그 한도는 M% 금액만으로 상한을 넘을 때 — 3%·500만원이면
 *    월 매출 약 1억 6,700만원 초과 — 에만 작동해 강사 한 사람에게는 사실상 일어나지 않는다. 읽는 사람에게
 *    무슨 뜻인지 모를 문장만 남겨서 뺐다(닿는 범위에서는 지급액이 한 글자도 달라지지 않는다). 엔진의 한도는
 *    그대로 둔다 — 그 극단에서도 별도 사업장이 비율급보다 많이 줄 수는 없다.
 *  · **용역 내용은 설정에서 정한다**(`Company.bizPayerService`) — 이 구조가 버티는지는 별도 사업장의 용역이
 *    **실제로 다른 일**(업무·지휘감독·장소)인가에 달려 있어서, 실제 하는 일을 적게 한다. 비우면 기본 문구.
 *  · 근로자성 표지를 스스로 남기지 않는다 — 서명란의 갑은 '사용자' 가 아니라 '위탁자', 지휘·감독을 받지
 *    않는다는 것과 근로자가 아니라는 것을 적는다(적었다고 실질이 바뀌지는 않는다 — 실제로 그래야 한다).
 *  · **경업금지·위약금 조항을 두지 않는다** — 경업금지는 근로계약서(제8조)의 몫이고, 같은 사람에게 위탁계약으로
 *    위약금을 또 걸면 두 계약이 하나로 판단될 때 근로기준법 §20(위약 예정 금지)에 걸린다. 기밀유지만 둔다.
 *  · 이 회사의 인감·로고를 쓰지 않는다(당사자가 다르다). 간인도 찍지 않는다(contractGroups).
 */
export function bizPayerContractHtml(args: {
  employee: DocEmployee;
  contract: DocContract;
  /** 이 회사 — 지급일(payday)만 빌린다. 머리글·서명란은 별도 사업장으로 그린다 */
  company: DocCompany;
  payer: DocBizPayer;
  /** 발급(출력) 시각 — 작성일자 산정용. 생략하면 KST 오늘 */
  printedAt?: Date;
}): string {
  const { employee: e, contract: ct, payer } = args;
  const b = bizPayerDocCompany(payer);
  const signDate = contractSignDate(ct.startDate, args.printedAt ?? kstNow());
  const payday = args.company.payday ?? 7;
  const pctNum = (ct.ratioPercent ?? 0) * 100;
  const pct = pctNum % 1 === 0 ? pctNum.toFixed(0) : pctNum.toFixed(1);
  const cap = ct.ratioWageCap && ct.ratioWageCap > 0 ? ct.ratioWageCap : 0;
  // 근로계약의 경업금지 보상금 비율 — 상한이 비율급과 보상금의 합에 걸리므로(근로계약서 제4조) 수수료 산식에도
  // 같은 비율이 들어간다. '경업금지' 라고 적지 않고 숫자로만 적는다(이 계약은 경업금지와 무관하다).
  const ncr = ct.nonCompeteRatio && ct.nonCompeteRatio > 0 ? ct.nonCompeteRatio : 0;
  const service = (payer.service ?? "").trim() || DEFAULT_BIZ_PAYER_SERVICE;
  const endPart = ct.endDate ? `<b>${ymdKo(ct.endDate)}</b>` : blank(18);
  const noticeDays = resignNoticeDays(e);

  return `<div class="compact">${companyHead(b)}
  <div class="doc-title">용역위탁계약서</div>
  <p class="doc-sub">용역위탁계약서 (비율제 수수료 · 사업소득)</p>
  <p><b>${esc(b.name)}</b> (이하 "갑"이라 한다) 과(와) <b>${esc(e.name)}</b> (이하 "을"이라 한다) 은(는) 다음과 같은 조건으로 용역 위탁 계약을 체결하고, 상호 신의의 원칙 하에 성실하게 이행, 준수할 것을 합의한다.</p>
  <p style="text-align:center" class="muted">- 다&nbsp;&nbsp;음 -</p>

  <div class="clause"><h3>제 1조 (위탁계약기간)</h3>
    <p class="sub">① <b>${ymdKo(ct.startDate)}</b> 부터 ${endPart} 까지 용역 위탁 계약을 체결한 것으로 한다.</p>
    <p class="sub">② "을"의 용역조건이 변경된 경우 새로이 위탁계약서를 체결하여 변경된 용역조건을 고지하기로 한다.</p>
    <p class="sub">③ 상기 위탁 계약기간이 종료되는 경우 위탁 계약은 자동 종료되는 것으로 하며, 계약 종료일 1개월 내에 쌍방이 합의함으로써 추가 연장할 수 있다.</p>
    <p class="sub">④ "갑" 또는 "을"이 제①항의 계약 기간 중 본 계약을 해지하려는 경우 해지성립일 <b>${noticeDays}일 전</b>에 서면으로 그 뜻을 상대방에게 통지하여야 한다.</p></div>

  <div class="clause"><h3>제 2조 (용역내용)</h3>
    <p class="sub">① "갑"은 "을"에게 다음의 용역을 위탁하고, "을"은 이를 신의와 성실로써 수행한다.</p>
    <table class="kv"><tr><th>위탁 용역</th><td colspan="3"><b>${esc(service)}</b></td></tr></table>
    <p class="sub">② 용역의 수행 방법·일정 및 장소는 "갑"과 "을"이 상호 협의하여 정하며, "을"은 "갑"의 지휘·감독을 받지 아니하고 자신의 판단과 책임으로 용역을 수행한다.</p>
    <p class="sub">③ "을"은 "갑"으로부터 위탁받은 업무를 수행하는 독립된 사업자로서 "갑"에 대하여 근로기준법상 근로자의 지위에 있지 아니하며, "갑"의 취업규칙 및 인사·복무 관련 규정을 적용받지 아니한다.</p></div>

  <div class="clause"><h3>제 3조 (용역수수료)</h3>
    <p class="sub">① ${
      ncr
        ? `"갑"이 "을"에게 지급하는 용역수수료는 매월 1일부터 말일까지 "을"이 담당한 원생의 수강료(가) 입금액에 <b>${pct}%</b>를 곱한 금액과 <b>${ratioPctLabel(
            ncr
          )}</b>를 곱한 금액을 합한 금액 중 <b>월 ${wonUnit(
            cap
          )}을 초과하는 금액</b>으로 한다. 그 합한 금액이 월 ${wonUnit(
            cap
          )} 이하인 달에는 용역수수료가 발생하지 아니한다.`
        : `"갑"이 "을"에게 지급하는 용역수수료는 매월 1일부터 말일까지 "을"이 담당한 원생의 수강료(가) 입금액에 <b>${pct}%</b>를 곱한 금액 중 <b>월 ${wonUnit(
            cap
          )}을 초과하는 금액</b>으로 한다. 그 금액이 월 ${wonUnit(cap)} 이하인 달에는 용역수수료가 발생하지 아니한다.`
    }</p>
    <p class="sub">② "갑"은 매월 1일부터 말일까지의 용역수수료를 다음 달 ${payday}일에 사업소득세(3.0%)와 지방소득세(0.3%)를 공제한 후 "을"에게 지급하고, 수수료 산정 내역을 함께 교부한다.</p>
    <p class="sub">③ "을"은 독립된 자격으로 용역을 제공하는 것이므로 본 계약에 따른 용역수수료 외에 수당, 퇴직금 등을 "갑"에게 요구할 수 없으며, "갑" 또한 이를 제공할 의무가 없다.</p>
    <p class="footnote">(가) : 수강료는 D.C를 통해 공제된 금액 기준이며, D.C의 경우 쌍둥이 및 세자녀 5%, 직원 30% 할인을 기본 원칙으로 하며, 그 외 할인은 사전에 미리 협의한다. 카드수수료는 별도로 공제하지 아니한다.</p></div>

  <div class="clause"><h3>제 4조 (기밀유지)</h3>
    <p class="sub">① "을"은 계약 기간 중은 물론 계약 종료 후에도 용역 수행 중 알게 된 "갑"의 업무상 비밀과 개인정보(원생·학부모 정보, 상담 내용, 본 계약의 내용 및 수수료 등)를 누설하거나 용역 외의 목적으로 이용하여서는 아니 된다.</p>
    <p class="sub">② "을"이 제①항을 위반하여 "갑"에게 손해를 끼친 경우 "갑"은 그 손해의 배상을 청구할 수 있다.</p></div>

  <div class="clause"><h3>제 5조 (계약해지)</h3>
    <p class="sub">① "갑" 또는 "을"은 상대방이 본 계약을 위반하고 상당한 기간을 정한 서면 시정 요구에도 이를 시정하지 아니한 경우 본 계약을 해지할 수 있다.</p>
    <p class="sub">② 본 계약이 해지되거나 종료된 경우 해지·종료일이 속한 달의 용역수수료는 제3조에 따라 정산하여 지급한다.</p></div>

  <div class="clause"><h3>제 6조 (기타사항)</h3>
    <p class="sub">① 본 계약에서 정하지 아니한 사항은 「민법」 등 관계 법령과 일반 상관례에 따른다.</p>
    <p class="sub">② 본 계약에 관한 분쟁은 상호 협의하여 해결하되, 협의가 이루어지지 아니하는 경우 "갑"의 소재지를 관할하는 법원을 관할 법원으로 한다.</p></div>

  <div class="doc-foot">
    <p style="text-align:center">"갑"과 "을"은 상기와 같이 용역위탁계약을 체결하고, 계약서 2부를 작성하여 각각 서명 날인 후 각 1부씩 보관한다.</p>
    <div class="date-center">${ymdKo(signDate)}</div>
    ${signDuo(b, e, "수탁자", "위탁자")}
    ${handoverConfirm()}
  </div></div>`;
}

/** 별도 사업장을 문서 머리글·서명란용 회사 모양으로 — 이 회사의 로고·인감은 싣지 않는다 */
function bizPayerDocCompany(p: DocBizPayer): DocCompany {
  return { name: p.name, ceo: p.ceo, bizNo: p.bizNo, phone: p.phone, address: p.address, logo: null, stamp: null };
}

/**
 * 계약서 세트에 별도 사업장 용역위탁계약서가 함께 나가야 하는가 — **근로소득 상한을 둔 비율제 근로계약**.
 * 상한이 없으면 비율급 전액이 이 회사의 임금이라 별도 사업장이 줄 돈이 없다.
 */
export function needsBizPayerContract(
  contract: Pick<DocContract, "templateKey" | "ratioEmployee" | "ratioWageCap">,
  employee?: Pick<DocEmployee, "payScheme"> | null
): boolean {
  const scheme = paySchemeOfTemplate(contract.templateKey) ?? employee?.payScheme;
  return hasSplitIncome({ payScheme: scheme, ratioEmployee: contract.ratioEmployee, ratioWageCap: contract.ratioWageCap });
}

/* ================== 인센티브 산정 계약서 (강사) — 별지, 원문 전문 ================== */
export function incentiveContractHtml(args: {
  employee: DocEmployee;
  contract: DocContract;
  company: DocCompany;
  /** 발급(출력) 시각 — 작성일자 산정용. 생략하면 KST 오늘 */
  printedAt?: Date;
}): string {
  const { employee: e, contract: ct, company: c } = args;
  const signDate = contractSignDate(ct.startDate, args.printedAt ?? kstNow());
  const payday = c.payday ?? 7;
  const threshold = ct.incThreshold ?? null;
  const perStudent = ct.incPerStudent ?? null;
  // 매출 비율 인센티브 — 인원 기준과 다른 갈래라 정해져 있을 때만 조항을 붙인다
  const revPct = ct.incRevenuePercent ?? null;
  const revPctTxt = revPct != null ? `${(revPct * 100).toFixed(2).replace(/\.?0+$/, "")}%` : null;

  // **산정 대상이 갈린다** — 강사(기본)는 '을이 담당한 원생', 교수부장(ACADEMY)은 **학원 전체
  // 재원생**이 기준이다. 강사용 원문은 실제 서명된 계약서를 재현하는 문구라 한 글자도 건드리지
  // 않고, 교수부장용을 따로 짠다(2026-09). 재원생 산정 방식(매월 15일 스냅숏 ↔ 가중인원)은
  // 계약의 incCountMethod 로 관리자가 고른다.
  const academy = ct.incScope === "ACADEMY";
  // 구간표(lib/incentive-tiers.ts) — 있으면 「기준 인원수·기준 금액」 표 대신 구간표를 싣고 ①의 문장이 바뀐다.
  // 강사(담당 원생)가 매월 15일 현재 인원으로 세는 계약이면 그 기준을 한 항으로 적는다(교수부장은 원래 적는다).
  // **구간표가 없고 15일 기준도 아닌 강사 계약은 아래 원문 그대로다**(한 글자도 달라지지 않는다).
  const tiers = normalizeTiers(ct.incTiers);
  const snapshotOwn = !academy && ct.incCountMethod === "SNAPSHOT15";
  // 구간표는 줄 수에 따라 **1~3단**으로 싣는다(왼쪽 단을 위에서 아래로 다 채운 뒤 다음 단) — 한 줄에 한 구간씩
  // 세우면 별지가 한 장을 넘겨 서명란만 다음 장으로 밀린다(실측: 한 단이면 강사용 8줄·교수부장용 6줄에서 넘겼다).
  // 3구간까지 1단, 6구간까지 2단, 그 위로 3단. 실측: 15구간(상한)까지 한 장 — 교수부장 계약에 매출 배분 조항까지
  // 있는 조합만 9구간까지다(조항이 가장 많다. 표가 3줄을 넘으면 두 장이 된다).
  const tierTable = (() => {
    if (!tiers) return "";
    const cols = tiers.length <= 3 ? 1 : tiers.length <= 6 ? 2 : 3;
    const rows = Math.ceil(tiers.length / cols);
    const head = `<th>${academy ? "전체 재원생 수" : "담당 원생 수"}</th><th>월 인센티브액</th>`;
    const cell = (i: number) =>
      tiers[i] ? `<td>${esc(tierRangeLabel(tiers, i))}</td><td>${won(tiers[i].amount)}원</td>` : `<td></td><td></td>`;
    return `<table class="grid tiers${cols === 3 ? " wide" : ""}"><tr>${head.repeat(cols)}</tr>${Array.from(
      { length: rows },
      (_, r) => `<tr>${Array.from({ length: cols }, (_, c) => cell(r + c * rows)).join("")}</tr>`
    ).join("")}</table>`;
  })();
  const changeClause = tiers
    ? `상기 구간 및 금액은 "갑"과 "을"의 합의에 따라 변경될 수 있으며, 변경 시 본 계약서를 갱신 작성하기로 한다.`
    : `상기 인센티브 측정 단가는 "갑"과 "을"의 합의에 따라 변경될 수 있으며, 인센티브 변경 시 본 계약서를 갱신 작성하기로 한다.`;
  const kvTable = `<table class="kv"><tr><th>기준 인원수</th><td>${threshold != null ? `${threshold}명` : blank(8)}</td><th>기준 금액</th><td>${perStudent != null ? `${won(perStudent)}원` : blank(10)}</td></tr></table>`;

  const art1 = academy
    ? `<div class="clause"><h3>제 1조 (목적)</h3>
    <p class="sub">① 이 규정은 "을"의 인센티브에 관한 사항을 정함을 목적으로 한다.</p>
    <p class="sub">② 본 인센티브는 학원 전체 재원생의 증감이라는 성과를 "갑"과 "을"이 함께 나누어, 학원의 성장과 "을"의 보상이 함께 커지는 <b>동반성장</b>을 도모하고 "을"의 교육·운영 기여에 보답함을 그 취지로 한다.</p></div>`
    : `<div class="clause"><h3>제 1조 (목적)</h3>
    <p class="sub">이 규정은 "을"의 인센티브에 관한 사항을 정함을 목적으로 한다.</p></div>`;

  let art3: string;
  if (academy) {
    // 기준 인원 600명·1명당 20,000원이면 (700 − 600) × 20,000 = 2,000,000원 — 표만으로는
    // 계단식 표(700명=200만…)에 익숙한 눈에 안 읽혀 예시 한 줄을 함께 적는다.
    const example =
      threshold != null && perStudent != null
        ? `<p class="small muted">예: 해당 월 재원생 ${threshold + 100}명 → (${threshold + 100} − ${threshold}) × ${won(perStudent)}원 = ${won(100 * perStudent)}원</p>`
        : "";
    const countRule =
      ct.incCountMethod === "SNAPSHOT15"
        ? `재원생 수는 <b>매월 15일 현재</b> 재원 중인 원생 수를 기준으로 산정한다.`
        : `재원생 수는 해당 월 실제 수업 회차에 비례한 <b>가중 인원</b>으로 산정한다.`;
    // 번호는 CIRC 로 이어 붙인다 — 매출 조항 유무로 뒤 번호가 저절로 밀리게
    const subs: Array<{ text: string; after?: string }> = [
      tiers
        ? {
            // 구간표 계약 — 초과 인원 × 기준금액이 아니라 그 인원이 드는 구간의 금액을 지급한다
            text: `"갑" 학원의 <b>전체 재원생 수</b>가 아래 구간표의 구간에 해당하는 경우 그 구간의 금액에서 퇴직금 귀속분을 제외한 나머지 금액을 인센티브로 지급하며, 가장 낮은 구간에 미치지 못하는 달에는 인센티브를 지급하지 아니한다. 산정 대상은 "을"이 담당한 원생에 한정하지 아니하고 <b>학원 전체 재원생</b>으로 한다.`,
            after: tierTable,
          }
        : {
            text: `"갑" 학원의 <b>전체 재원생 수</b>가 "갑"과 "을"의 협의에 따라 정한 기준 인원수를 초과한 경우 초과 재원생 수 1인당 기준금액을 곱한 금액에서 퇴직금 귀속분을 제외한 나머지 금액을 인센티브로 지급한다. 산정 대상은 "을"이 담당한 원생에 한정하지 아니하고 <b>학원 전체 재원생</b>으로 한다.`,
            after: kvTable + example,
          },
      { text: countRule },
      {
        text: `재원생 수 산정 시 해당 월 <b>주 2회</b> 수업을 수강하는 원생은 <b>1명</b>, <b>주 1회</b> 수업을 수강하는 원생은 <b>0.5명</b>으로 환산한다.`,
      },
      {
        text: `담임이 배정된 <b>정규반</b>의 원생만 산정에 포함하며, 특강 수강생은 산정에 포함하지 아니한다.`,
      },
      ...(revPctTxt
        ? [
            {
              text: `"을"이 담당한 원생의 해당 월 수강료 매출에 아래 배분율을 곱한 금액을 인센티브로 지급한다. 월 중간에 입학·전출·퇴원한 원생의 수강료는 실제 수업 회차에 비례하여 산정한다.`,
              after: `<table class="kv"><tr><th>매출 배분율</th><td colspan="3"><b>${esc(revPctTxt)}</b> <span class="muted">(담당 원생 수강료 매출 × ${esc(revPctTxt)})</span></td></tr></table>`,
            },
          ]
        : []),
      { text: changeClause },
    ];
    art3 = `<div class="clause"><h3>제 3조 (인센티브의 산정방법)</h3>
    ${subs.map((s, i) => `<p class="sub">${CIRC[i]} ${s.text}</p>${s.after ?? ""}`).join("\n    ")}</div>`;
  } else if (tiers || snapshotOwn) {
    // 강사(담당 원생)인데 **구간표**이거나 **매월 15일 현재 인원**으로 세는 계약 — 아래의 원문(초과 인원 ×
    // 기준금액 · 회차 비례)과 산정 방법이 달라 조항을 따로 짠다. 번호는 CIRC 로 이어 붙인다.
    const subs: Array<{ text: string; after?: string }> = [
      tiers
        ? {
            text: `"을"이 담당한 원생 수가 아래 구간표의 구간에 해당하는 경우 그 구간의 금액에서 퇴직금 귀속분을 제외한 나머지 금액을 인센티브로 지급하며, 가장 낮은 구간에 미치지 못하는 달에는 인센티브를 지급하지 아니한다.`,
            after: tierTable,
          }
        : {
            text: `"을"이 담당한 원생 중 "갑"과 "을"의 협의에 따라 정한 기준 인원수를 초과한 경우 초과 원생수 1인당 기준금액을 곱한 금액에서 퇴직금 귀속분을 제외한 나머지 금액을 인센티브로 지급한다.`,
            after: kvTable,
          },
      ...(snapshotOwn
        ? [{ text: `원생 수는 <b>매월 15일 현재</b> "을"이 담당하는 재원생 수를 기준으로 산정한다.` }]
        : []),
      ...(revPctTxt
        ? [
            {
              text: `"을"이 담당한 원생의 해당 월 수강료 매출에 아래 배분율을 곱한 금액을 인센티브로 지급한다. 월 중간에 입학·전출·퇴원한 원생의 수강료는 실제 수업 회차에 비례하여 산정한다.`,
              after: `<table class="kv"><tr><th>매출 배분율</th><td colspan="3"><b>${esc(revPctTxt)}</b> <span class="muted">(담당 원생 수강료 매출 × ${esc(revPctTxt)})</span></td></tr></table>`,
            },
          ]
        : []),
      { text: changeClause },
    ];
    art3 = `<div class="clause"><h3>제 3조 (인센티브의 산정방법)</h3>
    ${subs.map((s, i) => `<p class="sub">${CIRC[i]} ${s.text}</p>${s.after ?? ""}`).join("\n    ")}</div>`;
  } else {
    art3 = `<div class="clause"><h3>제 3조 (인센티브의 산정방법)</h3>
    <p class="sub">① "을"이 담당한 원생 중 "갑"과 "을"의 협의에 따라 정한 기준 인원수를 초과한 경우 초과 원생수 1인당 기준금액을 곱한 금액에서 퇴직금 귀속분을 제외한 나머지 금액을 인센티브로 지급한다.</p>
    ${kvTable}
    ${
      revPctTxt
        ? `<p class="sub">② "을"이 담당한 원생의 해당 월 수강료 매출에 아래 배분율을 곱한 금액을 인센티브로 지급한다. 월 중간에 입학·전출·퇴원한 원생의 수강료는 실제 수업 회차에 비례하여 산정한다.</p>
    <table class="kv"><tr><th>매출 배분율</th><td colspan="3"><b>${esc(revPctTxt)}</b> <span class="muted">(담당 원생 수강료 매출 × ${esc(revPctTxt)})</span></td></tr></table>
    <p class="sub">③ 상기 인센티브 측정 단가는 "갑"과 "을"의 합의에 따라 변경될 수 있으며, 인센티브 변경 시 본 계약서를 갱신 작성하기로 한다.</p>`
        : `<p class="sub">② 상기 인센티브 측정 단가는 "갑"과 "을"의 합의에 따라 변경될 수 있으며, 인센티브 변경 시 본 계약서를 갱신 작성하기로 한다.</p>`
    }</div>`;
  }

  return `<div class="compact">${companyHead(c)}
  <div class="doc-title">인센티브 산정 계약서</div>
  <p><b>${esc(c.name)}</b> (이하 "갑"이라 한다) 과 근로자 <b>${esc(e.name)}</b> (이하 "을"이라 한다) 은 다음과 같은 조건으로 인센티브 계약을 체결하고, 상호 신의의 원칙 하에 성실하게 이행, 준수할 것을 합의한다.</p>
  <p style="text-align:center" class="muted">- 다&nbsp;&nbsp;음 -</p>

  ${art1}

  <div class="clause"><h3>제 2조 (인센티브 약정 기간)</h3>
    <p class="sub"><b>${ymdKo(ct.startDate)}</b> 부터 신규 계약 체결일 까지로 한다.</p></div>

  ${art3}

  <div class="clause"><h3>제 4조 (인센티브의 지급방법)</h3>
    <p class="sub">① "갑"은 "을"에게 제3조 제1항에 따라 산정된 인센티브를 매월 초일부터 말일까지 기산하여, 익월 ${payday}일에 "을" 명의의 통장으로 지급한다. 단, 해당 지급일이 휴일인 경우 지급일 전일에 지급하기로 한다.</p>
    <div class="avoid"><p class="sub">② "을"이 월 도중 퇴사하는 경우 해당 월 인센티브는 지급하지 아니한다.</p>
    ${inlineSign("동 의 자")}</div></div>

  <div class="clause"><h3>제 5조 (비밀유지)</h3>
    <p class="sub">"을"은 자신의 보수를 타인에게 알려주거나, 타인의 보수를 알려고 하는 행위를 하지 아니한다. "을"이 이를 위반할 경우 "갑"은 "을"에 대하여 징계 처분할 수 있다.</p></div>

  <div class="clause"><h3>제 6조 (퇴직유보금)</h3>
    <p class="sub">① "갑"은 "을"에게 지급한 인센티브 원천액의 <b>8.3%</b>를 퇴직유보금으로 별도 지급하며, 이는 "을"이 1년 이상 근무하고 퇴직하는 경우 지급 받게 될 본 인센티브 계약에 대한 퇴직금을 대체한다.</p>
    <p class="sub">② "을"이 1년 미만 근무함에 따라 퇴직금 및 퇴직연금 지급 대상에 해당하지 아니하는 경우에도 "을"에게 기 지급한 퇴직유보금을 회수하지 아니한다.</p>
    <div class="avoid"><p class="sub">③ 제6조 제1항에 따라 "갑"이 "을"의 근무 기간 중 분할 지급한 퇴직유보금은 본 인센티브 계약에 대한 퇴직금과 동일한 효력을 지닌다.</p>
    ${inlineSign("동 의 자")}</div></div>

  <div class="doc-foot">
    <p style="text-align:center">"갑"과 "을"은 상기와 같이 인센티브 지급계약을 체결하고, 2부를 작성하여 '사용자'와 '근로자' 각 1부씩 보관한다.</p>
    <div class="date-center">${ymdKo(signDate)}</div>
    <p class="small" style="text-align:right">본 계약서를 서면으로 교부받았기에 아래와 같이 서명합니다.</p>
    ${signDuo(c, e, "근로자")}
  </div></div>`;
}

/** 계약서 본문 페이지 목록 (인센티브 계약은 별지 「인센티브 산정 계약서」 포함) */
/**
 * 계약서 세트 — 계약서 + 그 계약의 성질상 함께 받아야 하는 확인서.
 *
 * **갱신계약에서도 그대로 붙는다.** 신규입사 때는 해당이 없다가 갱신하면서 인센티브·비율제나
 * 위탁계약으로 바뀌는 일이 있는데, 그때 확인서를 따로 챙기지 않으면 근거 없이 유보금을 떼거나
 * 위탁으로 처리하게 된다. 그래서 계약 조건을 보고 그 자리에서 함께 낸다.
 *
 * **서로 다른 서류라 묶음(DocGroup)으로 나눠 돌려준다** — 쪽번호·이니셜란·간인은 한 건의
 * 서류 안에서만 뜻이 있기 때문이다. 근로계약서와 별지는 한 건이지만, 확인서는 을이 혼자
 * 내는 별개 서류다.
 */
export function contractGroups(args: {
  employee: DocEmployee;
  contract: DocContract;
  company: DocCompany;
  /** 양자 서명 서류에 줄 조판 옵션 (간인·각 장 이니셜란·쪽번호) */
  bilateralOpts?: PdfOptions;
  /** 발급(출력) 시각 — 계약서 작성일자 산정용. 생략하면 KST 오늘 */
  printedAt?: Date;
}): DocGroup[] {
  const { employee, company, contract, bilateralOpts } = args;
  const scheme = paySchemeOfTemplate(contract.templateKey) ?? employee.payScheme;

  // ① 양자가 서명하는 서류 — **각각이 별개의 서명 문서**라 묶음을 따로 둔다.
  //    한 묶음으로 합치면 근로계약서의 마지막 장(양자 서명란이 있는 장)에도 이니셜란이 붙고
  //    쪽번호가 별지까지 이어져 `2 / 3` 처럼 매겨진다.
  const groups: DocGroup[] = [{ bodies: [contractHtml(args)], opts: bilateralOpts ?? {} }];
  if (scheme === "INCENTIVE")
    groups.push({
      bodies: [incentiveContractHtml(args)],
      // 별지는 **한 장짜리 서식**이라 1장에 맞춰 줄인다(근로계약서의 2장 맞춤과 다르다).
      // 교수부장(ACADEMY) 변형은 조항이 넷 늘어 그대로 두면 제6조 ③과 서명란만 2쪽으로
      // 밀려 거의 빈 장이 붙었다(실측). 강사용은 원래 1장이라 이 값이 아무것도 안 바꾼다.
      opts: { ...(bilateralOpts ?? {}), fitPages: 1 },
    });

  // ② 별도 사업장 용역위탁계약서 — 근로소득 상한을 둔 비율제 근로계약의 짝(상한을 넘는 비율급의 지급 근거).
  //    당사자가 다른 별개의 계약이라 묶음을 따로 두고(쪽번호·이니셜란이 그 안에서만 매겨진다),
  //    **이 회사 인감으로 간인을 찍지 않는다**(seamStamp 없음 — 남의 계약서에 우리 도장이 찍힌다).
  //    별도 사업장 정보가 비면 **발급을 막는다** — 근로계약서가 '별도 사업자와의 계약' 을 가리키는데
  //    그 계약서 없이 나가면 상한을 넘는 돈의 지급 근거가 빈다(명세서·이체 파일과 같은 규칙).
  const bizContract = needsBizPayerContract(contract, employee);
  if (bizContract) {
    if (!company.bizPayer) throw new Error(bizPayerMissingMessage(company.bizPayerMissing ?? []));
    groups.push({
      bodies: [bizPayerContractHtml({ ...args, payer: company.bizPayer })],
      // 한 장짜리 서식 — 별지 인센티브 계약서처럼 1장에 맞춰 줄인다(그대로 두면 서명란만 2쪽으로 밀렸다. 실측)
      opts: { ...(bilateralOpts ?? {}), seamStamp: null, fitPages: 1 },
    });
  }

  // ③ 확인서 — 을이 혼자 내는 서류라 갑의 서명이 없다. 이니셜란·쪽번호를 붙이지 않는다.
  const solo: string[] = [];
  // 비율제 근로계약(4대보험) — 근로자라 아래 두 확인서가 모두 맞지 않는다(유보금을 떼지 않고 퇴직급여를
  // 정식으로 쌓으며, 개인사업자가 아니다). 위탁 비율제는 지금까지와 같다.
  const ratioWorker = scheme === "RATIO" && contract.ratioEmployee === true;
  // 퇴직유보금 확인서 — 인센티브·위탁 비율제. 유보금을 떼는 근거가 이 확인서다.
  if (scheme === "INCENTIVE" || (scheme === "RATIO" && !ratioWorker))
    solo.push(confirmRetentionHtml({ employee, company }));
  // 개인사업자 지위 확인서 — 위탁계약(프리랜서). 완전비율제는 근로계약으로 맺지 않은 한 위탁이다.
  // 시급제 위탁(위탁용역업무계약 — 조교팀 등)은 「"강사" 서비스 분야」가 아니라 그 계약서 제2조의 위탁 업무를 적는다.
  const contractorTerms = { payScheme: scheme, isContractor: contract.isContractor, ratioEmployee: contract.ratioEmployee };
  if (isContractorContract(contractorTerms))
    solo.push(
      confirmSoleProprietorHtml({
        employee,
        company,
        field: serviceContractApplies(contractorTerms) ? serviceDutyOf(employee) : null,
      })
    );
  // 별도 사업장 몫 — 그 사업장에 대한 개인사업자 지위 확인서(인적용역 사업소득 3.3% 의 근거). 이 회사와는
  // 근로관계라 이 회사 앞으로는 내지 않는다.
  if (bizContract && company.bizPayer)
    solo.push(
      confirmSoleProprietorHtml({ employee, company: bizPayerDocCompany(company.bizPayer), standalone: true })
    );
  if (solo.length) groups.push({ bodies: solo });

  return groups;
}

/** 계약서 세트의 본문만 평평하게 (묶음 구분이 필요 없는 곳·테스트용) */
export function contractBodies(args: {
  employee: DocEmployee;
  contract: DocContract;
  company: DocCompany;
}): string[] {
  return contractGroups(args).flatMap((g) => g.bodies);
}

/* ------------------ 서약서·동의서: 위탁계약자를 가리키는 말 ------------------ */
/**
 * **위탁계약자의 서류에는 본인을 「근로자」, 계약을 「근로계약」으로 적지 않는다**(v1.67.2 결정 —
 * 「위탁계약서에는 근로자 대신 다른 말」). 위탁계약서를 쓴 사람을 회사가 내미는 서류가 근로자라 부르면
 * 회사가 스스로 근로자성을 적는 셈이 된다(위탁계약서 서명란의 '(사용자)' 를 '(위탁자)' 로 고친 것,
 * 임금공제 동의서의 '임금 ↔ 지급액' 과 같은 원칙).
 *
 *  · 본인을 가리키는 말은 강의위탁계약서 서명란과 같은 **「수탁자」**(`signDuo(c, e, "수탁자", "위탁자")`).
 *  · 계약을 가리키는 말은 **「위탁계약」·「위탁계약서」**.
 *
 * 판정은 `isContractorContract(e)` 하나 — 급여 엔진·임금공제 동의서와 같은 함수다. **근로계약자의 문서는
 * 한 글자도 달라지지 않는다**(직전 버전 출력과 대조 + 테스트).
 *
 * ⚠ **이름표만 바꾼다.** 서약서의 알맹이(재직·상사의 지시·취업규칙·징계·인사 고과 같은 말)는 그대로다 —
 * 그쪽은 낱말이 아니라 조항의 내용이라 무엇으로 바꿀지는 회사가 정해야 한다(CLAUDE.md 의 위탁계약 항목).
 */
function partyWords(e: DocEmployee): { contractor: boolean; person: string; contract: string } {
  const contractor = isContractorContract(e);
  return contractor
    ? { contractor, person: "수탁자", contract: "위탁계약" }
    : { contractor, person: "근로자", contract: "근로계약" };
}

/* ============================ 복무서약서 ============================ */
export function pledgeServiceHtml(args: { employee: DocEmployee; company: DocCompany; date?: Date }): string {
  const { employee: e, company: c } = args;
  const items = [
    "회사의 제반 규정을 준수하고 상사의 정당한 명령에 복종하며 담당 직무를 성실히 수행하겠습니다.",
    "교육자로서 사명감을 가지고 안전사고에 유의하며, 학생을 성실하게 지도하겠습니다.",
    "학생 지도 중 폭력이나 부적절한 언행 등을 하지 않겠습니다.",
    "학생 상담 시 원생들의 가치관에 영향을 미칠 수 있는 업무상 필요 외의 사담을 하지 않겠습니다.",
    "담당 학생을 상대로 개인 교습행위를 하지 아니하겠습니다.",
    "경쟁영업 행위 또는 회사의 허락 없는 부업 행위를 하지 않겠습니다.",
    "동료 강사나 원을 비방하는 행위를 하지 아니하겠습니다.",
    "동료 강사나 수강생에게 성추행·성폭력·성희롱·괴롭힘을 하지 아니하겠습니다.",
    "업무상 또는 업무 외로 습득한 회사의 기밀을 함부로 누설하여 회사에 손해를 끼치지 않겠습니다.",
    "회사의 금전·물품을 사사로이 이용하거나 회사 업무를 빙자하여 개인의 이익을 도모하는 등 일체의 부정행위를 하지 않겠습니다.",
    "학생·학부모 상담 시 정확한 내용만을 적절한 어휘로 전달하겠습니다.",
    "학원에서 개인별로 지정한 횟수 이상 담당 원생의 학부모와 유선상담을 수행하겠습니다.",
    "학원의 연간 이벤트를 준비하는 데 적극적으로 협조하겠습니다.",
    "수업시간 중 업무 외 목적으로 개인 핸드폰을 사용하지 않겠습니다.",
    "정해진 레슨플랜을 준수하고 효율적인 교수를 위한 그룹대화 및 직원회의에 적극 참여하겠습니다.",
    "위 사항을 고의나 중대한 과실로 위반하여 회사에 손해를 끼치는 등 사규에 위배되는 행위를 하였을 때는 민·형사상 어떠한 처벌이나 배상 책임도 이의 없이 감수하겠습니다.",
  ];
  const date = args.date ?? new Date();
  return `${companyHead(c)}
  <div class="doc-title">복 무 서 약 서</div>
  <p><b>${esc(e.name)}</b> (이하 "을") 은(는) 재직기간 중 아래 사항을 준수할 것을 서약합니다.</p>
  <p style="text-align:center" class="muted">- 아 래 -</p>
  <div class="clause">
    ${items.map((t, i) => `<p class="list-num">${i + 1}. ${esc(t)}</p>`).join("")}
  </div>
  <div class="doc-foot">
    <div class="date-center">${ymdKo(date)}</div>
    <div class="sign-area">
      <div class="sign-box"><div class="sign-grid">
        ${sigField("서약자", e.name, true)}${sigField("생년월일", e.birth)}
        <div class="full">${sigField("주소", e.address)}</div>
        ${sigField("연락처", e.phone)}
      </div></div>
      <div style="text-align:right;margin-top:12px;font-weight:700"><b>${esc(c.name)}</b> 대표 ${esc(c.ceo)} 귀하</div>
    </div>
  </div>`;
}

/**
 * **개인정보를 국외에서 처리(위탁·보관)하는 사업자.**
 *
 * 실제로 개인정보가 국외 서버로 나가는 곳만 적는다 — 안 보내는 곳을 적으면
 * 사실과 다른 고지가 되고, 보내는 곳을 빠뜨리면 고지 의무를 지키지 못한다.
 *
 * **두 갈래가 섞여 있다.** ① 이 앱이 직접 연동해 보내는 것(슬랙·구글 캘린더)과
 * ② 직원이 업무에 쓰면서 개인정보가 담기는 도구(구글 드라이브·노션)다. 고지 의무에는
 * 둘의 차이가 없다 — 회사가 위탁한 곳에 개인정보가 있으면 적어야 한다.
 * 그래서 **새 연동을 붙일 때뿐 아니라 회사가 새 업무 도구를 도입할 때도 여기를 고쳐야 한다**.
 *
 * ⚠ 생성형 AI(Claude·ChatGPT 등)는 여기 없다 — 이 앱은 어떤 AI API 도 호출하지 않는다.
 * 코드를 사람이 AI 의 도움으로 작성한 것과, 앱이 직원 정보를 AI 에 보내는 것은 다른 이야기다.
 * 다만 **담당자가 직원 정보를 직접 AI 서비스에 입력한다면** 그건 별도의 국외 이전이므로
 * 그때는 이 표에 추가하고 이용 방침을 따로 정해야 한다.
 */
export const OVERSEAS_PROCESSORS: Array<{
  name: string;
  country: string;
  purpose: string;
  items: string;
}> = [
  {
    name: "Slack Technologies, LLC",
    country: "미국",
    purpose: "연차·보강 신청 및 안내 메시지 발송",
    items: "성명, 소속, 연차·보강 신청 내역, 잔여 연차",
  },
  {
    name: "Google LLC",
    country: "미국",
    // 지메일(SMTP)로 급여명세서를 보내므로 **급여 내역이 함께 이전된다** — 캘린더·드라이브와
    // 성질이 다르지만 수탁자가 같아 한 줄로 적는다(고지는 '누구에게' 기준이다).
    purpose:
      "연차·보강 일정 공유(구글 캘린더), 업무 문서 저장·공유(구글 드라이브), 급여명세서 등 문서의 이메일 발송(지메일)",
    items: "성명, 이메일 주소, 휴가·보강 일자, 급여명세서에 기재된 급여·공제 내역, 업무 문서에 포함되는 개인정보",
  },
  {
    name: "Notion Labs, Inc.",
    country: "미국",
    purpose: "업무 문서·자료의 작성 및 공유",
    items: "업무 문서에 포함되는 개인정보",
  },
];

/**
 * **국내(서울) 리전에 보관하지만 운영사가 국외 법인**인 곳.
 *
 * 데이터가 국내에 있으므로 §28의8 의 '국외 이전' 자체는 아니다. 다만 운영사의 기술지원
 * 인력이 장애 대응 등 유지보수 목적으로 국외에서 접근할 수 있어, 같은 상자에서 함께 알린다
 * (§26 의 처리위탁 공개 의무도 이 항목으로 갈음한다).
 *
 * ⚠ **리전을 바꾸면 여기도 고쳐야 한다** — 앱 리전은 `vercel.json` 의 `regions`,
 * DB 리전은 Supabase 프로젝트 설정이다. 문서만 남고 실제가 달라지면 사실과 다른 고지가 된다.
 */
export const DOMESTIC_REGION_PROCESSORS: Array<{
  name: string;
  region: string;
  purpose: string;
  items: string;
}> = [
  {
    name: "Vercel Inc. (미국 법인)",
    region: "대한민국 서울(icn1)",
    purpose: "인사 시스템(웹) 운영·호스팅",
    items: "시스템 이용 과정에서 처리되는 인사정보 일체",
  },
  {
    name: "Supabase Inc. (미국 법인)",
    region: "대한민국 서울(AWS ap-northeast-2)",
    purpose: "인사정보 데이터베이스 보관",
    items: "인사기록·급여·계약 정보(주민등록번호·계좌번호는 암호화 보관)",
  },
];

/**
 * 국외 처리(위탁·보관) 안내.
 *
 * **동의가 아니라 '고지' 다.** 「개인정보 보호법」 제28조의8 제1항 제3호는 계약의 체결·이행을
 * 위해 개인정보의 **처리위탁·보관**이 필요한 경우, 같은 조 제2항의 사항을 알리면 별도 동의
 * 없이 국외 이전을 할 수 있게 한다. 동의를 근거로 삼으면 직원이 동의를 철회했을 때
 * 그 사람만 슬랙·캘린더에서 빼야 하는데, 그건 실무가 돌아가지 않는다.
 * 대신 **고지받았다는 확인**을 받아 알린 사실을 남긴다.
 */
function overseasNoticeBox(): string {
  const rows = OVERSEAS_PROCESSORS.map(
    (p) =>
      `<tr><td>${esc(p.name)}</td><td>${esc(p.country)}</td><td>${esc(p.purpose)}</td><td>${esc(p.items)}</td></tr>`
  ).join("");
  const domesticRows = DOMESTIC_REGION_PROCESSORS.map(
    (p) =>
      `<tr><td>${esc(p.name)}</td><td>${esc(p.region)}</td><td>${esc(p.purpose)}</td><td>${esc(p.items)}</td></tr>`
  ).join("");
  // `avoid` — 상자가 쪽 경계에 걸리면 테두리가 두 쪽으로 잘려 한 항목으로 안 읽힌다.
  // 통째로 다음 장으로 넘어가는 편이 낫다(동의서는 원래도 서명란까지 두 장이 된다).
  return `<div class="avoid" style="border:1px solid #999;padding:8px 10px;margin:8px 0;">
    <div style="font-weight:700;margin-bottom:4px">□ 개인정보 처리위탁 및 국외 이전에 관한 안내</div>
    <div class="small" style="margin-bottom:4px">회사는 인사·급여 업무를 전산으로 처리하기 위하여 아래 사업자에게 개인정보의 처리를 위탁합니다. 「개인정보 보호법」 제26조 및 제28조의8 제1항 제3호에 따라 아래와 같이 알려드립니다.</div>
    <div class="small" style="font-weight:700;margin:6px 0 2px">가. 개인정보가 국외로 이전되는 경우</div>
    <table class="kv" style="margin:0;font-size:11px">
      <thead><tr><th>이전받는 자</th><th>국가</th><th>이용 목적</th><th>이전 항목</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="small" style="margin-top:3px">· <b>이전 시기·방법</b>: 인사 시스템 이용 시 정보통신망을 통하여 수시로 이전</div>
    <div class="small" style="font-weight:700;margin:6px 0 2px">나. 개인정보를 국내에 보관하는 경우 (수탁자가 국외 법인)</div>
    <table class="kv" style="margin:0;font-size:11px">
      <thead><tr><th>수탁자</th><th>보관 위치</th><th>위탁 업무</th><th>위탁 항목</th></tr></thead>
      <tbody>${domesticRows}</tbody>
    </table>
    <div class="small" style="margin-top:3px">· 인사정보는 <b>대한민국 내 서버에 보관</b>되므로 국외로 이전되지 않습니다. 다만 수탁자의 기술지원 인력이 장애 대응 등 <b>유지보수 목적</b>으로 국외에서 접근할 수 있어 함께 알려드립니다.</div>
    <div class="small" style="margin-top:5px">· <b>보유·이용 기간</b>: 위탁계약 종료 시 또는 회사의 개인정보 보유기간 종료 시까지<br>
    · <b>거부 방법·효과</b>: 회사에 서면으로 요구하여 거부할 수 있으나, 이 경우 전산 인사·급여 처리가 제한되어 급여명세서 교부·연차 신청 등 일부 업무를 수기로 처리하게 됩니다.<br>
    · 이 항목은 <b>동의를 받는 것이 아니라 알려드리는 것</b>이며, 위 사항은 「개인정보 보호법」 제28조의8 제2항에 따른 고지사항입니다.</div>
    <div class="small" style="margin-top:4px">※ 위 사항을 고지받아 확인하였습니다. ( 확인 : ______ )</div>
  </div>`;
}

/* ======================= 개인정보 수집·이용·제공 동의서 ======================= */
export function consentPrivacyHtml(args: { employee: DocEmployee; company: DocCompany; date?: Date }): string {
  const { employee: e, company: c } = args;
  const date = args.date ?? new Date();
  const box = (title: string) => `<div style="border:1px solid #999;padding:8px 10px;margin:8px 0;">
    <div style="font-weight:700;margin-bottom:4px">□ ${title}</div>
    <table class="kv" style="margin:0">
      <tr><th>수집·이용 목적</th><td>회사 업무상 필요(인사관리, 관계관청 제출 등)에 사용</td></tr>
      <tr><th>정보 항목</th><td>주민등록번호, 주소, 핸드폰번호, 전자우편, 학력, 경력, 가족사항, 병역사항</td></tr>
      <tr><th>보유·이용 기간</th><td>수집 동의일부터 수집·이용 목적을 달성한 날까지</td></tr>
      <tr><th>수집·이용하는 자</th><td>회사 대표자</td></tr>
    </table>
    <div class="small" style="margin-top:4px">※ 위 사항에 대하여 설명을 받고 이해하였으며, 회사가 위 개인정보를 처리하는 것에 동의합니다. ( 동의 : ______ )</div>
  </div>`;
  return `${companyHead(c)}
  <div class="doc-title">개인정보 수집·이용·제공 동의서</div>
  <p><b>${esc(c.name)}</b> (이하 "갑") 와 <b>${esc(e.name)}</b> (이하 "을") 은(는) 개인정보 수집 및 이용에 관하여 다음 사항에 동의합니다.</p>
  <p class="list-num">1. 본인은 회사가 「개인정보보호법」 제15조·제17조·제18조 규정 등에 따라 본인에 관한 정보자료를 인사관리에 활용하고 업무상 필요에 따라 관계기관에 제공하는 데 동의하며, 본 동의서가 근무기간뿐 아니라 퇴직 후 일정기간 적용·보관될 수 있음을 확인합니다.</p>
  <p class="list-num">2. 서명날인한 동의서의 복사본은 원본과 동일하게 유효함을 확인합니다.</p>
  <p class="list-num">3. 동의를 거부할 권리가 있으며, 동의 거부에 따른 불이익(채용 거부, 인사고과, 복리후생 제외 등)이 있을 수 있음을 확인합니다.</p>
  ${box("개인정보 수집에 관한 동의")}
  ${box("개인정보 이용 및 제공에 관한 동의")}
  <div style="border:1px solid #999;padding:8px 10px;margin:8px 0;">
    <div style="font-weight:700;margin-bottom:4px">□ 고유식별정보의 처리에 관한 동의</div>
    <div class="small">회사가 본인의 고유식별정보(주민등록번호, 운전면허번호, 외국인등록번호, 여권번호)를 「개인정보보호법」 제24조에 따라 수집·이용·제공 등 처리하는 데 동의합니다. ( 동의 : ______ )</div>
  </div>
  ${overseasNoticeBox()}
  <div class="doc-foot">
    <div class="date-center">${ymdKo(date)}</div>
    <div class="sign-area">
      <div class="sign-box"><div class="sign-grid">
        ${sigField("동의자", e.name, true)}${sigField("주민등록번호", maskRRN(e.rrn) || null)}
        <div class="full">${sigField("주소", e.address)}</div>
        ${sigField("연락처", e.phone)}
      </div></div>
    </div>
  </div>`;
}

/* ============================ 임금공제 동의서 ============================ */
/**
 * 그 사람의 급여에서 **4대보험을 떼는가**.
 *
 * 급여 엔진과 같은 판정이어야 한다 — 엔진은 위탁계약자면 세무구분이 EMPLOYEE 로 남아 있어도
 * 보험료를 떼지 않고 3.3% 로 처리한다(lib/payroll.ts). 문서만 4대보험을 적으면
 * **떼지도 않는 것을 동의받는 셈**이고, 위탁계약자에게는 4대보험 가입 사실을 시인하는 것처럼
 * 읽혀 근로자성 다툼의 빌미가 된다.
 */
export function deductsInsurance(e: DocEmployee): boolean {
  return e.incomeType === "EMPLOYEE" && !isContractorContract(e);
}

export function consentDeductionHtml(args: { employee: DocEmployee; company: DocCompany; date?: Date }): string {
  const { employee: e, company: c } = args;
  const date = args.date ?? new Date();
  // 3.3% 원천징수 대상에게는 4대보험 문구를 적지 않는다 — 떼지도 않는 것을 동의받는 셈이고,
  // 위탁계약자에게는 4대보험 가입 사실을 시인하는 것처럼 읽혀 근로자성 다툼의 빌미가 된다.
  const insured = deductsInsurance(e);
  const items = insured
    ? `4대보험(국민연금·건강보험·고용보험·장기요양) 근로자 부담분, 근로소득세 및 지방소득세`
    : `사업소득세 및 지방소득세 (원천징수 3.3%)`;
  const reason = insured
    ? `법령에 따른 원천징수 및 사회보험료 납부`
    : `「소득세법」 제127조에 따른 사업소득 원천징수`;
  /**
   * **연차 초과사용 정산** — 퇴직 시점까지 발생한 연차보다 많이 쓰고 나가는 경우의 공제 근거.
   *
   * 근로기준법 §43(전액불 원칙) 때문에 임금 공제는 법령·단체협약 또는 **근로자의 자유로운
   * 의사에 의한 명시적 동의**가 있어야 한다. 이 조항이 그 동의다 — 동의 없이 공제하면
   * 초과 지급분을 돌려받을 권리가 있어도 '임금에서 마음대로 깠다' 는 다툼이 된다.
   * 그래서 **계약서가 아니라 이 동의서에 둔다** — 공제 항목을 열거하고 서명받는 문서가
   * 바로 여기다. **위탁계약(프리랜서)에는 적지 않는다** — 연차(§60) 자체가 없다.
   */
  const contractor = isContractorContract(e);
  // 위탁·3.3% 는 받는 돈이 임금이 아니라 지급액이다(위 deductsInsurance 와 같은 판정)
  const payWord = insured ? "임금" : "지급액";
  const leaveRow = contractor
    ? ""
    : `
    <tr><th>연차 정산</th><td>퇴직 시 퇴직일까지 발생한 연차유급휴가보다 초과하여 사용한 연차가 있는 경우,
      그 초과 사용일수에 해당하는 금액(초과일수 × 1일 통상임금)을 마지막 ${payWord} 지급 시
      공제·정산함에 동의</td></tr>`;
  /**
   * **실비 공제** — 회사가 대신 지출한 비용(월 정기주차 비용 등)을 떼는 근거. 명세서의
   * 「주차비 공제」·「실비 정산」 줄이 여기에 기댄다(lib/documents-pay.ts).
   *
   * - **주차비는 예시일 뿐 한정하지 않는다** — '주차비 등' 의 '등' 은 비슷한 것만 가리킨다고
   *   좁게 읽힐 수 있어 "주차비에 한정하지 않는다" 를 따로 적는다.
   * - 대신 **아무 비용이나 떼는 조항으로 읽히지 않게** 범위를 둘로 묶는다 — ① "을" 의 요청·동의로
   *   "을" 을 위해 대신 낸 비용이어야 하고 ② 업무 수행에 드는 비용은 빠진다. 사전 포괄 동의는
   *   '자유로운 의사' 가 의심받기 쉬워(§43, 대법원 2001다25184) 대상이 좁고 분명할수록 버틴다.
   * - 금액은 **전액 또는 미리 협의한 일부**(지금 주차비는 50% — `parkingDeductionOf`). 그래서
   *   비율을 문서에 박지 않는다 — 바뀔 때마다 동의서를 다시 받게 된다.
   * - 위탁계약에도 넣는다 — 주차비 공제는 계약 형태와 무관하게 잡힌다(payroll-service).
   */
  const expenseRow = `
    <tr><th>실비 공제</th><td>주차비 등 "을"의 요청이나 동의에 따라 회사가 "을"을 위하여 대신 지출한 비용(실비, 주차비에
      한정하지 않음)에 대하여, 회사가 지출한 금액 전부 또는 "을"과 미리 협의하여 정한 일부를 매월 ${payWord}에서
      공제함에 동의
      <div class="small">· 업무 수행에 필요한 비용은 공제하지 않으며, 공제 항목과 금액은 매월 명세서에 적습니다.</div></td></tr>`;
  // '본 동의서에 명시되지 아니한' — 연차 정산처럼 동의에 근거한 공제가 항목에 늘었으므로,
  // '법령에 근거하지 않은 임의공제 불가' 로 적으면 방금 동의받은 항목과 모순되게 읽힌다.
  const foot = insured
    ? `※ 본 동의는 근로기준법 제43조(임금 전액지급의 원칙)의 예외로서 본인의 자유로운 의사에 따른 것이며, 본 동의서에 명시되지 아니한 임의공제에는 적용되지 아니합니다.`
    : `※ 위 공제는 법령에 따른 원천징수 및 본인이 동의한 정산·실비 공제이며, 본 동의서에 명시되지 아니한 임의공제에는 적용되지 아니합니다.`;
  return `${companyHead(c)}
  <div class="doc-title">임 금 공 제 동 의 서</div>
  <p><b>${esc(e.name)}</b> (이하 "을") 은(는) 아래 항목에 대하여 매월 ${payWord}에서 공제하는 것에 동의합니다.</p>
  <table class="kv">
    <tr><th>공제 항목</th><td>${items}</td></tr>
    <tr><th>공제 사유</th><td>${reason}</td></tr>
    <tr><th>정산</th><td>과·오납 발생 시 익월 ${payWord}에서 정산함에 동의</td></tr>${leaveRow}${expenseRow}
  </table>
  <p class="small">${foot}</p>
  <div class="doc-foot">
    <div class="date-center">${ymdKo(date)}</div>
    <div class="sign-area">
      <div class="sign-box"><div class="sign-grid">
        ${sigField("동의자", e.name, true)}${sigField("생년월일", e.birth)}
      </div></div>
      <div style="text-align:right;margin-top:12px;font-weight:700"><b>${esc(c.name)}</b> 대표 ${esc(c.ceo)} 귀하</div>
    </div>
  </div>`;
}

/* ========================== 복무서약서-II (강의 운영) ========================== */
/**
 * 강의 시간표·반 배정·교재 선정 등 **강의 운영에 관한 회사 권한**을 확인하는 서약.
 * 강의를 맡지 않는 부서에는 뜻이 없으므로 부서 정책(`docPledgeServiceII`)으로 가른다.
 */
export function pledgeServiceIIHtml(args: {
  employee: DocEmployee;
  company: DocCompany;
  date?: Date;
}): string {
  const { employee: e, company: c } = args;
  const date = args.date ?? new Date();
  const sub = (items: string[]) =>
    items.map((t, i) => `<p class="sub-item">${"가나다라마바사아자차".charAt(i)}. ${esc(t)}</p>`).join("");
  // 1항이 가리키는 계약 — 근로계약자는 받아 오던 문구 그대로, 위탁계약자는 그 사람이 실제로 쓴 계약서(위탁계약서)
  const scope = partyWords(e).contractor
    ? "위탁계약서에 정해진 위탁계약 범위"
    : "근로계약서 정해진 근로계약범위";

  // 조항이 많아 한 장을 넘기기 쉬우므로 compact 로 조판한다 (계약서와 같은 방식)
  return `<div class="compact">${companyHead(c)}
  <div class="doc-title">복무서약서 - II</div>
  <p><b>${esc(c.name)}</b> (이하 "회사") 와 <b>${esc(e.name)}</b> (이하 "본인") 은(는) 재직기간 중 아래 사항을 준수할 것을 서약합니다.</p>
  <p style="text-align:center" class="muted">- 아 래 -</p>

  <div class="clause">
    <p class="list-num">1. 본인은 ${scope} 내에서 진행되는 강의와 관련한 아래의 모든 사항들은 <b>회사의 고유 권한</b>임에 동의하며, 정당한 사유 없이 회사가 정한 내용에 대해 불복하지 아니한다.</p>
    ${sub([
      "강의 시간표 (강의 시간, 강의 대상 학교, 강의 대상 학년, 강의 대상 레벨 등 반구성과 관련된 일체)",
      "기존 수강생의 반 배정 및 반 이동",
      "신규 등록 수강생의 반 배정",
      "회사 내 신규반의 개설 혹은 기존반의 폐지에 따른 본인 담당 수강생의 전출 및 전입",
      "강의 시간표의 변동 (정기적 혹은 비정기적 변동 모두 포함)",
    ])}

    <p class="list-num">2. 본인은 아래의 사항들은 회사의 고유 권한에 동의하며 정당한 사유 없이 회사가 정한 내용에 대해 불복하지 아니한다. 단, 회사의 요청 또는 필요에 의해 그 내용의 일부 또는 전부를 본인에게 위임할 수 있음을 동의한다.</p>
    ${sub(["강의 교재의 선정", "강의의 커리큘럼 구성", "강의 내 각 영역별 시간 배분 및 휴식시간 부여"])}

    <p class="list-num">3. 본인은 회사의 발전과 담당 학생의 성적 향상을 위해 회사 또는 상사가 지시하는 정당한 업무지시를 반드시 따를 것이며, 그 지시의 이행이 본인의 이득에 부합되지 않는다는 이유만으로 불복하지 아니한다.</p>
    <p class="list-num">4. 본인은 회사가 지정한 직원으로서의 역할과 업무를 성실히 수행하여야 한다. 다만 업무상 필요성이 인정되는 경우 회사는 본인의 직무내용을 변경할 수 있으며 본인은 정당한 이유 없이 이를 거부하지 아니한다.</p>
    <p class="list-num">5. 본인은 회사의 절차서 및 운영 지침 등에 의거하여 정해진 업무를 성실히 수행하여야 하며 회사의 업무지시 및 취업규칙에 정한 사항을 성실히 이행한다.</p>

    <p class="list-num">6. 본인은 회사 내 원생수가 부족하거나 기타 다른 사유로 인해 상호 합의된 정규 수업 시수를 채우지 못하고, 공강이 발생될 수 있음을 인지하고 있으며 이 경우 아래와 같은 조치가 이뤄질 수 있고, 그 어떠한 조치에 대해서도 동의하고 따른다.</p>
    ${sub([
      "수업 및 교재 연구",
      "담임으로써 담당하는 학생에 대한 개별 상담, 보강 및 관리",
      "정규 수업 외 재원생 홀딩 및 신규생 유치를 위한 목적의 특강 (이 경우 해당 특강을 수강하는 학생은 담당학생 수에 카운팅되지 아니한다)",
    ])}

    <p class="list-num">7. 본인은 회사의 교직원으로서 품위유지와 함께 언행에 신중하며 아래의 사항을 지키도록 한다.</p>
    ${sub([
      "회사의 운영방침 및 학사행정에 적극 협조한다.",
      "수업시간을 반드시 준수하고, 수업준비를 철저히 한다.",
      "수업 중 특별한 사유 없이 강의실을 이탈하지 아니한다.",
      "신체적으로 특별히 불편한 증세가 없는 한 수업은 서서하는 것을 원칙으로 한다.",
      "회사에서 실시하는 회의는 특별한 사유가 없는 한 반드시 참여한다.",
      "교재연구와 수업 외에 회사의 교육과 운영의 발전에 관한 업무가 있을 시 최선을 다해 참여한다.",
      "업의 특성에 맞도록 개개인의 개성을 고려하되 선생님으로서의 품위와 예의를 갖춘 근무복장을 착용한다.",
      "강사 또는 직원간의 모함 및 비방으로 분쟁을 일으키지 아니한다.",
      "강사 또는 직원과 연합하여 회사, 상사 또는 타 동료 강사 및 직원을 모함하거나 비방하는 행위를 하지 아니한다.",
    ])}

    <p class="list-num">8. 본인이 본 서약서에 정한 행위를 고의 또는 과실로 이행하지 아니할 경우 징계 대상이 될 수 있으며 인사 고과 및 급여 책정 등에서 불이익을 당할 수 있다.</p>
  </div>

  ${pledgeSignFoot(e, c, date, "서약자")}</div>`;
}

/* ============================== 보안 서약서 ============================== */
/**
 * 영업비밀 보호 서약. **전 직원**이 쓰되, 제3조의 **경업금지(반경 2km 취업·운영 금지)** 만
 * 부서 정책(`docNonCompete`)으로 가른다 — 직업선택의 자유를 제한하는 조항이라
 * 고객·원생 관계를 실제로 쥐는 자리에만 붙이는 것이 법적으로도 안전하다.
 */
export function pledgeSecurityHtml(args: {
  employee: DocEmployee;
  company: DocCompany;
  /** 경업금지(반경 2km) 조항을 넣을지 — 부서 정책 */
  nonCompete: boolean;
  date?: Date;
}): string {
  const { employee: e, company: c } = args;
  const date = args.date ?? new Date();
  const sub = (items: string[]) =>
    items.map((t, i) => `<p class="sub-item">${"가나다라마바사아자차".charAt(i)}. ${esc(t)}</p>`).join("");

  const afterTerm = [
    "제2조 각 호에 해당하는 행위",
    "회사 소속 원생 또는 원생이었던 자 및 이들의 학부모에게 영업활동을 하여 원생을 유인 또는 유혹하여 본인 또는 제3자의 이익을 취득하는 행위",
    "회사 소속 강사 또는 강사이었던 자들에게 영업활동을 하여 원생을 유인 또는 유혹하여 본인 또는 제3자의 이익을 취득하는 행위",
  ];
  // 범위는 근로계약서 제8조(경업금지 및 경업금지 보상금)와 같은 상수 — 두 문서의 범위가 갈리면 다툼이 된다
  if (args.nonCompete)
    afterTerm.push(`회사 반경 ${NON_COMPETE_RADIUS_KM}km 내에서 동일직종에 취업 또는 경영하는 행위`);

  // 9개 조항 + 하위 항목이라 기본 조판으로는 한 장을 넘겨 서명란만 2장으로 밀린다
  return `<div class="compact">${companyHead(c)}
  <div class="doc-title">보 안 서 약 서</div>
  <p><b>${esc(c.name)}</b> (이하 "회사") 와 <b>${esc(e.name)}</b> (이하 "본인") 은(는) 회사의 발전과 본인의 성장을 위해 최선을 다해 근무하며, 회사의 경영상 비밀을 보호하기 위하여 다음과 같은 사항을 준수할 것을 서약합니다.</p>

  <div class="clause">
    <p class="list-num">1. 본인은 업무를 수행함에 있어서 지득한 고객 혹은 제3자에 관한 정보, 고객관리 방법, 시스템 개발 방법, 판매방법 그 밖에 영업활동에 유용한 기술상 또는 경영상 정보(이하 "영업비밀") 등 산업재산권 제반규정 전반 및 이와 관계된 사항을 취급·보안 등을 행하는 영업비밀담당자(영업비밀 준수 의무자)임을 확인한다.</p>

    <p class="list-num">2. 본인은 회사 재직기간 중 다음 각 호의 행위를 하지 아니한다.</p>
    ${sub([
      "본인의 소관 업무 이외의 회사의 영업비밀을 기망 등의 부정한 수단으로 취득하는 행위",
      "영업비밀을 본인 또는 제3자의 이익을 위하여 사용하는 행위",
      "영업비밀을 제3자에게 공개하는 행위 (본인 또는 제3자 이익 취득 불문)",
      "자격 없는 자에게 영업비밀을 관리하게 하는 행위",
      "자격 없는 자가 영업비밀을 취득하려고 하거나 공개하는 행위를 과실로 막지 못한 행위",
      "영업비밀을 제3자의 이익을 위하여 사용하는 행위",
    ])}

    <p class="list-num">3. 본인은 <b>${partyWords(e).contract} 종료 후 ${NON_COMPETE_MONTHS}개월</b> 동안 다음 각 호의 행위를 하지 아니한다.</p>
    ${sub(afterTerm)}

    <p class="list-num">4. 본인은 업무 수행에 따라 사용하던 서적, 메모, 각서, 매뉴얼, 노트북, 외장하드, USB, 도안, 산출내역, 각종 기록 및 문서 등에 기재된 정보(사본을 포함한다)는 회사의 독점적인 재산임에 동의하고 회사가 이를 요구할 경우에는 언제든지 이를 제출하여야 한다. 이 경우 정보가 기재된 노트북, 서류 등이 개인 소유인 경우에도 회사의 요청이 있는 경우 이를 제출한다.</p>
    <p class="list-num">5. 회사내 E-mail 사용과 관련하여 회사에 손해를 끼칠 수 있는 기술 및 경영정보의 유출을 방지하기 위하여 회사의 메일 통제 및 검열에 동의한다.</p>
    <p class="list-num">6. 업무상 사용하던 노트북, 외장하드, USB 등의 전자기록 장치의 기록을 임의로 삭제, 변경, 수정 등의 행위를 하여서는 아니 된다.</p>
    <p class="list-num">7. 본인이 본 서약서에 정한 행위를 고의 또는 과실로 이행하지 아니할 경우 「민법」, 「상법」, 「부정경쟁방지 및 영업비밀보호 등에 관한 법률」 등 관계 법령에 의한 손해배상 책임을 부담한다.</p>
    <p class="list-num">8. 상기 행위가 「형법」, 「부정경쟁방지 및 영업비밀보호 등에 관한 법률」 등 관계 법령에 의한 범죄의 구성요건에 해당할 경우 위법성 조각 사유를 주장하지 아니한다.</p>
    <p class="list-num">9. 상기 행위에 대하여 회사가 본인을 상대로 민/형사상 소송을 제기할 경우 해당 소의 반소 또는 수사기관에 진정 및 고소 등 회사의 조치에 이의를 제기하지 아니한다.</p>
  </div>

  ${pledgeSignFoot(e, c, date, "서약자")}</div>`;
}

/* ========================== 프로필 홍보 동의서 ========================== */
export function consentPromotionHtml(args: {
  employee: DocEmployee;
  company: DocCompany;
  date?: Date;
}): string {
  const { employee: e, company: c } = args;
  const date = args.date ?? new Date();
  return `${companyHead(c)}
  <div class="doc-title">확 인 서</div>
  <p style="text-align:center" class="muted">(프로필 홍보 활용 동의)</p>
  <p><b>${esc(c.name)}</b> (이하 "갑") 과 ${partyWords(e).person} <b>${esc(e.name)}</b> 은(는) 아래와 같이 확인, 확약합니다.</p>
  <p style="text-align:center" class="muted">- 아 래 -</p>

  <div class="clause">
    <p class="list-num">1. 본인 <b>${esc(e.name)}</b> 은(는) 아래의 개인정보가 학원 홍보용 자료로 사용되는 것에 동의합니다.</p>
    <p class="sub-item">· 출신학교 및 전공</p>
    <p class="sub-item">· 강사 경력</p>
    <p class="sub-item">· 프로필 사진</p>
    <p class="list-num">2. 위의 정보가 포함된 학원 홍보용 자료는 온라인(블로그, 인스타그램, 맘까페 등), 오프라인(학원 내부 및 옥외 게시물, 가이던스 자료, 브로셔 자료 등) 등에 활용됨에 동의합니다.</p>
    <p class="list-num">3. 홍보자료의 특성 상 <b>퇴사 후에라도 일정기간(최대 1년)</b> 지속적으로 위의 정보가 게시될 수 있음을 인지하고 있으며 이에 대해 동의합니다.</p>
  </div>

  ${pledgeSignFoot(e, c, date, "동의자", { rrn: true })}`;
}

/* ============================== 건강 서약서 ============================== */
export function pledgeHealthHtml(args: {
  employee: DocEmployee;
  company: DocCompany;
  date?: Date;
}): string {
  const { employee: e, company: c } = args;
  const date = args.date ?? new Date();
  return `${companyHead(c)}
  <div class="doc-title">서 약 서</div>
  <p style="text-align:center" class="muted">(건강상태 고지)</p>
  <p>상기 본인은 채용과 관련하여 아래와 같은 사항을 서약합니다.</p>
  <p style="text-align:center" class="muted">- 아 래 -</p>

  <div class="clause">
    <p class="list-num">1. 채용 절차 당시 기저질환 관련 병력, 복용약 등 본인의 건강상태에 대하여 사실대로 고지하였으며, 채용 이후 해당 내용을 거짓으로 고지하여 발생하는 불이익에 대한 책임은 본인에게 있음을 확인합니다.</p>
    <p class="list-num">2. 채용 이후 본인은 향후 지속적으로 건강관리 할 것을 약속하며, 본인의 관리 잘못 등으로 업무외 상병이 발생 또는 악화되더라도 이에 대한 책임은 본인에게 있음을 인정합니다.</p>
    <p class="list-num">3. 채용 이후 의사의 소견이나 본인 생각에 건강상 문제가 있을 경우 사전에 반드시 회사에 그 사실을 알려 문제가 발생하지 않도록 협의를 진행하도록 하겠습니다.</p>
    <p class="list-num">4. 상기 서약 내용에 대하여 성실히 이행할 것을 확인합니다.</p>
  </div>

  ${pledgeSignFoot(e, c, date, "서약자", { rrn: true })}`;
}

/* ===================== 직장 내 괴롭힘 근절 서약서 ===================== */
/**
 * 근로기준법 §76조의2·3 은 괴롭힘 금지와 신고 시 조사·조치 의무를 정할 뿐
 * **서약서 징구를 요구하지는 않는다.** 그래도 넣는 이유는 ① 지금까지 실제로 받아 온 서류이고
 * ② 분쟁이 생겼을 때 사용자가 예방 노력을 했다는 정황이 되기 때문이다.
 * 복무서약서 8항(성희롱·괴롭힘 금지)과 겹치므로, 여기서는 **예방·신고자 보호** 쪽에 무게를 둔다.
 */
export function pledgeHarassmentHtml(args: {
  employee: DocEmployee;
  company: DocCompany;
  date?: Date;
}): string {
  const { employee: e, company: c } = args;
  const date = args.date ?? new Date();
  // '동료 근로자' 는 서약하는 본인도 근로자라는 말이 된다 — 위탁계약자에게는 복무서약서가 쓰는 말(동료 강사·직원)로 적는다
  const peers = partyWords(e).contractor ? "동료 강사·직원" : "동료 근로자";
  return `${companyHead(c)}
  <div class="doc-title">서 약 서</div>
  <p style="text-align:center" class="muted">(직장 내 괴롭힘 근절)</p>

  <table class="kv">
    <tr><th>성명</th><td>${esc(e.name)}</td><th>업무부서</th><td>${esc(e.department ?? "")}</td></tr>
    <tr><th>입사일</th><td>${ymd(e.hireDate)}</td><th>생년월일</th><td>${esc(e.birth ?? "")}</td></tr>
    <tr><th>주소</th><td colspan="3">${esc(e.address ?? "")}</td></tr>
  </table>

  <p style="margin-top:10px">상기 본인은 직장 내 괴롭힘을 근절하고 상호 존중하는 직장 분위기 조성을 위해 모범이 될 것을 다짐하며 각 호와 같이 서약한다.</p>
  <div class="clause">
    <p class="list-num">1. 우리는 '상호 존중하고 배려'하는 마음으로 건강한 직장문화 조성을 위해 노력한다.</p>
    <p class="list-num">2. 우리는 직무수행 시 인격적인 불이익이나 처우를 하지 아니하며, '${peers} 등 이해 관계자'의 인권을 존중한다.</p>
    <p class="list-num">3. 우리는 공정한 직무수행을 저해하는 부당한 업무 및 사적 지시를 하지 않으며, 자신에게 부여된 지위와 권한을 남용하지 않는다.</p>
    <p class="list-num">4. 우리는 직장 내 괴롭힘 행위를 예방하는 활동에 적극 참여하고, 신고자와 피해자 보호에 앞장선다.</p>
  </div>
  <p class="small">※ 근로기준법 제76조의2(직장 내 괴롭힘의 금지) 및 제76조의3(발생 시 조치)에 따라, 회사는 신고를 접수하면 지체 없이 조사하고 피해자 보호조치를 취합니다. 신고를 이유로 한 불이익 처우는 금지됩니다.</p>

  ${pledgeSignFoot(e, c, date, "서약자")}`;
}

/* ==================== 사업소득세(3.3%) 신청 확인서 ==================== */
/**
 * 4대보험 취득신고 대신 사업소득 원천징수를 **본인이 요청**했음을 남기는 서류.
 * **3.3%(사업소득)로 진행하는 근로계약자**에게만 나간다 — 누가 받는지는 `bizIncomeConfirmApplies`
 * (lib/insured-wage.ts)가 정하고 부르는 쪽(신규입사 패키지 · 단독 발급)이 그것으로 거른다.
 * **위탁계약 강사는 받지 않는다**(v1.67.1 결정) — 위탁계약자는 4대보험 대상이 아니라는 것이 계약의 입장인데,
 * 「4대보험 취득 신고를 하지 않고 3.3% 를 요청했다」는 확인을 받으면 그 사람이 근로자였다고 회사가 스스로 적는
 * 셈이 된다. 그래서 이 서류의 말은 모두 근로계약의 말이다(근로자 · 근로계약관계 · 급여).
 *
 * 갈래가 둘이다(2026-11).
 *  · **입사 시**(`INITIAL`, 기본) — 신규입사 패키지에 붙는다.
 *  · **계약 중 재확인**(`RECONFIRM`) — 이미 3.3% 로 진행 중인 직원에게 다시 받는다(시급제 조교만이 아니라 3.3% 를
 *    적용 중인 일반 직원도). 계약 중간에 받는 것이라 처음의 요청과 지금까지의 원천징수 사실을 적고,
 *    **지금도 본인의 의사로 같은 방식을 요청한다**는 것을 거듭 적는다.
 *
 * ## 조항을 이렇게 나눈 이유 — 효력이 갈리는 것을 한 문장에 묶지 않는다
 *
 * 4대보험은 요건이 되면 당사자의 합의와 무관하게 적용된다(강행규정). 그래서 이 서류의 조항은 힘이 서로 다르다.
 *  · **요청 사실·자발성·설명을 들었다는 확인** — 약정이 아니라 사실의 기록이라 효력 다툼과 무관하게 **증거**로 남는다.
 *    이 서류의 실제 값은 여기에 있다. '원하면 전환을 요청할 수 있다' 를 함께 적는 것은 자발성의 뒷받침이다
 *    (되돌릴 길이 없는 요청은 자발적이라고 읽히지 않는다). **전환은 요청한 시점 이후의 기간만**이라고 풀어 적는다
 *    (v1.67.4 — 그 전의 「장래에 향하여 … 요청할 수 있음」은 '나중에 소급해서도 된다' 로 읽힐 수 있었다).
 *  · **근로자 부담분은 본인이 낸다** — 법이 원래 본인 몫으로 정한 것이라 남는다. 회사가 먼저 낸 뒤 돌려받는
 *    근거가 된다(이 약정이 없으면 '알면서 대신 낸 것' 이라며 반환이 막힌 하급심이 있다 — 검색 인용).
 *    이 항은 「…정산할 것을 서약한다」로 끝맺는다(v1.67.4 요청).
 *  · **가산세·과태료·수수료를 본인이 부담한다** · **불이익이 생기면 모든 책임을 본인이 진다** — 회사에 지운 법정
 *    제재를 넘기거나 범위를 정하지 않은 약정이라 **인정되지 않을 가능성이 높다**. 회사가 넣기로 정한 조항이라
 *    적되(2026-11 요청: 「행정상 비용은 모두 을의 부담 — 반드시 기재」), **보험료 조항과 별도 항으로 떼어** 이 조항들이
 *    무너져도 위의 것들이 함께 무너지지 않게 한다(일부무효 — 민법 §137 단서). 「일부 조항이 효력이 없어도 나머지는
 *    남는다」는 항이 그 뜻을 문서에 적는다.
 *  · **마지막 항 — 지키지 않으면 「민법」에 따라 처리한다**(v1.67.4 요청). 금액·위약금을 미리 정하지 않는다
 *    (근로기준법 §20 — 위약 예정의 금지). 효력이 없는 조항을 살려 주는 문장은 아니다(민법이 곧 그 조항들을 제한한다).
 *
 * ⚠ **사업주 부담분은 적지 않는다**(v1.67.1 결정 — 그 전에는 「지금까지 납부하지 아니한 4대보험료 일체(사업주 부담분
 *   포함)를 본인이 납부한다」고 적었다). 법이 정한 부담 주체를 뒤집는 약정이라 효력이 인정되기 어렵고, 실제로 부담하게
 *   하면 처벌 규정이 있다(국민연금법 §128③1호 — 검색 인용으로 확인, 원문 미대조).
 *   **괄호만 지우고 「4대보험료 일체」를 남기지 않는다** — '일체' 는 여전히 사업주 몫까지 가리킨다. 보험료 조항을
 *   「4대보험료 중 근로자 부담분」으로 한정하고, 받아 오던 「불이익이 발생하는 경우 모든 책임을 본인이 부담」은
 *   보험료와 떼어 따로 적는다(테스트로 못박음).
 */
export function confirmBusinessIncomeHtml(args: {
  employee: DocEmployee;
  company: DocCompany;
  date?: Date;
  /** 입사 시(기본) / 계약 중 재확인 / 계약 종료 시(재확인과 같은 문구 — 퇴직일을 적는다) */
  variant?: BizIncomeConfirmVariant;
  /**
   * 4대보험 기준 시급 — **조교팀의 3.3% 시급제 근로계약**에 정해 둔 값. 있으면 두 시급을 함께 적는다.
   * **없으면 그 문장을 통째로 뺀다** — 빈칸을 남기면 채우지 않은 채 서명받게 된다.
   * 조교팀이 아니면(3.3% 를 적용 중인 일반 직원) 값이 넘어와도 적지 않는다 — 전환 시 급여가 낮아지는 것은
   * 조교팀에만 적용한다(v1.67.1).
   */
  insuredHourlyWage?: number | null;
  /** 현재 시급(3.3% 기준) — 그 계약의 시급. 생략하면 직원 카드의 시급 */
  hourlyWage?: number | null;
  /**
   * 4대보험 기준 월 급여 총액 — **교수부의 3.3% 월급제·월급+인센티브 근로계약**에 정해 둔 값(v1.78.0). 있으면 계약서
   * 제4조와 같은 두 금액(직책수당을 더한 월 지급 총액)을 함께 적는다. 없으면 그 문장을 통째로 뺀다. 교수부가 아니면
   * 값이 넘어와도 적지 않는다(계약서와 같은 판정 — `insuredMonthlyApplies`).
   */
  insuredMonthlyWage?: number | null;
  /** 현재 월 급여 총액(3.3% 기준) — 그 계약의 값. 생략하면 직원 카드의 값 */
  monthlyWage?: number | null;
  /** 직책수당 — 두 금액에 똑같이 더해 계약서의 기준급여와 같은 수로 적는다. 생략하면 직원 카드의 값 */
  positionAllow?: number | null;
}): string {
  const { employee: e, company: c } = args;
  const date = args.date ?? new Date();
  // 계약 종료 시(FINAL)는 계약 중 재확인과 **같은 문구**다(2026-12 요청 — 「중간확인서와 동일한 문구로 퇴직시점에 다시
  // 한 번」). 때를 가리키는 말만 바꾼다: 머리말·2항의 「계약기간 중인 오늘」 → 「계약 종료(퇴직일 …)에 즈음한 오늘」,
  // 2항의 '유지' → '마지막 지급분까지 같은 방식으로 정산', 3항의 '현재의 방식을 유지' 앞에 '계약 종료 시까지'.
  // 나머지(요청 사실·자발성·전환 문구·이의 제기·부담 조항·민법 조항)는 한 글자도 다르지 않다(테스트로 못박음).
  const final = args.variant === "FINAL";
  const reconfirm = args.variant === "RECONFIRM" || final;
  // 퇴직일 — 화면·서버가 퇴사(예정)일이 있을 때만 발급하므로(bizIncomeFinalBlock) 비는 일은 없다. 비면 자필 기재칸.
  const endDay = e.resignDate ? ymdKo(e.resignDate) : blank(14);
  const INSURANCES = "4대보험(국민연금, 건강보험, 고용보험, 산재보험)";

  // 두 시급 — 계약서 제4조와 **같은 판정**(조교팀 · 시급제 · 3.3% · 위탁 아님)이고 값이 있을 때만
  const insured = insuredWageApplies(e.department, {
    payScheme: e.payScheme,
    incomeType: e.incomeType,
    isContractor: e.isContractor,
  })
    ? args.insuredHourlyWage ?? 0
    : 0;
  // 두 월 지급 총액 — **교수부**의 3.3% 월급제·월급+인센티브 근로계약(v1.78.0). 계약서 제4조와 같은 판정·같은 금액
  // (직책수당을 더한 기준급여 꼴)이고, 계약서와 **같은 경우**(가입·전환 또는 사유를 불문한 소급 적용)를 적는다.
  // 서명이 끝난 옛 계약서에 그 문구가 없는 재직자는 이 확인서(계약 중 재확인)가 그 합의다.
  // 시급제(조교팀)와는 급여형태가 갈라 한 문서에 둘 다 실리는 일은 없다.
  const position = Math.max(args.positionAllow ?? e.positionAllow ?? 0, 0);
  const insuredMonthly = insuredMonthlyApplies(e.department, {
    payScheme: e.payScheme,
    incomeType: e.incomeType,
    isContractor: e.isContractor,
  })
    ? insuredMonthlyTotal(args.insuredMonthlyWage, position)
    : 0;
  const wageLine =
    insured > 0
      ? ` 4대보험으로 진행(전환)하는 경우의 시급은 <b>4대보험 기준 시급 ${wonUnit(insured)}</b>으로 한다(현재 시급 ${wonUnit(
          args.hourlyWage ?? e.baseWage
        )}은 3.3% 기준 시급이다).`
      : insuredMonthly > 0
        ? ` 4대보험에 가입(전환)하는 경우 또는 사유를 불문하고 4대보험이 소급하여 적용되는 경우의 월 지급 총액은 <b>4대보험 기준 월 지급 총액 ${wonUnit(
            insuredMonthly
          )}</b>으로 한다(현재 월 지급 총액 ${wonUnit(
            (args.monthlyWage ?? e.baseWage) + position
          )}은 3.3% 기준 금액이다).`
        : "";
  const GAP = "4대보험에 가입하는 경우와 가입하지 아니하는 경우의 차이(보험료 부담, 실업급여·산재보상·국민연금 가입기간 등)";
  // 전환은 '요청한 시점부터' 다 — 지나간 기간은 소급하지 않는다. 그 전의 「장래에 향하여 … 요청할 수 있음」은
  // '나중에 언제든 소급해서 적용받을 수도 있다' 로 읽힐 수 있었다(법률 용어로는 '소급 없이' 라는 뜻이지만 그렇게 읽히지 않는다).
  // ⚠ 「소급 적용이 되지 않는다」고 단정하지 않고 「갑에게 요청할 수 없다」로 적는다 — 공단의 조사나 본인의 확인 청구로
  // 소급 적용되는 것은 당사자가 막을 수 없는 일이라, 사실과 다른 설명을 적으면 「설명을 듣고 이해하였다」는 확인이 흔들린다.
  const SWITCH = `본인이 원하면 앞으로 언제든지 4대보험 가입(전환)을 갑에게 요청할 수 있으나, 그 전환은 <b>요청한 시점 이후의 기간에 대하여만 적용</b>되며 <b>이미 지나간 기간에 대하여는 소급 적용을 요청할 수 없음</b>`;
  // 이의 제기 — 받아 오던 문구 그대로(입사 시 확인서 2항의 뒷부분)
  const noClaim = `근로계약관계 중 또는 계약 종료 후에도 근로자격 취득 및 급여 수급과 관련하여 행정적, 민·형사상 이의 제기를`;

  const head: string[] = reconfirm
    ? [
        `본인 <b>${esc(e.name)}</b> 은(는) 갑과 계약을 체결할 당시(입사일 ${ymdKo(
          e.hireDate
        )}) 개인사정으로 ${INSURANCES} 취득 신고를 하지 않고 <b>사업소득세(3.3%)를 원천징수</b>하여 줄 것을 갑에게 요청하였고, 그 요청에 따라 현재까지 사업소득세(3.3%)가 원천징수되어 왔음을 확인한다.`,
        final
          ? `위 요청은 갑의 권유·요구나 강요에 의한 것이 아니라 <b>전적으로 본인의 자유로운 의사에 따른 자발적인 요청</b>이었으며, 계약 종료(퇴직일 ${endDay})에 즈음한 오늘 현재에도 마지막 지급분까지 같은 방식(사업소득세 3.3% 원천징수)으로 정산하여 줄 것을 <b>본인의 의사로 다시 요청한다.</b>`
          : `위 요청은 갑의 권유·요구나 강요에 의한 것이 아니라 <b>전적으로 본인의 자유로운 의사에 따른 자발적인 요청</b>이었으며, 계약기간 중인 오늘 현재에도 같은 방식(사업소득세 3.3% 원천징수)을 유지하여 줄 것을 <b>본인의 의사로 다시 요청한다.</b>`,
        `본인은 ${GAP}에 관하여 갑의 설명을 듣고 이해하였고, ${SWITCH}을 알고 있으며, 그럼에도 본인의 사정에 따라 ${
          final ? "계약 종료 시까지 " : ""
        }현재의 방식을 유지할 것을 선택한다.${wageLine}`,
        `본인은 ${noClaim} 일체 하지 아니하며 회사에 어떠한 불이익이 없도록 한다.`,
      ]
    : [
        `본인 <b>${esc(e.name)}</b> 은(는) 개인사정으로 입사 시 ${INSURANCES} 취득 신고를 하지 않고 <b>사업소득세(3.3%)를 원천징수</b>하여 줄 것을 갑에게 요청하였음을 확인한다.`,
        `이는 본인의 자발적인 요청에 기한 것으로 ${noClaim} 일체하지 아니하며 회사에 어떠한 불이익이 없도록 한다.`,
        `본인은 ${GAP}에 관하여 갑의 설명을 듣고 이해하였으며, ${SWITCH}을 확인한다.${wageLine}`,
      ];

  // 부담 조항 — **한 항에 하나씩**. 보험료는 근로자 부담분으로 한정한다(사업주 부담분은 적지 않는다).
  // 소급은 '본인의 요청' 으로 되는 것이 아니다(위 SWITCH) — 「본인의 요청 또는 그 밖의 사유로 … 소급하여 적용되는 경우」·
  // 「전환(소급 적용을 포함한다)」처럼 요청하면 소급도 되는 것으로 읽히는 말을 쓰지 않는다. 그래도 소급 적용되는 경우
  // (사유를 불문)의 부담은 남긴다 — 그 경우가 이 조항들이 쓰이는 자리다.
  // 보험료 조항은 「서약한다」로 끝맺는다(2026-11 요청) — 본인 몫을 내겠다는 약속이라 확인이 아니라 서약이다.
  const tail: string[] = [
    `본인의 요청에 따라 4대보험에 가입(전환)하는 경우 또는 사유를 불문하고 4대보험이 소급하여 적용되는 경우, 그에 따라 납부하여야 하는 4대보험료 중 <b>근로자 부담분</b>(국민연금·건강보험·장기요양보험·고용보험의 본인 부담분)은 소급분을 포함하여 전액 본인이 부담하며, 갑이 이를 먼저 납부한 경우 갑의 청구에 따라 갑에게 지급하거나 본인의 급여에서 공제하는 방법으로 정산할 것을 서약한다.`,
    `4대보험 전환 또는 소급 적용에 따른 각종 행정상 비용(수정신고에 따른 가산세, 4대보험 납부지연 관련 과태료·연체금 및 세무 관련 수수료 등 일체)은 모두 "을"(본인)의 부담으로 한다.`,
    `만일 향후 갑에 자의 또는 타의에 의한 불이익이 발생하는 경우 모든 책임을 본인이 부담한다.`,
    `본 확인서의 일부 조항이 관계 법령에 따라 효력이 없거나 제한되는 경우에도 나머지 조항의 효력에는 영향을 미치지 아니한다.`,
  ];
  // 마지막 조항 — 지키지 않으면 민법에 따라 처리한다(2026-11 요청). **금액·위약금을 미리 정하지 않는다** — 근로계약의
  // 불이행에 대한 위약금·손해배상액의 예정은 금지된다(근로기준법 §20). 「민법」만 적는다('등 관계 법령' 을 붙이면 형사
  // 처리까지 가리키는 말로 읽힌다). 계약 중 재확인서는 같은 항에서 읽고 이해해 자유의사로 서명한다는 말로 끝맺는다.
  const BREACH = `본인이 본 확인서의 내용을 지키지 아니하는 경우에는 「민법」에 따라 처리한다.`;
  tail.push(
    reconfirm
      ? `${BREACH} 본인은 본 확인서의 내용을 충분히 읽고 이해하였으며, 본인의 자유로운 의사에 따라 서명한다.`
      : BREACH
  );

  const items = [...head, ...tail];
  // 본문 크기 그대로 조판한다(줄여 찍지 않는다) — 조항이 가장 많은 계약 중 재확인도 한 장에 든다(실측). 본인이 읽고
  // 이해했다는 확인서라 글자를 줄일 이유가 없다.
  return `${companyHead(c)}
  <div class="doc-title">확 인 서</div>
  <p style="text-align:center" class="muted">(사업소득세 신청${
    final ? " — 계약 종료 시 확인" : reconfirm ? " — 계약 중 재확인" : ""
  })</p>
  <p><b>${esc(c.name)}</b> (이하 "갑") 과 근로자 <b>${esc(e.name)}</b> (이하 "을") 은(는) ${
    final
      ? `계약 종료(퇴직일 ${endDay})에 즈음하여 아래 사항을 다시 한 번 확인, 확약합니다.`
      : reconfirm
        ? "계약기간 중인 오늘 아래 사항을 다시 한 번 확인, 확약합니다."
        : "아래와 같이 확인, 확약합니다."
  }</p>
  <p style="text-align:center" class="muted">- 아 래 -</p>

  <div class="clause">
    ${items.map((t, i) => `<p class="list-num">${i + 1}. ${t}</p>`).join("\n    ")}
  </div>

  ${pledgeSignFoot(e, c, date, "확인자", { rrn: true })}`;
}

/* ======================== 퇴직유보금 확인서 ======================== */
/**
 * 인센티브·비율제 계약자에게 나가는 서류. 인센티브 원천액의 8.3%(1/12)를 퇴직유보금으로
 * 미리 지급하고, 그것이 그 계약에 대한 퇴직금을 갈음한다는 확인.
 * 급여와 **다른 통장**으로 보내므로 통장 기재란을 함께 둔다.
 */
export function confirmRetentionHtml(args: {
  employee: DocEmployee;
  company: DocCompany;
  date?: Date;
}): string {
  const { employee: e, company: c } = args;
  const date = args.date ?? new Date();
  const acct = [e.retentionBank, e.retentionAccount].filter(Boolean).join(" ");
  return `${companyHead(c)}
  <div class="doc-title">확 인 서</div>
  <p style="text-align:center" class="muted">(퇴직유보금)</p>

  <table class="kv">
    <tr><th>성명</th><td>${esc(e.name)}</td><th>직무</th><td>${esc(e.duty ?? e.position ?? "")}</td></tr>
    <tr><th>생년월일</th><td>${esc(e.birth ?? "")}</td><th>핸드폰</th><td>${esc(e.phone ?? "")}</td></tr>
    <tr><th>주소</th><td colspan="3">${esc(e.address ?? "")}</td></tr>
  </table>

  <p style="margin-top:10px">상기 본인은 퇴직금 산정 방식에 관하여 아래와 같은 사실을 확인합니다.</p>
  <p style="text-align:center" class="muted">- 아 래 -</p>

  <div class="clause">
    <p class="list-num">1. 본인은 회사가 지급한 <b>인센티브 원천액의 8.3%</b>가 퇴직유보금에 해당하며 이는 인센티브 계약에 따라 발생하는 퇴직금분에 해당함을 확인합니다.</p>
    <p class="list-num">2. 따라서 본인은 퇴직 시 회사에서 산정하여 지급할 퇴직금액에서 인센티브 계약에 따라 발생하는 퇴직금에 대한 추가적인 지급을 요구하지 아니하겠습니다.</p>
    <p class="list-num">3. 인센티브로 인하여 발생한 퇴직금분은 기존 급여통장이 아닌 <b>별도 통장</b>으로 지급해줄 것으로 요청합니다.</p>
    <table class="kv" style="margin:4px 0 8px">
      <tr><th>인센티브 퇴직유보금 납입 통장</th><td>${acct ? esc(acct) : blank(34)}</td></tr>
    </table>
    <p class="list-num">4. 만일, 퇴직 시 회사에서 지급하는 퇴직금액 이외 인센티브에 따른 퇴직금 지급을 추가로 요구하는 경우 기 지급받은 인센티브 퇴직유보금은 <b>부당이득</b>에 해당함을 확인합니다.</p>
  </div>

  ${pledgeSignFoot(e, c, date, "작성자")}`;
}

/* ====================== 개인사업자 지위 확인서 ====================== */
/**
 * 위탁계약(프리랜서)에게만 나간다. 사업자등록증 없이 위탁 용역을 수행할 수 있는 근거와,
 * 근로기준법상 법정수당·퇴직금을 받을 수 없음을 인지했다는 확인.
 */
export function confirmSoleProprietorHtml(args: {
  employee: DocEmployee;
  company: DocCompany;
  date?: Date;
  /**
   * 별도 사업장 앞으로 내는 확인서 — 그 사업장에 '입사' 하는 것이 아니라 용역만 맡으므로
   * 「입사함에 있어서」 를 「수행함에 있어서」 로 적는다. 기본(위탁 강사)은 원문 그대로다.
   */
  standalone?: boolean;
  /**
   * 위탁 업무 — 시급제 위탁(위탁용역업무계약 · v1.76.0)의 확인서. 있으면 「"강사" 서비스 분야」 대신 이 업무를 적고,
   * 「입사함에 있어서」 대신 「수행함에 있어서」로 적는다(위탁은 입사가 아니다). 위탁 강사(완전비율제)는 원문 그대로다.
   */
  field?: string | null;
}): string {
  const { employee: e, company: c } = args;
  const date = args.date ?? new Date();
  const field = (args.field ?? "").trim();
  return `${companyHead(c)}
  <div class="doc-title">개인사업자 지위 확인서</div>

  <table class="kv">
    <tr><th>성명</th><td>${esc(e.name)}</td></tr>
    <tr><th>주민번호</th><td>${maskRRN(e.rrn) || blank(20)}</td></tr>
    <tr><th>연락처</th><td>${esc(e.phone ?? "")}</td></tr>
  </table>

  <p style="margin-top:12px">상기 본인은 위탁 용역을 ${
    args.standalone || field ? "수행함에 있어서" : "수행하기 위하여 입사함에 있어서"
  }, 본인 명의의 사업자등록증을 작성하여 제출하여야 하나, <u>인적용역을 제공하는 개인사업자로서 사업자등록증 발급이 면제되고, 부가가치세 신고 및 납부의 의무 역시 면제되는 ${
    field ? `"${esc(field)}" 용역 분야` : `"강사" 서비스 분야`
  }에 종사</u>하므로 별도의 사업자등록증 발급 없이 본 위탁 용역을 수행할 수 있기에 본 확인서를 제출합니다.</p>
  <p>본 확인서를 제출하는 이유는 본인의 진실한 의사에 따라 위탁계약을 체결하기 위함입니다. 위탁계약 체결 시, 향후 <b>${esc(c.name)}</b> 와 관계하여 <b>근로기준법상 발생되는 각종 법정수당 및 퇴직금을 지급받을 수 없다</b>는 사실을 분명하게 인지하였습니다.</p>

  ${pledgeSignFoot(e, c, date, "확인자")}`;
}

/* ---------------------- 서약서·확인서 공통 서명란 ---------------------- */
/** 서약서류의 아래 서명란 — 문서마다 조금씩 다르던 것을 한곳으로 모은다 */
function pledgeSignFoot(
  e: DocEmployee,
  c: DocCompany,
  date: Date,
  label: string,
  opts: { rrn?: boolean } = {}
): string {
  return `<div class="doc-foot">
    <div class="date-center">${ymdKo(date)}</div>
    <div class="sign-area">
      <div class="sign-box"><div class="sign-grid">
        ${sigField(label, e.name, true)}${
          opts.rrn ? sigField("주민등록번호", maskRRN(e.rrn) || null) : sigField("생년월일", e.birth)
        }
        <div class="full">${sigField("주소", e.address)}</div>
        ${sigField("연락처", e.phone)}
      </div></div>
      <div style="text-align:right;margin-top:12px;font-weight:700"><b>${esc(c.name)}</b> 대표 ${esc(c.ceo)} 귀하</div>
    </div>
  </div>`;
}

/* ============================ 신규입사 패키지 ============================ */
export function newHirePackageGroups(args: {
  employee: DocEmployee;
  contract: DocContract;
  company: DocCompany;
  /** 부서가 정하는 서류 정책. **없으면 부서 한정 서류가 통째로 빠진다** */
  deptPolicy?: DeptDocPolicy | null;
  /** 계약서(양자 서명)에 줄 조판 옵션 — 간인·각 장 이니셜란·쪽번호 */
  bilateralOpts?: PdfOptions;
}): DocGroup[] {
  const { employee, company, deptPolicy } = args;
  // 서약서·동의서를 내는 사람의 지위(위탁/근로)와 세무구분은 **그 계약의 조건**으로 본다(없는 옛 계약만 카드로
  // 물러난다). 카드는 '오늘' 의 거울이라, 미리 만든 계약·갱신 계약의 패키지를 카드로 정하면 한 묶음 안에서
  // 계약서는 위탁인데 서약서는 「근로자」로 적히는 식으로 갈린다(계약서 세트의 확인서들·제4조 문구와 같은 원칙).
  // 이 조건으로 정해지는 것: 위탁계약자의 「수탁자」·「위탁계약」 표기(`partyWords`), 임금공제 동의서의 4대보험·
  // '임금 ↔ 지급액' 문구(`deductsInsurance`), 사업소득세(3.3%) 신청 확인서를 붙일지(`bizIncomeConfirmApplies`).
  const terms = {
    payScheme: paySchemeOfTemplate(args.contract.templateKey) ?? employee.payScheme,
    incomeType: args.contract.incomeType ?? employee.incomeType,
    isContractor: args.contract.isContractor ?? employee.isContractor,
    ratioEmployee: args.contract.ratioEmployee ?? employee.ratioEmployee,
  };
  const one = { employee: { ...employee, ...terms }, company };

  // 서약서·동의서는 **을이 회사에 내는 일방 서류**라 갑의 서명란이 없다.
  // 그래서 각 장 이니셜란(갑·을 상호 서명)도, 쪽번호도 붙이지 않는다.
  const pledges = [
    pledgeServiceHtml(one),
    pledgeSecurityHtml({ ...one, nonCompete: !!deptPolicy?.docNonCompete }),
    pledgeHarassmentHtml(one),
    consentPrivacyHtml(one),
    consentDeductionHtml(one),
  ];
  if (deptPolicy?.docPledgeServiceII) pledges.push(pledgeServiceIIHtml(one));
  if (deptPolicy?.docPromotion) pledges.push(consentPromotionHtml(one));
  if (deptPolicy?.docHealth) pledges.push(pledgeHealthHtml(one));
  // 사업소득세(3.3%) 신청 확인서 — **3.3% 로 진행하는 근로계약자**에게만(위탁계약 강사는 받지 않는다 — v1.67.1).
  // 조교팀의 3.3% 시급제 계약에 4대보험 기준 시급이 있으면, 교수부의 3.3% 월급제 계약에 4대보험 기준 월 지급 총액이
  // 있으면 계약서와 같은 금액이 실린다.
  if (bizIncomeConfirmApplies(terms))
    pledges.push(
      confirmBusinessIncomeHtml({
        ...one,
        insuredHourlyWage: args.contract.insuredHourlyWage ?? null,
        hourlyWage: args.contract.baseWage,
        // 교수부의 3.3% 월급제 계약 — 계약서 제4조와 같은 두 금액(그 계약의 월 급여 총액·직책수당)
        insuredMonthlyWage: args.contract.insuredMonthlyWage ?? null,
        monthlyWage: args.contract.baseWage,
        positionAllow: args.contract.positionAllow,
      })
    );

  return [...contractGroups(args), { bodies: pledges }];
}

/** 패키지의 본문만 평평하게 (묶음 구분이 필요 없는 곳·테스트용) */
export function newHirePackageBodies(args: Parameters<typeof newHirePackageGroups>[0]): string[] {
  return newHirePackageGroups(args).flatMap((g) => g.bodies);
}
