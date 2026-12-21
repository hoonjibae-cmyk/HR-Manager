import { NextResponse } from "next/server";
import { logActivity } from "@/lib/activity";
import { prisma } from "@/lib/db";
import { isAuthed } from "@/lib/auth";
import { refreshEmployeeCard, templateKeyOf } from "@/lib/contracts";
import { parseSchedule } from "@/lib/constants";
import { PROBATION_MONTHS, probationEndYmd } from "@/lib/probation";
import { resolveProbationWage } from "@/lib/probation-pay";
import { normalizeRatioTerms } from "@/lib/ratio-employee";
import { bizIncomeAccountError } from "@/lib/bank-account";
import {
  defaultIncomeType,
  resolveInsuredWage,
  insuredWageApplies,
  INSURED_WAGE_REQUIRED_MESSAGE,
  resolveInsuredMonthly,
  insuredMonthlyApplies,
  INSURED_MONTHLY_REQUIRED_MESSAGE,
} from "@/lib/insured-wage";
import {
  contractorIncomeType,
  contractorProbation,
  defaultsToServiceContract,
  serviceContractApplies,
} from "@/lib/service-contract";
import {
  resolveNonCompetePay,
  nonCompeteRequired,
  resolveNonCompeteRatio,
  nonCompeteRatioRequired,
  ratioPctLabel,
  NON_COMPETE_REQUIRED_MESSAGE,
  nonCompeteRatioRequiredMessage,
} from "@/lib/non-compete";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await isAuthed())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const emps = await prisma.employee.findMany({ orderBy: { empNo: "asc" } });
  return NextResponse.json(emps);
}

