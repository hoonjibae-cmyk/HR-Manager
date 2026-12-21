"use client";

import { useState } from "react";
import IncentiveTermsFields, { incentiveFormError, incentiveFormInitial, incentivePayload } from "./IncentiveTermsFields";
import { useRouter } from "next/navigation";
import { CONTRACT_STAGE_LABEL, PAY_SCHEME_LABEL, INCOME_TYPE_LABEL, parseSchedule } from "@/lib/constants";
import {
  nonCompetePayApplies,
  nonCompeteRequired,
  nonCompetePayError,
  nonCompeteRatioApplies,
  nonCompeteRatioRequired,
  nonCompeteRatioError,
  NON_COMPETE_REQUIRED_MESSAGE,
  nonCompeteRatioRequiredMessage,
} from "@/lib/non-compete";
import FixedHoursFields from "./FixedHoursFields";
import ContractorField from "./ContractorField";
import RatioContractField from "./RatioContractField";
import { ratioFormSwitch } from "@/lib/ratio-employee";
import NonCompeteField from "./NonCompeteField";
import NonCompeteRatioField from "./NonCompeteRatioField";
import InsuredWageField from "./InsuredWageField";
import InsuredMonthlyField from "./InsuredMonthlyField";
import HiddenAllowanceNotice from "./HiddenAllowanceNotice";
import {
  defaultsToFreelance,
  insuredWageApplies,
  insuredWageError,
  insuredMonthlyApplies,
  insuredMonthlyError,
  mealAllowOnIncomeSwitch,
  INSURED_WAGE_REQUIRED_MESSAGE,
  INSURED_MONTHLY_REQUIRED_MESSAGE,
} from "@/lib/insured-wage";
import { PROBATION_MONTHS, probationTimeline } from "@/lib/probation";
import { probationWageApplies, probationWageError } from "@/lib/probation-pay";
import ProbationPayField from "./ProbationPayField";
import { renewalContractorDefault, contractorIncomeType } from "@/lib/service-contract";

/** 계약 단계별 수습 기본값 — 신규(단기/파트)만 수습 포함, 갱신·정규는 제외 */
function defaultProbation(stage: string): boolean {
  return stage === "SHORT_TERM_1" || stage === "PART";
}

interface EmpSnapshot {
  id: number;
  incomeType: string;
  payScheme: string;
  baseWage: number;
  positionAllow: number;
  mealAllow: number;
  carAllow: number;
  incThreshold: number | null;
  incPerStudent: number | null;
  incRevenuePercent: number | null; // 0~1
  /** 지금 계약의 산정 대상·방식·구간표 — 카드에는 없는 계약 전용 값이라 갱신 계약이 이어받게 따로 넘긴다 */
  incScope?: string | null;
  incCountMethod?: string | null;
  incTiers?: unknown;
  ratioPercent: number | null; // 0~1
  ratioMinGuarantee?: number | null;
  fixedBaseHours?: number | null;
  fixedOtHours?: number | null;
  fixedNightHours?: number | null;
  /** 경업금지 보상금(월) — 카드(지금 계약)의 값. 갱신 계약에 그대로 이어 적는다 */
  nonCompetePay?: number | null;
  /** 경업금지 보상금 비율(위탁, 0.03 = 3%) — 카드(지금 계약)의 값 */
  nonCompeteRatio?: number | null;
  isContractor?: boolean;
  /** 비율제 근로계약(4대보험) — 카드(지금 계약)의 값. 갱신 계약에 그대로 이어 적는다 */
  ratioEmployee?: boolean;
  /** 근로소득 상한(월) — 비율제 근로계약만 */
  ratioWageCap?: number | null;
  /**
   * 4대보험 기준 시급 — **지금 계약**(지배 계약, 입사 전이면 첫 계약)의 값. 카드에는 거울이 없어 화면이 계약에서
   * 읽어 넘긴다. 3.3% 로 잇는 갱신 계약에는 그대로 이어 적고, 4대보험으로 바꾸는 계약에는 시급으로 권한다
   */
  insuredHourlyWage?: number | null;
  /**
   * 4대보험 기준 월 급여 총액 — **지금 계약**의 값(교수부의 3.3% 월급제·인센티브 근로계약 — v1.78.0). 시급과 같은
   * 규칙이다: 3.3% 로 잇는 갱신 계약에는 그대로 이어 적고, 4대보험으로 바꾸는 계약에는 월 급여 총액으로 권한다
   */
  insuredMonthlyWage?: number | null;
  /** 교수부면 보상금이(3.3% 면 4대보험 기준 월 급여 총액도), 조교팀이면 4대보험 기준 시급이 필수다 */
  department?: string | null;
  /** 근로시간표(JSON) — 보상금 미리보기의 기본급 산정시간 환산용 */
  schedule?: string;
  position: string | null;
  duty: string | null;
}

