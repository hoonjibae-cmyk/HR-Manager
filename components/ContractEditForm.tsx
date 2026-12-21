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
  insuredWageApplies,
  insuredWageError,
  insuredMonthlyApplies,
  insuredMonthlyError,
} from "@/lib/insured-wage";
import { probationMonthOptions, probationOptionLabel, probationTimeline } from "@/lib/probation";
import { probationWageApplies, probationWageError } from "@/lib/probation-pay";
import ProbationPayField from "./ProbationPayField";
import { contractorIncomeType } from "@/lib/service-contract";

export interface ContractSnapshot {
  id: number;
  stage: string;
  startDate: string;
  endDate: string;
  isProbation: boolean;
  /** 수습 개월 — 계약에 저장된 값(2026-11 이전 계약은 2, 이후 3) */
  probationMonths: number;
  /** 수습기간 급여 — 수습기간의 급여를 원래 급여와 다르게 정한 계약만(lib/probation-pay.ts). 없으면 null */
  probationWage?: number | null;
  payScheme: string;
  incomeType: string;
  baseWage: number;
  positionAllow: number;
  mealAllow: number;
  carAllow: number;
  incThreshold: number | null;
  incPerStudent: number | null;
  incRevenuePercent: number | null; // 0~1
  /** 인원 기준 인센티브 산정 대상 — null/"OWN"=담당 원생, "ACADEMY"=학원 전체 재원생(교수부장) */
  incScope: string | null;
  /** 재원생 수 산정 방식 (ACADEMY) — "SNAPSHOT15" | "WEIGHTED" */
  incCountMethod: string | null;
  /** 구간표(lib/incentive-tiers.ts) — 없으면 null */
  incTiers?: unknown;
  ratioPercent: number | null; // 0~1
  ratioMinGuarantee: number | null;
  isContractor: boolean;
  /** 비율제 근로계약(4대보험) — RATIO 일 때만 뜻이 있다 */
  ratioEmployee: boolean;
  /** 근로소득 상한(월) — 비율제 근로계약만 */
  ratioWageCap: number | null;
  fixedBaseHours: number | null;
  fixedOtHours: number | null;
  fixedNightHours: number | null;
  /** 경업금지 보상금(월) — 있으면 근로계약서에 제8조가 들어간다 */
  nonCompetePay: number | null;
  /** 경업금지 보상금 비율(위탁, 0.03 = 3%) — 있으면 위탁계약서 제5조·제7조에 보상금 조항이 들어간다 */
  nonCompeteRatio: number | null;
  /** 4대보험 기준 시급 — 3.3% 시급제 근로계약만. 있으면 근로계약서 제4조 ① 아래에 찍힌다 */
  insuredHourlyWage: number | null;
  /**
   * 4대보험 기준 월 급여 총액 — 교수부의 3.3% 월급제·인센티브 근로계약만(v1.78.0). 있으면 근로계약서 제4조 ① 의
   * 임금 항목 표 아래에 찍힌다
   */
  insuredMonthlyWage: number | null;
  note: string;
}