export async function POST(req: Request) {
  if (!(await isAuthed())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await req.json();

  // 사업소득용 계좌 — 은행·계좌번호가 한쪽만 오면 받지 않는다(화면과 같은 함수. 이체 파일은 그런 계좌로 보내지 않는다)
  const bizAcctErr = bizIncomeAccountError({
    bank: body.bizIncomeBank,
    account: body.bizIncomeAccount,
    holder: body.bizIncomeHolder,
  });
  if (bizAcctErr) return NextResponse.json({ error: bizAcctErr }, { status: 400 });

  // 사번 자동 생성
  let empNo = body.empNo;
  if (!empNo) {
    const last = await prisma.employee.findFirst({ orderBy: { id: "desc" } });
    const n = (last?.id ?? 0) + 1;
    empNo = `E${String(n).padStart(3, "0")}`;
  }

  const data: any = {
    empNo,
    name: body.name,
    rrn: body.rrn || null,
    birth: body.birth || null,
    department: body.department || null,
    position: body.position || null,
    duty: body.duty || null,
    address: body.address || null,
    phone: body.phone || null,
    email: body.email || null,
    workEmail: body.workEmail || null,
    slackUserId: body.slackUserId || null,
    bankName: body.bankName || null,
    bankAccount: body.bankAccount || null,
    bankHolder: body.bankHolder || null,
    retentionBank: body.retentionBank || null,
    retentionAccount: body.retentionAccount || null,
    // 사업소득용 계좌 — 별도 사업장이 보내는 사업소득을 받는 통장(비율제 근로계약 + 근로소득 상한). 비면 급여 계좌
    bizIncomeBank: body.bizIncomeBank || null,
    bizIncomeAccount: body.bizIncomeAccount || null,
    bizIncomeHolder: body.bizIncomeHolder || null,
    hireDate: new Date(body.hireDate),
    resignDate: body.resignDate ? new Date(body.resignDate) : null,
    active: body.active ?? true,
    // 세무구분을 안 보내면 부서의 기본값 — 조교팀은 3.3%(사업소득), 그 밖은 4대보험
    incomeType: body.incomeType || defaultIncomeType(body.department),
    payScheme: body.payScheme || "MONTHLY",
    breakPaid: !!body.breakPaid,
    leaveEligible:
      body.leaveEligible === true ? true : body.leaveEligible === false ? false : null,
    baseWage: Number(body.baseWage) || 0,
    positionAllow: Number(body.positionAllow) || 0,
    mealAllow: Number(body.mealAllow) || 0,
    carAllow: Number(body.carAllow) || 0,
    dependents: Number(body.dependents) || 1,
    nonTaxTotal: Number(body.nonTaxTotal) || 0,
    parkingFee: Math.round(Number(body.parkingFee) || 0), // (−) 허용 = 매달 환급
    incThreshold: body.incThreshold != null && body.incThreshold !== "" ? Number(body.incThreshold) : null,
    incPerStudent: body.incPerStudent != null && body.incPerStudent !== "" ? Number(body.incPerStudent) : null,
    incRevenuePercent:
      body.incRevenuePercent != null && body.incRevenuePercent !== ""
        ? Number(body.incRevenuePercent)
        : null,
    ratioPercent: body.ratioPercent != null && body.ratioPercent !== "" ? Number(body.ratioPercent) : null,
    schedule: typeof body.schedule === "string" ? body.schedule : JSON.stringify(body.schedule || []),
  };

  // 완전비율제 초기 계약의 위탁/근로(4대보험)·근로소득 상한 — 신규 계약 작성과 같은 규칙.
  // 카드는 초기 계약을 비추는 거울이라 같은 값을 함께 적는다(비율제 근로자는 세무구분이 근로소득).
  // 위탁 체크칸을 보내지 않으면 부서의 기본값 — **조교팀 시급제는 위탁**(위탁용역업무계약 — v1.76.0), 그 밖은 근로계약.
  // 화면은 늘 값을 보낸다(관리자가 끄면 근로계약).
  const ratio = normalizeRatioTerms({
    payScheme: data.payScheme,
    ratioEmployee: body.ratioEmployee === true,
    ratioWageCap: body.ratioWageCap,
    isContractor:
      typeof body.isContractor === "boolean"
        ? body.isContractor
        : defaultsToServiceContract(data.department, data.payScheme),
  });
  if (ratio.error) return NextResponse.json({ error: ratio.error }, { status: 400 });
  data.isContractor = ratio.isContractor;
  data.ratioEmployee = ratio.ratioEmployee;
  data.ratioWageCap = ratio.ratioWageCap;
  if (ratio.incomeType) data.incomeType = ratio.incomeType;
  // 시급제·월급제 위탁은 사업소득(3.3%) — 저장값부터 맞춘다(엔진은 위탁이면 어차피 3.3%)
  data.incomeType = contractorIncomeType({
    payScheme: data.payScheme,
    isContractor: ratio.isContractor,
    incomeType: data.incomeType,
  });

  // 초기 계약의 경업금지 보상금 — 교수부 월급제·인센티브는 필수(신규 계약 작성과 같은 규칙).
  // 카드(data.nonCompetePay)는 초기 계약을 비추는 거울이라 계약을 만들 때만 같이 적는다.
  const ncShape = { payScheme: data.payScheme, isContractor: ratio.isContractor, ratioEmployee: ratio.ratioEmployee };
  const nc = body.createContract
    ? resolveNonCompetePay({
        raw: body.nonCompetePay,
        fallback: null,
        ...ncShape,
        terms: { ...data, schedule: parseSchedule(data.schedule) },
      })
    : { value: null, error: null };
  if (nc.error) return NextResponse.json({ error: nc.error }, { status: 400 });
  const ncRequired = !!body.createContract && nonCompeteRequired(data.department, ncShape);
  // 완전비율제 초기 계약 — 매출에 곱하는 보상금 비율. 위탁은 언제나, 비율제 근로계약은 교수부만 필수
  // (신규 계약 작성과 같은 규칙)
  const ncr = body.createContract
    ? resolveNonCompeteRatio({
        raw: body.nonCompeteRatio,
        fallback: null,
        payScheme: data.payScheme,
        ratioPercent: data.ratioPercent,
        ratioEmployee: ratio.ratioEmployee,
      })
    : { value: null, error: null };
  if (ncr.error) return NextResponse.json({ error: ncr.error }, { status: 400 });
  const ncrRequired =
    !!body.createContract &&
    nonCompeteRatioRequired({ payScheme: data.payScheme, ratioEmployee: ratio.ratioEmployee }, data.department);
  const missing = (ncRequired && !nc.value) || (ncrRequired && !ncr.value);
  const skipNonCompete = missing && body.skipNonCompete === true;
  if (missing && !skipNonCompete)
    return NextResponse.json(
      {
        error: ncrRequired ? nonCompeteRatioRequiredMessage(ratio.ratioEmployee) : NON_COMPETE_REQUIRED_MESSAGE,
        code: "NON_COMPETE_REQUIRED",
      },
      { status: 400 }
    );
  data.nonCompetePay = nc.value;
  data.nonCompeteRatio = ncr.value;

  // 초기 계약의 4대보험 기준 시급 — **조교팀**의 3.3% 시급제 근로계약만이고, 대상이면 필수다(신규 계약 작성과
  // 같은 규칙). 카드에는 거울이 없다 — 계약에만 적는다.
  const insuredShape = { payScheme: data.payScheme, incomeType: data.incomeType, isContractor: ratio.isContractor };
  const iw = body.createContract
    ? resolveInsuredWage({
        department: data.department,
        raw: body.insuredHourlyWage ?? null,
        fallback: null,
        ...insuredShape,
      })
    : { value: null, error: null };
  if (iw.error) return NextResponse.json({ error: iw.error }, { status: 400 });
  // 초기 계약의 4대보험 기준 월 급여 총액 — **교수부**의 3.3% 월급제·월급+인센티브 근로계약만이고, 대상이면 필수다
  // (v1.78.0 — 신규 계약 작성과 같은 규칙). 급여형태가 갈라 위의 시급과 한 계약에 함께 걸리지 않는다.
  const im = body.createContract
    ? resolveInsuredMonthly({
        department: data.department,
        raw: body.insuredMonthlyWage ?? null,
        fallback: null,
        ...insuredShape,
      })
    : { value: null, error: null };
  if (im.error) return NextResponse.json({ error: im.error }, { status: 400 });
  const iwMissing = !!body.createContract && insuredWageApplies(data.department, insuredShape) && !iw.value;
  const imMissing = !!body.createContract && insuredMonthlyApplies(data.department, insuredShape) && !im.value;
  const skipInsuredWage = (iwMissing || imMissing) && body.skipInsuredWage === true;
  if ((iwMissing || imMissing) && !skipInsuredWage)
    return NextResponse.json(
      iwMissing
        ? { error: INSURED_WAGE_REQUIRED_MESSAGE, code: "INSURED_WAGE_REQUIRED" }
        : { error: INSURED_MONTHLY_REQUIRED_MESSAGE, code: "INSURED_MONTHLY_REQUIRED" },
      { status: 400 }
    );

  // 초기 계약의 수습 조항과 **수습기간 급여**(v1.83.0) — 수습기간의 급여를 원래 급여와 다르게 정한 계약만 금액을 적는다.
  // 위탁 계약에는 수습이 없다(위탁계약서에 조항이 없고 수습 종료 알림도 위탁을 뺀다). 수습을 끄거나 대상이 아닌
  // 계약(위탁·완전비율제)이면 값을 남기지 않는다 — 신규 계약 작성·조건 수정과 같은 함수다.
  const isProbation = contractorProbation(ratio.isContractor, body.isProbation ?? true);
  const pw = body.createContract
    ? resolveProbationWage({
        raw: body.probationWage ?? null,
        fallback: null,
        shape: {
          payScheme: data.payScheme,
          isContractor: ratio.isContractor,
          ratioEmployee: ratio.ratioEmployee,
          isProbation,
        },
        terms: {
          payScheme: data.payScheme,
          baseWage: data.baseWage,
          positionAllow: data.positionAllow,
          mealAllow: data.mealAllow,
          carAllow: data.carAllow,
          nonCompetePay: nc.value,
          schedule: parseSchedule(data.schedule),
        },
      })
    : { value: null, error: null };
  if (pw.error) return NextResponse.json({ error: pw.error }, { status: 400 });

  try {
    const emp = await prisma.employee.create({ data });
    // 초기 계약 생성 (선택)
    if (body.createContract) {
      await prisma.contract.create({
        data: {
          employeeId: emp.id,
          stage: body.contractStage || "SHORT_TERM_1",
          templateKey: templateKeyOf(emp.payScheme),
          incomeType: emp.incomeType,
          startDate: emp.hireDate,
          endDate: body.contractEnd ? new Date(body.contractEnd) : null,
          isProbation,
          probationMonths: PROBATION_MONTHS,
          probationWage: pw.value,
          baseWage: emp.baseWage,
          positionAllow: emp.positionAllow,
          mealAllow: emp.mealAllow,
          carAllow: emp.carAllow,
          nonCompetePay: nc.value,
          incThreshold: emp.incThreshold,
          incPerStudent: emp.incPerStudent,
          incRevenuePercent: emp.incRevenuePercent,
          ratioPercent: emp.ratioPercent,
          nonCompeteRatio: ncr.value,
          insuredHourlyWage: iw.value,
          insuredMonthlyWage: im.value,
          isContractor: ratio.isContractor,
          ratioEmployee: ratio.ratioEmployee,
          ratioWageCap: ratio.ratioWageCap,
          status: "ACTIVE",
        },
      });
      // 수습기간 급여가 있으면 카드를 '오늘 시점 조건' 으로 다시 맞춘다 — 입사일이 이미 지났으면 카드는 수습 급여를
      // 비춘다(입사 전이면 지배 계약이 없어 그대로 두고, 입사일에 크론이 맞춘다)
      if (pw.value) await refreshEmployeeCard(emp.id);
    }
    await logActivity({
      action: "EMPLOYEE_CREATE",
      employeeId: emp.id,
      target: emp.name,
      summary:
        `직원 ${emp.name}(${emp.empNo})을 등록했습니다.` +
        (nc.value ? ` 초기 계약 경업금지 보상금 월 ${nc.value.toLocaleString()}원.` : "") +
        (ncr.value ? ` 초기 계약 경업금지 보상금 매출의 ${ratioPctLabel(ncr.value)}.` : "") +
        (ratio.ratioEmployee
          ? ` 비율제 근로계약(4대보험)${
              ratio.ratioWageCap ? ` · 근로소득 상한 월 ${ratio.ratioWageCap.toLocaleString()}원` : ""
            }.`
          : "") +
        (pw.value
          ? ` 초기 계약 수습기간 급여 ${pw.value.toLocaleString()}원(원래 ${emp.baseWage.toLocaleString()}원 · 수습 ~${
              probationEndYmd(emp.hireDate.toISOString().slice(0, 10), PROBATION_MONTHS) ?? "?"
            }).`
          : "") +
        (skipNonCompete
          ? ncrRequired && !ratio.ratioEmployee
            ? ` 위탁 초기 계약이지만 경업금지 보상금 없이 작성했습니다(관리자 선택).`
            : ` 교수부 초기 계약이지만 경업금지 조항 없이 작성했습니다(관리자 선택).`
          : "") +
        (iw.value
          ? ` 초기 계약 3.3% 기준 시급 ${emp.baseWage.toLocaleString()}원 · 4대보험 기준 시급 ${iw.value.toLocaleString()}원.`
          : "") +
        (im.value
          ? ` 초기 계약 3.3% 기준 월 급여 총액 ${emp.baseWage.toLocaleString()}원 · 4대보험 기준 월 급여 총액 ${im.value.toLocaleString()}원.`
          : "") +
        (skipInsuredWage
          ? iwMissing
            ? ` 조교팀 3.3% 초기 계약이지만 4대보험 기준 시급 없이 작성했습니다(관리자 선택).`
            : ` 교수부 3.3% 초기 계약이지만 4대보험 기준 월 급여 총액 없이 작성했습니다(관리자 선택).`
          : "") +
        (body.createContract &&
        serviceContractApplies({ payScheme: data.payScheme, isContractor: ratio.isContractor, ratioEmployee: ratio.ratioEmployee })
          ? ` 초기 계약 위탁용역업무계약(시급제 위탁).`
          : ""),
      meta: {
        department: emp.department,
        hireDate: emp.hireDate,
        nonCompetePay: nc.value,
        nonCompeteRatio: ncr.value,
        ...(iw.value ? { insuredHourlyWage: iw.value } : {}),
        ...(im.value ? { insuredMonthlyWage: im.value } : {}),
        ...(pw.value ? { probationWage: pw.value } : {}),
        ...(skipNonCompete ? { skipNonCompete: true } : {}),
        ...(skipInsuredWage ? { skipInsuredWage: true } : {}),
      },
    });
    return NextResponse.json(emp, { status: 201 });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 400 });
  }
}
