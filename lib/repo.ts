// DB ↔ 엔진/문서 어댑터
import { bizPayerOf, bizPayerMissing, type BizPayer } from "./ratio-employee";
import { prisma } from "./db";
import {
  computePayroll,
  computeWeeklyHours,
  type EmployeePayInput,
  type InsuranceRates,
  type TaxBracketRow,
  type MonthlyInput,
} from "./payroll";
import { summarizeLeave, summarizeComp, isLeaveEligible, type LeaveTxn } from "./leave";
import { parseSchedule } from "./constants";
import type { DocCompany, DocEmployee, DocContract } from "./documents";

let _taxCache: TaxBracketRow[] | null = null;

export async function getCompany(): Promise<
  DocCompany & {
    payday: number;
    transferAlias: string;
    stampSeam: boolean;
    pageInitials: boolean;
    /** 별도 사업장(사업소득 지급처) — 필수 항목이 다 있을 때만. lib/ratio-employee.ts */
    bizPayer: BizPayer | null;
    /** 별도 사업장 정보 중 비어 있는 필수 항목(라벨) */
    bizPayerMissing: string[];
    /** 경업금지 보상금을 비과세로 처리하는가(설정 → 회사 정보) — 내려받기 경고가 '지금 설정' 을 알려 줄 때 쓴다 */
    nonCompeteNonTax: boolean;
  }
> {
  const c = await prisma.company.findFirst({ where: { id: 1 } });
  if (!c) {
    return {
      name: "주식회사 유쌤에듀",
      ceo: "유은정",
      bizNo: "418-86-02289",
      phone: "031-794-3306",
      address: "경기도 하남시 미사강변대로 216 한강트윈프라자2 3층",
      payday: 7,
      transferAlias: "유쌤",
      logo: null,
      stamp: null,
      stampSeam: true,
      pageInitials: true,
      bizPayer: null,
      bizPayerName: null,
      bizPayerMissing: bizPayerMissing(null),
      nonCompeteNonTax: false,
    };
  }
  return {
    // ㈜ 글리프는 PDF 임베드 폰트(한글 서브셋)에 없어 빈칸으로 출력됨 →
    // DB 값에 ㈜ 가 남아 있어도 문서에는 '주식회사 '로 자동 변환
    name: c.name.replace(/㈜\s*/g, "주식회사 "),
    ceo: c.ceo,
    bizNo: c.bizNo,
    phone: c.phone,
    address: c.address,
    payday: c.payday,
    // 은행 이체 파일의 통장표시 약칭 — 상호를 그대로 쓰면 통장 적요 자리가 넘친다
    transferAlias: ((c as any).transferAlias ?? "").trim() || "유쌤",
    logo: (c as any).logo ?? null,
    stamp: (c as any).stamp ?? null,
    stampSeam: (c as any).stampSeam ?? true,
    pageInitials: (c as any).pageInitials ?? true,
    // 비율제 근로자의 근로소득 상한 초과분을 사업소득으로 지급하는 별도 사업장
    bizPayer: bizPayerOf(c as any),
    bizPayerName: String((c as any).bizPayerName ?? "").trim() || null,
    bizPayerMissing: bizPayerMissing(c as any),
    nonCompeteNonTax: (c as any).nonCompeteNonTax === true,
  };
}

/**
 * 법정공제 산정 기준 — 요율(`InsuranceRate`) + **경업금지 보상금 비과세 처리 방침**(`Company.nonCompeteNonTax`).
 *
 * 방침을 요율과 한 객체로 돌려주는 이유: 급여를 산정하는 자리가 셋(일괄 산정 `runPayrollMonth`, 공제 재산출
 * `updateDeductions`, 미리보기 `previewPayroll`)이고 모두 이 함수의 결과를 엔진에 넘긴다 — 따로 읽게 두면
 * 어느 한 자리만 스위치를 놓쳐 '자동 계산으로 바꿨더니 금액이 달라지는' 일이 생긴다.
 */
