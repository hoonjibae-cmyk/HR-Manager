// 3.3%(사업소득 원천징수)로 맺는 근로계약의 위험을 줄이는 장치 — 순수 함수(DB 무관, 테스트 있음).
//
// 무엇을 하는가 (2026-11 요청)
//  1) **조교팀의 새 계약은 3.3% 가 기본값**이다(`defaultIncomeType`).
//  2) **조교팀**의 3.3% 시급제 근로계약에는 「4대보험 기준 시급」을 함께 적는다(`Contract.insuredHourlyWage`).
//     계약서 제4조 ① 아래에 「위 시급은 3.3% 기준 시급이며 4대보험으로 진행할 경우의 시급은 아래 기준을
//     따른다」와 그 금액이 찍힌다(lib/documents.ts). 조교팀의 새 계약마다 필수다.
//     **다른 부서에는 적용하지 않는다**(v1.67.1 결정 — 「4대보험으로 전환 시 급여가 낮아지는 사항은 조교팀일
//     경우에만」). 3.3% 로 진행하는 일반 직원에게는 전환 시 급여를 미리 정해 두지 않는다.
//  3) 「사업소득세(3.3%) 신청 확인서」(입사 시 · 계약 중 재확인) — 문구는 lib/documents.ts 의
//     `confirmBusinessIncomeHtml`, 발급은 lib/doc-service.ts 의 `genBizIncomeConfirm`.
//     **3.3% 로 진행하는 근로계약자**에게만 낸다(`bizIncomeConfirmApplies`) — 위탁계약 강사는 받지 않는다
//     (v1.67.1 결정). 위탁계약자에게 「4대보험 대신 3.3% 를 요청했다」는 확인을 받으면 그 사람이 4대보험
//     대상(근로자)임을 전제하는 말이 된다. 그쪽은 위탁계약서와 개인사업자 지위 확인서가 맡는다.
//  4) **교수부**의 3.3% 월급제·월급+인센티브 근로계약에는 「4대보험 기준 월 지급 총액」을 함께 적는다
//     (`Contract.insuredMonthlyWage` — v1.78.0. 2)의 월급제 짝이다. 아래 「교수부의 3.3% 월급제 근로계약」 절).
//     4대보험으로 전환하는 경우뿐 아니라 **소급하여 적용되는 경우**에도 그 금액으로 진행한다고 적는다.
//
// ⚠ 이 장치들이 **하지 못하는 것** — 화면(아래 *_NOTE)이 같은 말을 한다.
//  · 4대보험은 요건이 되면 당사자의 합의와 무관하게 적용된다(강행규정). 본인이 원했다는 확인서를 받아도
//    회사의 신고 의무·소급 보험료·과태료는 그대로다. 확인서는 '본인이 요청했다' 는 **사실의 증거**일 뿐이다.
//  · **사업주 부담분은 확인서에 적지 않는다**(v1.67.1 — 그 전에는 「4대보험료 일체(사업주 부담분 포함)를 본인이
//    납부」라고 적었다). 법이 정한 부담 주체를 뒤집는 약정이라 효력이 인정되기 어렵고, 실제로 부담하게 하면
//    처벌 규정이 있다(국민연금법 제128조 제3항 제1호 — 2026-11 검색 인용으로 확인. 원문 페이지는 작업 환경에서
//    열리지 않아 대조하지 못했다). 그래서 보험료 조항은 **근로자 부담분**으로 한정한다.
//  · 가산세·과태료는 신고·원천징수 의무자인 회사에 부과되는 것이라, 본인에게 넘기는 약정도 같은 한계가 있다
//    (회사가 「반드시 기재」하기로 한 조항이라 적는다).
//  · 4대보험 가입을 이유로 임금을 낮추는 것이 '불리한 대우' 로 다투어질 수 있다(국민연금법 제119조,
//    국민건강보험법 제93조, 고용보험법 제105조 — 같은 방식으로 확인).
//  그래서 확인서는 조항을 **하나씩 나눠** 적고 '일부가 효력이 없어도 나머지는 남는다' 를 둔다(일부무효 — 민법 §137).
//  남는 쪽의 알맹이는 ① 요청 사실 ② 설명을 듣고 언제든 전환할 수 있음을 알았다는 것 ③ **근로자 부담분**은
//  본인 몫이라는 것이다.
import { isContractorContract } from "./constants";
import { ymd } from "./format";

