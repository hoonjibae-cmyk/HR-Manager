import Link from "next/link";
import { normalizeTiers, tierRangeLabel } from "@/lib/incentive-tiers";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { leaveSummaryFor } from "@/lib/repo";
import { PageHeader, Pill } from "@/components/ui";
import DocButton from "@/components/DocButton";
import {terminationCertificateType,certificateBlockReason,isFormerEmployee} from '@/lib/personnel-forms';
import NewContractForm from "@/components/NewContractForm";
import ContractEditForm from "@/components/ContractEditForm";
import {
  INCOME_TYPE_LABEL,
  CONTRACT_STAGE_LABEL,
  PAYROLL_STATUS_LABEL,
  parseSchedule,
  DAY_KO,
  isContractorContract,
  isRatioEmployee,
  paySchemeLabelOf,
} from "@/lib/constants";
import { won, wonUnit, ymd, kstTodayYmd } from "@/lib/format";
import { probationTimeline } from "@/lib/probation";
import {
  governingContract,
  displayContract,
  contractIssues,
  paySchemeOf,
  effectiveContractStatus,
} from "@/lib/contracts";
import ContractIssueNotice from "@/components/ContractIssueNotice";
import AttachmentBox from "@/components/AttachmentBox";
import EmployeeDeleteButton from "@/components/EmployeeDeleteButton";
import { nonCompeteRequired, nonCompeteRatioRequired, ratioPctLabel } from "@/lib/non-compete";
import { bizPayerMissing } from "@/lib/ratio-employee";
import { bizIncomeDestination, maskAccount } from "@/lib/bank-account";
import UnpaidLeaveCard from "@/components/UnpaidLeaveCard";
import { spanDays, leaveKindOf, leavePayBasisOf } from "@/lib/unpaid-leave";
import { leaveWageBasis } from "@/lib/payroll";
import { unpaidImpactsOfEmployee } from "@/lib/unpaid-leave-service";
import {
  insuredWageApplies,
  insuredMonthlyApplies,
  insuredMonthlyTotal,
  bizIncomeConfirmApplies,
  bizIncomeFinalAsOf,
  bizIncomeFinalBlock,
  BIZ_INCOME_CONFIRM_NOTE,
} from "@/lib/insured-wage";
import { probationPayOf, probationPayOn } from "@/lib/probation-pay";
import { certHours } from "@/lib/work-schedule-text";

export const dynamic = "force-dynamic";