export async function getActiveRates(): Promise<InsuranceRates> {
  const [active, company] = await Promise.all([
    prisma.insuranceRate.findFirst({ where: { isActive: true }, orderBy: { year: "desc" } }),
    prisma.company.findFirst({ where: { id: 1 }, select: { nonCompeteNonTax: true } }),
  ]);
  const r = active ?? (await prisma.insuranceRate.findFirst({ orderBy: { year: "desc" } }));
  // 설정 행이 없으면 꺼진 것으로 본다(기본 — 과세 급여에 넣는다)
  const nonCompeteNonTax = company?.nonCompeteNonTax === true;
  if (!r) {
    return {
      nationalPension: 0.045,
      employment: 0.009,
      health: 0.03545,
      longTermCare: 0.1295,
      localIncomeTaxRate: 0.1,
      businessIncomeTax: 0.03,
      pensionBaseMin: 390000,
      pensionBaseMax: 6170000,
      nonCompeteNonTax,
    };
  }
  return {
    nationalPension: r.nationalPension,
    employment: r.employment,
    health: r.health,
    longTermCare: r.longTermCare,
    localIncomeTaxRate: r.localIncomeTaxRate,
    businessIncomeTax: r.businessIncomeTax,
    pensionBaseMin: r.pensionBaseMin,
    pensionBaseMax: r.pensionBaseMax,
    nonCompeteNonTax,
  };
}

export async function getTaxTable(): Promise<TaxBracketRow[]> {
  if (_taxCache) return _taxCache;
  const rows = await prisma.taxBracket.findMany({ orderBy: { loThousand: "asc" } });
  _taxCache = rows.map((r) => ({
    lo: r.loThousand,
    hi: r.hiThousand,
    tax: JSON.parse(r.taxByDependents) as number[],
  }));
  return _taxCache;
}

export function empToPayInput(e: any): EmployeePayInput {
  return {
    incomeType: e.incomeType,
    payScheme: e.payScheme,
    isContractor: e.isContractor ?? false,
    baseWage: e.baseWage,
    positionAllow: e.positionAllow,
    mealAllow: e.mealAllow,
    carAllow: e.carAllow,
    nonTaxTotal: e.nonTaxTotal ?? 0,
    dependents: e.dependents ?? 1,
    schedule: parseSchedule(e.schedule),
    incThreshold: e.incThreshold,
    incPerStudent: e.incPerStudent,
    incRevenuePercent: e.incRevenuePercent,
    // 구간표는 카드에 거울이 없다 — 그 달 계약에서 얹어 온 값(withContractTerms)만 쓴다
    incTiers: e.incTiers ?? null,
    ratioPercent: e.ratioPercent,
    ratioMinGuarantee: e.ratioMinGuarantee,
    ratioEmployee: e.ratioEmployee ?? false,
    ratioWageCap: e.ratioWageCap ?? null,
    fixedBaseHours: e.fixedBaseHours,
    fixedOtHours: e.fixedOtHours,
    fixedNightHours: e.fixedNightHours,
    nonCompetePay: e.nonCompetePay ?? null,
    nonCompeteRatio: e.nonCompeteRatio ?? null,
  };
}

export function empToDoc(e: any): DocEmployee {
  return {
    name: e.name,
    rrn: e.rrn,
    birth: e.birth,
    department: e.department,
    position: e.position,
    duty: e.duty,
    address: e.address,
    phone: e.phone,
    email: e.email,
    hireDate: e.hireDate,
    resignDate: e.resignDate,
    incomeType: e.incomeType,
    payScheme: e.payScheme,
    // 위탁 여부를 문서가 스스로 가린다(임금공제 동의서의 4대보험 문구 등) — 빠지면 비율제 근로자가
    // 위탁으로, 시급제 위탁이 근로자로 읽힌다
    isContractor: e.isContractor ?? false,
    ratioEmployee: e.ratioEmployee ?? false,
    baseWage: e.baseWage,
    positionAllow: e.positionAllow,
    mealAllow: e.mealAllow,
    carAllow: e.carAllow,
    schedule: e.schedule,
    breakPaid: e.breakPaid ?? false,
    retentionBank: e.retentionBank ?? null,
    retentionAccount: e.retentionAccount ?? null,
  };
}