/** 3.3% 가 기본값인 부서 — 이름 부분일치(재계약 알림·계약서 조항과 같은 방식. 부서 이름을 바꾸면 여기도 고친다) */
export const FREELANCE_DEFAULT_DEPT = "조교";

/** 이 부서의 새 계약은 3.3%(사업소득)가 기본값인가 — 조교팀 */
export function defaultsToFreelance(department?: string | null): boolean {
  return (department ?? "").includes(FREELANCE_DEFAULT_DEPT);
}

/** 직원 등록(초기 계약)의 세무구분 기본값 — 조교팀은 3.3%, 그 밖은 예전 그대로 4대보험 */
export function defaultIncomeType(department?: string | null): "EMPLOYEE" | "FREELANCE" {
  return defaultsToFreelance(department) ? "FREELANCE" : "EMPLOYEE";
}

/**
 * 등록 화면에서 **부서를 바꿀 때**의 세무구분.
 *
 *  · 조교팀으로 들어가면 3.3% 로 맞춘다(기본값).
 *  · 그렇게 **기본값으로 들어간** 3.3% 는 조교팀을 벗어나면 4대보험으로 되돌린다 — 부서를 잘못 골랐다가
 *    고친 것뿐인데 3.3% 가 남으면, 다른 부서 직원이 모르는 사이 3.3% 로 등록된다.
 *  · 사람이 직접 고른 값(`auto` 가 false)은 건드리지 않는다.
 *
 * `auto` 는 '지금 값이 부서 기본값으로 들어간 것인가' 다. 세무구분 칸을 손으로 바꾸면 화면이 false 로 내린다.
 */
export function incomeTypeOnDepartmentChange(args: {
  to: string | null | undefined;
  incomeType: string;
  auto: boolean;
}): { incomeType: string; auto: boolean } {
  if (defaultsToFreelance(args.to)) {
    // 이미 3.3% 였으면 누가 정했는지를 그대로 둔다(손으로 고른 3.3% 를 '기본값' 으로 바꿔 적지 않는다)
    return args.incomeType === "FREELANCE"
      ? { incomeType: "FREELANCE", auto: args.auto }
      : { incomeType: "FREELANCE", auto: true };
  }
  if (args.auto && args.incomeType === "FREELANCE") return { incomeType: "EMPLOYEE", auto: false };
  return { incomeType: args.incomeType, auto: args.auto };
}

export interface InsuredWageShape {
  payScheme?: string | null;
  /** 계약의 세무구분 — EMPLOYEE(4대보험) | FREELANCE(사업소득 3.3%) */
  incomeType?: string | null;
  /** 위탁계약(프리랜서) — 근로계약이 아니라 4대보험으로 '진행' 할 자리가 없다 */
  isContractor?: boolean | null;
}

/**
 * 4대보험 기준 시급을 적는 계약인가 — **조교팀의 시급제 근로계약(위탁 아님)이고 세무구분이 3.3%**.
 *
 *  · **조교팀뿐이다**(v1.67.1 결정 — 그 전에는 부서와 무관하게 칸을 보이고 조교팀만 필수였다). 3.3% 를 적용
 *    중인 일반 직원에게는 「4대보험으로 전환하면 급여가 낮아진다」를 적용하지 않는다. 부서는 3.3% 기본값과
 *    같은 부서(`FREELANCE_DEFAULT_DEPT`)다.
 *  · 4대보험 계약에는 적지 않는다 — 그 계약의 시급이 곧 4대보험 시급이다.
 *  · 월급제·완전비율제는 '시급' 이 없다. 위탁계약은 근로계약이 아니다.
 *  · 세무구분을 모르면(null) 적지 않는다 — 넘겨짚어 3.3% 문구를 계약서에 넣지 않는다.
 *
 * **이 판정 하나가 칸을 보이는 자리·저장·계약서 문구·확인서의 시급 문장을 모두 정한다** — 칸이 안 보이는
 * 계약에 값이 남아 문서에만 찍히는 일이 없게(보이지 않는 값은 고칠 수도 없다).
 * 대상이면 **새 계약에서는 필수**다(신규 계약 작성·직원 등록 — `INSURED_WAGE_REQUIRED_MESSAGE`. 조건 수정은
 * 필수 여부를 묻지 않는다).
 */
