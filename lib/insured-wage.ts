// 3.3%(사업소득 원천징수)로 맺는 근로계약의 위험을 줄이는 장치 — 순수 함수(DB 무관, 테스트 있음).
//
// 무엇을 하는가 (2026-11 요청)
//  1) **조교팀의 새 계약은 3.3% 가 기본값**이다(`defaultIncomeType`).
//  2) 3.3% 로 맺는 **시급제 근로계약**에는 「4대보험 기준 시급」을 함께 적는다(`Contract.insuredHourlyWage`).
//     계약서 제4조 ① 아래에 「위 시급은 3.3% 기준 시급이며 4대보험으로 진행할 경우의 시급은 아래 기준을
//     따른다」와 그 금액이 찍힌다(lib/documents.ts). 조교팀은 새 계약마다 필수다.
//  3) 「사업소득세(3.3%) 신청 확인서」(입사 시 · 계약 중 재확인) — 문구는 lib/documents.ts 의
//     `confirmBusinessIncomeHtml`, 발급은 lib/doc-service.ts 의 `genBizIncomeConfirm`.
//
// ⚠ 이 장치들이 **하지 못하는 것** — 화면(아래 *_NOTE)이 같은 말을 한다.
//  · 4대보험은 요건이 되면 당사자의 합의와 무관하게 적용된다(강행규정). 본인이 원했다는 확인서를 받아도
//    회사의 신고 의무·소급 보험료·과태료는 그대로다. 확인서는 '본인이 요청했다' 는 **사실의 증거**일 뿐이다.
//  · **사업주 부담분**을 본인이 낸다는 약정은 법이 정한 부담 주체를 뒤집는 것이라 효력이 인정되기 어렵고,
//    실제로 부담하게 하면 처벌 규정이 있다(국민연금법 제128조 제3항 제1호 — 2026-11 검색 인용으로 확인.
//    원문 페이지는 작업 환경에서 열리지 않아 대조하지 못했다).
//  · 가산세·과태료는 신고·원천징수 의무자인 회사에 부과되는 것이라, 본인에게 넘기는 약정도 같은 한계가 있다.
//  · 4대보험 가입을 이유로 임금을 낮추는 것이 '불리한 대우' 로 다투어질 수 있다(국민연금법 제119조,
//    국민건강보험법 제93조, 고용보험법 제105조 — 같은 방식으로 확인).
//  그래서 확인서는 조항을 **하나씩 나눠** 적고 '일부가 효력이 없어도 나머지는 남는다' 를 둔다(일부무효 — 민법 §137).
//  남는 쪽의 알맹이는 ① 요청 사실 ② 설명을 듣고 언제든 전환할 수 있음을 알았다는 것 ③ **근로자 부담분**은
//  본인 몫이라는 것이다.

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
 * 4대보험 기준 시급을 적는 계약인가 — **시급제 근로계약(위탁 아님)이고 세무구분이 3.3%**.
 *
 *  · 4대보험 계약에는 적지 않는다 — 그 계약의 시급이 곧 4대보험 시급이다.
 *  · 월급제·완전비율제는 '시급' 이 없다. 위탁계약은 근로계약이 아니다.
 *  · 세무구분을 모르면(null) 적지 않는다 — 넘겨짚어 3.3% 문구를 계약서에 넣지 않는다.
 */
export function insuredWageApplies(c: InsuredWageShape): boolean {
  return c.payScheme === "HOURLY" && c.incomeType === "FREELANCE" && c.isContractor !== true;
}

/** 조교팀의 새 계약(시급제 · 3.3%)이면 필수 — 「4대보험으로 계약할 때의 시급이 계약서에 명기되어야 한다」 */
export function insuredWageRequired(department: string | null | undefined, c: InsuredWageShape): boolean {
  return insuredWageApplies(c) && defaultsToFreelance(department);
}

export const INSURED_WAGE_REQUIRED_MESSAGE =
  "조교팀의 3.3%(사업소득) 시급제 계약에는 4대보험 기준 시급을 함께 적어야 합니다 — 계약서 제4조에 " +
  "「4대보험으로 진행할 경우의 시급」으로 찍힙니다. 이미 서명한 옛 계약을 옮겨 적는 경우처럼 넣지 않으려면 " +
  "「이번 계약에는 4대보험 기준 시급을 적지 않음」을 체크하세요.";

/** 시급으로 받을 수 있는 상한 — 월 급여를 잘못 적은 것을 거른다 */
const MAX_HOURLY = 1_000_000;

/** 입력 검사 — 비어 있으면 통과(필수 여부는 `insuredWageRequired` 가 따로 본다). 화면·서버 같은 함수 */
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
 *  · 대상이 아닌 계약(4대보험·월급제·위탁)이면 남은 값을 지운다 — 4대보험 계약서에 3.3% 문구가 남지 않게.
 */
export function resolveInsuredWage(
  args: InsuredWageShape & { raw: unknown; fallback: number | null | undefined }
): { value: number | null; error: string | null } {
  if (!insuredWageApplies(args)) return { value: null, error: null };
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

/** 확인서 발급 자리에 늘 적는 한계 — 사업소득세(3.3%) 신청 확인서 */
export const BIZ_INCOME_CONFIRM_NOTE =
  "확인서는 「본인이 요청했다」는 사실의 증거일 뿐, 회사의 4대보험 신고 의무나 소급 보험료·과태료를 없애 주지 " +
  "않습니다. 근로자 부담분을 본인이 낸다는 조항은 남지만, 사업주 부담분과 가산세·과태료까지 본인이 부담한다는 " +
  "조항은 인정되지 않을 가능성이 높고 사업주 부담분을 실제로 부담시키면 처벌 규정이 있습니다(국민연금법 제128조). " +
  "서명본은 인사서류함에 올려 두세요.";

/** 확인서 종류 — 입사 시(신규입사 패키지와 같은 양식) / 계약 중 재확인 */
export type BizIncomeConfirmVariant = "INITIAL" | "RECONFIRM";

export const BIZ_INCOME_CONFIRM_LABEL: Record<BizIncomeConfirmVariant, string> = {
  INITIAL: "사업소득세 신청 확인서",
  RECONFIRM: "사업소득세 신청 확인서(계약 중 재확인)",
};

export function isBizIncomeConfirmVariant(v: unknown): v is BizIncomeConfirmVariant {
  return v === "INITIAL" || v === "RECONFIRM";
}
