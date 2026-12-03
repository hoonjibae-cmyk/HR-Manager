// 조교팀 위탁용역업무계약 (2026-12 요청 — v1.76.0)
//
// 「앞으로 신규 계약하는 조교팀 계약은 단시간 근로계약서가 아닌 위탁용역업무계약서로」.
//  · 조교팀의 **시급제** 새 계약은 위탁(프리랜서)이 기본값이다 — 직원 등록의 초기 계약과 *신규 계약 작성* 이 같은 규칙.
//  · 시급제 위탁 계약은 근로계약서 서식이 아니라 「위탁용역업무계약서」로 나간다(`serviceContractHtml`, lib/documents.ts).
//    그 전에는 시급제·월급제에 위탁 체크를 켜도 근로계약서(주휴·퇴직금·연차 조항까지) 그대로 나갔다.
//
// 이 모듈은 **판정만** 한다(화면·서버·문서가 같은 함수를 쓴다). 순수 함수 — 테스트 lib/service-contract.test.ts.
import { isContractorContract } from "./constants";
import { defaultsToFreelance } from "./insured-wage";

/** 위탁용역업무계약서의 이름 — 계약서 제목·파일 이름·화면 안내가 같은 글자를 쓴다 */
export const SERVICE_CONTRACT_TITLE = "위탁용역업무계약서";

/**
 * 위탁 업무가 비어 있을 때 계약서 제2조에 적는 기본 문구 — 직원 정보의 「업무」(없으면 「직책」)가 먼저다.
 * 조교팀의 실제 업무를 적게 하는 것이 맞다(계약서의 업무와 실제로 하는 일이 같아야 한다).
 */
export const DEFAULT_SERVICE_DUTY = "학습 지원 업무(질의응답·과제 확인·채점 보조 등)";

/**
 * 조교팀의 이 급여형태 새 계약은 위탁용역업무계약이 기본값인가 — **시급제만**.
 * 요청이 「단시간 근로계약서」(시급제)를 바꾸는 것이라, 조교팀이라도 월급제·인센티브는 근로계약 그대로다.
 * 부서는 3.3% 기본값과 같은 부서다(`FREELANCE_DEFAULT_DEPT` — 이름 부분일치. 부서 이름을 바꾸면 거기를 고친다).
 */
export function defaultsToServiceContract(department?: string | null, payScheme?: string | null): boolean {
  return defaultsToFreelance(department) && payScheme === "HOURLY";
}

/**
 * 계약서를 「위탁용역업무계약서」로 내는가 — **시급제 위탁(프리랜서) 계약**.
 * 판정은 언제나 `isContractorContract` 를 거친다(완전비율제 위탁은 강의위탁계약서, 비율제 근로계약은 근로계약서).
 * 월급제·인센티브에 위탁 체크를 켠 계약은 아직 전용 서식이 없다 — 예전처럼 근로계약서 서식으로 나간다.
 */
export function serviceContractApplies(c: {
  payScheme?: string | null;
  isContractor?: boolean | null;
  ratioEmployee?: boolean | null;
}): boolean {
  return c.payScheme === "HOURLY" && isContractorContract(c);
}

/**
 * 직원 등록 화면 — 부서·급여형태가 바뀔 때 위탁 체크칸을 다시 정한다.
 *  · `auto` = 지금 값이 기본값으로 들어간 것인가. 손으로 고른 값(auto=false)은 건드리지 않는다.
 *  · 완전비율제는 체크칸이 아니라 「계약 형태」가 정하므로 손대지 않는다.
 * 기본값으로 들어간 위탁은 조교팀·시급제를 벗어나면 되돌린다(부서를 잘못 골랐다 고친 것뿐인데 위탁이 남지 않게 —
 * 3.3% 기본값 `incomeTypeOnDepartmentChange` 와 같은 원칙).
 */
export function contractorOnTermsChange(args: {
  department?: string | null;
  payScheme: string;
  isContractor: boolean;
  auto: boolean;
}): { isContractor: boolean; auto: boolean } {
  if (args.payScheme === "RATIO" || !args.auto) return { isContractor: args.isContractor, auto: args.auto };
  return { isContractor: defaultsToServiceContract(args.department, args.payScheme), auto: true };
}

/**
 * *신규 계약 작성*(갱신) 폼의 위탁 기본값.
 *  · 지금 계약이 위탁이면 그대로 잇는다(예전 그대로).
 *  · **조교팀의 3.3% 시급제 근로계약이면 위탁으로 바꿔 권한다** — 「앞으로 신규 계약하는 조교팀 계약은 위탁용역업무계약서」.
 *  · 4대보험(근로소득)으로 바꾼 조교는 되돌리지 않는다 — 갱신은 지금 계약의 세무구분을 잇는다는 v1.67 원칙과 같다.
 * 관리자가 체크를 끄면 근로계약으로 맺어진다(막지 않는다).
 */
export function renewalContractorDefault(args: {
  department?: string | null;
  payScheme: string;
  incomeType: string;
  isContractor?: boolean | null;
}): boolean {
  if (args.isContractor === true) return true;
  return defaultsToServiceContract(args.department, args.payScheme) && args.incomeType === "FREELANCE";
}

/**
 * 위탁 계약의 세무구분 — 시급제·월급제 위탁은 **사업소득(3.3%)** 으로 맞춘다.
 * 급여 엔진은 위탁이면 세무구분이 근로소득으로 남아 있어도 3.3% 로 처리하고 안내만 남긴다 — 저장하는 값부터
 * 맞춰 두면 그 어긋남이 생기지 않는다. 완전비율제는 「계약 형태」가 정하므로(`normalizeRatioTerms`) 손대지 않는다.
 */
export function contractorIncomeType(args: { payScheme: string; isContractor: boolean; incomeType: string }): string {
  return args.isContractor && args.payScheme !== "RATIO" ? "FREELANCE" : args.incomeType;
}

/**
 * 위탁 계약에는 수습이 없다 — 위탁계약서(강의위탁·위탁용역업무)에 수습 조항이 없고, 수습 종료(본채용 판단) 알림도
 * 위탁을 뺀다. 화면이 수습 칸을 숨기고 서버도 저장 때 끈다(숨은 값이 남아 계약 카드에 「수습」으로 보이지 않게).
 */
export function contractorProbation(isContractor: boolean, isProbation: boolean): boolean {
  return isContractor ? false : isProbation;
}

/** 위탁 업무 표기 — 직원 정보의 「업무」, 없으면 「직책」, 둘 다 없으면 기본 문구 */
export function serviceDutyOf(e: { duty?: string | null; position?: string | null }): string {
  return (e.duty ?? "").trim() || (e.position ?? "").trim() || DEFAULT_SERVICE_DUTY;
}