export function insuredWageApplies(department: string | null | undefined, c: InsuredWageShape): boolean {
  return (
    defaultsToFreelance(department) &&
    c.payScheme === "HOURLY" &&
    c.incomeType === "FREELANCE" &&
    c.isContractor !== true
  );
}

export const INSURED_WAGE_REQUIRED_MESSAGE =
  "조교팀의 3.3%(사업소득) 시급제 계약에는 4대보험 기준 시급을 함께 적어야 합니다 — 계약서 제4조에 " +
  "「4대보험으로 진행할 경우의 시급」으로 찍힙니다. 이미 서명한 옛 계약을 옮겨 적는 경우처럼 넣지 않으려면 " +
  "「이번 계약에는 4대보험 기준 시급을 적지 않음」을 체크하세요.";

/** 시급으로 받을 수 있는 상한 — 월 급여를 잘못 적은 것을 거른다 */
const MAX_HOURLY = 1_000_000;

/** 입력 검사 — 비어 있으면 통과(새 계약의 필수 여부는 부르는 쪽이 따로 본다). 화면·서버 같은 함수 */
export function insuredWageError(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return "4대보험 기준 시급은 숫자(원)로 넣어 주세요.";
  if (!Number.isInteger(n)) return "4대보험 기준 시급은 원 단위 정수로 넣어 주세요.";
  if (n <= 0) return "4대보험 기준 시급은 1원 이상으로 넣어 주세요 — 적지 않으려면 칸을 비웁니다.";
  if (n > MAX_HOURLY)
    return `4대보험 기준 시급(${n.toLocaleString()}원)이 시급으로 보기에 너무 큽니다 — 월 급여가 아니라 시간당 금액을 넣어 주세요.`;
  return null;
}