/** 이미 만든 계약의 조건·기간 수정 (오타 정정, 조건 변경) */
export default function ContractEditForm({
  contract,
  deletable,
  fileCount = 0,
  department,
  schedule,
}: {
  contract: ContractSnapshot;
  deletable: boolean;
  /** 이 계약에 붙은 서명본 스캔 수 — 삭제 경고에 적는다 */
  fileCount?: number;
  /** 교수부면 경업금지 보상금 안내를 띄운다(수정에서는 막지 않는다 — 옛 계약 오타 정정) */
  department?: string | null;
  /** 근로시간표(JSON) — 보상금 미리보기의 기본급 산정시간 환산용 */
  schedule?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [f, setF] = useState({
    ...contract,
    incThreshold: contract.incThreshold ?? "",
    incPerStudent: contract.incPerStudent ?? "",
    incRevenuePercent: contract.incRevenuePercent != null ? contract.incRevenuePercent * 100 : "",
    ...incentiveFormInitial(contract),
    ratioPercent: contract.ratioPercent != null ? contract.ratioPercent * 100 : "",
    ratioMinGuarantee: contract.ratioMinGuarantee ?? "",
    ratioEmployee: !!contract.ratioEmployee,
    ratioWageCap: (contract.ratioWageCap ?? "") as number | "",
    fixedBaseHours: contract.fixedBaseHours ?? "",
    fixedOtHours: contract.fixedOtHours ?? "",
    fixedNightHours: contract.fixedNightHours ?? "",
    nonCompetePay: contract.nonCompetePay ?? "",
    nonCompeteRatio:
      contract.nonCompeteRatio != null ? Math.round(contract.nonCompeteRatio * 10000) / 100 : "",
    insuredHourlyWage: (contract.insuredHourlyWage ?? "") as number | "",
    insuredMonthlyWage: (contract.insuredMonthlyWage ?? "") as number | "",
    // 수습기간 급여 — 저장값이 있으면 켜진 채로 연다
    probationPayOn: (contract.probationWage ?? 0) > 0,
    probationWage: (contract.probationWage ?? "") as number | "",
  });
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  // 완전비율제는 계약 형태(위탁/근로)로, 그 밖은 위탁 체크칸으로 위탁 여부가 정해진다
  const ratioWorker = f.payScheme === "RATIO" && !!f.ratioEmployee;
  const contractorNow = f.payScheme === "RATIO" ? !f.ratioEmployee : !!f.isContractor;
  // 보상금 비율 — 완전비율제 전부(위탁·비율제 근로계약). 위탁 ↔ 근로를 바꿔도 값은 그대로 간다
  const ncrApplies = nonCompeteRatioApplies({ payScheme: f.payScheme });
  const ratioFrac = f.ratioPercent === "" ? 0 : Number(f.ratioPercent) / 100;
  const ncrFrac = f.nonCompeteRatio === "" ? null : Number(f.nonCompeteRatio) / 100;

  const ncShape = { payScheme: f.payScheme, isContractor: contractorNow, ratioEmployee: ratioWorker };
  const ncApplies = nonCompetePayApplies(ncShape);
  const ncTerms = {
    baseWage: Number(f.baseWage) || 0,
    positionAllow: Number(f.positionAllow) || 0,
    mealAllow: Number(f.mealAllow) || 0,
    carAllow: Number(f.carAllow) || 0,
    fixedBaseHours: f.fixedBaseHours === "" ? null : Number(f.fixedBaseHours),
    fixedOtHours: f.fixedOtHours === "" ? null : Number(f.fixedOtHours),
    fixedNightHours: f.fixedNightHours === "" ? null : Number(f.fixedNightHours),
    schedule: parseSchedule(schedule ?? "[]"),
  };

  // 수습기간 급여 — 수습이 있는 월급제·인센티브·시급제 근로계약만(서버도 같은 함수로 다시 본다)
  const probationOn = f.isProbation && !contractorNow;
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
  const probationEnd = probationOn ? probationTimeline(f.startDate, f.probationMonths)?.endYmd ?? null : null;

  // 4대보험 기준 시급 — **조교팀**의 3.3% 시급제 근로계약만. 수정에서는 필수로 막지 않는다(옛 계약 오타 정정)
  const iwShape = { payScheme: f.payScheme, incomeType: f.incomeType, isContractor: contractorNow };
  const iwApplies = insuredWageApplies(department, iwShape);
  // 4대보험 기준 월 급여 총액 — **교수부**의 3.3% 월급제·월급+인센티브 근로계약만(v1.78.0). 같은 규칙 — 수정에서는 막지 않는다
  const imApplies = insuredMonthlyApplies(department, iwShape);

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
    if (iwApplies) {
      const iwErr = insuredWageError(f.insuredHourlyWage === "" ? null : f.insuredHourlyWage);
      if (iwErr) return setErr(iwErr);
    }
    if (imApplies) {
      const imErr = insuredMonthlyError(f.insuredMonthlyWage === "" ? null : f.insuredMonthlyWage);
      if (imErr) return setErr(imErr);
    }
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
    const res = await fetch(`/api/contracts/${contract.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        stage: f.stage,
        startDate: f.startDate,
        endDate: f.endDate || null,
        // 위탁 계약에는 수습이 없다(칸을 숨긴다 — 서버도 끈다)
        isProbation: contractorNow ? false : f.isProbation,
        // 고른 때만 보낸다 — 손대지 않은 옛 계약의 저장값이 범위 검사에 걸려 수정이 막히지 않게
        ...(f.probationMonths !== contract.probationMonths ? { probationMonths: f.probationMonths } : {}),
        // 수습기간 급여 — 끄거나 대상이 아닌 계약으로 바꾸면 지운다(서버도 같은 규칙)
        probationWage: pwApplies && f.probationPayOn && f.probationWage !== "" ? Number(f.probationWage) : null,
        payScheme: f.payScheme,
        // 시급제·월급제 위탁은 사업소득(3.3%) — 서버도 같은 함수로 맞춘다
        incomeType: contractorIncomeType({ payScheme: f.payScheme, isContractor: contractorNow, incomeType: f.incomeType }),
        baseWage: f.baseWage,
        positionAllow: f.positionAllow,
        mealAllow: f.mealAllow,
        carAllow: f.carAllow,
        // 인센티브 조건(기준 인원·기준금액 또는 구간표, 산정 대상·방식) — 신규 계약과 같은 함수
        ...incentivePayload(f as any),
        ratioPercent: f.ratioPercent === "" ? null : Number(f.ratioPercent) / 100,
        ratioMinGuarantee: f.ratioMinGuarantee === "" ? null : Number(f.ratioMinGuarantee),
        isContractor: contractorNow,
        ratioEmployee: ratioWorker,
        ratioWageCap: ratioWorker && f.ratioWageCap !== "" ? Number(f.ratioWageCap) : null,
        fixedBaseHours: f.fixedBaseHours === "" ? null : Number(f.fixedBaseHours),
        fixedOtHours: f.fixedOtHours === "" ? null : Number(f.fixedOtHours),
        fixedNightHours: f.fixedNightHours === "" ? null : Number(f.fixedNightHours),
        nonCompetePay: ncApplies && f.nonCompetePay !== "" ? Number(f.nonCompetePay) : null,
        nonCompeteRatio: ncrApplies && ncrFrac != null ? ncrFrac : null,
        // 대상이 아닌 계약으로 바꾸면 지운다(서버도 같은 규칙) — 4대보험 계약서에 3.3% 문구가 남지 않게
        insuredHourlyWage: iwApplies && f.insuredHourlyWage !== "" ? Number(f.insuredHourlyWage) : null,
        insuredMonthlyWage: imApplies && f.insuredMonthlyWage !== "" ? Number(f.insuredMonthlyWage) : null,
        note: f.note || null,
      }),
    });
    setSaving(false);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return setErr(j.error || "수정에 실패했습니다.");
    if (j.issues?.length) alert("수정했습니다.\n\n확인 필요:\n· " + j.issues.join("\n· "));
    setOpen(false);
    router.refresh();
  }

  async function remove() {
    // 계약을 지우면 딸린 서명본 스캔도 함께 사라진다(cascade). 종이 원본을 다시 스캔하지 않으면
    // 복구되지 않으므로 **몇 건이 함께 지워지는지 먼저 적는다**.
    const scanWarn = fileCount
      ? `\n\n⚠ 첨부된 서명본 스캔 ${fileCount}건도 함께 삭제되며 되돌릴 수 없습니다.`
      : "";
    if (
      !confirm(
        `이 계약을 삭제합니다.\n직전 계약의 기간이 늘어나 빈틈을 메웁니다.${scanWarn}\n\n계속할까요?`
      )
    )
      return;
    setSaving(true);
    const res = await fetch(`/api/contracts/${contract.id}`, { method: "DELETE" });
    const j = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) return alert("삭제 실패: " + (j.error || ""));
    if (j.issues?.length) alert("삭제했습니다.\n\n확인 필요:\n· " + j.issues.join("\n· "));
    router.refresh();
  }

  if (!open)
    return (
      <button className="text-xs text-slate-500 font-semibold" onClick={() => setOpen(true)}>
        조건 수정
      </button>
    );

  const isMonthly = f.payScheme === "MONTHLY" || f.payScheme === "INCENTIVE";

  return (
    <form onSubmit={submit} className="w-full border border-slate-200 rounded-lg p-3 mt-1 space-y-3">
      <div className="grid sm:grid-cols-2 gap-2">
        <L label="계약단계">
          <select className="input" value={f.stage} onChange={(e) => set("stage", e.target.value)}>
            {Object.entries(CONTRACT_STAGE_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </L>
        <L label="수습">
          {/* 개월은 그 계약에 저장된 값을 보여 준다 — 2개월로 서명한 옛 계약을 현행(3개월)으로 바꾸면
              다시 뽑는 계약서가 서명본과 달라진다. 서명 전 계약만 현행으로 바꾼다.
              위탁 계약에는 수습이 없다 — 고를 것이 없다(서버도 끈다) */}
          <select
            className="input"
            disabled={contractorNow}
            title={contractorNow ? "위탁계약에는 수습 조항이 없습니다" : undefined}
            value={f.isProbation && !contractorNow ? String(f.probationMonths) : "0"}
            onChange={(e) => {
              const v = Number(e.target.value);
              setF((p: any) => (v === 0 ? { ...p, isProbation: false } : { ...p, isProbation: true, probationMonths: v }));
            }}
          >
            <option value="0">해당 없음</option>
            {probationMonthOptions(contract.probationMonths).map((m) => (
              <option key={m} value={String(m)}>
                {probationOptionLabel(m)}
              </option>
            ))}
          </select>
        </L>
        <L label="시작일">
          <input type="date" required className="input" value={f.startDate} onChange={(e) => set("startDate", e.target.value)} />
        </L>
        <L label="종료일 (공란=기한 없음)">
          <input type="date" className="input" value={f.endDate} onChange={(e) => set("endDate", e.target.value)} />
        </L>
        <L label="세무/보험">
          <select
            className="input"
            value={ratioWorker ? "EMPLOYEE" : f.payScheme !== "RATIO" && f.isContractor ? "FREELANCE" : f.incomeType}
            // 비율제 근로계약은 4대보험이, 시급제·월급제 위탁은 3.3% 가 전제다(서버도 같은 값으로 맞춘다)
            disabled={ratioWorker || (f.payScheme !== "RATIO" && !!f.isContractor)}
            // 수정에서는 세무구분만 바꾼다 — 식대는 건드리지 않는다(월급제는 칸에서 직접 고치고, 시급제는 칸이 없다)
            onChange={(e) => set("incomeType", e.target.value)}
          >
            {Object.entries(INCOME_TYPE_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </L>
        <L label="급여형태">
          <select
            className="input"
            value={f.payScheme}
            onChange={(e) => {
              const v = e.target.value;
              // 완전비율제로 바꾸면 기본인 위탁(사업소득)으로 맞추고, 화면에 칸이 없는 식대·수당을 비운다
              setF((p: any) =>
                v === "RATIO" && p.payScheme !== "RATIO"
                  ? { ...p, payScheme: v, ratioEmployee: false, incomeType: "FREELANCE", mealAllow: 0, carAllow: 0, positionAllow: 0 }
                  : { ...p, payScheme: v }
              );
            }}
          >
            {Object.entries(PAY_SCHEME_LABEL).map(([k, v]) => (
              // 완전비율제의 위탁/근로는 아래 '계약 형태' 에서 고른다
              <option key={k} value={k}>{k === "RATIO" ? "완전비율제" : v}</option>
            ))}
          </select>
        </L>
        {f.payScheme !== "RATIO" && (
          <L label={f.payScheme === "HOURLY" ? "시급 (원)" : "월 급여 총액 (원)"}>
            <input type="number" className="input" value={f.baseWage} onChange={(e) => set("baseWage", e.target.value)} />
          </L>
        )}
        {f.payScheme === "RATIO" && (
          <>
            <L label={ratioWorker ? "임금 비율 (%) — 수강료 입금액 중" : "위탁 비율 (%)"}>
              <input type="number" step="0.1" className="input" value={f.ratioPercent} onChange={(e) => set("ratioPercent", e.target.value)} />
            </L>
            <L label={ratioWorker ? "보장급 (월, 원) — 근로기준법 §47" : "위탁 최저보장 (월, 원)"}>
              <input type="number" className="input" placeholder="없으면 비움" value={f.ratioMinGuarantee} onChange={(e) => set("ratioMinGuarantee", e.target.value)} />
            </L>
          </>
        )}
        {isMonthly && (
          <>
            <L label="직책수당"><input type="number" className="input" value={f.positionAllow} onChange={(e) => set("positionAllow", e.target.value)} /></L>
            <L label="식대(비과세·총액 포함)"><input type="number" className="input" value={f.mealAllow} onChange={(e) => set("mealAllow", e.target.value)} /></L>
            <L label="차량유지비(비과세·총액 포함)"><input type="number" className="input" value={f.carAllow} onChange={(e) => set("carAllow", e.target.value)} /></L>
          </>
        )}
        {f.payScheme === "INCENTIVE" && (
          <IncentiveTermsFields value={f as any} set={set} perStudentLabel="기준 금액 (원)" />
        )}
        <L label="비고"><input className="input" value={f.note} onChange={(e) => set("note", e.target.value)} /></L>
      </div>
      {/* 시급제에 화면에 없는 수당이 저장돼 있으면 드러낸다 — 시급 위에 따로 지급된다 */}
      <HiddenAllowanceNotice
        payScheme={f.payScheme}
        positionAllow={f.positionAllow}
        mealAllow={f.mealAllow}
        carAllow={f.carAllow}
        onClear={() => setF((p: any) => ({ ...p, positionAllow: 0, mealAllow: 0, carAllow: 0 }))}
      />
      {f.payScheme === "RATIO" ? (
        <RatioContractField
          employee={!!f.ratioEmployee}
          cap={f.ratioWageCap}
          // 근로계약이면 4대보험(근로소득) + 식대(비과세·비율급에 포함) 기본값, 위탁이면 사업소득 + 식대 비움
          onEmployee={(v) => setF((p: any) => ({ ...p, ...ratioFormSwitch(v, p) }))}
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
          onChange={(v) => setF((p: any) => ({ ...p, isContractor: v, ...(v ? { incomeType: "FREELANCE" } : {}) }))}
          note={
            f.isContractor !== contract.isContractor && f.payScheme !== "RATIO" ? (
              <span className="text-amber-800">
                이미 서명한 계약의 형태(근로 ↔ 위탁)를 고치면 다시 뽑는 계약서가 다른 서식으로 바뀝니다 — 서명본과
                달라지므로, 형태를 바꾸는 것이면 조건 수정보다 <b>신규 계약 작성</b>이 맞습니다.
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
          on={!!f.probationPayOn}
          onToggle={(v) => setF((p: any) => ({ ...p, probationPayOn: v, ...(v ? {} : { probationWage: "" }) }))}
          value={f.probationWage}
          onChange={(v) => set("probationWage", v)}
          terms={pwTerms}
          endYmd={probationEnd}
          // 이미 만든 계약이다 — 서명이 끝났으면 다시 뽑는 계약서가 서명본과 달라진다
          signedNote
        />
      )}
      {iwApplies && (
        <InsuredWageField
          value={f.insuredHourlyWage}
          onChange={(v) => set("insuredHourlyWage", v)}
          baseWage={f.baseWage}
        />
      )}
      {imApplies && (
        <InsuredMonthlyField
          value={f.insuredMonthlyWage}
          onChange={(v) => set("insuredMonthlyWage", v)}
          baseWage={f.baseWage}
          positionAllow={f.positionAllow}
        />
      )}
      {ncApplies && (
        <NonCompeteField
          value={f.nonCompetePay}
          onChange={(v) => set("nonCompetePay", v)}
          required={nonCompeteRequired(department, ncShape)}
          terms={ncTerms}
        />
      )}
      {ncrApplies && (
        <NonCompeteRatioField
          value={f.nonCompeteRatio}
          onChange={(v) => set("nonCompeteRatio", v)}
          required={nonCompeteRatioRequired({ payScheme: f.payScheme, ratioEmployee: ratioWorker }, department)}
          ratioPercent={ratioFrac}
          worker={ratioWorker}
          capped={ratioWorker && f.ratioWageCap !== ""}
        />
      )}
      {err && <p className="text-xs text-red-600">{err}</p>}
      <div className="flex gap-2 justify-end">
        {deletable && (
          <button type="button" className="btn-ghost text-xs text-red-600" onClick={remove} disabled={saving}>
            계약 삭제
          </button>
        )}
        <button type="button" className="btn-ghost text-xs" onClick={() => setOpen(false)}>닫기</button>
        <button className="btn-primary text-xs" disabled={saving}>{saving ? "저장 중…" : "수정 저장"}</button>
      </div>
    </form>
  );
}

function L({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="label text-[11px]">{label}</label>
      {children}
    </div>
  );
}