export default function NewContractForm({ emp }: { emp: EmpSnapshot }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  const today = new Date().toISOString().slice(0, 10);
  // 위탁 체크칸의 기본값 — 지금 계약이 위탁이면 잇고, **조교팀의 3.3% 시급제 근로계약이면 위탁으로 권한다**
  // (v1.76.0 — 「앞으로 신규 계약하는 조교팀 계약은 위탁용역업무계약서」). 4대보험으로 바꾼 조교는 되돌리지 않는다.
  const contractorFor = (payScheme: string) =>
    renewalContractorDefault({
      department: emp.department,
      payScheme,
      incomeType: emp.incomeType,
      isContractor: emp.isContractor,
    });
  const initialContractor = contractorFor(emp.payScheme);
  const [f, setF] = useState({
    stage: "RENEWAL_1",
    startDate: today,
    endDate: "",
    isProbation: defaultProbation("RENEWAL_1"),
    // 수습기간 급여 — 수습기간의 급여를 원래 급여와 다르게 정한 계약만 켠다(끄면 수습기간에도 같은 급여)
    probationPayOn: false,
    probationWage: "" as number | "",
    // 위탁이면 3.3% 가 전제다(서버도 같은 함수로 맞춘다)
    incomeType: contractorIncomeType({ payScheme: emp.payScheme, isContractor: initialContractor, incomeType: emp.incomeType }),
    payScheme: emp.payScheme,
    baseWage: emp.baseWage,
    positionAllow: emp.positionAllow,
    mealAllow: emp.mealAllow,
    carAllow: emp.carAllow,
    incThreshold: emp.incThreshold ?? "",
    incPerStudent: emp.incPerStudent ?? "",
    incRevenuePercent: emp.incRevenuePercent != null ? emp.incRevenuePercent * 100 : "",
    // 직원 카드에는 없는 계약 전용 값 — 갱신 계약은 지금 계약의 산정 대상·방식·구간표를 잇는다
    ...incentiveFormInitial(emp),
    ratioPercent: emp.ratioPercent != null ? emp.ratioPercent * 100 : "",
    ratioMinGuarantee: emp.ratioMinGuarantee ?? "",
    isContractor: initialContractor,
    // 지금 위탁 값이 기본값인가 — 급여형태를 바꾸면 기본값을 다시 정하고, 손으로 고르면 내린다
    contractorAuto: true,
    ratioEmployee: !!emp.ratioEmployee,
    ratioWageCap: (emp.ratioWageCap ?? "") as number | "",
    fixedBaseHours: emp.fixedBaseHours ?? "",
    fixedOtHours: emp.fixedOtHours ?? "",
    fixedNightHours: emp.fixedNightHours ?? "",
    nonCompetePay: emp.nonCompetePay ?? ("" as number | ""),
    // 위탁 보상금 비율은 %로 다룬다(위탁 비율과 같다). 부동소수 잔차(0.07×100=7.000…1)를 털어 낸다
    nonCompeteRatio:
      emp.nonCompeteRatio != null ? Math.round(emp.nonCompeteRatio * 10000) / 100 : ("" as number | ""),
    skipNonCompete: false,
    insuredHourlyWage: (emp.insuredHourlyWage ?? "") as number | "",
    insuredMonthlyWage: (emp.insuredMonthlyWage ?? "") as number | "",
    // 시급제(조교팀)·월급제(교수부) 가운데 이 계약에 해당하는 쪽을 '적지 않음' — 급여형태가 갈라 둘이 함께 걸리지 않는다
    skipInsuredWage: false,
    position: emp.position ?? "",
    duty: emp.duty ?? "",
    note: "",
  });
  const set = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));

  // 경업금지 보상금 — 월급제·인센티브 근로계약만. 교수부는 필수(서버도 같은 함수로 다시 막는다)
  // 완전비율제는 계약 형태(위탁/근로)로, 그 밖은 위탁 체크칸으로 위탁 여부가 정해진다
  const ratioWorker = f.payScheme === "RATIO" && f.ratioEmployee;
  const contractorNow = f.payScheme === "RATIO" ? !f.ratioEmployee : !!f.isContractor;
  // 위탁 계약에는 수습이 없다 — 칸을 숨기고 보내지도 않는다(서버도 끈다)
  const probationOn = f.isProbation && !contractorNow;
  // 수습 종료일·본채용 거부 예고 기한 — 개월은 보내지 않아 서버도 같은 현행 기본값을 쓴다
  const probation = probationOn ? probationTimeline(f.startDate, PROBATION_MONTHS) : null;
  // 근로계약에서 위탁으로 바꾸는 계약 — 조교팀 기본값으로 위탁이 켜졌거나 관리자가 켰다(시급제·월급제)
  const toContractor = f.payScheme !== "RATIO" && contractorNow && !emp.isContractor;
  const ncShape = { payScheme: f.payScheme, isContractor: contractorNow, ratioEmployee: ratioWorker };
  const ncApplies = nonCompetePayApplies(ncShape);
  const ncRequired = nonCompeteRequired(emp.department, ncShape);
  const ncTerms = {
    baseWage: Number(f.baseWage) || 0,
    positionAllow: Number(f.positionAllow) || 0,
    mealAllow: Number(f.mealAllow) || 0,
    carAllow: Number(f.carAllow) || 0,
    fixedBaseHours: f.fixedBaseHours === "" ? null : Number(f.fixedBaseHours),
    fixedOtHours: f.fixedOtHours === "" ? null : Number(f.fixedOtHours),
    fixedNightHours: f.fixedNightHours === "" ? null : Number(f.fixedNightHours),
    schedule: parseSchedule(emp.schedule ?? "[]"),
  };
  // 수습기간 급여 — 수습이 있는 월급제·인센티브·시급제 근로계약만(서버도 같은 함수로 다시 본다).
  // 검사·미리보기는 수습기간에도 그대로인 조건(식대·보상금·약정시간)을 함께 본다
  const pwApplies = probationWageApplies({
    payScheme: f.payScheme,
    isContractor: contractorNow,
    ratioEmployee: ratioWorker,
    isProbation: probationOn,
  });
  const pwTerms = {
    payScheme: f.payScheme,
    ...ncTerms,
    nonCompetePay: ncApplies && f.nonCompetePay !== "" ? Number(f.nonCompetePay) : null,
  };
  // 완전비율제 — 매출에 곱하는 보상금 비율(위탁·비율제 근로계약 모두). 위탁은 언제나, 비율제 근로계약은
  // 교수부만 필수(서버도 같은 함수로 다시 막는다)
  const ncrApplies = nonCompeteRatioApplies({ payScheme: f.payScheme });
  const ncrRequired = nonCompeteRatioRequired({ payScheme: f.payScheme, ratioEmployee: ratioWorker }, emp.department);
  const ratioFrac = f.ratioPercent === "" ? 0 : Number(f.ratioPercent) / 100;
  const ncrFrac = f.nonCompeteRatio === "" ? null : Number(f.nonCompeteRatio) / 100;
  // 필수 항목이 비었는가 — 월급제(교수부 보상금 금액)와 완전비율제(보상금 비율) 중 이 계약에 해당하는 쪽
  const ncMissing =
    (ncApplies && ncRequired && !(Number(f.nonCompetePay) > 0)) ||
    (ncrApplies && ncrRequired && !(ncrFrac && ncrFrac > 0));

  // 4대보험 기준 시급 — **조교팀**의 3.3% 시급제 근로계약만이고, 대상이면 새 계약마다 필수다
  // (서버도 같은 함수로 다시 막는다). 다른 부서의 3.3% 계약에는 칸이 나오지 않는다.
  const iwShape = { payScheme: f.payScheme, incomeType: f.incomeType, isContractor: contractorNow };
  const iwApplies = insuredWageApplies(emp.department, iwShape);
  const iwMissing = iwApplies && !(Number(f.insuredHourlyWage) > 0);
  // 3.3% → 4대보험으로 바꾸는 계약 — 지금 계약서에 정해 둔 4대보험 기준 시급을 시급으로 권한다.
  // **조교팀만** — 다른 부서 계약에 남아 있던 값은 계약서에 찍히지 않으므로 「지금 계약서에 정해져 있다」고
  // 권하면 틀린 말이 된다(직원 상세도 그런 값은 넘기지 않는다).
  const convertWage =
    defaultsToFreelance(emp.department) &&
    f.payScheme === "HOURLY" &&
    !contractorNow &&
    f.incomeType === "EMPLOYEE" &&
    emp.incomeType === "FREELANCE" &&
    (emp.insuredHourlyWage ?? 0) > 0
      ? emp.insuredHourlyWage ?? 0
      : 0;

  // 4대보험 기준 월 급여 총액 — **교수부**의 3.3% 월급제·월급+인센티브 근로계약만이고, 대상이면 새 계약마다 필수다
  // (v1.78.0 — 서버도 같은 함수로 다시 막는다). 계약서 제4조에 「4대보험에 가입(전환)하거나 소급하여 적용되는 경우에는
  // 위 금액이 아니라 아래의 금액으로 진행한다」로 찍힌다.
  const imApplies = insuredMonthlyApplies(emp.department, iwShape);
  const imMissing = imApplies && !(Number(f.insuredMonthlyWage) > 0);
  // 3.3% → 4대보험으로 바꾸는 계약 — 지금 계약서에 정해 둔 4대보험 기준 금액을 월 급여 총액으로 권한다(시급과 같은 규칙.
  // 교수부의 월급제·인센티브 근로계약만 — 그 문구가 실제로 찍혀 있는 계약일 때만 「정해져 있다」고 말한다)
  const convertMonthly =
    insuredMonthlyApplies(emp.department, { payScheme: f.payScheme, incomeType: "FREELANCE", isContractor: contractorNow }) &&
    f.incomeType === "EMPLOYEE" &&
    emp.incomeType === "FREELANCE" &&
    (emp.insuredMonthlyWage ?? 0) > 0
      ? emp.insuredMonthlyWage ?? 0
      : 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (ncApplies) {
      const ncErr = nonCompetePayError(ncTerms, f.nonCompetePay === "" ? null : f.nonCompetePay);
      if (ncErr) return setErr(ncErr);
    }
    if (ncrApplies) {
      const ncrErr = nonCompeteRatioError(ncrFrac, ratioFrac, ratioWorker);
      if (ncrErr) return setErr(ncrErr);
    }
    if (ncMissing && !f.skipNonCompete)
      return setErr(ncrApplies ? nonCompeteRatioRequiredMessage(ratioWorker) : NON_COMPETE_REQUIRED_MESSAGE);
    if (iwApplies) {
      const iwErr = insuredWageError(f.insuredHourlyWage === "" ? null : f.insuredHourlyWage);
      if (iwErr) return setErr(iwErr);
    }
    if (iwMissing && !f.skipInsuredWage) return setErr(INSURED_WAGE_REQUIRED_MESSAGE);
    if (imApplies) {
      const imErr = insuredMonthlyError(f.insuredMonthlyWage === "" ? null : f.insuredMonthlyWage);
      if (imErr) return setErr(imErr);
    }
    if (imMissing && !f.skipInsuredWage) return setErr(INSURED_MONTHLY_REQUIRED_MESSAGE);
    if (f.payScheme === "INCENTIVE") {
      const incErr = incentiveFormError(f as any);
      if (incErr) return setErr(incErr);
    }
    if (pwApplies && f.probationPayOn) {
      if (f.probationWage === "")
        return setErr("수습기간 급여를 넣어 주세요 — 수습기간에도 같은 급여면 「다르게 정함」 체크를 끄세요.");
      const pwErr = probationWageError(pwTerms, f.probationWage);
      if (pwErr) return setErr(pwErr);
    }
    setSaving(true);
    const res = await fetch("/api/contracts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        employeeId: emp.id,
        stage: f.stage,
        startDate: f.startDate,
        endDate: f.endDate || null,
        isProbation: probationOn,
        // 수습기간 급여 — 켜고 금액을 넣은 때만. 대상이 아닌 계약(수습 없음·위탁·완전비율제)이면 서버도 지운다
        probationWage: pwApplies && f.probationPayOn && f.probationWage !== "" ? Number(f.probationWage) : null,
        incomeType: contractorIncomeType({ payScheme: f.payScheme, isContractor: contractorNow, incomeType: f.incomeType }),
        payScheme: f.payScheme,
        baseWage: f.baseWage,
        positionAllow: f.positionAllow,
        mealAllow: f.mealAllow,
        carAllow: f.carAllow,
        // 인센티브 조건(기준 인원·기준금액 또는 구간표, 산정 대상·방식) — 조건 수정과 같은 함수
        ...incentivePayload(f as any),
        ratioPercent: f.ratioPercent === "" ? null : Number(f.ratioPercent) / 100,
        ratioMinGuarantee: f.ratioMinGuarantee === "" ? null : Number(f.ratioMinGuarantee),
        isContractor: contractorNow,
        ratioEmployee: ratioWorker,
        // 상한은 비율제 근로계약에서만 뜻이 있다 — 서버도 같은 규칙으로 지운다(normalizeRatioTerms)
        ratioWageCap: ratioWorker && f.ratioWageCap !== "" ? Number(f.ratioWageCap) : null,
        fixedBaseHours: f.fixedBaseHours === "" ? null : Number(f.fixedBaseHours),
        fixedOtHours: f.fixedOtHours === "" ? null : Number(f.fixedOtHours),
        fixedNightHours: f.fixedNightHours === "" ? null : Number(f.fixedNightHours),
        // 대상이 아닌 계약이면 보내지 않는다(금액은 월급제·인센티브 근로계약, 비율은 완전비율제) — 서버도 지운다
        nonCompetePay: ncApplies && f.nonCompetePay !== "" ? Number(f.nonCompetePay) : null,
        nonCompeteRatio: ncrApplies && ncrFrac != null ? ncrFrac : null,
        skipNonCompete: ncMissing ? !!f.skipNonCompete : false,
        // 대상이 아닌 계약(4대보험·월급제·위탁)이면 보내지 않는다 — 서버도 지운다
        insuredHourlyWage: iwApplies && f.insuredHourlyWage !== "" ? Number(f.insuredHourlyWage) : null,
        // 교수부의 3.3% 월급제·인센티브 근로계약만 — 대상이 아니면 보내지 않는다(서버도 지운다)
        insuredMonthlyWage: imApplies && f.insuredMonthlyWage !== "" ? Number(f.insuredMonthlyWage) : null,
        skipInsuredWage: iwMissing || imMissing ? !!f.skipInsuredWage : false,
        position: f.position,
        duty: f.duty,
        note: f.note || null,
      }),
    });
    setSaving(false);
    if (res.ok) {
      setOpen(false);
      router.refresh();
    } else {
      const j = await res.json().catch(() => ({}));
      setErr(j.error || "신규 계약 생성에 실패했습니다.");
    }
  }

  if (!open) {
    return (
      <button className="text-xs text-brand-600 font-semibold" onClick={() => setOpen(true)}>
        + 신규 계약 작성
      </button>
    );
  }

  const isMonthly = f.payScheme === "MONTHLY" || f.payScheme === "INCENTIVE";

  return (
    <form onSubmit={submit} className="border border-brand-100 bg-brand-50/40 rounded-xl p-4 space-y-3 text-sm">
      <div className="flex items-center justify-between">
        <span className="font-bold text-slate-800">신규 계약 작성</span>
        <button type="button" className="text-xs text-slate-400" onClick={() => setOpen(false)}>닫기 ✕</button>
      </div>
      <p className="text-xs text-slate-500">
        기존 확정 계약서는 이력에 그대로 남고(만료 처리), 아래 조건으로 새 계약이 생성됩니다.
        저장 후 새 계약 행에서 <b>계약서 발급</b>을 누르세요.
      </p>

      <div className="grid grid-cols-2 gap-3">
        <L label="계약 단계">
          <select
            className="input"
            value={f.stage}
            onChange={(e) => {
              const stage = e.target.value;
              setF((p) => ({ ...p, stage, isProbation: defaultProbation(stage) }));
            }}
          >
            {Object.entries(CONTRACT_STAGE_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </L>
        <L label="급여형태 (변경 가능)">
          <select
            className="input"
            value={f.payScheme}
            onChange={(e) => {
              const v = e.target.value;
              // 완전비율제로 바꾸면 기본인 위탁(사업소득)으로 맞추고, 화면에 칸이 없는 식대·수당을 비운다
              // (숨은 값이 비율급 위에 얹히지 않게). 근로계약은 아래 '계약 형태' 에서 고른다.
              // 그 밖은 위탁 체크칸의 기본값을 다시 정한다(조교팀 3.3% 시급제 = 위탁 — 손으로 고른 값은 그대로)
              setF((p) => {
                if (v === "RATIO" && p.payScheme !== "RATIO")
                  return { ...p, payScheme: v, ratioEmployee: false, incomeType: "FREELANCE", mealAllow: 0, carAllow: 0, positionAllow: 0 };
                if (v === "RATIO" || !p.contractorAuto) return { ...p, payScheme: v };
                const on = contractorFor(v);
                return { ...p, payScheme: v, isContractor: on, ...(on ? { incomeType: "FREELANCE" } : {}) };
              });
            }}
          >
            {Object.entries(PAY_SCHEME_LABEL).map(([k, v]) => (
              // 완전비율제의 위탁/근로는 아래 '계약 형태' 에서 고른다
              <option key={k} value={k}>{k === "RATIO" ? "완전비율제" : v}</option>
            ))}
          </select>
        </L>
        <L label="세무/보험 구분 (4대보험 · 3.3%)">
          <select
            className="input"
            value={ratioWorker ? "EMPLOYEE" : f.payScheme !== "RATIO" && f.isContractor ? "FREELANCE" : f.incomeType}
            // 비율제 근로계약은 4대보험이, 시급제·월급제 위탁은 3.3% 가 전제라 고를 것이 없다(서버도 같은 값으로 맞춘다)
            disabled={ratioWorker || (f.payScheme !== "RATIO" && !!f.isContractor)}
            onChange={(e) => {
              const v = e.target.value;
              // 4대보험 직원은 식대 20만원 포함이 기본 규칙 (전환 시 자동 반영, 수정 가능) — 식대 칸이 보이는
              // 월급제·인센티브만. 시급제에는 칸이 없어 채우면 보이지 않는 값이 시급 위에 얹힌다
              setF((p) => ({
                ...p,
                incomeType: v,
                mealAllow: mealAllowOnIncomeSwitch({ to: v, payScheme: p.payScheme, current: p.mealAllow }),
              }));
            }}
          >
            {Object.entries(INCOME_TYPE_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </L>
        <L label="계약 시작일 *">
          <input type="date" required className="input" value={f.startDate} onChange={(e) => set("startDate", e.target.value)} />
        </L>
        <L label="계약 종료일 (정규직은 공란)">
          <input type="date" className="input" value={f.endDate} onChange={(e) => set("endDate", e.target.value)} />
        </L>
      </div>

      {contractorNow ? (
        <p className="text-xs text-slate-400">위탁계약에는 수습 조항이 없습니다.</p>
      ) : (
        <label className="flex items-center gap-2">
          <input type="checkbox" className="w-4 h-4" checked={f.isProbation} onChange={(e) => set("isProbation", e.target.checked)} />
          <span>수습기간 {PROBATION_MONTHS}개월 조항 포함 <span className="text-slate-400">(신규 계약만 — 갱신·정규 계약서에는 제외)</span></span>
        </label>
      )}
      {probationOn && probation && (
        <div className="text-xs text-slate-500 -mt-1 ml-6 break-keep space-y-0.5">
          <p>
            수습 종료 <b className="tnum whitespace-nowrap">{probation.endYmd}</b>
            {probation.noticeByYmd && (
              <>
                {" · "}본채용을 하지 않으려면{" "}
                <b className="tnum whitespace-nowrap text-amber-700">{probation.noticeByYmd}</b> 까지 사유를 적어
                서면 통지{" "}
                <span className="text-slate-400">
                  (근속 3개월부터는 수습 중이어도 30일 해고예고 대상 — 늦으면 해고예고수당. 근로기준법 §26·§27)
                </span>
              </>
            )}
          </p>
          {f.endDate && f.endDate <= probation.endYmd && (
            <p className="text-amber-700">
              계약 종료일({f.endDate})이 수습 종료일보다 빠르거나 같아 수습이 계약 전체를 덮습니다 — 수습 조항이
              필요한지 확인하세요.
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        {f.payScheme !== "RATIO" && (
          <L label={f.payScheme === "HOURLY" ? "시급 (원)" : "월 급여 총액 (원)"}>
            <input type="number" className="input" value={f.baseWage} onChange={(e) => set("baseWage", e.target.value)} />
          </L>
        )}
        {isMonthly && (
          <>
            <L label="직책수당"><input type="number" className="input" value={f.positionAllow} onChange={(e) => set("positionAllow", e.target.value)} /></L>
            <L label="식대 (비과세)"><input type="number" className="input" value={f.mealAllow} onChange={(e) => set("mealAllow", e.target.value)} /></L>
            <L label="차량유지비 (비과세)"><input type="number" className="input" value={f.carAllow} onChange={(e) => set("carAllow", e.target.value)} /></L>
          </>
        )}
        {f.payScheme === "INCENTIVE" && <IncentiveTermsFields value={f as any} set={set} />}
        {f.payScheme === "RATIO" && (
          <>
            <L label={ratioWorker ? "임금 비율 (%) — 수강료 입금액 중" : "위탁 비율 (%)"}><input type="number" step="0.1" className="input" value={f.ratioPercent} onChange={(e) => set("ratioPercent", e.target.value)} /></L>
            <L label={ratioWorker ? "보장급 (월, 원) — 근로기준법 §47" : "위탁 최저보장 (월, 원)"}><input type="number" className="input" placeholder="없으면 비움" value={f.ratioMinGuarantee} onChange={(e) => set("ratioMinGuarantee", e.target.value)} /></L>
          </>
        )}
        <L label="직책"><input className="input" value={f.position} onChange={(e) => set("position", e.target.value)} /></L>
        <L label="업무내용"><input className="input" value={f.duty} onChange={(e) => set("duty", e.target.value)} /></L>
      </div>

      {/* 시급제에 화면에 없는 수당이 이어져 오면(카드에 남은 값) 드러낸다 — 시급 위에 따로 지급된다 */}
      <HiddenAllowanceNotice
        payScheme={f.payScheme}
        positionAllow={f.positionAllow}
        mealAllow={f.mealAllow}
        carAllow={f.carAllow}
        onClear={() => setF((p) => ({ ...p, positionAllow: 0, mealAllow: 0, carAllow: 0 }))}
      />
      {convertWage > 0 &&
        (Number(f.baseWage) === convertWage ? (
          <p className="text-[11px] text-slate-500 break-keep">
            지금 계약서의 <b>4대보험 기준 시급 {convertWage.toLocaleString()}원</b>을 이 계약의 시급으로 적었습니다.
          </p>
        ) : (
          <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 break-keep">
            지금 계약서에 <b>4대보험 기준 시급 {convertWage.toLocaleString()}원</b>이 정해져 있습니다(제4조). 3.3% 에서
            4대보험으로 바꾸는 계약이면 시급을 이 금액으로 적으세요.{" "}
            <button
              type="button"
              className="underline font-semibold text-brand-700"
              onClick={() => set("baseWage", convertWage)}
            >
              시급에 {convertWage.toLocaleString()}원 적용
            </button>
          </div>
        ))}
      {convertMonthly > 0 &&
        (Number(f.baseWage) === convertMonthly ? (
          <p className="text-[11px] text-slate-500 break-keep">
            지금 계약서의 <b>4대보험 기준 월 급여 총액 {convertMonthly.toLocaleString()}원</b>을 이 계약의 월 급여 총액으로
            적었습니다.
          </p>
        ) : (
          <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 break-keep">
            지금 계약서에 <b>4대보험 기준 월 급여 총액 {convertMonthly.toLocaleString()}원</b>이 정해져 있습니다(제4조).
            3.3% 에서 4대보험으로 바꾸는 계약이면 월 급여 총액을 이 금액으로 적으세요.{" "}
            <button
              type="button"
              className="underline font-semibold text-brand-700"
              onClick={() => set("baseWage", convertMonthly)}
            >
              월 급여 총액에 {convertMonthly.toLocaleString()}원 적용
            </button>
          </div>
        ))}
      {f.payScheme === "RATIO" ? (
        <RatioContractField
          employee={f.ratioEmployee}
          cap={f.ratioWageCap}
          // 근로계약이면 4대보험(근로소득) + 식대(비과세·비율급에 포함) 기본값, 위탁이면 사업소득 + 식대 비움
          onEmployee={(v) => setF((p) => ({ ...p, ...ratioFormSwitch(v, p) }))}
          onCap={(v) => set("ratioWageCap", v)}
          meal={f.mealAllow}
          car={f.carAllow}
          onMeal={(v) => set("mealAllow", v)}
          onCar={(v) => set("carAllow", v)}
        />
      ) : (
        <ContractorField
          checked={!!f.isContractor}
          payScheme={f.payScheme}
          onChange={(v) =>
            setF((p) => ({
              ...p,
              isContractor: v,
              contractorAuto: false, // 손으로 고른 값 — 급여형태를 바꿔도 되돌리지 않는다
              ...(v ? { incomeType: "FREELANCE" } : {}),
            }))
          }
          note={
            toContractor ? (
              <span className="text-amber-800">
                {defaultsToFreelance(emp.department) && f.payScheme === "HOURLY" && f.contractorAuto ? (
                  <>
                    조교팀의 3.3% 시급제 계약은 <b>이번 계약부터 위탁용역업무계약</b>으로 작성합니다(지금은 근로계약).
                    근로계약으로 맺으려면 체크를 끄세요.{" "}
                  </>
                ) : (
                  <>지금 근로계약인 직원을 이번 계약부터 위탁으로 바꿉니다. </>
                )}
                ⚠ 계약서만 바꾼다고 근로자가 아니게 되지는 않습니다 — 출퇴근 관리·업무 지시·근무시간 통제가 지금과 같으면
                근로자로 판단될 수 있습니다. 근로계약으로 일한 기간의 퇴직금(1년 이상·주 15시간 이상)·미사용 연차수당은 따로
                정산해야 할 수 있습니다.
              </span>
            ) : undefined
          }
        />
      )}
      {isMonthly && !f.isContractor && f.payScheme !== "RATIO" && (
        <FixedHoursFields f={f} set={set} />
      )}
      {pwApplies && (
        <ProbationPayField
          on={f.probationPayOn}
          onToggle={(v) => setF((p) => ({ ...p, probationPayOn: v, ...(v ? {} : { probationWage: "" as number | "" }) }))}
          value={f.probationWage}
          onChange={(v) => set("probationWage", v)}
          terms={pwTerms}
          endYmd={probation?.endYmd ?? null}
        />
      )}
      {probationOn && f.payScheme === "RATIO" && (
        <p className="text-[11px] text-slate-400 break-keep">
          완전비율제는 매출 × 비율로 정해져 수습기간 급여를 따로 적는 칸이 없습니다.
        </p>
      )}
      {iwApplies && (
        <InsuredWageField
          value={f.insuredHourlyWage}
          onChange={(v) => set("insuredHourlyWage", v)}
          baseWage={f.baseWage}
          skip={f.skipInsuredWage}
          onSkip={(v) => set("skipInsuredWage", v)}
        />
      )}
      {imApplies && (
        <InsuredMonthlyField
          value={f.insuredMonthlyWage}
          onChange={(v) => set("insuredMonthlyWage", v)}
          baseWage={f.baseWage}
          positionAllow={f.positionAllow}
          skip={f.skipInsuredWage}
          onSkip={(v) => set("skipInsuredWage", v)}
        />
      )}
      {ncApplies && (
        <NonCompeteField
          value={f.nonCompetePay}
          onChange={(v) => set("nonCompetePay", v)}
          required={ncRequired}
          terms={ncTerms}
          skip={f.skipNonCompete}
          onSkip={(v) => set("skipNonCompete", v)}
        />
      )}
      {ncrApplies && (
        <NonCompeteRatioField
          value={f.nonCompeteRatio}
          onChange={(v) => set("nonCompeteRatio", v)}
          required={ncrRequired}
          ratioPercent={ratioFrac}
          worker={ratioWorker}
          capped={ratioWorker && f.ratioWageCap !== ""}
          skip={f.skipNonCompete}
          onSkip={(v) => set("skipNonCompete", v)}
        />
      )}

      <L label="메모 (선택)">
        <input className="input" placeholder="예: 연봉 조정 재계약" value={f.note} onChange={(e) => set("note", e.target.value)} />
      </L>

      {err && <p className="text-xs text-red-600">{err}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>취소</button>
        <button className="btn-primary" disabled={saving}>{saving ? "저장 중…" : "신규 계약 생성"}</button>
      </div>
    </form>
  );
}

function L({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
    </div>
  );
}