/** 저장 형태 — 양의 정수 아니면 null */
export function normalizeInsuredWage(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * 계약을 저장할 때(API) 값을 정하고 검사한다 — 신규 계약·조건 수정·직원 등록이 같은 규칙을 쓴다.
 *  · `raw` 가 undefined(요청에 없음)면 `fallback`(기존 계약 값)을 잇는다.
 *  · 대상이 아닌 계약(다른 부서·4대보험·월급제·위탁)이면 남은 값을 지운다 — 4대보험 계약서에 3.3% 문구가
 *    남지 않게, 그리고 칸이 선택이던 때(v1.67.0) 다른 부서 계약에 넣어 둔 값이 화면 밖에 남지 않게.
 */
export function resolveInsuredWage(
  args: InsuredWageShape & {
    /** 직원의 부서 — 조교팀만 대상이다 */
    department: string | null | undefined;
    raw: unknown;
    fallback: number | null | undefined;
  }
): { value: number | null; error: string | null } {
  if (!insuredWageApplies(args.department, args)) return { value: null, error: null };
  const candidate = args.raw === undefined ? args.fallback : args.raw;
  const error = insuredWageError(candidate);
  if (error) return { value: null, error };
  return { value: normalizeInsuredWage(candidate), error: null };
}

/** 두 시급의 차이(4대보험 기준 − 3.3% 기준) — 미리보기용. 비율은 소수 첫째 자리(%) */
export function insuredWageDiff(
  baseWage: number | null | undefined,
  insured: number | null | undefined
): { diff: number; pct: number } | null {
  const b = Number(baseWage) || 0;
  const i = Number(insured) || 0;
  if (b <= 0 || i <= 0) return null;
  return { diff: i - b, pct: Math.round(((i - b) / b) * 1000) / 10 };
}

/** 주의(막지 않는다) — 4대보험 기준 시급이 3.3% 기준 시급보다 낮지 않으면 「기준 시급이 다름」을 적는 뜻이 없다 */
export function insuredWageWarning(
  baseWage: number | null | undefined,
  insured: number | null | undefined
): string | null {
  const d = insuredWageDiff(baseWage, insured);
  if (!d) return null;
  if (d.diff === 0) return "4대보험 기준 시급이 3.3% 기준 시급과 같습니다 — 맞는 금액인지 확인하세요.";
  if (d.diff > 0) return "4대보험 기준 시급이 3.3% 기준 시급보다 높습니다 — 맞는 금액인지 확인하세요.";
  return null;
}

/* ───────────── 교수부의 3.3% 월급제 근로계약 — 4대보험 기준 월 지급 총액 (v1.78.0) ───────────── */
//
// 2026-12 요청: 「3.3% 계약을 고집하는 선생님의 경우에 계약서 자체에 — 3.3% 대상일 때 받는 월지급총액과 별개로,
// 추후에 4대보험으로 소급 적용을 원할 경우에는 그 금액이 아닌 다른 금액으로 진행한다는 내용과 얼마로 진행할 건지」.
// 조교팀의 「4대보험 기준 시급」(시급제)과 같은 틀을 **교수부의 월급제·월급+인센티브**에 놓은 것이다.
//
//  · `Contract.insuredMonthlyWage` — 4대보험 기준 **월 급여 총액**(위의 「월 급여 총액」 칸 = `baseWage` 의 짝. 식대·
//    차량유지비·경업금지 보상금을 포함하고 직책수당은 뺀 금액). 계약서는 ① 의 기준급여와 같은 꼴로
//    **직책수당을 더해** 「4대보험 기준 월 지급 총액」으로 찍는다(`insuredMonthlyTotal`).
//  · 계약서 제4조 ① 의 임금 항목 표 아래에 「위 기준급여는 3.3% 기준 월 지급 총액이다. 을의 요청에 따라 4대보험에
//    가입(전환)하는 경우 또는 사유를 불문하고 4대보험이 소급하여 적용되는 경우에는 위 금액이 아니라 아래의 4대보험
//    기준 월 지급 총액을 기준급여로 하여 진행한다」와 그 금액이 찍힌다(lib/documents.ts).
//  · **소급을 「을이 원하면」이라고 적지 않고 「사유를 불문하고 소급하여 적용되는 경우」로 적는다** — 같은 사람이 함께
//    서명하는 「사업소득세(3.3%) 신청 확인서」가 「지나간 기간은 소급 적용을 요청할 수 없음」이라고 적고, 부담 조항이
//    같은 말(「본인의 요청에 따라 가입(전환)하는 경우 또는 사유를 불문하고 소급하여 적용되는 경우」)을 쓴다. 두 문서의
//    말이 갈리면 어느 쪽이 맞는지 다툼이 된다. 을이 원해서(공단에 확인을 청구해서) 소급 적용되는 경우도 여기에 든다.
//  · **급여 산정에는 쓰지 않는다**(시급제와 같다) — 전환하면 세무구분을 4대보험으로 바꾼 새 계약의 월 급여 총액으로 적는다.
//    직원 카드에는 거울을 두지 않는다.
//  · 대상이면 **새 계약에서는 필수**다(신규 계약 작성·직원 등록 — 같은 `skipInsuredWage` 로 뺀다). 조건 수정은 묻지 않는다.
//
// ⚠ 한계 — 화면(`INSURED_MONTHLY_NOTE`)이 같은 말을 한다. 시급제의 주의(가입을 이유로 임금을 낮추는 것이 불리한
// 대우로 다투어질 수 있다)가 그대로 걸리고, **소급 적용 기간은 한층 더하다**: 이미 일하고 받은 임금을 낮추는
// 약정이 되어, 차액을 돌려받거나 급여에서 공제하는 근거로는 인정되지 않을 수 있다(근로기준법 §43 임금 전액불,
// 가입·확인 청구를 이유로 한 불리한 처우 금지 — 고용보험법 §105 등. 검색 인용으로만 확인한 조문들이다).
// 그래서 **차액의 정산·반환은 계약서에 적지 않았다**(요청에 없던 의무를 지어내지 않는다 — 넣을지는 회사가 정한다).

/**
 * 4대보험 기준 월 지급 총액을 적는 부서 — 이름 부분일치(부서 이름을 바꾸면 여기도 고친다).
 * 근로계약서에 경업금지 조항이 들어가는 부서(`NON_COMPETE_REQUIRED_DEPT`, lib/non-compete.ts)와 같다 — 테스트가 묶어 둔다.
 */
export const INSURED_MONTHLY_DEPT = "교수부";

/**
 * 4대보험 기준 월 지급 총액을 적는 계약인가 — **교수부의 월급제·월급+인센티브 근로계약(위탁 아님)이고 세무구분이 3.3%**.
 *
 *  · 4대보험 계약에는 적지 않는다 — 그 계약의 월 급여 총액이 곧 4대보험 금액이다.
 *  · 시급제는 '월 지급 총액' 이 없다(시급제의 짝은 조교팀의 `insuredWageApplies`). 완전비율제는 위탁이면
 *    강의위탁계약서라 4대보험을 말할 자리가 없고, 비율제 근로계약은 언제나 4대보험이다.
 *  · 위탁 체크가 켜진 월급제 계약은 근로계약이 아니다 — 4대보험으로 '진행' 할 자리가 없다.
 *  · 세무구분을 모르면(null) 적지 않는다.
 *
 * `insuredWageApplies` 처럼 **이 판정 하나가 칸이 보이는 자리·저장·계약서 문구·확인서 문장·직원 화면을 모두 정한다.**
 */
export function insuredMonthlyApplies(department: string | null | undefined, c: InsuredWageShape): boolean {
  return (
    (department ?? "").includes(INSURED_MONTHLY_DEPT) &&
    (c.payScheme === "MONTHLY" || c.payScheme === "INCENTIVE") &&
    c.incomeType === "FREELANCE" &&
    c.isContractor !== true
  );
}

export const INSURED_MONTHLY_REQUIRED_MESSAGE =
  "교수부의 3.3%(사업소득) 월급제·인센티브 계약에는 4대보험 기준 월 급여 총액을 함께 적어야 합니다 — 계약서 제4조에 " +
  "「4대보험이 적용(소급 적용 포함)되는 경우의 월 지급 총액」으로 찍힙니다. 이미 서명한 옛 계약을 옮겨 적는 경우처럼 " +
  "넣지 않으려면 「이번 계약에는 4대보험 기준 월 급여 총액을 적지 않음」을 체크하세요.";

/** 월 금액으로 받을 수 있는 하한 — 시급이나 만원 단위로 잘못 적은 것을 거른다 */
const MIN_MONTHLY = 100_000;

/** 입력 검사 — 비어 있으면 통과(새 계약의 필수 여부는 부르는 쪽이 따로 본다). 화면·서버 같은 함수 */
export function insuredMonthlyError(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return "4대보험 기준 월 급여 총액은 숫자(원)로 넣어 주세요.";
  if (!Number.isInteger(n)) return "4대보험 기준 월 급여 총액은 원 단위 정수로 넣어 주세요.";
  if (n <= 0) return "4대보험 기준 월 급여 총액은 1원 이상으로 넣어 주세요 — 적지 않으려면 칸을 비웁니다.";
  if (n < MIN_MONTHLY)
    return `4대보험 기준 월 급여 총액(${n.toLocaleString()}원)이 월 금액으로 보기에 너무 작습니다 — 시급이나 만원 단위가 아니라 한 달 금액(원)을 넣어 주세요.`;
  return null;
}

/**
 * 계약을 저장할 때(API) 값을 정하고 검사한다 — 신규 계약·조건 수정·직원 등록이 같은 규칙(`resolveInsuredWage` 와 같다).
 *  · `raw` 가 undefined(요청에 없음)면 `fallback`(기존 계약 값)을 잇는다.
 *  · 대상이 아닌 계약(다른 부서·4대보험·시급제·위탁)이면 남은 값을 지운다 — 4대보험 계약서에 3.3% 문구가 남지 않게.
 */
export function resolveInsuredMonthly(
  args: InsuredWageShape & {
    /** 직원의 부서 — 교수부만 대상이다 */
    department: string | null | undefined;
    raw: unknown;
    fallback: number | null | undefined;
  }
): { value: number | null; error: string | null } {
  if (!insuredMonthlyApplies(args.department, args)) return { value: null, error: null };
  const candidate = args.raw === undefined ? args.fallback : args.raw;
  const error = insuredMonthlyError(candidate);
  if (error) return { value: null, error };
  return { value: normalizeInsuredWage(candidate), error: null };
}

/**
 * 계약서·확인서에 찍는 「4대보험 기준 월 지급 총액」 = 4대보험 기준 월 급여 총액 + 직책수당.
 * 계약서 제4조 ① 의 기준급여(월 급여 총액 + 직책수당)와 **같은 꼴**이라 두 금액을 나란히 견줄 수 있다. 값이 없으면 0.
 */
export function insuredMonthlyTotal(
  insuredMonthlyWage: number | null | undefined,
  positionAllow: number | null | undefined
): number {
  const insured = Number(insuredMonthlyWage) || 0;
  return insured > 0 ? insured + Math.max(Number(positionAllow) || 0, 0) : 0;
}

/** 주의(막지 않는다) — 4대보험 기준 금액이 3.3% 기준 금액보다 낮지 않으면 「다른 금액으로 진행」을 적는 뜻이 없다 */
export function insuredMonthlyWarning(
  baseWage: number | null | undefined,
  insured: number | null | undefined
): string | null {
  const d = insuredWageDiff(baseWage, insured);
  if (!d) return null;
  if (d.diff === 0) return "4대보험 기준 월 급여 총액이 3.3% 기준 월 급여 총액과 같습니다 — 맞는 금액인지 확인하세요.";
  if (d.diff > 0) return "4대보험 기준 월 급여 총액이 3.3% 기준 월 급여 총액보다 높습니다 — 맞는 금액인지 확인하세요.";
  return null;
}

/** 계약 폼·직원 화면에 늘 적는 한계 — 4대보험 기준 월 지급 총액 */
export const INSURED_MONTHLY_NOTE =
  "4대보험 기준 금액으로도 그해 최저임금 이상이어야 합니다(미달하면 최저임금이 적용됩니다). 이 문구는 「4대보험이 " +
  "적용되면 월 지급 총액이 이 금액」이라는 합의를 남길 뿐, 요건이 되는 근로자의 4대보험 가입 의무를 없애 주지 않습니다. " +
  "가입을 이유로 임금을 낮추는 것이 불리한 대우로 다투어질 수 있고, 특히 소급 적용 기간에 이미 지급한 금액과의 차액을 " +
  "돌려받거나 급여에서 공제하는 근거로는 인정되지 않을 수 있습니다(임금 전액 지급 원칙 등) — 계약서에는 차액의 " +
  "정산·반환을 적지 않습니다. 노무 자문을 거쳐 쓰세요.";

/** 4대보험 직원의 식대(비과세) 기본값 — 월 급여 총액 '안에' 든 금액으로 적는다 */
export const DEFAULT_MEAL_ALLOW = 200_000;

/**
 * 폼에서 **세무구분을 바꿀 때 식대 칸에 넣을 값**.
 *
 *  · 3.3%(사업소득)로 바꾸면 0 — 비과세 식대는 근로소득의 것이다.
 *  · 4대보험으로 바꾸면 기본 20만원 — **식대 칸이 보이는 급여형태(월급제·인센티브)에서만**.
 *
 * ⚠ 시급제에는 식대 칸이 없다. 거기서 20만원을 채우면 **보이지 않는 값이 저장되고, 엔진은 시급제의 식대를
 * 시급 위에 따로 더한다**(lib/payroll.ts). 3.3% 조교를 4대보험으로 바꾸는 계약에서 그대로 걸린다 —
 * 4대보험 기준 시급으로 낮춰 적었는데 화면에 없는 20만원이 매달 얹힌다. 그래서 칸이 없으면 지금 값을 그대로 둔다.
 */
export function mealAllowOnIncomeSwitch(args: {
  to: string;
  payScheme: string;
  current: number | string | null | undefined;
}): number {
  if (args.to !== "EMPLOYEE") return 0;
  if (args.payScheme === "MONTHLY" || args.payScheme === "INCENTIVE") return DEFAULT_MEAL_ALLOW;
  return Number(args.current) || 0;
}

/** 계약 폼·직원 화면에 늘 적는 한계 — 4대보험 기준 시급 */
export const INSURED_WAGE_NOTE =
  "4대보험 기준 시급도 그해 최저임금 이상이어야 합니다(미달하면 최저임금이 적용됩니다). 이 문구는 " +
  "「4대보험으로 진행하면 시급이 이 금액」이라는 합의를 남길 뿐, 요건이 되는 근로자의 4대보험 가입 의무를 " +
  "없애 주지 않습니다. 가입을 이유로 임금을 낮추는 것이 불리한 대우로 다투어질 수 있어 노무 자문을 거쳐 쓰세요.";

/**
 * 「사업소득세(3.3%) 신청 확인서」를 받는 사람인가 — **3.3% 로 진행하는 근로계약자**.
 *
 * 위탁계약 강사는 받지 않는다(v1.67.1 결정 — 그 전에는 세무구분이 3.3% 면 모두에게 나갔다). 위탁계약자는 4대보험
 * 대상이 아니라는 것이 계약의 입장인데, 「4대보험 취득 신고를 하지 않고 3.3% 를 원천징수해 달라고 요청했다」는
 * 확인을 받으면 그 사람이 4대보험 대상(근로자)이었다고 회사가 스스로 적는 셈이 된다.
 *
 * 신규입사 패키지·단독 발급(서버)·직원 상세의 카드·문서 발급 화면이 **이 함수 하나**를 쓴다 — 화면에는 버튼이
 * 있는데 서버가 거절하거나 그 반대가 되지 않게. 판정은 `isContractorContract` 그대로라
 * **`ratioEmployee` 를 빠뜨리지 않는다**(빠지면 비율제 근로자가 위탁으로 읽힌다).
 */
export function bizIncomeConfirmApplies(
  e:
    | {
        incomeType?: string | null;
        payScheme?: string | null;
        isContractor?: boolean | null;
        ratioEmployee?: boolean | null;
      }
    | null
    | undefined
): boolean {
  if (!e) return false;
  return e.incomeType === "FREELANCE" && !isContractorContract(e);
}

/** 위탁계약자에게 확인서를 내려 할 때의 거절 문구 — 서버(단독 발급)가 쓴다 */
export const BIZ_INCOME_CONFIRM_CONTRACTOR_MESSAGE =
  "위탁계약(프리랜서)에게는 사업소득세 신청 확인서를 발급하지 않습니다 — 이 확인서는 4대보험 대신 3.3% 를 " +
  "요청한 근로계약자의 것이고, 위탁계약은 위탁계약서와 개인사업자 지위 확인서가 그 자리를 맡습니다.";

/** 확인서 발급 자리에 늘 적는 한계 — 사업소득세(3.3%) 신청 확인서 */
export const BIZ_INCOME_CONFIRM_NOTE =
  "확인서는 「본인이 요청했다」는 사실의 증거일 뿐, 회사의 4대보험 신고 의무나 소급 보험료·과태료를 없애 주지 " +
  "않습니다. 근로자 부담분을 본인이 낸다는 조항은 남지만, 가산세·과태료·수수료까지 본인이 부담한다는 조항은 " +
  "회사에 부과되는 제재를 넘기는 것이라 인정되지 않을 가능성이 높습니다. 사업주 부담분은 확인서에 적지 않습니다 — " +
  "본인에게 부담시키면 처벌 규정이 있습니다(국민연금법 제128조). 「지나간 기간은 소급 적용을 요청할 수 없다」는 문구도 " +
  "당사자 사이의 확인일 뿐입니다 — 공단이 조사하거나 본인이 공단에 자격 확인을 청구해(고용보험법 제17조 등) 지나간 " +
  "기간이 적용되는 것까지 막지 못합니다. 서명본은 인사서류함에 올려 두세요.";

/**
 * 확인서 종류 — 입사 시(신규입사 패키지와 같은 양식) / 계약 중 재확인 / **계약 종료 시**(v1.76.0).
 * 계약 종료 시 확인서는 계약 중 재확인과 **같은 문구**이고 때를 가리키는 말만 다르다(「계약기간 중인 오늘」 →
 * 「계약 종료(퇴직일 …)에 즈음한 오늘」). 퇴사(예정)일이 정해진 직원에게만 발급한다(`bizIncomeFinalBlock`).
 */
export type BizIncomeConfirmVariant = "INITIAL" | "RECONFIRM" | "FINAL";

export const BIZ_INCOME_CONFIRM_LABEL: Record<BizIncomeConfirmVariant, string> = {
  INITIAL: "사업소득세 신청 확인서",
  RECONFIRM: "사업소득세 신청 확인서(계약 중 재확인)",
  FINAL: "사업소득세 신청 확인서(계약 종료 시)",
};

/** 발급 기록(`Document.type`) — 종류마다 따로 남겨 '마지막으로 받은 날' 을 갈라 본다 */
export const BIZ_INCOME_CONFIRM_DOC_TYPE: Record<BizIncomeConfirmVariant, string> = {
  INITIAL: "CONFIRM_BIZ_INCOME",
  RECONFIRM: "CONFIRM_BIZ_INCOME_RE",
  FINAL: "CONFIRM_BIZ_INCOME_END",
};

export function isBizIncomeConfirmVariant(v: unknown): v is BizIncomeConfirmVariant {
  return v === "INITIAL" || v === "RECONFIRM" || v === "FINAL";
}

/** 퇴사(예정)일이 없어 계약 종료 시 확인서를 낼 수 없을 때의 안내 — 화면과 서버가 같은 문구를 쓴다 */
export const BIZ_INCOME_FINAL_NO_RESIGN_MESSAGE =
  "계약 종료 시 확인서는 퇴사(예정)일이 정해진 직원에게만 발급합니다 — 직원 정보에 퇴사(예정)일을 먼저 입력해 주세요.";

/**
 * 계약 종료 시 확인서를 낼 수 없는 까닭 — 없으면 null(2026-12 요청: 「퇴직일정이 잡힌 직원에 한해서 출력 가능」).
 *  · 퇴사(예정)일이 비면 막는다 — 확인서가 그 날짜를 적는다(「계약 종료(퇴직일 …)」). 재직상태만 '퇴직' 이고 날짜가
 *    없는 경우도 같다(날짜를 지어내지 않는다).
 *  · 퇴사일이 입사일보다 빠르면 막는다(입력 오류).
 *  · 이미 지난 퇴사일(퇴직자)도 받는다 — 퇴직 정산 때 받는 경우가 있다. 3.3% 근로계약자인지는 따로 본다
 *    (`bizIncomeConfirmApplies` — 그 판정은 퇴사(예정)일 무렵의 계약으로 한다, `bizIncomeFinalAsOf`).
 */
export function bizIncomeFinalBlock(e: {
  hireDate?: Date | string | null;
  resignDate?: Date | string | null;
}): string | null {
  const resign = ymd(e.resignDate ?? null, "-");
  if (!resign) return BIZ_INCOME_FINAL_NO_RESIGN_MESSAGE;
  const hire = ymd(e.hireDate ?? null, "-");
  if (hire && resign < hire) return "퇴사(예정)일이 입사일보다 빠릅니다 — 직원 정보를 확인해 주세요.";
  return null;
}

/**
 * 계약 종료 시 확인서가 보는 계약의 기준일 — 퇴사(예정)일과 지금 중 **이른 날**.
 * 퇴직자는 마지막 계약(퇴사일에 적용되던 계약), 퇴사 예정자는 지금 적용 중인 계약이다(퇴사일 뒤에 시작하도록 미리 써 둔
 * 갱신 계약이 끼어들지 않는다). 직원 화면·문서 발급 화면·서버가 같은 기준으로 3.3% 근로계약자인지 본다.
 */
export function bizIncomeFinalAsOf(resignDate: Date, now: Date): Date {
  return resignDate.getTime() <= now.getTime() ? resignDate : now;
}