export default async function EmployeeDetail({ params }: { params: { id: string } }) {
  const id = Number(params.id);
  const emp = await prisma.employee.findUnique({
    where: { id },
    include: {
      contracts: {
        orderBy: { startDate: "desc" },
        // ⚠ 스캔본 **본문(`data`)은 싣지 않는다** — 계약 6건에 수 MB 씩이면 화면이 통째로 느려진다
        include: {
          files: {
            // 올리다 만 파일은 목록에 내지 않는다 (열면 깨진 문서가 나온다)
            where: { complete: true },
            select: { id: true, name: true, mime: true, size: true, note: true, uploadedAt: true },
            orderBy: { uploadedAt: "asc" },
          },
        },
      },
      payrolls: { orderBy: [{ year: "desc" }, { month: "desc" }], take: 6 },
      documents: { orderBy: { createdAt: "desc" }, take: 6 },
      // 직원 서류함 — ⚠ 본문(`data`)은 싣지 않는다(한 화면에 수십 MB 가 딸려 온다)
      attachedFiles: {
        where: { complete: true },
        select: { id: true, name: true, mime: true, size: true, note: true, uploadedAt: true },
        orderBy: { uploadedAt: "asc" },
      },
      // 휴직·휴업(무급휴직·유급휴직·휴업) — 최근 것부터. 그 달 정상 급여가 역일수로 일할되고,
      // 유급휴직·휴업은 그 기간의 급여를 비율·금액으로 따로 지급한다(lib/unpaid-leave.ts)
      unpaidLeaves: { orderBy: [{ startDate: "desc" }, { id: "desc" }] },
    },
  });
  if (!emp) notFound();
  // 휴직이 걸친 달(그리고 휴직으로 일할해 산정해 둔 달)의 급여 상태 — 다시 산정해야 하는 달을 카드가 늘 띄운다.
  // 지우거나 옮긴 휴직의 옛 달도 잡는다(그 달 급여는 여전히 일할된 채라 덜 지급된 상태다).
  const unpaidImpacts = await unpaidImpactsOfEmployee(emp, emp.unpaidLeaves);

  const { summary, comp } = await leaveSummaryFor(id);
  const sched = parseSchedule(emp.schedule);
  // 별도 사업장 — 근로소득 상한을 둔 비율제 근로계약은 계약서 발급 때 그 사업장 명의의 용역위탁계약서가
  // 함께 나가고, 정보가 비면 발급이 막힌다. 계약 카드에서 미리 알린다(로고·인감 같은 큰 값은 읽지 않는다)
  const bizPayer = await prisma.company.findFirst({
    where: { id: 1 },
    select: { bizPayerName: true, bizPayerBizNo: true, bizPayerCeo: true, bizPayerAddress: true },
  });
  const bizMissing = bizPayerMissing(bizPayer);
  // 별도 사업장 지급분(사업소득)이 어느 통장으로 나가는지 — 사업소득용 계좌가 있으면 그쪽, 없으면 급여 계좌.
  // 이체 파일과 **같은 함수**로 가린다(화면은 '따로 나간다' 인데 파일은 급여 계좌로 나가는 일이 없게).
  // 근로소득 상한을 둔 계약 카드 가운데 **가장 최근 것 하나에만** 적는다 — 갱신 계약마다 같은 줄이 되풀이되지 않게.
  const bizDest = bizIncomeDestination(emp);
  const bizAccountNoteId = emp.contracts.find(
    (c) => c.templateKey === "RATIO" && c.ratioEmployee && (c.ratioWageCap ?? 0) > 0
  )?.id;

  // 보수조건은 계약이 정한다 — 카드는 '오늘 시점 지배 계약' 을 비추는 읽기 전용 뷰
  const now = new Date();
  const todayYmd = kstTodayYmd(now); // 수습 중 판정 — 계약 날짜와 같은 YYYY-MM-DD 로 비교한다
  const terminationType=terminationCertificateType(emp,todayYmd);
  const terminationBlock=terminationType?certificateBlockReason(emp,terminationType,todayYmd):null;
  const gov = governingContract(emp.contracts, now);
  // 보수 카드에 보여 줄 계약 — 지배 계약, **입사 전이면(시작한 계약이 없으면) 가장 먼저 시작할 계약**.
  // 직원 목록과 같은 규칙이다(`displayContract` — 표시 전용). 입사 전에는 카드가 계약을 따라가지 않아
  // (지배 계약이 없으면 카드를 고치지 않는다) 카드 값을 그대로 보이면 계약을 고쳐도 옛 조건이 남는다.
  const shown = displayContract(emp.contracts, now).contract;
  // 수습기간 급여 — 수습기간의 급여를 원래 급여와 다르게 정한 계약만(lib/probation-pay.ts). 보수 카드가 그 금액과
  // 기간을 함께 보여 주고, 오늘이 수습 중이면 '적용 중' 이라고 적는다(급여 산정·직원 카드가 그 금액을 쓴다).
  const shownProbationPay = shown ? probationPayOf(shown) : null;
  const shownProbationNow = shown ? probationPayOn(shown, todayYmd) : null;
  // 지금 지배 계약의 수습기간 급여 — 갱신 계약 폼의 기본 급여를 정할 때 쓴다(카드가 수습 급여를 비추고 있을 수 있다)
  const govProbationPay = gov ? probationPayOf(gov) : null;
  const issues = contractIssues(emp, emp.contracts, now);
  const terms = shown
    ? {
        payScheme: paySchemeOf(shown.templateKey),
        baseWage: shown.baseWage,
        positionAllow: shown.positionAllow,
        mealAllow: shown.mealAllow,
        carAllow: shown.carAllow,
        incThreshold: shown.incThreshold,
        incPerStudent: shown.incPerStudent,
        incRevenuePercent: shown.incRevenuePercent,
        ratioPercent: shown.ratioPercent,
        incomeType: shown.incomeType ?? emp.incomeType,
        nonCompetePay: shown.nonCompetePay ?? null,
        nonCompeteRatio: shown.nonCompeteRatio ?? null,
        isContractor: shown.isContractor,
        ratioEmployee: shown.ratioEmployee,
        ratioWageCap: shown.ratioWageCap ?? null,
        insuredHourlyWage: shown.insuredHourlyWage ?? null,
        insuredMonthlyWage: shown.insuredMonthlyWage ?? null,
        // 인센티브의 구간표·산정 대상·방식 — 계약 전용 값(카드에 거울이 없다)
        incTiers: normalizeTiers((shown as any).incTiers),
        incScope: ((shown as any).incScope ?? null) as string | null,
        incCountMethod: ((shown as any).incCountMethod ?? null) as string | null,
      }
    : {
        payScheme: emp.payScheme,
        baseWage: emp.baseWage,
        positionAllow: emp.positionAllow,
        mealAllow: emp.mealAllow,
        carAllow: emp.carAllow,
        incThreshold: emp.incThreshold,
        incPerStudent: emp.incPerStudent,
        incRevenuePercent: emp.incRevenuePercent,
        ratioPercent: emp.ratioPercent,
        incomeType: emp.incomeType,
        nonCompetePay: emp.nonCompetePay ?? null,
        nonCompeteRatio: emp.nonCompeteRatio ?? null,
        isContractor: emp.isContractor,
        ratioEmployee: emp.ratioEmployee,
        ratioWageCap: emp.ratioWageCap ?? null,
        incTiers: null as ReturnType<typeof normalizeTiers>,
        incScope: null as string | null,
        incCountMethod: null as string | null,
        // 카드에는 거울이 없다 — 계약에만 적는 값이다
        insuredHourlyWage: null as number | null,
        insuredMonthlyWage: null as number | null,
      };
  // 유급휴직·휴업의 원급여 재료(월 기준액 · 통상시급 · 1일 환산시간) — 휴직·휴업 카드가 「원급여의 70%」가
  // 얼마인지 미리 보여 준다(역일수 기준·소정근로일 기준 둘 다).
  // 보수 카드와 같은 계약(지배 계약, 입사 전이면 첫 계약)으로 낸 어림값이다 — 실제 산정은 그 달의 계약으로 한다.
  const leaveBasis = leaveWageBasis({
    payScheme: terms.payScheme as any,
    isContractor: terms.isContractor,
    ratioEmployee: terms.ratioEmployee,
    baseWage: terms.baseWage,
    positionAllow: terms.positionAllow,
    mealAllow: terms.mealAllow,
    carAllow: terms.carAllow,
    nonCompetePay: terms.nonCompetePay,
    schedule: sched,
    // 소정근로일 기준의 통상시급은 포괄임금 약정시간까지 봐야 급여 엔진과 같은 값이 된다 — 보수 카드와 같은 계약에서 읽는다
    fixedBaseHours: shown ? shown.fixedBaseHours ?? null : emp.fixedBaseHours,
    fixedOtHours: shown ? shown.fixedOtHours ?? null : emp.fixedOtHours,
    fixedNightHours: shown ? shown.fixedNightHours ?? null : emp.fixedNightHours,
  });
  // 비율제 근로계약(4대보험 근로자) — 같은 '완전비율제' 라도 위탁과 서식·공제·연차가 다르다
  const ratioWorker = isRatioEmployee(terms);
  // 3.3%(사업소득)로 진행하는 **근로계약자** — 「사업소득세 신청 확인서」를 발급하는 대상(위탁계약 강사는 받지
  // 않는다). 보수 카드와 같은 계약으로 본다. 서버(genBizIncomeConfirm)도 같은 함수로 다시 막는다.
  const bizConfirm = bizIncomeConfirmApplies(terms);
  // 계약 종료 시 확인서(v1.76.0) — **퇴사(예정)일 무렵의 계약**으로 3.3% 근로계약자인지 본다(서버와 같은 기준일 —
  // 퇴직자는 마지막 계약, 퇴사 예정자는 지금 계약). 퇴사(예정)일이 비면 버튼을 잠그고 까닭을 적는다(같은 판정).
  const finalShown = emp.resignDate
    ? displayContract(emp.contracts, bizIncomeFinalAsOf(emp.resignDate, now)).contract
    : shown;
  const bizFinal = bizIncomeConfirmApplies(
    finalShown
      ? {
          payScheme: paySchemeOf(finalShown.templateKey),
          incomeType: finalShown.incomeType ?? emp.incomeType,
          isContractor: finalShown.isContractor,
          ratioEmployee: finalShown.ratioEmployee,
        }
      : terms
  );
  const bizFinalBlock = bizIncomeFinalBlock(emp);
  // 이미 퇴직한 직원 — 계약 중 재확인·입사 시 양식은 뜻이 없어 계약 종료 시 확인서만 낸다(문서 발급 화면과 같다)
  const formerEmp = isFormerEmployee(emp, todayYmd);
  // **조교팀**의 3.3% 시급제 근로계약 — 계약서 제4조에 4대보험 기준 시급을 함께 적는 계약(lib/insured-wage.ts)
  const insuredApplies = insuredWageApplies(emp.department, terms);
  // **교수부**의 3.3% 월급제·월급+인센티브 근로계약 — 계약서 제4조에 4대보험 기준 월 지급 총액을 함께 적는 계약
  // (v1.78.0 — 위의 월급제 짝. 급여형태가 갈라 둘이 함께 참이 되지 않는다)
  const insuredMonthlyOn = insuredMonthlyApplies(emp.department, terms);
  // 확인서를 마지막으로 뽑은 날 — 누구에게 받았는지 헤아릴 때 쓴다(서명본은 인사서류함에 올린다)
  const [lastReconfirm, lastFinal] =
    bizConfirm || bizFinal
      ? await Promise.all(
          (["CONFIRM_BIZ_INCOME_RE", "CONFIRM_BIZ_INCOME_END"] as const).map((type) =>
            prisma.document.findFirst({
              where: { employeeId: id, type },
              orderBy: { createdAt: "desc" },
              select: { createdAt: true },
            })
          )
        )
      : [null, null];
  const isMonthlyScheme = terms.payScheme === "MONTHLY" || terms.payScheme === "INCENTIVE";
  const upcoming = emp.contracts
    .filter((c) => c.startDate > now)
    .sort((a, b) => a.startDate.getTime() - b.startDate.getTime())[0];
  // 교수부 근로계약(월급제·인센티브)인데 경업금지 보상금이 없는 계약 — 지금 적용 중이거나 발효 예정이고
  // **서명본 스캔이 아직 없는 것만** 짚는다. 서명이 끝난 계약에 보상금을 넣어 다시 뽑으면 서명본과 다른
  // 계약서가 되므로, 그런 계약은 그대로 두고 다음 갱신 때 넣는다(막지는 않는다).
  // 완전비율제는 보상금 비율이 없는 계약을 같은 규칙으로 짚는다 — 위탁은 부서 무관, 비율제 근로계약은 교수부만.
  const ncMissing = emp.contracts.filter((c) => {
    if (!(gov?.id === c.id || c.startDate > now) || c.files.length > 0) return false;
    const shape = {
      payScheme: paySchemeOf(c.templateKey),
      isContractor: c.isContractor,
      ratioEmployee: c.ratioEmployee,
    };
    if (nonCompeteRatioRequired(shape, emp.department)) return !c.nonCompeteRatio;
    return !c.nonCompetePay && nonCompeteRequired(emp.department, shape);
  });
  // 조교팀의 3.3% 시급제 근로계약인데 4대보험 기준 시급이 없는 계약 — 같은 규칙으로 짚는다(지금 적용 중이거나
  // 발효 예정이고 서명본 스캔이 아직 없는 것만). 서명이 끝난 계약은 그대로 두고 「계약 중 재확인」 확인서로 받는다.
  const iwMissing = emp.contracts.filter(
    (c) =>
      (gov?.id === c.id || c.startDate > now) &&
      c.files.length === 0 &&
      !c.insuredHourlyWage &&
      insuredWageApplies(emp.department, {
        payScheme: paySchemeOf(c.templateKey),
        incomeType: c.incomeType ?? emp.incomeType,
        isContractor: c.isContractor,
      })
  );
  // 교수부의 3.3% 월급제·인센티브 근로계약인데 4대보험 기준 월 급여 총액이 없는 계약 — 같은 규칙으로 짚는다
  const imMissing = emp.contracts.filter(
    (c) =>
      (gov?.id === c.id || c.startDate > now) &&
      c.files.length === 0 &&
      !c.insuredMonthlyWage &&
      insuredMonthlyApplies(emp.department, {
        payScheme: paySchemeOf(c.templateKey),
        incomeType: c.incomeType ?? emp.incomeType,
        isContractor: c.isContractor,
      })
  );

  return (
    <div>
      <PageHeader
        title={emp.name}
        desc={`${emp.empNo} · ${emp.department ?? ""} ${emp.position ?? ""}`}
        action={
          <div className="flex gap-2">
            <Link href="/employees" className="btn-ghost">← 직원 목록</Link>
            <Link href={`/employees/${id}/edit`} className="btn-ghost">정보 수정</Link>
            <DocButton endpoint="/api/documents/newhire" body={{ employeeId: id }} label="신규입사 패키지 발급" className="btn-primary" />
          </div>
        }
      />

      {issues.length > 0 && (
        <div className="mb-6">
          <ContractIssueNotice messages={issues.map((i) => i.message)} />
        </div>
      )}

      {/* 칸(grid item)에 min-w-0 — 격자 칸은 기본값이면 내용의 최소 폭보다 좁아지지 못한다. 발급 이력의 긴 문서 제목
          (말줄임이라 줄바꿈이 없다)이 칸을 화면보다 넓혀 휴대폰에서 페이지가 옆으로 밀렸다(겪었다 — 3.3% 확인서를 뽑은 뒤) */}
      <div className="grid lg:grid-cols-3 gap-6">
        {/* 좌: 기본정보 */}
        <div className="space-y-6 min-w-0">
          <div className="card p-5">
            <h2 className="font-bold text-slate-800 mb-3">기본 정보</h2>
            <dl className="text-sm space-y-2">
              <Row k="구분"><Pill kind={emp.incomeType}>{INCOME_TYPE_LABEL[emp.incomeType]}</Pill></Row>
              <Row k="급여형태"><Pill kind={emp.payScheme}>{paySchemeLabelOf(emp)}</Pill></Row>
              <Row k="입사일">{ymd(emp.hireDate)}</Row>
              <Row k="재직상태">{emp.active ? "재직중" : `퇴직 (${ymd(emp.resignDate)})`}</Row>
              <Row k="연락처">{emp.phone ?? "-"}</Row>
              <Row k="업무용 구글메일">{(emp as any).workEmail ?? "-"}</Row>
              <Row k="명세서 발송용">
                {emp.email ?? ((emp as any).workEmail ? <span className="text-slate-400">(업무용으로 발송)</span> : "-")}
              </Row>
              <Row k="슬랙 ID">{emp.slackUserId ?? "-"}</Row>
              <Row k="부양가족">{emp.dependents}명</Row>
            </dl>
          </div>

          <div className="card p-5">
            <div className="flex items-start justify-between mb-1">
              <h2 className="font-bold text-slate-800">보수 (현재 계약 기준)</h2>
              <a href="#contracts" className="text-xs text-brand-600 font-semibold whitespace-nowrap">
                계약 관리 →
              </a>
            </div>
            <p className="text-xs text-slate-400 mb-3">
              {gov
                ? `${ymd(gov.startDate)} ~ ${gov.endDate ? ymd(gov.endDate) : "기한 없음"} 계약 적용 중`
                : shown
                ? // 입사 전 — 아직 시작한 계약이 없다. 시작할 계약의 조건을 보여 주고 그 사실을 적는다
                  `${ymd(shown.startDate)} ~ ${shown.endDate ? ymd(shown.endDate) : "기한 없음"} 계약 적용 예정 — 아직 시작 전이라 이 계약의 조건을 표시합니다`
                : "적용 중인 계약이 없어 직원 카드 값을 표시합니다"}
            </p>
            <dl className="text-sm space-y-2">
              <Row k="세무/보험">{INCOME_TYPE_LABEL[terms.incomeType] ?? terms.incomeType}</Row>
              <Row k="급여형태">{paySchemeLabelOf(terms)}</Row>
              {ratioWorker && (
                <Row k="계약 성격">
                  <span className="pill bg-emerald-50 text-emerald-700">비율제 근로계약(4대보험)</span>
                  <span className="block text-[11px] text-slate-500 mt-1 leading-relaxed">
                    매출 × 비율로 받는 근로자 — 4대보험·근로소득세·연차·퇴직급여가 적용됩니다.
                  </span>
                </Row>
              )}
              {isContractorContract(terms) && (
                <Row k="계약 성격">
                  <span className="pill bg-amber-50 text-amber-700">위탁계약(프리랜서)</span>
                  <span className="block text-[11px] text-slate-500 mt-1 leading-relaxed">
                    주휴수당·연차·퇴직금·4대보험을 적용하지 않고 계약서의{" "}
                    {terms.payScheme === "RATIO" ? "위탁 비율" : "시급"}로만 지급합니다.
                  </span>
                </Row>
              )}
              {terms.payScheme === "RATIO" ? (
                <>
                  <Row k={ratioWorker ? "임금 비율" : "위탁비율"}>{((terms.ratioPercent ?? 0) * 100).toFixed(1)}%</Row>
                  {ratioWorker && (
                    <Row k="근로소득 상한(월)">
                      {terms.ratioWageCap ? (
                        <>
                          {wonUnit(terms.ratioWageCap)}
                          <span className="block text-[11px] text-slate-400 mt-0.5">
                            {(terms.nonCompeteRatio ?? 0) > 0
                              ? "비율급 + 경업금지 보상금 합계 기준 — 넘는 만큼 비율급을 별도 사업장이 사업소득(3.3%)으로 지급"
                              : "넘는 비율급은 별도 사업장이 사업소득(3.3%)으로 지급"}
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-500">없음 (비율급 전액 근로소득)</span>
                      )}
                    </Row>
                  )}
                  {(terms.nonCompeteRatio ?? 0) > 0 && (
                    <Row k="경업금지 보상금">
                      매출의 {ratioPctLabel(terms.nonCompeteRatio ?? 0)}
                      <span className="block text-[11px] text-slate-400 mt-0.5">
                        {ratioWorker
                          ? "비율급과 별도 지급 (근로계약서 제8조 — 근로소득 상한은 비율급과 합쳐 잰다)"
                          : "용역수수료와 별도 지급 (위탁계약서 제5조·제7조)"}
                      </span>
                    </Row>
                  )}
                  {shown?.ratioMinGuarantee ? (
                    <Row k={ratioWorker ? "보장급(월, §47)" : "최저보장(월)"}>{wonUnit(shown.ratioMinGuarantee)}</Row>
                  ) : null}
                </>
              ) : (
                <Row
                  k={
                    terms.payScheme === "HOURLY"
                      ? insuredApplies
                        ? "시급 (3.3% 기준)"
                        : "시급"
                      : insuredMonthlyOn
                        ? "월 급여 총액 (3.3% 기준)"
                        : "월 급여 총액"
                  }
                >
                  {wonUnit(terms.baseWage)}
                </Row>
              )}
              {/* 수습기간 급여 — 수습기간에는 위 금액이 아니라 이 금액으로 산정한다. 오늘이 수습 중이면 그렇게 적는다 */}
              {shownProbationPay && terms.payScheme !== "RATIO" && (
                <>
                  <Row k="└ 수습기간 급여">
                    <span className={shownProbationNow ? "font-semibold text-sky-700 whitespace-nowrap" : "text-slate-500 whitespace-nowrap"}>
                      {wonUnit(shownProbationPay.wage)}
                    </span>
                    {shownProbationNow && <span className="pill bg-sky-50 text-sky-700 ml-1 whitespace-nowrap">적용 중</span>}
                  </Row>
                  {/* 설명은 줄 밖에 둔다 — 값 칸에 넣으면 라벨이 꺾인다('└ 수습기간 / 급여' 로 갈렸다) */}
                  <div className="text-[11px] text-slate-400 text-right -mt-1 tnum break-keep">
                    {shownProbationPay.from} ~ {shownProbationPay.to}
                    {shownProbationNow
                      ? " · 그 다음 날부터 원래 급여로 산정"
                      : shownProbationPay.to < todayYmd
                        ? " · 수습 종료 — 지금은 원래 급여"
                        : " · 수습기간에는 이 금액으로 산정"}
                  </div>
                </>
              )}
              {insuredMonthlyOn && (
                <>
                  <Row k="└ 4대보험 기준">
                    {terms.insuredMonthlyWage ? (
                      <span className="text-slate-500 whitespace-nowrap">{wonUnit(terms.insuredMonthlyWage)}</span>
                    ) : (
                      <span className="text-amber-700">미지정</span>
                    )}
                  </Row>
                  {/* 설명은 줄 밖에 둔다 — 값 칸에 넣으면 라벨이 꺾인다 */}
                  <div className="text-[11px] text-slate-400 text-right -mt-1 break-keep">
                    {terms.insuredMonthlyWage
                      ? "4대보험이 적용(소급 적용 포함)되면 이 금액으로 진행 (근로계약서 제4조)"
                      : "계약서에 「4대보험 기준 월 지급 총액」이 들어가지 않습니다"}
                  </div>
                </>
              )}
              {insuredApplies && (
                <>
                  <Row k="└ 4대보험 기준 시급">
                    {terms.insuredHourlyWage ? (
                      <span className="text-slate-500 whitespace-nowrap">{wonUnit(terms.insuredHourlyWage)}</span>
                    ) : (
                      <span className="text-amber-700">미지정</span>
                    )}
                  </Row>
                  {/* 설명은 줄 밖에 둔다 — 값 칸에 넣으면 라벨이 '└ 4대보험 기준 / 시급' 으로 꺾인다 */}
                  <div className="text-[11px] text-slate-400 text-right -mt-1 break-keep">
                    {terms.insuredHourlyWage
                      ? "4대보험으로 진행하면 이 시급 (근로계약서 제4조)"
                      : "계약서에 「4대보험으로 진행할 경우의 시급」이 들어가지 않습니다"}
                  </div>
                </>
              )}
              {terms.payScheme === "HOURLY" && (
                <Row k="휴게 30분">
                  {emp.breakPaid ? (
                    <span className="text-emerald-600">유급 (기록 그대로 인정)</span>
                  ) : (
                    <span className="text-slate-500">무급 (일별 30분 차감)</span>
                  )}
                </Row>
              )}
              {isMonthlyScheme && (terms.mealAllow > 0 || terms.carAllow > 0) && (
                <Row k="└ 과세 기본급">
                  <span className="text-slate-500">
                    {wonUnit(Math.max(terms.baseWage - terms.mealAllow - terms.carAllow, 0))}
                  </span>
                </Row>
              )}
              {/* 식대·차량유지비 — 월급제·비율제 근로계약은 총액(비율급) 안에 든 금액이라 └ 로 달고,
                  시급제·위탁은 별도 가산이라 그대로 적는다 */}
              {terms.mealAllow > 0 && (
                <Row k={isMonthlyScheme || ratioWorker ? "└ 식대(비과세)" : "식대(비과세)"}>
                  <span className="text-slate-500">{wonUnit(terms.mealAllow)}</span>
                  {ratioWorker && (
                    <span className="block text-[11px] text-slate-400 mt-0.5">
                      비율급에 포함 — 더해 주는 돈이 아니라 그만큼을 비과세로 구분 (근로계약서 제4조)
                    </span>
                  )}
                </Row>
              )}
              {terms.carAllow > 0 && (
                <Row k={isMonthlyScheme || ratioWorker ? "└ 차량유지비(비과세)" : "차량유지비(비과세)"}>
                  <span className="text-slate-500">{wonUnit(terms.carAllow)}</span>
                  {ratioWorker && (
                    <span className="block text-[11px] text-slate-400 mt-0.5">비율급에 포함</span>
                  )}
                </Row>
              )}
              {terms.positionAllow > 0 && (
                <Row k="직책수당 (별도 가산)">{wonUnit(terms.positionAllow)}</Row>
              )}
              {isMonthlyScheme && (terms.nonCompetePay ?? 0) > 0 && (
                <Row k="└ 경업금지 보상금">
                  <span className="text-slate-500">{wonUnit(terms.nonCompetePay ?? 0)}</span>
                  <span className="block text-[11px] text-slate-400 mt-0.5">
                    총액 안에서 기본급과 구분 (근로계약서 제8조)
                  </span>
                </Row>
              )}
              {isMonthlyScheme && (
                <Row k="총 지급액">
                  <b>{wonUnit(terms.baseWage + terms.positionAllow)}</b>
                </Row>
              )}
              {terms.payScheme === "INCENTIVE" && !terms.incTiers && (terms.incThreshold || terms.incPerStudent) && (
                <Row k="인센티브">학생 {terms.incThreshold}명 초과 시 1명당 {won(terms.incPerStudent)}원</Row>
              )}
              {terms.payScheme === "INCENTIVE" && terms.incTiers && (
                <Row k="인센티브(구간표)">
                  <span className="break-keep">
                    {terms.incTiers.map((t, i) => (
                      <span key={i} className="block">
                        {tierRangeLabel(terms.incTiers!, i)} → {won(t.amount)}원
                      </span>
                    ))}
                  </span>
                </Row>
              )}
              {terms.payScheme === "INCENTIVE" && (terms.incScope === "ACADEMY" || terms.incCountMethod === "SNAPSHOT15") && (
                <Row k="인원 기준">
                  <span className="break-keep">
                    {terms.incScope === "ACADEMY" ? "학원 전체 재원생" : "담당 원생"} ·{" "}
                    {terms.incCountMethod === "SNAPSHOT15" ? "매월 15일 현재 인원(학생카드 자동 수신)" : "가중인원(수업 회차 비례)"}
                  </span>
                </Row>
              )}
              {terms.payScheme === "INCENTIVE" && terms.incRevenuePercent != null && (
                <Row k="인센티브(매출)">
                  담당 원생 수강료 매출의 <b>{(terms.incRevenuePercent * 100).toFixed(2).replace(/\.?0+$/, "")}%</b>
                </Row>
              )}
            </dl>
            {/* 위에 보인 것이 바로 그 발효 예정 계약이면(입사 전) 이 안내는 틀린 말이 된다 — 값이 바뀌지 않는다 */}
            {upcoming && upcoming.id !== shown?.id && (
              <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2 mt-3">
                {ymd(upcoming.startDate)}부터 적용될 새 계약이 등록돼 있습니다. 발효일이 지나면 이 값이 자동으로 바뀝니다.
              </p>
            )}
            <p className="text-[11px] text-slate-400 mt-3">
              보수조건은 계약서가 기준입니다. 바꾸려면 아래 <b>계약 이력</b>에서 계약을 수정하거나 새로 작성하세요.
            </p>
          </div>

          <div className="card p-5">
            <h2 className="font-bold text-slate-800 mb-3">근로시간표</h2>
            <div className="flex flex-wrap gap-1.5">
              {sched.map((d) => (
                <div key={d.day} className={`text-xs rounded-lg px-2 py-1.5 ${d.work ? "bg-brand-50 text-brand-700" : "bg-slate-50 text-slate-300"}`}>
                  <div className="font-bold text-center">{DAY_KO[d.day]}</div>
                  <div>{d.work ? `${d.start}~${d.end}` : "휴무"}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 중앙: 연차 + 계약 */}
        <div className="space-y-6 min-w-0">
          {isContractorContract(emp) && emp.payScheme === "RATIO" ? (
            <div className="card p-5">
              <h2 className="font-bold text-slate-800 mb-2">연차 현황</h2>
              <p className="text-sm text-slate-400">
                완전비율제(위탁) 계약 — 프리랜서 계약으로 <b>연차휴가·퇴직금이 적용되지 않습니다.</b>
              </p>
            </div>
          ) : (
          <div className="card p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-bold text-slate-800">연차 현황</h2>
              <Link href={`/leave/${emp.id}`} className="text-xs text-brand-600 font-semibold">상세 내역 →</Link>
            </div>
            <div className="text-xs text-slate-500 mb-2">
              이번 연차기간 <b className="text-slate-700">{ymd(summary.period.start)} ~ {ymd(summary.period.end)}</b>{" "}
              ({summary.period.label})
            </div>
            <div className="grid grid-cols-3 gap-3 text-center">
              <Metric
                label="발생"
                value={summary.period.granted + summary.period.carriedOver}
              />
              <Metric label="사용" value={summary.period.used} />
              <Metric label="잔여" value={summary.period.remaining} accent="text-brand-600" />
            </div>
            <div className="text-xs text-slate-400 mt-3 space-y-0.5">
              <div>근속: {summary.serviceLabel}</div>
              {summary.period.carriedOver > 0 && <div>이월: {summary.period.carriedOver}일</div>}
              {/* 발생 − 사용 이 잔여와 안 맞아 보이는 까닭 — 지난 기간에 더 쓴 만큼이 이번 발생분에서 먼저 빠졌다 */}
              {summary.period.priorOverdraft > 0 && (
                <div className="text-amber-700">
                  지난 기간 초과사용 차감: {summary.period.priorOverdraft}일
                </div>
              )}
              {summary.deferredUsed > 0 && (
                <div className="text-sky-700">
                  다음 연차기간 날짜로 승인: {summary.deferredUsed}일 (그때 발생하는 연차에서 차감)
                </div>
              )}
              {summary.awaitingUsed > 0 && (
                <div className="text-sky-700">
                  발생일 뒤 날짜로 승인: {summary.awaitingUsed}일 (휴가일 전에 발생하는 연차에서 차감 — 초과사용 아님)
                </div>
              )}
              {summary.overdrawn > 0 && (
                <div className="text-amber-700">
                  초과사용 {summary.overdrawn}일 —{" "}
                  {emp.resignDate && emp.resignDate < now
                    ? "퇴사 정산 대상 (급여 화면의 연차수당 상세)"
                    : "다음 발생분에서 먼저 차감"}
                </div>
              )}
              {summary.period.scheduled > 0 && (
                <div>추가 발생 예정: {summary.period.scheduled}일 (매월 개근 1일)</div>
              )}
              <div>사용기한: {ymd(summary.period.end)} (미사용분 소멸)</div>
              {summary.nextGrantDate && (
                <div>다음 발생: {ymd(summary.nextGrantDate)} ({summary.nextGrantDays}일)</div>
              )}
              <div className="pt-1 text-slate-300">
                입사 후 누계: 발생 {summary.granted} · 사용 {summary.used}
                {summary.expired > 0 && ` · 소멸 ${summary.expired}`}
              </div>
            </div>
            {comp.granted > 0 && (
              <div className="mt-3 pt-3 border-t border-slate-100 text-sm flex items-center justify-between">
                <span className="text-slate-500">대휴보상연차</span>
                <span className="tnum">
                  발생 {comp.granted} · 사용 {comp.used} ·{" "}
                  <b className="text-emerald-600">잔여 {comp.remaining}</b>
                </span>
              </div>
            )}
          </div>
          )}

          <div className="card p-5" id="contracts">
            <div className="flex items-center justify-between mb-1">
              <h2 className="font-bold text-slate-800">계약 이력</h2>
            </div>
            <p className="text-xs text-slate-400 mb-3">
              보수조건은 여기서만 바꿉니다. 새 계약을 만들면 직전 계약은 <b>시작일 하루 전</b>으로
              자동 종료되어 기간이 빈틈없이 이어집니다.
            </p>
            {ncMissing.length > 0 && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3 break-keep">
                <b>경업금지 보상금</b>이 정해지지 않아 계약서에 보상금 조항이 들어가지 않는 계약이
                있습니다 ({ncMissing.map((c) => `${ymd(c.startDate)} 시작`).join(", ")}). 아직 서명
                전이면 <b>조건 수정</b>에서 보상금을 넣고 다시 발급하세요. 이미 서명한 계약이면 그대로
                두고 다음 갱신 계약에 넣으면 됩니다.
              </p>
            )}
            {iwMissing.length > 0 && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3 break-keep">
                <b>4대보험 기준 시급</b>이 정해지지 않아 계약서에 「4대보험으로 진행할 경우의 시급」 문구가 들어가지 않는
                계약이 있습니다 ({iwMissing.map((c) => `${ymd(c.startDate)} 시작`).join(", ")}). 아직 서명 전이면{" "}
                <b>조건 수정</b>에서 금액을 넣고 다시 발급하세요.
              </p>
            )}
            {imMissing.length > 0 && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3 break-keep">
                <b>4대보험 기준 월 급여 총액</b>이 정해지지 않아 계약서에 「4대보험이 적용(소급 적용 포함)되는 경우의 월
                지급 총액」 문구가 들어가지 않는 3.3% 계약이 있습니다 (
                {imMissing.map((c) => `${ymd(c.startDate)} 시작`).join(", ")}). 아직 서명 전이면 <b>조건 수정</b>에서
                금액을 넣고 다시 발급하세요. 이미 서명한 계약이면 금액만 넣고 오른쪽 <b>3.3% 계약 확인서</b>(계약 중
                재확인)로 받으면 됩니다 — 확인서에 같은 금액이 실립니다.
              </p>
            )}
            <div className="mb-3">
              <NewContractForm
                emp={{
                  id: emp.id,
                  incomeType: emp.incomeType,
                  payScheme: emp.payScheme,
                  // 수습기간 급여가 따로 정해진 계약이면 카드는 수습 중에 수습 급여를 비춘다 — 갱신 계약의 기본값은
                  // 그 계약의 **원래 급여**여야 한다(수습 급여가 새 계약의 급여로 이어지지 않게)
                  baseWage: govProbationPay && gov ? gov.baseWage : emp.baseWage,
                  positionAllow: emp.positionAllow,
                  mealAllow: emp.mealAllow,
                  carAllow: emp.carAllow,
                  incThreshold: emp.incThreshold,
                  incPerStudent: emp.incPerStudent,
                  incRevenuePercent: emp.incRevenuePercent,
                  // 산정 대상·방식·구간표는 카드에 없다 — 보수 카드와 같은 계약에서 읽어 갱신 계약이 잇게 한다
                  incScope: (shown as any)?.incScope ?? null,
                  incCountMethod: (shown as any)?.incCountMethod ?? null,
                  incTiers: (shown as any)?.incTiers ?? null,
                  ratioPercent: emp.ratioPercent,
                  ratioMinGuarantee: emp.ratioMinGuarantee,
                  fixedBaseHours: emp.fixedBaseHours,
                  fixedOtHours: emp.fixedOtHours,
                  fixedNightHours: emp.fixedNightHours,
                  nonCompetePay: emp.nonCompetePay,
                  nonCompeteRatio: emp.nonCompeteRatio,
                  isContractor: emp.isContractor,
                  ratioEmployee: emp.ratioEmployee,
                  ratioWageCap: emp.ratioWageCap ?? null,
                  // 카드에 거울이 없는 계약 전용 값 — 지금 계약에서 읽어 넘긴다(갱신 계약에 이어 적는다).
                  // 지금 계약이 그 문구를 적는 계약(조교팀 · 시급제 · 3.3%)일 때만 — 아니면 계약서에 없는 값이다
                  insuredHourlyWage: insuredApplies ? shown?.insuredHourlyWage ?? null : null,
                  // 4대보험 기준 월 급여 총액 — 같은 규칙(지금 계약이 교수부 · 월급제/인센티브 · 3.3% 일 때만)
                  insuredMonthlyWage: insuredMonthlyOn ? shown?.insuredMonthlyWage ?? null : null,
                  department: emp.department,
                  schedule: emp.schedule,
                  position: emp.position,
                  duty: emp.duty,
                }}
              />
            </div>
            <ul className="space-y-2">
              {emp.contracts.map((c) => (
                <li
                  key={c.id}
                  className={`border rounded-lg p-3 ${
                    gov?.id === c.id ? "border-brand-300 bg-brand-50/40" : "border-slate-100"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sm">
                      {CONTRACT_STAGE_LABEL[c.stage]}
                      {gov?.id === c.id && (
                        <span className="ml-2 pill bg-brand-100 text-brand-700">현재 적용</span>
                      )}
                      {c.startDate > now && (
                        <span className="ml-2 pill bg-amber-100 text-amber-700">발효 예정</span>
                      )}
                    </span>
                    {(() => {
                      // 저장된 status 가 아니라 '오늘 기준 실제 상태' 를 보여준다
                      const st = effectiveContractStatus(c, now);
                      return <Pill kind={st}>{st}</Pill>;
                    })()}
                  </div>
                  <div className="text-xs text-slate-400 mt-1">
                    {ymd(c.startDate)} ~ {c.endDate ? ymd(c.endDate) : "기한 없음"}
                    {/* 위탁 계약에는 수습이 없다 — 옛 위탁 계약에 수습 표시가 남아 있어도 보이지 않는다 */}
                    {c.isProbation &&
                      !isContractorContract({
                        payScheme: paySchemeOf(c.templateKey),
                        isContractor: c.isContractor,
                        ratioEmployee: c.ratioEmployee,
                      }) &&
                      (() => {
                        // 개월은 계약에 저장된 값 — 2026-11 이전 계약은 2개월, 이후 3개월
                        const pt = probationTimeline(c.startDate.toISOString().slice(0, 10), c.probationMonths);
                        const ongoing = pt && pt.endYmd >= todayYmd && c.startDate.toISOString().slice(0, 10) <= todayYmd;
                        return (
                          <>
                            {/* 날짜가 '(~2027-02-' / '01)' 로 갈리지 않게 한 덩어리로 묶는다 */}
                            <span className="whitespace-nowrap">
                              {` · 수습 ${c.probationMonths}개월`}
                              {pt && ` (~${pt.endYmd})`}
                            </span>
                            {/* 수습 중이면 본채용 거부를 알릴 마지막 날을 띄운다 — 3개월 수습은 끝나는 날
                                근속이 3개월이라 30일 해고예고 대상이다(§26). 지난 기한은 빨갛게 */}
                            {ongoing && pt.noticeByYmd && (
                              <span
                                className={`ml-1 pill ${
                                  pt.noticeByYmd >= todayYmd ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-700"
                                }`}
                                title={
                                  "본채용을 하지 않으려면 이날까지 사유를 적어 서면으로 알려야 해고예고수당(30일분 통상임금)이 생기지 않는다 (근로기준법 §26·§27)" +
                                  (c.probationNotifiedAt ? ` · 슬랙 알림 ${ymd(c.probationNotifiedAt)} 보냄` : "")
                                }
                              >
                                본채용 판단 {pt.noticeByYmd}까지
                              </span>
                            )}
                          </>
                        );
                      })()}
                    {c.note ? ` · ${c.note}` : ""}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tnum">
                    {paySchemeLabelOf({ payScheme: paySchemeOf(c.templateKey), ratioEmployee: c.ratioEmployee })} ·{" "}
                    {c.templateKey === "RATIO"
                      ? `${c.ratioEmployee ? "비율급" : "위탁"} ${((c.ratioPercent ?? 0) * 100).toFixed(1)}%`
                      : `${wonUnit(c.baseWage)}`}
                    {/* 수습기간 급여가 따로 정해진 계약 — 수습기간에는 이 금액이다 */}
                    {(() => {
                      const pp = probationPayOf(c);
                      return pp ? ` · 수습기간 ${wonUnit(pp.wage)}` : "";
                    })()}
                    {c.templateKey === "RATIO" && c.ratioEmployee && c.ratioWageCap
                      ? ` · 근로소득 상한 ${wonUnit(c.ratioWageCap)}`
                      : ""}
                    {isContractorContract({
                      payScheme: paySchemeOf(c.templateKey),
                      isContractor: c.isContractor,
                      ratioEmployee: c.ratioEmployee,
                    }) && <span className="pill bg-amber-50 text-amber-700 ml-1">위탁</span>}
                    {c.templateKey === "RATIO" && c.ratioEmployee && (
                      <span className="pill bg-emerald-50 text-emerald-700 ml-1">4대보험</span>
                    )}
                    {/* 비율제 근로계약의 식대는 비율급 안에 든 금액이다 — '포함' 이라고 적어 얹는 돈으로 읽히지 않게 */}
                    {c.mealAllow > 0 &&
                      ` · 식대 ${wonUnit(c.mealAllow)}${c.templateKey === "RATIO" && c.ratioEmployee ? "(비율급에 포함)" : ""}`}
                    {c.positionAllow > 0 && ` · 직책 ${wonUnit(c.positionAllow)}`}
                    {(c.fixedOtHours || c.fixedNightHours) && (
                      <span className="text-slate-400">
                        {" · 포괄"}
                        {c.fixedOtHours ? ` 시간외 ${c.fixedOtHours}h` : ""}
                        {c.fixedNightHours ? ` 야간 ${c.fixedNightHours}h` : ""}
                      </span>
                    )}
                    {(c.insuredHourlyWage ?? 0) > 0 &&
                      insuredWageApplies(emp.department, {
                        payScheme: paySchemeOf(c.templateKey),
                        incomeType: c.incomeType ?? emp.incomeType,
                        isContractor: c.isContractor,
                      }) &&
                      ` · 4대보험 기준 시급 ${wonUnit(c.insuredHourlyWage ?? 0)}`}
                    {(c.insuredMonthlyWage ?? 0) > 0 &&
                      insuredMonthlyApplies(emp.department, {
                        payScheme: paySchemeOf(c.templateKey),
                        incomeType: c.incomeType ?? emp.incomeType,
                        isContractor: c.isContractor,
                      }) &&
                      ` · 4대보험 기준 ${wonUnit(c.insuredMonthlyWage ?? 0)}`}
                    {(c.nonCompetePay ?? 0) > 0 && ` · 경업금지 보상금 ${wonUnit(c.nonCompetePay ?? 0)}`}
                    {(c.nonCompeteRatio ?? 0) > 0 && ` · 경업금지 보상금 매출의 ${ratioPctLabel(c.nonCompeteRatio ?? 0)}`}
                  </div>
                  {c.templateKey === "RATIO" && c.ratioEmployee && (c.ratioWageCap ?? 0) > 0 && (
                    <p
                      className={`text-[11px] mt-1 leading-relaxed break-keep ${
                        bizMissing.length ? "text-amber-700" : "text-slate-500"
                      }`}
                    >
                      {bizMissing.length
                        ? `별도 사업장 정보(${bizMissing.join("·")})가 비어 계약서를 발급할 수 없습니다 — 설정 → 회사 정보의 「별도 사업장」을 먼저 채우세요.`
                        : `계약서 발급 때 별도 사업장(${bizPayer?.bizPayerName}) 명의의 용역위탁계약서와 그 사업장 앞 개인사업자 지위 확인서가 함께 나갑니다.`}
                    </p>
                  )}
                  {c.id === bizAccountNoteId && (
                    <p
                      className={`text-[11px] mt-1 leading-relaxed break-keep ${
                        bizDest.source === "INCOMPLETE" || bizDest.source === "NONE" ? "text-amber-700" : "text-slate-500"
                      }`}
                    >
                      {bizDest.source === "BIZ"
                        ? `사업소득용 계좌 ${bizDest.bank} ${maskAccount(bizDest.account)} — 별도 사업장 지급분은 급여 계좌가 아니라 이 계좌로 나갑니다.`
                        : bizDest.source === "PAY"
                        ? "사업소득용 계좌가 없어 별도 사업장 지급분도 급여(근로소득) 계좌로 나갑니다 — 통장을 가르려면 "
                        : bizDest.source === "INCOMPLETE"
                        ? "사업소득용 계좌가 은행·계좌번호 중 한쪽만 들어 있어 별도 사업장 이체 파일에서 빠집니다 — "
                        : "별도 사업장 지급분을 받을 계좌가 없습니다(급여 계좌도 비어 있습니다) — "}
                      {bizDest.source !== "BIZ" && (
                        <>
                          <Link href={`/employees/${emp.id}/edit`} className="text-brand-600 font-semibold underline">
                            정보 수정
                          </Link>
                          {bizDest.source === "PAY" ? "의 「사업소득용 계좌」에 넣으세요." : "에서 채워 주세요."}
                        </>
                      )}
                    </p>
                  )}
                  <div className="mt-2 flex items-center gap-3">
                    <DocButton endpoint="/api/documents/contract" body={{ contractId: c.id }} label="계약서 발급" className="text-xs text-brand-600 font-semibold" />
                    <ContractEditForm
                      contract={{
                        id: c.id,
                        stage: c.stage,
                        startDate: c.startDate.toISOString().slice(0, 10),
                        endDate: c.endDate ? c.endDate.toISOString().slice(0, 10) : "",
                        isProbation: c.isProbation,
                        probationMonths: c.probationMonths,
                        probationWage: c.probationWage ?? null,
                        isContractor: (c as any).isContractor ?? false,
                        payScheme: paySchemeOf(c.templateKey),
                        incomeType: c.incomeType ?? emp.incomeType,
                        baseWage: c.baseWage,
                        positionAllow: c.positionAllow,
                        mealAllow: c.mealAllow,
                        carAllow: c.carAllow,
                        incThreshold: c.incThreshold,
                        incPerStudent: c.incPerStudent,
                        incRevenuePercent: c.incRevenuePercent,
                        incScope: (c as any).incScope ?? null,
                        incCountMethod: (c as any).incCountMethod ?? null,
                        incTiers: (c as any).incTiers ?? null,
                        ratioPercent: c.ratioPercent,
                        ratioMinGuarantee: c.ratioMinGuarantee,
                        ratioEmployee: c.ratioEmployee,
                        ratioWageCap: c.ratioWageCap ?? null,
                        fixedBaseHours: c.fixedBaseHours,
                        fixedOtHours: c.fixedOtHours,
                        fixedNightHours: c.fixedNightHours,
                        nonCompetePay: c.nonCompetePay ?? null,
                        nonCompeteRatio: c.nonCompeteRatio ?? null,
                        insuredHourlyWage: c.insuredHourlyWage ?? null,
                        insuredMonthlyWage: c.insuredMonthlyWage ?? null,
                        note: c.note ?? "",
                      }}
                      deletable={emp.contracts.length > 1}
                      fileCount={c.files.length}
                      department={emp.department}
                      schedule={emp.schedule}
                    />
                  </div>
                  <AttachmentBox
                    beginUrl={`/api/contracts/${c.id}/files`}
                    title="서명본 스캔"
                    files={c.files.map((f) => ({ ...f, uploadedAt: ymd(f.uploadedAt) }))}
                    emptyHint={
                      <>
                        서명·날인한 원본을 올려 두세요. 위 <b>계약서 발급</b>은 지금 조건으로 새로
                        뽑는 서식이라 조건을 고치면 함께 바뀌지만, 스캔본은 그대로 남습니다.
                      </>
                    }
                  />
                </li>
              ))}
              {emp.contracts.length === 0 && (
                <li className="text-sm text-slate-400">계약 이력이 없습니다.</li>
              )}
            </ul>
          </div>
        </div>

        {/* 우: 급여 + 문서 */}
        <div className="space-y-6 min-w-0">
          <div className="card p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-bold text-slate-800">최근 급여</h2>
              <Link href="/payroll" className="text-xs text-brand-600 font-semibold">급여 산정 →</Link>
            </div>
            {emp.payrolls.length === 0 ? (
              <p className="text-sm text-slate-400">급여 기록이 없습니다.</p>
            ) : (
              <ul className="space-y-2">
                {emp.payrolls.map((p) => (
                  <li key={p.id} className="flex items-center justify-between text-sm">
                    <span>{p.year}.{String(p.month).padStart(2, "0")}</span>
                    <span className="tnum font-semibold">{won(p.net)}원</span>
                    <Pill kind={p.status}>{PAYROLL_STATUS_LABEL[p.status] ?? p.status}</Pill>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* 휴직·휴업 — 급여 바로 아래에 둔다(등록하면 그 달 급여가 일할된다). 위탁계약은 대상이 아니라
              기록이 없으면 카드를 내지 않는다(이미 있는 기록은 지울 수 있게 보여 준다). */}
          {(!isContractorContract(emp) || emp.unpaidLeaves.length > 0) && (
            <UnpaidLeaveCard
              employeeId={id}
              hireDate={emp.hireDate.toISOString().slice(0, 10)}
              resignDate={emp.resignDate ? emp.resignDate.toISOString().slice(0, 10) : null}
              contractor={isContractorContract(emp)}
              ratio={emp.payScheme === "RATIO"}
              basis={leaveBasis}
              leaves={emp.unpaidLeaves.map((l) => ({
                id: l.id,
                startDate: l.startDate.toISOString().slice(0, 10),
                endDate: l.endDate.toISOString().slice(0, 10),
                days: spanDays(l.startDate, l.endDate),
                kind: leaveKindOf(l.kind),
                payRate: l.payRate,
                payAmount: l.payAmount,
                // 비율 지급일 때만 뜻이 있다 — 기준이 없는 옛 행은 역일수 기준
                payBasis: l.payRate != null ? leavePayBasisOf(l.payBasis) : null,
                reason: l.reason ?? "",
                createdBy: l.createdBy ?? "",
              }))}
              impacts={unpaidImpacts}
            />
          )}

          {/* 사업소득세(3.3%) 신청 확인서 — 3.3% 로 진행하는 근로계약자에게만(위탁계약 강사 제외). 서버
              (genBizIncomeConfirm)도 같은 판정으로 다시 막는다. 이미 3.3% 로 진행 중인 직원(시급제 조교만이 아니라
              일반 직원도)에게 계약 중간에 다시 받는 「계약 중 재확인」과, 퇴직 때 같은 문구로 다시 받는 「계약 종료 시」
              (v1.76.0 — 퇴사(예정)일이 정해진 직원만)가 있다. 퇴직자에게는 계약 종료 시 확인서만 낸다. */}
          {(bizConfirm || bizFinal) && (
            <div className="card p-5">
              <h2 className="font-bold text-slate-800 mb-1">3.3% 계약 확인서</h2>
              <p className="text-xs text-slate-500 mb-3 leading-relaxed break-keep">
                사업소득세(3.3%) 원천징수가 <b>본인의 자의적인 요청</b>임을 계약 중간에, 그리고 <b>퇴직할 때</b> 다시
                확인받는 서류입니다. 4대보험 전환 시의 보험료(근로자 부담분)와 행정상 비용(가산세·과태료·세무 수수료)의
                부담도 함께 적습니다.
              </p>
              <div className="flex flex-col gap-2">
                {bizConfirm && !formerEmp && (
                  <>
                    <DocButton
                      endpoint="/api/documents/biz-income-confirm"
                      body={{ employeeId: id, variant: "RECONFIRM" }}
                      label="사업소득세 신청 확인서 — 계약 중 재확인"
                    />
                    <DocButton
                      endpoint="/api/documents/biz-income-confirm"
                      body={{ employeeId: id, variant: "INITIAL" }}
                      label="입사 시 양식으로 발급"
                      className="text-xs text-slate-500 font-semibold text-left"
                    />
                  </>
                )}
                {bizFinal && (
                  <DocButton
                    endpoint="/api/documents/biz-income-confirm"
                    body={{ employeeId: id, variant: "FINAL" }}
                    label="사업소득세 신청 확인서 — 계약 종료 시"
                    disabled={!!bizFinalBlock}
                  />
                )}
              </div>
              {bizFinal && (
                <p
                  className={`text-[11px] mt-2 leading-relaxed break-keep ${
                    bizFinalBlock ? "text-amber-700" : "text-slate-500"
                  }`}
                >
                  {bizFinalBlock
                    ? `계약 종료 시 확인서 — ${bizFinalBlock}`
                    : `계약 종료 시 확인서 — 계약 중 재확인과 같은 문구로 퇴직일(${ymd(
                        emp.resignDate
                      )})을 적어 다시 받습니다.`}
                </p>
              )}
              <p className="text-[11px] text-slate-500 mt-3 leading-relaxed break-keep">
                {[
                  bizConfirm && !formerEmp
                    ? lastReconfirm
                      ? `계약 중 재확인 최근 발급 ${ymd(lastReconfirm.createdAt)}`
                      : "계약 중 재확인을 아직 발급한 적이 없습니다"
                    : "",
                  bizFinal && lastFinal ? `계약 종료 시 확인서 최근 발급 ${ymd(lastFinal.createdAt)}` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                {" · 서명받은 원본은 아래 인사서류함에 올려 두세요."}
              </p>
              {insuredApplies && (
                <p
                  className={`text-[11px] mt-1 leading-relaxed break-keep ${
                    terms.insuredHourlyWage ? "text-slate-500" : "text-amber-700"
                  }`}
                >
                  {terms.insuredHourlyWage
                    ? `확인서에 4대보험 기준 시급 ${wonUnit(terms.insuredHourlyWage)}(현재 3.3% 기준 ${wonUnit(terms.baseWage)})이 함께 적힙니다.`
                    : "지금 계약에 4대보험 기준 시급이 없어 확인서에 시급 문장이 빠집니다 — 함께 받으려면 계약 이력의 조건 수정에서 금액을 넣으세요(다시 뽑는 계약서에도 그 문구가 찍힙니다)."}
                </p>
              )}
              {/* 교수부의 3.3% 월급제·인센티브 계약 — 확인서에 계약서 제4조와 같은 두 금액이 실린다(v1.78.0) */}
              {insuredMonthlyOn && (
                <p
                  className={`text-[11px] mt-1 leading-relaxed break-keep ${
                    terms.insuredMonthlyWage ? "text-slate-500" : "text-amber-700"
                  }`}
                >
                  {terms.insuredMonthlyWage
                    ? `확인서에 4대보험 기준 월 지급 총액 ${wonUnit(
                        insuredMonthlyTotal(terms.insuredMonthlyWage, terms.positionAllow)
                      )}(현재 3.3% 기준 ${wonUnit(
                        terms.baseWage + terms.positionAllow
                      )})이 함께 적힙니다 — 4대보험에 가입(전환)하거나 소급하여 적용되는 경우의 금액입니다.`
                    : "지금 계약에 4대보험 기준 월 급여 총액이 없어 확인서에 그 문장이 빠집니다 — 함께 받으려면 계약 이력의 조건 수정에서 금액을 넣으세요(다시 뽑는 계약서에도 그 문구가 찍힙니다)."}
                </p>
              )}
              <p className="text-[11px] text-slate-400 mt-2 leading-relaxed break-keep">{BIZ_INCOME_CONFIRM_NOTE}</p>
            </div>
          )}

          <div className="card p-5">
            <h2 className="font-bold text-slate-800 mb-3">증명서 발급</h2>
            <div className="flex flex-col gap-2">
              <DocButton endpoint="/api/documents/cert" body={{ employeeId: id, type: "CERT_EMPLOYMENT" }} label="재직증명서" promptPurpose />
              {/* 재직증명서에는 계약서의 근로시간이 함께 적힌다(v1.84.0) — 근로시간표가 없으면 그 줄이 조용히 빠지므로 알린다 */}
              {certHours(emp).kind === "NONE" && (
                <p className="text-xs text-amber-700 break-keep">
                  근로시간표가 없어 재직증명서에 근로시간 줄이 빠집니다 — 수정에서 근로시간표를 넣으면 적힙니다.
                </p>
              )}
              {/* 위탁계약자는 일부러 적지 않는다(v1.84.1) — 고칠 것이 없으므로 경고색이 아니라 풀이로 적는다 */}
              {certHours(emp).kind === "CONTRACTOR" && (
                <p className="text-xs text-slate-500 break-keep">위탁계약이라 재직증명서에 근로시간(일정)은 적지 않습니다.</p>
              )}
              <DocButton endpoint="/api/documents/cert" body={{ employeeId: id, type: "CERT_CAREER" }} label="경력증명서" promptPurpose />
              {terminationType && (
                <DocButton
                  endpoint="/api/documents/cert"
                  body={{ employeeId: id, type: terminationType }}
                  label={terminationType==='CERT_RELEASE'?'해촉증명서':'퇴직증명서'}
                  disabled={!!terminationBlock}
                  promptPurpose
                />
              )}
              {terminationBlock && <p className="text-xs text-amber-700">{terminationBlock}</p>}
              <Link href={`/documents?employeeId=${id}`} className="btn-outline text-center">인사서류 양식 출력</Link>
            </div>
          </div>

          {emp.documents.length > 0 && (
            <div className="card p-5">
              <h2 className="font-bold text-slate-800 mb-3">발급 이력</h2>
              <ul className="text-xs space-y-1.5 text-slate-500">
                {emp.documents.map((d) => (
                  <li key={d.id} className="flex justify-between">
                    {/* 긴 제목(「사업소득세 신청 확인서(계약 중 재확인) - …」)은 말줄임(…)으로 자른다 — 위 격자 칸의 min-w-0 과 짝이다 */}
                    <span className="truncate min-w-0">{d.title}</span>
                    <span className="text-slate-300 shrink-0 ml-2">{ymd(d.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* 인사서류함 — 계약과 무관한 서류를 아무 형식이나 담아 둔다.
              계약 서명본과 **같은 업로드 기계**를 쓴다(조각내 올리기). */}
          <div className="card p-5">
            <AttachmentBox
              beginUrl={`/api/employees/${id}/files`}
              title="인사서류함"
              compact={false}
              files={emp.attachedFiles.map((f) => ({ ...f, uploadedAt: ymd(f.uploadedAt) }))}
              emptyHint={
                <>
                  서명받은 동의서·서약서, 자격증·통장 사본처럼 <b>이 직원에 관한 서류</b>를
                  형식 상관없이 올려 두세요. 계약서 서명본은 왼쪽 <b>계약 이력</b>의 해당 계약에
                  붙이면 어느 계약의 원본인지 함께 남습니다.
                </>
              }
            />
            <p className="text-[11px] text-slate-400 mt-3 leading-relaxed">
              파일당 50MB · 큰 파일은 자동으로 나눠 올라갑니다. PDF·JPG·PNG·WEBP 는 눌러서 바로
              열리고, 그 밖의 형식(hwp·docx 등)은 내려받아 봅니다.
            </p>
          </div>
        </div>
      </div>

      {/* 위험 구역 — 눈에 잘 안 띄는 맨 아래 구석에 둔다. 자주 쓸 버튼이 아니고,
          잘 보이는 자리에 두면 '정보 수정' 대신 눌리는 사고가 난다. */}
      <div className="mt-10 pt-4 border-t border-slate-100 text-right">
        <EmployeeDeleteButton employeeId={id} name={emp.name} />
      </div>
    </div>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-2">
      <dt className="text-slate-400">{k}</dt>
      <dd className="text-slate-700 font-medium text-right">{children}</dd>
    </div>
  );
}
function Metric({ label, value, accent }: { label: string; value: number; accent?: string }) {
  return (
    <div className="bg-slate-50 rounded-lg py-3">
      <div className={`text-xl font-bold tnum ${accent ?? "text-slate-700"}`}>{value}</div>
      <div className="text-xs text-slate-400 mt-0.5">{label}</div>
    </div>
  );
}