export function contractToDoc(ct: any): DocContract {
  return {
    stage: ct.stage,
    templateKey: ct.templateKey,
    startDate: ct.startDate,
    endDate: ct.endDate,
    isProbation: ct.isProbation,
    probationMonths: ct.probationMonths,
    // 수습기간 급여 — 있으면 근로계약서 제1조·제4조에 찍힌다(lib/probation-pay.ts)
    probationWage: ct.probationWage ?? null,
    baseWage: ct.baseWage,
    positionAllow: ct.positionAllow,
    mealAllow: ct.mealAllow,
    carAllow: ct.carAllow,
    ratioPercent: ct.ratioPercent,
    ratioMinGuarantee: ct.ratioMinGuarantee ?? null,
    ratioEmployee: ct.ratioEmployee ?? false,
    ratioWageCap: ct.ratioWageCap ?? null,
    incThreshold: ct.incThreshold,
    incPerStudent: ct.incPerStudent,
    incRevenuePercent: ct.incRevenuePercent,
    incScope: ct.incScope,
    incCountMethod: ct.incCountMethod,
    incTiers: ct.incTiers ?? null,
    isContractor: ct.isContractor ?? false,
    // 계약의 세무구분·4대보험 기준 시급 — 3.3% 시급제 근로계약서 제4조의 문구가 이 둘로 정해진다
    incomeType: ct.incomeType ?? null,
    insuredHourlyWage: ct.insuredHourlyWage ?? null,
    // 4대보험 기준 월 급여 총액 — 교수부의 3.3% 월급제·인센티브 근로계약서 제4조(v1.78.0)
    insuredMonthlyWage: ct.insuredMonthlyWage ?? null,
    fixedBaseHours: ct.fixedBaseHours,
    fixedOtHours: ct.fixedOtHours,
    fixedNightHours: ct.fixedNightHours,
    nonCompetePay: ct.nonCompetePay ?? null,
    nonCompeteRatio: ct.nonCompeteRatio ?? null,
  };
}

/** 단일 직원의 월 급여 계산 (저장 X) */
export async function previewPayroll(employeeId: number, month: MonthlyInput) {
  const emp = await prisma.employee.findUnique({ where: { id: employeeId } });
  if (!emp) throw new Error("직원을 찾을 수 없습니다");
  const [rates, tax] = await Promise.all([getActiveRates(), getTaxTable()]);
  const result = computePayroll(empToPayInput(emp), month, rates, tax);
  return { emp, result };
}

/** 연차 현황 요약 (본래 연차 + 대휴보상연차, DB 트랜잭션 기반) */
export async function leaveSummaryFor(employeeId: number, asOf: Date = new Date()) {
  const emp = await prisma.employee.findUnique({ where: { id: employeeId } });
  if (!emp) throw new Error("직원을 찾을 수 없습니다");
  // **퇴직자는 퇴사일에 멈춘 값으로 본다** — 오늘 기준이면 근속이 계속 자라 연차 기간이
  // 다음 해로 넘어가고 발생·잔여가 실제와 어긋난다. 연차 화면 명단(app/(app)/leave)과
  // 같은 규칙이라 표와 상세가 같은 숫자를 보여준다.
  if (emp.resignDate && emp.resignDate < asOf) asOf = emp.resignDate;
  const txns = await prisma.leaveTransaction.findMany({ where: { employeeId } });
  const leaveTxns: LeaveTxn[] = txns.map((t) => ({
    date: t.date,
    days: t.days,
    type: t.type as any,
    category: (t as any).category ?? "STATUTORY",
    note: t.note ?? undefined,
  }));
  // 주 소정근로시간이 15시간 미만이면 법정 연차가 발생하지 않는다(근로기준법 §18③).
  // 계약상 별도로 정한 경우 Employee.leaveEligible 로 덮어쓴다.
  const { weeklyContractual } = computeWeeklyHours(parseSchedule(emp.schedule));
  const eligible = isLeaveEligible(weeklyContractual, (emp as any).leaveEligible);
  return {
    emp,
    summary: summarizeLeave(emp.hireDate, asOf, leaveTxns, { eligible }),
    comp: summarizeComp(leaveTxns, asOf),
    weeklyContractual,
  };
}

export function invalidateTaxCache() {
  _taxCache = null;
}
