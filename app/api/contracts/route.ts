import { NextResponse } from "next/server";
import { normalizeTiers, tiersError } from "@/lib/incentive-tiers";
import { normalizeIncCount } from "@/lib/student-headcount";
import { logActivity } from "@/lib/activity";
import { prisma } from "@/lib/db";
import { isAuthed } from "@/lib/auth";
import { templateKeyOf, normalizeContractTimeline, refreshEmployeeCard } from "@/lib/contracts";
import { parseSchedule } from "@/lib/constants";
import { parseProbationMonths, PROBATION_MONTHS } from "@/lib/probation";
import { resolveProbationWage } from "@/lib/probation-pay";
import { normalizeRatioTerms } from "@/lib/ratio-employee";
import {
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
  renewalContractorDefault,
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

/**
 * 신규 계약 생성 — 보수조건을 바꾸는 유일한 경로.
 * 직전 계약은 '새 계약 시작일 −1일' 로 닫아 날짜 빈틈이 생기지 않게 한다(이력은 유지).
 * 직원 카드는 계약이 아니라 '오늘 시점 지배 계약' 을 비추므로, 미래 시작 계약을 만들어도
 * 발효일 전까지는 카드·급여에 반영되지 않는다.
 */
export async function POST(req: Request) {
  if (!(await isAuthed())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await req.json();

  const employeeId = Number(body.employeeId);
  if (!employeeId) return NextResponse.json({ error: "employeeId 필요" }, { status: 400 });
  if (!body.startDate) return NextResponse.json({ error: "계약 시작일 필요" }, { status: 400 });

  const emp = await prisma.employee.findUnique({ where: { id: employeeId } });
  if (!emp) return NextResponse.json({ error: "직원을 찾을 수 없습니다" }, { status: 404 });

  const startDate = new Date(body.startDate);
  if (startDate < emp.hireDate)
    return NextResponse.json(
      { error: "계약 시작일이 입사일보다 빠릅니다." },
      { status: 400 }
    );

  const endDate = body.endDate ? new Date(body.endDate) : null;
  if (endDate && endDate < startDate)
    return NextResponse.json({ error: "계약 종료일이 시작일보다 빠릅니다." }, { status: 400 });

  const dup = await prisma.contract.findFirst({
    where: { employeeId, startDate, status: { not: "DRAFT" } },
  });
  if (dup)
    return NextResponse.json(
      { error: `같은 날(${body.startDate}) 시작하는 계약이 이미 있습니다. 기존 계약을 수정하세요.` },
      { status: 400 }
    );

  const payScheme = body.payScheme || emp.payScheme;
  const askedIncome =
    body.incomeType === "EMPLOYEE" || body.incomeType === "FREELANCE" ? body.incomeType : emp.incomeType;
  // 완전비율제의 위탁/근로(4대보험)와 근로소득 상한 — 보내지 않으면 지금 카드(지배 계약)의 값을 잇는다.
  // 위탁 체크칸을 보내지 않으면 *신규 계약 작성* 화면과 같은 기본값 — 지금 계약이 위탁이면 잇고, 조교팀의 3.3%
  // 시급제 근로계약이면 위탁(위탁용역업무계약 — v1.76.0). 화면은 늘 값을 보낸다.
  const ratio = normalizeRatioTerms(
    {
      payScheme,
      ratioEmployee: body.ratioEmployee,
      ratioWageCap: body.ratioWageCap,
      isContractor:
        body.isContractor != null
          ? !!body.isContractor
          : renewalContractorDefault({
              department: emp.department,
              payScheme,
              incomeType: askedIncome,
              isContractor: (emp as any).isContractor,
            }),
    },
    { ratioEmployee: (emp as any).ratioEmployee, ratioWageCap: (emp as any).ratioWageCap }
  );
  if (ratio.error) return NextResponse.json({ error: ratio.error }, { status: 400 });
  // 시급제·월급제 위탁은 사업소득(3.3%)으로 맞춘다(엔진은 위탁이면 어차피 3.3% — 저장값부터 맞춰 둔다)
  const incomeType = contractorIncomeType({
    payScheme,
    isContractor: ratio.isContractor,
    incomeType: ratio.incomeType ?? askedIncome,
  });
  const num = (v: any, fallback: number) =>
    v != null && v !== "" && !Number.isNaN(Number(v)) ? Number(v) : fallback;
  const numOrNull = (v: any, fallback: number | null) =>
    v === undefined ? fallback : v === null || v === "" ? null : Number(v);

  // 금액 조건 — 경업금지 보상금 검사가 '떼고 남는 기본급' 을 봐야 해서 저장 전에 먼저 정한다
  const wage = {
    baseWage: num(body.baseWage, emp.baseWage),
    positionAllow: num(body.positionAllow, emp.positionAllow),
    mealAllow: num(body.mealAllow, emp.mealAllow),
    carAllow: num(body.carAllow, emp.carAllow),
    fixedBaseHours: numOrNull(body.fixedBaseHours, emp.fixedBaseHours),
    fixedOtHours: numOrNull(body.fixedOtHours, emp.fixedOtHours),
    fixedNightHours: numOrNull(body.fixedNightHours, emp.fixedNightHours),
  };
  // 위탁계약(프리랜서) — 주휴·연차·퇴직금·4대보험 미적용. 완전비율제는 계약 형태가 정한다
  const isContractor = ratio.isContractor;
  const ratioEmployee = ratio.ratioEmployee;

  // 인센티브의 구간표·산정 방식 — 월급+인센티브 계약에만 남긴다(화면·서버가 같은 검사 함수를 쓴다)
  const incentiveScheme = payScheme === "INCENTIVE";
  if (incentiveScheme) {
    const tierProblem = tiersError(body.incTiers);
    if (tierProblem) return NextResponse.json({ error: tierProblem }, { status: 400 });
  }
  const incTiers = incentiveScheme ? normalizeTiers(body.incTiers) : null;
  const incCount = normalizeIncCount({
    incentive: incentiveScheme,
    incScope: body.incScope,
    incCountMethod: body.incCountMethod,
  });

  // 경업금지 보상금 — 월급제·인센티브 근로계약만. **교수부는 새 계약마다 반드시 적는다**
  // (근로계약서에 경업금지 조항이 들어가는 조건이다). 옛 계약을 옮겨 적는 경우처럼 조항을 넣지
  // 않을 때는 화면에서 명시적으로 체크해야 하고(skipNonCompete), 작업 이력에 남는다.
  const nc = resolveNonCompetePay({
    raw: body.nonCompetePay,
    fallback: (emp as any).nonCompetePay ?? null,
    payScheme,
    isContractor,
    terms: { ...wage, schedule: parseSchedule(emp.schedule) },
  });
  if (nc.error) return NextResponse.json({ error: nc.error }, { status: 400 });
  const ncRequired = nonCompeteRequired(emp.department, { payScheme, isContractor, ratioEmployee });
  // 완전비율제는 금액이 아니라 **매출에 곱하는 비율**로 정한다 — 위탁은 새 계약마다 필수(부서 무관),
  // 비율제 근로계약은 교수부만 필수(월급제 교수부와 같은 규칙). 위탁·임금 비율과 합쳐 매출의 100% 를 넘으면 거른다.
  const ratioPercent = numOrNull(body.ratioPercent, emp.ratioPercent);
  const ncr = resolveNonCompeteRatio({
    raw: body.nonCompeteRatio,
    fallback: (emp as any).nonCompeteRatio ?? null,
    payScheme,
    ratioPercent,
    ratioEmployee,
  });
  if (ncr.error) return NextResponse.json({ error: ncr.error }, { status: 400 });
  // 수습 개월 — 화면은 보내지 않아 현행 기본값(3개월)이 들어간다. API 를 직접 부른 값만 거른다
  const probation = parseProbationMonths(body.probationMonths, PROBATION_MONTHS);
  if (probation.error) return NextResponse.json({ error: probation.error }, { status: 400 });
  // 수습 조항과 **수습기간 급여**(v1.83.0) — 수습기간의 급여를 원래 급여와 다르게 정한 계약만 금액을 적는다.
  // 위탁 계약에는 수습이 없다. 새 계약은 앞 계약의 수습기간 급여를 잇지 않는다(수습은 그 계약에 딸린 것이다).
  const isProbation = contractorProbation(isContractor, !!body.isProbation);
  const pw = resolveProbationWage({
    raw: body.probationWage ?? null,
    fallback: null,
    shape: { payScheme, isContractor, ratioEmployee, isProbation },
    terms: { payScheme, ...wage, nonCompetePay: nc.value, schedule: parseSchedule(emp.schedule) },
  });
  if (pw.error) return NextResponse.json({ error: pw.error }, { status: 400 });
  const ncrRequired = nonCompeteRatioRequired({ payScheme, ratioEmployee }, emp.department);
  const missing = (ncRequired && !nc.value) || (ncrRequired && !ncr.value);
  const skipNonCompete = missing && body.skipNonCompete === true;
  if (missing && !skipNonCompete)
    return NextResponse.json(
      {
        error: ncrRequired ? nonCompeteRatioRequiredMessage(ratioEmployee) : NON_COMPETE_REQUIRED_MESSAGE,
        code: "NON_COMPETE_REQUIRED",
      },
      { status: 400 }
    );

  // 4대보험 기준 시급 — **조교팀**의 3.3% 시급제 근로계약만(다른 부서는 대상이 아니라 넘어온 값도 버린다).
  // 대상이면 **새 계약마다 반드시 적는다**(계약서 제4조에 「4대보험으로 진행할 경우의 시급」으로 찍힌다).
  // 넣지 않으려면 화면에서 명시적으로 체크해야 하고(skipInsuredWage) 작업 이력에 남는다.
  // 요청에 없으면 지금 적용 중인 계약의 값을 잇는다.
  //
  // **교수부**의 3.3% 월급제·월급+인센티브 근로계약은 같은 틀의 월급제 짝 — 4대보험 기준 월 급여 총액(v1.78.0).
  // 계약서 제4조에 「4대보험에 가입(전환)하거나 소급하여 적용되는 경우에는 위 금액이 아니라 아래의 4대보험 기준 월 지급
  // 총액을 기준급여로 하여 진행한다」로 찍힌다. 같은 규칙(새 계약마다 필수 · 같은 skipInsuredWage 로 뺀다)이고,
  // 급여형태가 갈라 한 계약에 둘이 함께 걸리지 않는다.
  const prevTerms =
    body.insuredHourlyWage === undefined || body.insuredMonthlyWage === undefined
      ? await prisma.contract.findFirst({
          where: { employeeId, status: { not: "DRAFT" }, startDate: { lte: startDate } },
          orderBy: [{ startDate: "desc" }, { id: "desc" }],
          select: { insuredHourlyWage: true, insuredMonthlyWage: true },
        })
      : null;
  const insuredShape = { payScheme, incomeType, isContractor };
  const iw = resolveInsuredWage({
    department: emp.department,
    raw: body.insuredHourlyWage,
    fallback: prevTerms?.insuredHourlyWage ?? null,
    ...insuredShape,
  });
  if (iw.error) return NextResponse.json({ error: iw.error }, { status: 400 });
  const im = resolveInsuredMonthly({
    department: emp.department,
    raw: body.insuredMonthlyWage,
    fallback: prevTerms?.insuredMonthlyWage ?? null,
    ...insuredShape,
  });
  if (im.error) return NextResponse.json({ error: im.error }, { status: 400 });
  const iwMissing = insuredWageApplies(emp.department, insuredShape) && !iw.value;
  const imMissing = insuredMonthlyApplies(emp.department, insuredShape) && !im.value;
  const skipInsuredWage = (iwMissing || imMissing) && body.skipInsuredWage === true;
  if ((iwMissing || imMissing) && !skipInsuredWage)
    return NextResponse.json(
      iwMissing
        ? { error: INSURED_WAGE_REQUIRED_MESSAGE, code: "INSURED_WAGE_REQUIRED" }
        : { error: INSURED_MONTHLY_REQUIRED_MESSAGE, code: "INSURED_MONTHLY_REQUIRED" },
      { status: 400 }
    );

  try {
    // 1) 새 계약
    const contract = await prisma.contract.create({
      data: {
        employeeId,
        stage: body.stage || "RENEWAL_1",
        templateKey: templateKeyOf(payScheme),
        incomeType,
        startDate,
        endDate,
        // 위탁 계약에는 수습이 없다(위탁계약서에 조항이 없고 수습 종료 알림도 위탁을 뺀다)
        isProbation,
        probationMonths: probation.value,
        probationWage: pw.value,
        baseWage: wage.baseWage,
        positionAllow: wage.positionAllow,
        mealAllow: wage.mealAllow,
        carAllow: wage.carAllow,
        nonCompetePay: nc.value,
        // 구간표가 있는 계약은 구간표로만 산정한다 — 기준 인원·기준금액을 함께 두지 않는다(어느 쪽으로
        // 계산했는지 계약서만 보고 알 수 없게 된다).
        incThreshold: incTiers ? null : numOrNull(body.incThreshold, emp.incThreshold),
        incPerStudent: incTiers ? null : numOrNull(body.incPerStudent, emp.incPerStudent),
        incRevenuePercent: numOrNull(body.incRevenuePercent, emp.incRevenuePercent),
        // 인원 기준 인센티브의 산정 대상(담당 원생 · 학원 전체)과 인원 산정 방식(매월 15일 현재 · 회차 비례).
        // 정리 규칙은 normalizeIncCount 한곳 — 조건 수정·직원 등록과 같다.
        incScope: incCount.incScope,
        incCountMethod: incCount.incCountMethod,
        incTiers: incTiers ?? undefined,
        ratioPercent,
        ratioMinGuarantee: numOrNull(body.ratioMinGuarantee, emp.ratioMinGuarantee),
        nonCompeteRatio: ncr.value,
        insuredHourlyWage: iw.value,
        insuredMonthlyWage: im.value,
        isContractor,
        ratioEmployee,
        ratioWageCap: ratio.ratioWageCap,
        fixedBaseHours: wage.fixedBaseHours,
        fixedOtHours: wage.fixedOtHours,
        fixedNightHours: wage.fixedNightHours,
        status: "ACTIVE",
        note: body.note || null,
      },
    });

    // 2) 이력 전체를 다시 맞춘다 — 앞 계약을 '새 계약 시작일 −1일' 로 닫고,
    //    끝난 계약은 EXPIRED 로 내린다 (과거 날짜로 끼워 넣은 계약도 함께 정리)
    const fixes = await normalizeContractTimeline(employeeId);
    const closed = fixes.filter((f) => f.endDate !== undefined).map((f) => f.id);

    // 3) 직책·업무는 계약서 본문에 쓰이므로 카드에도 반영 (보수조건 아님)
    const personal: any = {};
    if (body.position !== undefined) personal.position = body.position || null;
    if (body.duty !== undefined) personal.duty = body.duty || null;
    if (Object.keys(personal).length)
      await prisma.employee.update({ where: { id: employeeId }, data: personal });

    // 4) 카드를 '오늘 시점 지배 계약' 으로 갱신
    await refreshEmployeeCard(employeeId);

    await logActivity({
      action: "CONTRACT_CREATE",
      employeeId,
      target: emp.name,
      summary:
        `${emp.name}의 신규 계약을 작성했습니다 (${body.startDate} 시작).` +
        (nc.value ? ` 경업금지 보상금 월 ${nc.value.toLocaleString()}원.` : "") +
        (ncr.value ? ` 경업금지 보상금 매출의 ${ratioPctLabel(ncr.value)}.` : "") +
        (pw.value
          ? ` 수습기간 급여 ${pw.value.toLocaleString()}원(원래 ${wage.baseWage.toLocaleString()}원 · ${probation.value}개월).`
          : "") +
        (ratioEmployee
          ? ` 비율제 근로계약(4대보험)${
              ratio.ratioWageCap ? ` · 근로소득 상한 월 ${ratio.ratioWageCap.toLocaleString()}원(초과분 별도 사업장 사업소득)` : ""
            }.`
          : "") +
        (skipNonCompete
          ? ncrRequired && !ratioEmployee
            ? ` 위탁계약이지만 경업금지 보상금 없이 작성했습니다(관리자 선택).`
            : ` 교수부 계약이지만 경업금지 조항 없이 작성했습니다(관리자 선택).`
          : "") +
        (iw.value
          ? ` 3.3% 기준 시급 ${wage.baseWage.toLocaleString()}원 · 4대보험 기준 시급 ${iw.value.toLocaleString()}원.`
          : "") +
        (im.value
          ? ` 3.3% 기준 월 급여 총액 ${wage.baseWage.toLocaleString()}원 · 4대보험 기준 월 급여 총액 ${im.value.toLocaleString()}원.`
          : "") +
        (skipInsuredWage
          ? iwMissing
            ? ` 조교팀 3.3% 계약이지만 4대보험 기준 시급 없이 작성했습니다(관리자 선택).`
            : ` 교수부 3.3% 계약이지만 4대보험 기준 월 급여 총액 없이 작성했습니다(관리자 선택).`
          : "") +
        (serviceContractApplies({ payScheme, isContractor, ratioEmployee })
          ? ` 위탁용역업무계약(시급제 위탁)${(emp as any).isContractor ? "" : " — 근로계약에서 위탁으로 바꿔 작성"}.`
          : "") +
        (closed.length ? ` 직전 계약 ${closed.length}건을 자동 종료했습니다.` : ""),
      meta: {
        contractId: contract.id,
        startDate: body.startDate,
        endDate: body.endDate ?? null,
        nonCompetePay: nc.value,
        nonCompeteRatio: ncr.value,
        ...(iw.value ? { insuredHourlyWage: iw.value } : {}),
        ...(im.value ? { insuredMonthlyWage: im.value } : {}),
        ...(ratioEmployee ? { ratioEmployee: true, ratioWageCap: ratio.ratioWageCap } : {}),
        ...(skipNonCompete ? { skipNonCompete: true } : {}),
        ...(skipInsuredWage ? { skipInsuredWage: true } : {}),
      },
    });
    return NextResponse.json({ ...contract, closedContractIds: closed }, { status: 201 });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 400 });
  }
}
