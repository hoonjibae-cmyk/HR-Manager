"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  INCOME_TYPE_LABEL,
  PAY_SCHEME_LABEL,
  DEPARTMENTS,
  DAY_KO,
  type ScheduleDay,
} from "@/lib/constants";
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
import NonCompeteField from "./NonCompeteField";
import NonCompeteRatioField from "./NonCompeteRatioField";
import RatioContractField from "./RatioContractField";
import { ratioFormSwitch, hasSplitIncome } from "@/lib/ratio-employee";
import { bizIncomeAccountError } from "@/lib/bank-account";
import InsuredWageField from "./InsuredWageField";
import InsuredMonthlyField from "./InsuredMonthlyField";
import ContractorField from "./ContractorField";
import {
  defaultsToFreelance,
  incomeTypeOnDepartmentChange,
  insuredWageApplies,
  insuredWageError,
  insuredMonthlyApplies,
  insuredMonthlyError,
  mealAllowOnIncomeSwitch,
  INSURED_WAGE_REQUIRED_MESSAGE,
  INSURED_MONTHLY_REQUIRED_MESSAGE,
} from "@/lib/insured-wage";
import { contractorOnTermsChange, contractorIncomeType, defaultsToServiceContract } from "@/lib/service-contract";
import { PROBATION_MONTHS, probationTimeline } from "@/lib/probation";
import { probationWageApplies, probationWageError } from "@/lib/probation-pay";
import ProbationPayField from "./ProbationPayField";

const DAYS: ScheduleDay["day"][] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

function defaultSchedule(): ScheduleDay[] {
  return DAYS.map((day) => ({
    day,
    work: day !== "sat" && day !== "sun",
    start: "15:00",
    end: "22:00",
    breakH: 0.5,
  }));
}

export default function EmployeeForm({
  initial,
  splitIncome,
}: {
  initial?: any;
  /**
   * 근로소득과 별도 사업장 사업소득을 함께 받는 계약이 이 직원에게 있는가(수정 화면이 계약 이력에서 구해 넘긴다).
   * 직원 카드는 '오늘' 의 거울이라 발효 전인 계약이나 이미 끝난 계약의 지급분(급여는 다음 달에 나간다)을 못 본다.
   */
  splitIncome?: boolean;
}) {
  const router = useRouter();
  const editing = !!initial?.id;
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  const [f, setF] = useState<any>({
    name: initial?.name ?? "",
    rrn: initial?.rrn ?? "",
    birth: initial?.birth ?? "",
    department: initial?.department ?? "교수부",
    position: initial?.position ?? "",
    duty: initial?.duty ?? "",
    address: initial?.address ?? "",
    phone: initial?.phone ?? "",
    email: initial?.email ?? "",
    workEmail: initial?.workEmail ?? "",
    slackUserId: initial?.slackUserId ?? "",
    bankName: initial?.bankName ?? "",
    bankAccount: initial?.bankAccount ?? "",
    bankHolder: initial?.bankHolder ?? "",
    retentionBank: initial?.retentionBank ?? "",
    retentionAccount: initial?.retentionAccount ?? "",
    // 사업소득용 계좌 — 별도 사업장이 보내는 사업소득(근로소득 상한 초과분)을 받는 통장. 비면 급여 계좌로 나간다
    bizIncomeBank: initial?.bizIncomeBank ?? "",
    bizIncomeAccount: initial?.bizIncomeAccount ?? "",
    bizIncomeHolder: initial?.bizIncomeHolder ?? "",
    hireDate: initial?.hireDate ? String(initial.hireDate).slice(0, 10) : "",
    contractEnd: "", // 신규 등록 시 초기(기간제) 계약 종료일 — 공란이면 계약서에도 공란
    resignDate: initial?.resignDate ? String(initial.resignDate).slice(0, 10) : "",
    active: initial?.active ?? true,
    incomeType: initial?.incomeType ?? "EMPLOYEE",
    payScheme: initial?.payScheme ?? "MONTHLY",
    baseWage: initial?.baseWage ?? 0,
    breakPaid: initial?.breakPaid ?? false,
    // null = 자동(주 소정근로시간 15시간 기준). 폼에서는 ""/"1"/"0" 로 다룬다
    leaveEligible:
      initial?.leaveEligible === true ? "1" : initial?.leaveEligible === false ? "0" : "",
    positionAllow: initial?.positionAllow ?? 0,
    // 신규 등록 기본값: 4대보험 직원은 식대 20만원 포함
    mealAllow: initial ? initial.mealAllow ?? 0 : 200000,
    carAllow: initial?.carAllow ?? 0,
    dependents: initial?.dependents ?? 1,
    nonTaxTotal: initial?.nonTaxTotal ?? 0,
    parkingFee: initial?.parkingFee ?? 0,
    severanceSettled: initial?.severanceSettled ?? false,
    incThreshold: initial?.incThreshold ?? "",
    incPerStudent: initial?.incPerStudent ?? "",
    ratioPercent: initial?.ratioPercent != null ? initial.ratioPercent * 100 : "",
    // 완전비율제 초기 계약의 형태 — 위탁(기본) / 근로(4대보험). 근로면 근로소득 상한을 둘 수 있다
    ratioEmployee: false,
    ratioWageCap: "" as number | "",
    // 초기 계약의 경업금지 보상금 — 등록 때만 쓴다(이후 변경은 계약 이력에서)
    nonCompetePay: "",
    nonCompeteRatio: "", // 완전비율제(위탁·비율제 근로계약) — % 로 받는다
    skipNonCompete: false,
    // 초기 계약의 4대보험 기준 시급 — 3.3% 로 맺는 시급제 근로계약만(조교팀 필수). 이후 변경은 계약 이력에서
    insuredHourlyWage: "",
    // 초기 계약의 4대보험 기준 월 급여 총액 — 교수부의 3.3% 월급제·인센티브 근로계약만(필수 — v1.78.0)
    insuredMonthlyWage: "",
    skipInsuredWage: false,
    // 지금 세무구분이 '조교팀 기본값' 으로 들어간 것인가 — 부서를 다시 바꾸면 되돌리고, 손으로 고르면 내린다
    incomeAuto: false,
    // 초기 계약의 위탁(프리랜서) 여부 — 완전비율제가 아닌 급여형태(완전비율제는 「계약 형태」가 정한다).
    // 조교팀 시급제는 위탁이 기본값이다(위탁용역업무계약 — v1.76.0). contractorAuto = 지금 값이 기본값인가
    isContractor: false,
    contractorAuto: true,
    // 초기 계약의 수습 조항(기본 포함)과 수습기간 급여 — 수습기간의 급여를 원래 급여와 다르게 정한 계약만 켠다
    isProbation: true,
    probationPayOn: false,
    probationWage: "",
  });
  const [schedule, setSchedule] = useState<ScheduleDay[]>(
    initial?.schedule ? JSON.parse(initial.schedule) : defaultSchedule()
  );

  // 부서는 설정에서 관리자가 늘릴 수 있으므로 DB 에서 가져온다.
  // 못 불러오면 코드 상수로 떨어져 최소한 고를 수는 있게 한다.
  const [depts, setDepts] = useState<string[]>(DEPARTMENTS);
  useEffect(() => {
    fetch("/api/settings/departments")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const names = (j?.departments ?? [])
          .filter((d: any) => d.active || d.name === initial?.department)
          .map((d: any) => d.name);
        if (names.length) setDepts(names);
      })
      .catch(() => {});
  }, [initial?.department]);

  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  const setDay = (i: number, k: keyof ScheduleDay, v: any) =>
    setSchedule((s) => s.map((d, idx) => (idx === i ? { ...d, [k]: v } : d)));

  // 경업금지 보상금 — 초기 계약이 월급제·인센티브면 넣을 수 있고, 교수부는 필수(서버도 다시 막는다)
  const ratioWorker = f.payScheme === "RATIO" && !!f.ratioEmployee;
  // 위탁(프리랜서) — 완전비율제는 계약 형태(위탁/근로)로, 그 밖은 위탁 체크칸으로 정해진다
  const contractorNow = f.payScheme === "RATIO" ? !ratioWorker : !!f.isContractor;
  const ncShape = { payScheme: f.payScheme, isContractor: contractorNow, ratioEmployee: ratioWorker };
  const ncApplies = !editing && nonCompetePayApplies(ncShape);
  const ncRequired = !editing && nonCompeteRequired(f.department, ncShape);
  const ncTerms = {
    baseWage: Number(f.baseWage) || 0,
    positionAllow: Number(f.positionAllow) || 0,
    mealAllow: Number(f.mealAllow) || 0,
    carAllow: Number(f.carAllow) || 0,
    schedule,
  };
  // 완전비율제 초기 계약 — 매출에 곱하는 보상금 비율. 위탁은 필수, 비율제 근로계약은 교수부만 필수
  const ncrApplies = !editing && nonCompeteRatioApplies({ payScheme: f.payScheme });
  const ncrRequired =
    !editing && nonCompeteRatioRequired({ payScheme: f.payScheme, ratioEmployee: ratioWorker }, f.department);
  const ratioFrac = f.ratioPercent === "" ? 0 : Number(f.ratioPercent) / 100;
  const ncrFrac = f.nonCompeteRatio === "" ? null : Number(f.nonCompeteRatio) / 100;
  const ncMissing =
    (ncRequired && !(Number(f.nonCompetePay) > 0)) || (ncrRequired && !(ncrFrac && ncrFrac > 0));

  // 초기 계약의 수습 — 위탁 계약에는 없다(서버도 끈다). 수습기간 급여는 수습이 있는 월급제·인센티브·시급제
  // 근로계약만이고, 검사·미리보기는 수습기간에도 그대로인 조건(식대·보상금)을 함께 본다(서버와 같은 함수)
  const probationOn = !editing && !!f.isProbation && !contractorNow;
  const probation = probationOn && f.hireDate ? probationTimeline(f.hireDate, PROBATION_MONTHS) : null;
  const pwApplies =
    !editing &&
    probationWageApplies({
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

  // 4대보험 기준 시급 — 초기 계약이 **조교팀**의 3.3% 시급제 근로계약이면 넣는다(필수 — 서버도 다시 막는다).
  // 다른 부서는 3.3% 시급제여도 칸이 나오지 않는다.
  const iwShape = { payScheme: f.payScheme, incomeType: f.incomeType, isContractor: contractorNow };
  const iwApplies = !editing && insuredWageApplies(f.department, iwShape);
  const iwMissing = iwApplies && !(Number(f.insuredHourlyWage) > 0);
  // 4대보험 기준 월 급여 총액 — 초기 계약이 **교수부**의 3.3% 월급제·월급+인센티브 근로계약이면 넣는다(필수 — 서버도
  // 다시 막는다. v1.78.0). 계약서 제4조에 「4대보험이 적용(소급 적용 포함)되는 경우의 월 지급 총액」으로 찍힌다.
  const imApplies = !editing && insuredMonthlyApplies(f.department, iwShape);
  const imMissing = imApplies && !(Number(f.insuredMonthlyWage) > 0);

  // 사업소득용 계좌 칸 — 근로소득(이 회사)과 사업소득(별도 사업장)을 함께 받는 직원에게만 보인다
  // (비율제 근로계약 + 근로소득 상한). 이미 값이 있으면 구조가 바뀐 뒤에도 보인다 — 숨기면 지울 길이 없다.
  const showBizAccount =
    !!splitIncome ||
    hasSplitIncome(
      editing
        ? initial
        : { payScheme: f.payScheme, ratioEmployee: ratioWorker, ratioWageCap: f.ratioWageCap === "" ? null : Number(f.ratioWageCap) }
    ) ||
    !!(initial?.bizIncomeBank || initial?.bizIncomeAccount || initial?.bizIncomeHolder);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (showBizAccount) {
      // 은행·계좌번호가 한쪽만 있으면 어느 통장인지 알 수 없다 — 서버도 같은 함수로 다시 막는다
      const bizErr = bizIncomeAccountError({ bank: f.bizIncomeBank, account: f.bizIncomeAccount, holder: f.bizIncomeHolder });
      if (bizErr) return setErr(bizErr);
    }
    if (ncApplies) {
      const ncErr = nonCompetePayError(ncTerms, f.nonCompetePay === "" ? null : f.nonCompetePay);
      if (ncErr) return setErr(ncErr);
    }
    if (ncrApplies) {
      const ncrErr = nonCompeteRatioError(ncrFrac, ratioFrac, ratioWorker);
      if (ncrErr) return setErr(ncrErr);
    }
    if (ncMissing && !f.skipNonCompete)
      return setErr(ncrRequired ? nonCompeteRatioRequiredMessage(ratioWorker) : NON_COMPETE_REQUIRED_MESSAGE);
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
    if (pwApplies && f.probationPayOn) {
      if (f.probationWage === "")
        return setErr("수습기간 급여를 넣어 주세요 — 수습기간에도 같은 급여면 「다르게 정함」 체크를 끄세요.");
      const pwErr = probationWageError(pwTerms, f.probationWage);
      if (pwErr) return setErr(pwErr);
    }
    setSaving(true);
    // 보수조건은 계약이 정한다 — 수정 모드에서는 인적사항만 보낸다
    const {
      baseWage, positionAllow, mealAllow, carAllow,
      incThreshold, incPerStudent, ratioPercent, payScheme, incomeType, contractEnd,
      nonCompetePay, nonCompeteRatio, skipNonCompete, ratioEmployee, ratioWageCap,
      insuredHourlyWage, insuredMonthlyWage, skipInsuredWage, incomeAuto, isContractor, contractorAuto,
      isProbation, probationPayOn, probationWage,
      ...personal
    } = f;
    // 칸이 보이지 않는데 값이 남아 있을 수 있다(등록 화면에서 넣었다가 계약 형태를 바꾼 경우) — 보이지 않는 계좌를 저장하지 않는다
    const bizAccount = showBizAccount ? {} : { bizIncomeBank: "", bizIncomeAccount: "", bizIncomeHolder: "" };
    // "" = 자동 판정(null), "1"/"0" = 강제
    const leaveEligible =
      f.leaveEligible === "1" ? true : f.leaveEligible === "0" ? false : null;
    const payload = editing
      ? { ...personal, ...bizAccount, leaveEligible, schedule: JSON.stringify(schedule) }
      : {
          ...f,
          ...bizAccount,
          leaveEligible,
          ratioPercent: f.ratioPercent !== "" ? Number(f.ratioPercent) / 100 : null,
          // 완전비율제 화면에는 직책수당 칸이 없고, 위탁에는 식대·차량유지비 칸도 없다 — 숨은 기본값(식대 20만)이
          // 수수료 위에 얹히지 않게 비운다. 비율제 근로계약의 식대·차량유지비는 화면에 칸이 있어 그대로 보낸다
          // (비율급 안에 든 금액 — RatioContractField)
          ...(f.payScheme === "RATIO"
            ? { positionAllow: 0, ...(ratioWorker ? {} : { mealAllow: 0, carAllow: 0 }) }
            : {}),
          // 시급제에도 직책수당·식대·차량유지비 칸이 없다 — 화면에 없는 기본값(식대 20만)을 저장하면 엔진이 시급 위에
          // 따로 더한다. 명단 일괄 등록도 시급제에는 식대를 붙이지 않는다(lib/employee-import.ts — 같은 규칙)
          ...(f.payScheme === "HOURLY" ? { positionAllow: 0, mealAllow: 0, carAllow: 0 } : {}),
          // 시급제·월급제 위탁은 사업소득(3.3%) — 서버도 같은 함수로 맞춘다
          incomeType: ratioWorker
            ? "EMPLOYEE"
            : contractorIncomeType({ payScheme: f.payScheme, isContractor: contractorNow, incomeType: f.incomeType }),
          // 늘 보낸다 — 안 보내면 서버가 부서 기본값(조교팀 시급제 = 위탁)을 쓴다
          isContractor: contractorNow,
          ratioEmployee: ratioWorker,
          ratioWageCap: ratioWorker && f.ratioWageCap !== "" ? Number(f.ratioWageCap) : null,
          nonCompetePay: ncApplies && f.nonCompetePay !== "" ? Number(f.nonCompetePay) : null,
          nonCompeteRatio: ncrApplies && ncrFrac != null ? ncrFrac : null,
          skipNonCompete: ncMissing ? !!f.skipNonCompete : false,
          // 대상이 아닌 초기 계약(4대보험·월급제·위탁)이면 보내지 않는다 — 서버도 지운다
          insuredHourlyWage: iwApplies && f.insuredHourlyWage !== "" ? Number(f.insuredHourlyWage) : null,
          // 교수부의 3.3% 월급제·인센티브 초기 계약만 — 대상이 아니면 보내지 않는다(서버도 지운다)
          insuredMonthlyWage: imApplies && f.insuredMonthlyWage !== "" ? Number(f.insuredMonthlyWage) : null,
          skipInsuredWage: iwMissing || imMissing ? !!f.skipInsuredWage : false,
          // 초기 계약의 수습 조항 — 위탁이면 없다(서버도 끈다). 수습기간 급여는 켜고 금액을 넣은 때만
          isProbation: probationOn,
          probationWage: pwApplies && f.probationPayOn && f.probationWage !== "" ? Number(f.probationWage) : null,
          schedule: JSON.stringify(schedule),
          createContract: true,
        };
    const res = await fetch(
      editing ? `/api/employees/${initial.id}` : "/api/employees",
      {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    );
    setSaving(false);
    if (res.ok) {
      const emp = await res.json();
      router.push(`/employees/${editing ? initial.id : emp.id}`);
      router.refresh();
    } else {
      const j = await res.json().catch(() => ({}));
      setErr(j.error || "저장에 실패했습니다.");
    }
  }

  const isMonthly = f.payScheme === "MONTHLY" || f.payScheme === "INCENTIVE";

  return (
    <form onSubmit={submit} className="space-y-6">
      {/* 인적사항 */}
      <div className="card p-5">
        <h2 className="font-bold text-slate-800 mb-4">기초 인적사항</h2>
        <div className="grid md:grid-cols-3 gap-4">
          <Field label="성명 *"><input className="input" required value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="생년월일"><input type="date" className="input" value={f.birth} onChange={(e) => set("birth", e.target.value)} /></Field>
          <Field label="주민등록번호"><input className="input" placeholder="900101-1234567" value={f.rrn} onChange={(e) => set("rrn", e.target.value)} /></Field>
          <Field label="연락처"><input className="input" placeholder="010-0000-0000" value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
          <Field label="업무용 구글메일"><input type="email" className="input" value={f.workEmail} onChange={(e) => set("workEmail", e.target.value)} placeholder="슬랙·구글 연동에 쓰는 계정" /></Field>
          <Field label="급여명세서 발송용 이메일" hint="비워 두면 업무용 구글메일로 발송됩니다"><input type="email" className="input" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
          <Field label="슬랙 User ID (연차신청)"><input className="input" placeholder="U01234ABC" value={f.slackUserId} onChange={(e) => set("slackUserId", e.target.value)} /></Field>
          <Field label="주소" full><input className="input" value={f.address} onChange={(e) => set("address", e.target.value)} /></Field>
        </div>
      </div>

      {/* 급여 이체 계좌 — 은행 대량이체 파일에 그대로 실린다 */}
      <div className="card p-5">
        <h2 className="font-bold text-slate-800 mb-1">급여 이체 계좌</h2>
        <p className="text-xs text-slate-500 mb-4">
          급여 화면의 <b>🏦 은행 이체 파일</b>에 그대로 실립니다. 계좌번호는 하이픈을 넣어도 되고,
          파일로 나갈 때 숫자만 남습니다.
        </p>
        {/* 사업소득용 계좌가 함께 보일 때만 — 어느 묶음이 어느 지급처의 통장인지 나란히 읽히게 */}
        {showBizAccount && (
          <h3 className="text-sm font-bold text-slate-700 mb-3 break-keep">
            근로소득용 계좌 <span className="font-normal text-slate-400">— 이 회사 지급분 (급여)</span>
          </h3>
        )}
        <div className="grid md:grid-cols-3 gap-4">
          <Field label="은행"><input className="input" placeholder="국민은행" value={f.bankName} onChange={(e) => set("bankName", e.target.value)} /></Field>
          <Field label="계좌번호"><input className="input" placeholder="123-45-678901" value={f.bankAccount} onChange={(e) => set("bankAccount", e.target.value)} /></Field>
          <Field label="예금주">
            <input className="input" placeholder={f.name || "(성명과 같으면 비움)"} value={f.bankHolder} onChange={(e) => set("bankHolder", e.target.value)} />
            <p className="text-[11px] text-slate-400 mt-1">계좌 명의가 본인과 다를 때만 (보호자 명의 등).</p>
          </Field>
          <Field label="퇴직유보금 은행"><input className="input" placeholder="(급여 계좌와 같으면 비움)" value={f.retentionBank} onChange={(e) => set("retentionBank", e.target.value)} /></Field>
          <Field label="퇴직유보금 계좌번호">
            <input className="input" placeholder="(급여 계좌와 같으면 비움)" value={f.retentionAccount} onChange={(e) => set("retentionAccount", e.target.value)} />
            <p className="text-[11px] text-slate-400 mt-1">유보금은 급여와 별도 통장으로 송금합니다(확인서 제6조).</p>
          </Field>
        </div>

        {/* 사업소득용 계좌 — 근로소득과 별도 사업장 사업소득을 함께 받는 직원만(비율제 근로계약 + 근로소득 상한) */}
        {showBizAccount && (
          <div className="mt-5 pt-4 border-t border-slate-100">
            <h3 className="text-sm font-bold text-slate-700 break-keep">
              사업소득용 계좌 <span className="font-normal text-slate-400">— 별도 사업장 지급분</span>
            </h3>
            <p className="text-xs text-slate-500 mt-1 mb-4 leading-relaxed break-keep">
              근로소득 상한을 넘는 비율급은 별도 사업장이 사업소득으로 지급합니다. 그 돈을 위의 <b>근로소득용(급여) 계좌와
              다른 통장</b>으로 받으려면 여기에 넣으세요 — 급여 화면의 <b>🏦 별도 사업장 이체 파일</b>이 이 계좌로 나갑니다.
              비워 두면 급여 계좌로 나가고, 파일을 받을 때 그 사실을 알려 줍니다.
            </p>
            <div className="grid md:grid-cols-3 gap-4">
              <Field label="사업소득용 은행">
                <input className="input" placeholder="(급여 계좌로 받으면 비움)" value={f.bizIncomeBank} onChange={(e) => set("bizIncomeBank", e.target.value)} />
              </Field>
              <Field label="사업소득용 계좌번호">
                <input className="input" placeholder="(급여 계좌로 받으면 비움)" value={f.bizIncomeAccount} onChange={(e) => set("bizIncomeAccount", e.target.value)} />
                <p className="text-[11px] text-slate-400 mt-1">은행과 계좌번호는 함께 넣습니다.</p>
              </Field>
              <Field label="사업소득용 예금주">
                <input className="input" placeholder={f.name || "(성명과 같으면 비움)"} value={f.bizIncomeHolder} onChange={(e) => set("bizIncomeHolder", e.target.value)} />
                <p className="text-[11px] text-slate-400 mt-1">계좌 명의가 성명과 다를 때만 (상호 명의 사업자 통장 등).</p>
              </Field>
            </div>
          </div>
        )}
      </div>

      {/* 소속/근로형태 */}
      <div className="card p-5">
        <h2 className="font-bold text-slate-800 mb-4">소속 및 근로형태</h2>
        <div className="grid md:grid-cols-3 gap-4">
          <Field label="부서 *">
            <select
              className="input"
              value={f.department}
              onChange={(e) => {
                const dept = e.target.value;
                // 조교팀의 새 계약은 3.3%(사업소득)가 기본값이다(2026-11) — 등록 화면에서 부서를 고르는 순간 맞춘다.
                // 4대보험으로 계약하려면 아래 「세무/보험 구분」을 바꾸면 된다. 기본값으로 들어간 3.3% 는 조교팀을
                // 벗어나면 되돌린다(부서를 잘못 골랐다 고친 것뿐인데 3.3% 가 남지 않게). 수정 화면과 완전비율제
                // (세무구분을 계약 형태가 정한다)는 건드리지 않는다.
                setF((p: any) => {
                  if (editing || p.payScheme === "RATIO") return { ...p, department: dept };
                  // 조교팀 시급제의 새 계약은 위탁(위탁용역업무계약)이 기본값이다(v1.76.0). 기본값으로 들어간 위탁은
                  // 조교팀을 벗어나면 되돌리고, 손으로 고른 값은 건드리지 않는다. 위탁이면 세무구분은 3.3% 로 고정된다.
                  const ctr = contractorOnTermsChange({
                    department: dept,
                    payScheme: p.payScheme,
                    isContractor: !!p.isContractor,
                    auto: !!p.contractorAuto,
                  });
                  const next = incomeTypeOnDepartmentChange({ to: dept, incomeType: p.incomeType, auto: !!p.incomeAuto });
                  const incomeType = ctr.isContractor ? "FREELANCE" : next.incomeType;
                  const base = { ...p, department: dept, isContractor: ctr.isContractor, contractorAuto: ctr.auto, incomeAuto: next.auto };
                  if (incomeType === p.incomeType) return base;
                  return {
                    ...base,
                    incomeType,
                    mealAllow: mealAllowOnIncomeSwitch({ to: incomeType, payScheme: p.payScheme, current: p.mealAllow }),
                  };
                });
              }}
            >
              {/* 부서에 따라 입사 서류가 달라진다 — 비워 두면 신규입사 패키지를 발급할 수 없다 */}
              <option value="">— 선택 —</option>
              {depts.map((d) => <option key={d}>{d}</option>)}
            </select>
            {!f.department && (
              <p className="text-[11px] text-amber-700 mt-1">
                부서를 정해야 신규입사 패키지를 발급할 수 있습니다 (부서마다 받는 서약서가 다릅니다).
              </p>
            )}
          </Field>
          <Field label="직책"><input className="input" placeholder="선임강사 / 조교 / 팀장" value={f.position} onChange={(e) => set("position", e.target.value)} /></Field>
          <Field label="업무"><input className="input" placeholder="강의(학급관리)" value={f.duty} onChange={(e) => set("duty", e.target.value)} /></Field>
          <Field label="입사일자 *"><input type="date" className="input" required value={f.hireDate} onChange={(e) => set("hireDate", e.target.value)} /></Field>
          {!editing && (
            <Field label="계약 종료일자 (초기 계약)">
              <input type="date" className="input" value={f.contractEnd} onChange={(e) => set("contractEnd", e.target.value)} />
              <p className="text-[11px] text-slate-400 mt-1">초기 계약은 기간제 — 공란이면 계약서에도 공란(자필 기재)으로 출력됩니다.</p>
            </Field>
          )}
          <Field label="퇴사일자"><input type="date" className="input" value={f.resignDate} onChange={(e) => set("resignDate", e.target.value)} /></Field>
          <Field label="재직상태">
            <select className="input" value={f.active ? "1" : "0"} onChange={(e) => set("active", e.target.value === "1")}>
              <option value="1">재직중</option>
              <option value="0">퇴직</option>
            </select>
          </Field>
          {!editing && (
          <Field label="세무/보험 구분">
            <select
              className="input"
              value={ratioWorker ? "EMPLOYEE" : f.payScheme !== "RATIO" && f.isContractor ? "FREELANCE" : f.incomeType}
              // 비율제 근로계약은 4대보험이 전제고, 시급제·월급제 위탁은 3.3% 가 전제다(서버도 같은 값으로 맞춘다)
              disabled={ratioWorker || (f.payScheme !== "RATIO" && !!f.isContractor)}
              onChange={(e) => {
                const v = e.target.value;
                // 4대보험 직원은 식대 20만원 포함이 기본 (전환 시 자동 설정) — 식대 칸이 보이는 월급제·인센티브만.
                // 시급제에는 칸이 없어 채우면 보이지 않는 값이 시급 위에 얹힌다
                setF((p: any) => ({
                  ...p,
                  incomeType: v,
                  incomeAuto: false, // 손으로 고른 값 — 부서를 바꿔도 되돌리지 않는다
                  mealAllow: mealAllowOnIncomeSwitch({ to: v, payScheme: p.payScheme, current: p.mealAllow }),
                }));
              }}
            >
              {Object.entries(INCOME_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            {defaultsToFreelance(f.department) && (
              <p className="text-[11px] text-slate-400 mt-1 break-keep">
                {f.payScheme !== "RATIO" && f.isContractor ? (
                  <>위탁계약이라 <b>3.3%(사업소득)</b>로 고정됩니다 — 근로계약으로 맺으려면 아래 「위탁계약」 체크를 끄세요.</>
                ) : (
                  <>
                    조교팀은 <b>3.3%(사업소득)</b>가 기본값입니다. 4대보험으로 계약하면 시급은 4대보험 기준 시급으로
                    적습니다.
                  </>
                )}
              </p>
            )}
          </Field>
          )}
          {!editing && (
          <Field label="급여형태">
            <select
              className="input"
              value={f.payScheme}
              onChange={(e) => {
                const v = e.target.value;
                // 완전비율제로 바꾸면 기본인 위탁(사업소득)으로 맞춘다 — 근로계약은 아래 '계약 형태' 에서 고른다.
                // 그 밖은 위탁 체크칸의 기본값을 다시 정한다(조교팀 시급제 = 위탁 — 손으로 고른 값은 그대로)
                setF((p: any) => {
                  if (v === "RATIO") return { ...p, payScheme: v, ratioEmployee: false, incomeType: "FREELANCE", mealAllow: 0 };
                  const ctr = contractorOnTermsChange({
                    department: p.department,
                    payScheme: v,
                    isContractor: p.payScheme === "RATIO" ? false : !!p.isContractor,
                    auto: !!p.contractorAuto,
                  });
                  return {
                    ...p,
                    payScheme: v,
                    isContractor: ctr.isContractor,
                    contractorAuto: ctr.auto,
                    ...(ctr.isContractor ? { incomeType: "FREELANCE" } : {}),
                  };
                });
              }}
            >
              {Object.entries(PAY_SCHEME_LABEL).map(([k, v]) => (
                <option key={k} value={k}>{k === "RATIO" ? "완전비율제" : v}</option>
              ))}
            </select>
          </Field>
          )}
          <Field label="퇴직정산 완료">
            <label className="flex items-center gap-2 text-sm text-slate-600 mt-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={!!f.severanceSettled}
                onChange={(e) => set("severanceSettled", e.target.checked)}
              />
              퇴직급여 정산(지급·납입) 완료
            </label>
            <p className="text-[11px] text-slate-400 mt-1">
              체크하면 퇴직급여 화면의 <b>적립 누계</b> 집계에서 빠집니다. 그 달 새로 발생하는
              부담금·충당금은 그대로 잡힙니다.
            </p>
          </Field>
          <Field label="부양가족수(본인포함)"><input type="number" min={1} className="input" value={f.dependents} onChange={(e) => set("dependents", e.target.value)} /></Field>
          <Field label="월 정기주차 비용 (원)">
            {/* (−) 를 허용한다 — 매달 돌려줄 몫이 있으면 음수로 넣어 두면 공제가 (−)로 잡힌다 */}
            <input
              type="number"
              step={1000}
              className="input"
              placeholder="없으면 0 · 환급이면 (−)"
              value={f.parkingFee}
              onChange={(e) => set("parkingFee", e.target.value)}
            />
            <p className="text-[11px] text-slate-400 mt-1">
              {(() => {
                const fee = Math.round(Number(f.parkingFee) || 0);
                const half =
                  fee === 0
                    ? 0
                    : (fee < 0 ? -1 : 1) * (Math.floor((Math.abs(fee) * 0.5) / 10) * 10);
                if (half === 0)
                  return <>급여에서 이 금액의 <b>50%</b>를 <b>주차비 공제</b>로 자동 반영합니다. 0 이면 공제하지 않습니다.</>;
                if (half < 0)
                  return (
                    <>
                      매달 <b className="text-emerald-700">{Math.abs(half).toLocaleString()}원</b>을{" "}
                      <b>주차비 환급</b>(공제 −)으로 자동 반영합니다 — 실수령액이 그만큼 늘어납니다.
                    </>
                  );
                return (
                  <>
                    급여에서 이 금액의 <b>50%</b>(<b className="text-slate-600">{half.toLocaleString()}원</b>)를{" "}
                    <b>주차비 공제</b>로 자동 반영합니다. 나머지 50%는 회사가 부담합니다.
                  </>
                );
              })()}
            </p>
          </Field>
          <Field label="연차 적용">
            <select
              className="input"
              value={f.leaveEligible}
              onChange={(e) => set("leaveEligible", e.target.value)}
            >
              <option value="">자동 — 주 15시간 이상이면 발생</option>
              <option value="1">적용 — 항상 발생</option>
              <option value="0">미적용 — 발생시키지 않음</option>
            </select>
            <p className="text-[11px] text-slate-400 mt-1">
              1주 소정근로시간이 15시간 미만이면 연차·주휴가 발생하지 않습니다 (근로기준법 §18③).
              계약에서 달리 정했다면 여기서 바꾸세요.
            </p>
          </Field>

          {f.payScheme === "HOURLY" && (
            <Field label="휴게 30분 처리 (시간기록표)" full>
              <label className="flex items-center gap-2 text-sm border border-slate-200 rounded-lg px-3 py-2">
                <input type="checkbox" className="w-4 h-4" checked={f.breakPaid} onChange={(e) => set("breakPaid", e.target.checked)} />
                <span>
                  <b>휴게 30분 유급</b> — 시간기록표의 시간을 그대로 인정
                  <span className="text-slate-400"> (체크 해제 시: 근무일마다 30분씩 차감)</span>
                </span>
              </label>
            </Field>
          )}
        </div>
      </div>

      {/* 임금 — 등록 시에만 입력(초기 계약 조건). 수정은 계약 이력에서. */}
      {editing ? (
        <div className="card p-5">
          <h2 className="font-bold text-slate-800 mb-2">보수 정보</h2>
          <p className="text-sm text-slate-500">
            기본급·수당·위탁비율·인센티브·급여형태·세무구분은 <b>계약서가 기준</b>이므로 여기서 수정하지 않습니다.
          </p>
          <p className="text-xs text-slate-400 mt-1">
            직원 상세 화면의 <b>계약 이력</b>에서 계약을 수정하거나 새 계약을 작성하면 급여 산정과 계약서 발급에 함께 반영됩니다.
          </p>
        </div>
      ) : (
      <div className="card p-5">
        <h2 className="font-bold text-slate-800 mb-1">임금 정보 <span className="text-xs font-normal text-slate-400">(초기 계약 조건)</span></h2>
        <p className="text-xs text-slate-400 mb-4">입사일부터 적용되는 첫 계약의 조건으로 저장됩니다. 이후 변경은 계약 이력에서 합니다.</p>
        <div className="grid md:grid-cols-3 gap-4">
          {f.payScheme !== "RATIO" && (
            <Field label={f.payScheme === "HOURLY" ? "시급 (원)" : "월 급여 총액 (원)"}>
              <input type="number" className="input" value={f.baseWage} onChange={(e) => set("baseWage", e.target.value)} />
              {f.payScheme !== "HOURLY" && (
                <p className="text-[11px] text-slate-400 mt-1">
                  식대·차량유지비를 <b>포함한</b> 금액. 예) 400만 입력 + 식대 20만 → 총 지급액 400만(그 중 20만 비과세)
                </p>
              )}
            </Field>
          )}
          {isMonthly && (
            <>
              <Field label="직책수당 (월 · 총액에 가산)"><input type="number" className="input" value={f.positionAllow} onChange={(e) => set("positionAllow", e.target.value)} /></Field>
              <Field label="식대 (비과세 · 총액에 포함)"><input type="number" className="input" value={f.mealAllow} onChange={(e) => set("mealAllow", e.target.value)} /></Field>
              <Field label="차량유지비 (비과세 · 총액에 포함)"><input type="number" className="input" value={f.carAllow} onChange={(e) => set("carAllow", e.target.value)} /></Field>
            </>
          )}
          {f.payScheme === "INCENTIVE" && (
            <>
              <Field label="인센티브 기준 학생수"><input type="number" className="input" placeholder="40" value={f.incThreshold} onChange={(e) => set("incThreshold", e.target.value)} /></Field>
              <Field label="초과 1명당 금액 (원)"><input type="number" className="input" placeholder="50000" value={f.incPerStudent} onChange={(e) => set("incPerStudent", e.target.value)} /></Field>
            </>
          )}
          {f.payScheme === "RATIO" && (
            <Field label={ratioWorker ? "임금 비율 (%) — 수강료 입금액 중" : "위탁 비율 (%)"}><input type="number" step="0.1" className="input" placeholder="50" value={f.ratioPercent} onChange={(e) => set("ratioPercent", e.target.value)} /></Field>
          )}
        </div>
        {f.payScheme !== "RATIO" && (
          <div className="mt-4">
            <ContractorField
              checked={!!f.isContractor}
              payScheme={f.payScheme}
              onChange={(v) =>
                setF((p: any) => ({
                  ...p,
                  isContractor: v,
                  contractorAuto: false, // 손으로 고른 값 — 부서·급여형태를 바꿔도 되돌리지 않는다
                  ...(v ? { incomeType: "FREELANCE", incomeAuto: false } : {}),
                }))
              }
              note={
                defaultsToServiceContract(f.department, f.payScheme) ? (
                  <span className="text-slate-500">
                    조교팀 시급제의 새 계약은 <b>위탁용역업무계약</b>이 기본값입니다. 근로계약(단시간 근로계약서)으로
                    맺으려면 체크를 끄세요.
                  </span>
                ) : undefined
              }
            />
          </div>
        )}
        {f.payScheme === "RATIO" && (
          <div className="mt-4">
            <RatioContractField
              employee={ratioWorker}
              cap={f.ratioWageCap}
              // 근로계약이면 4대보험(근로소득) + 식대(비과세·비율급에 포함) 기본값, 위탁이면 사업소득 + 식대 비움
              onEmployee={(v) => setF((p: any) => ({ ...p, ...ratioFormSwitch(v, p) }))}
              onCap={(v) => set("ratioWageCap", v)}
              meal={f.mealAllow}
              car={f.carAllow}
              onMeal={(v) => set("mealAllow", v)}
              onCar={(v) => set("carAllow", v)}
            />
          </div>
        )}
        {/* 초기 계약의 수습 — 위탁 계약에는 수습 조항이 없다. 수습기간의 급여를 원래 급여와 다르게 정했으면 여기서 적는다 */}
        {!contractorNow && (
          <div className="mt-4 space-y-2">
            <label className="flex items-start gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                className="w-4 h-4 mt-0.5"
                checked={!!f.isProbation}
                onChange={(e) =>
                  setF((p: any) => ({
                    ...p,
                    isProbation: e.target.checked,
                    ...(e.target.checked ? {} : { probationPayOn: false, probationWage: "" }),
                  }))
                }
              />
              <span className="break-keep">
                수습기간 {PROBATION_MONTHS}개월 조항 포함{" "}
                <span className="text-slate-400 text-xs">(초기 계약 — 끄면 계약서에 수습 조항이 들어가지 않습니다)</span>
              </span>
            </label>
            {probationOn && (
              <p className="text-xs text-slate-500 ml-6 break-keep">
                {probation ? (
                  <>
                    수습 종료 <b className="tnum whitespace-nowrap">{probation.endYmd}</b>
                    {probation.noticeByYmd && (
                      <>
                        {" · "}본채용을 하지 않으려면{" "}
                        <b className="tnum whitespace-nowrap text-amber-700">{probation.noticeByYmd}</b> 까지 서면 통지
                      </>
                    )}
                  </>
                ) : (
                  "입사일자를 넣으면 수습 종료일이 표시됩니다."
                )}
              </p>
            )}
            {pwApplies && (
              <ProbationPayField
                on={!!f.probationPayOn}
                onToggle={(v) => setF((p: any) => ({ ...p, probationPayOn: v, ...(v ? {} : { probationWage: "" }) }))}
                value={f.probationWage}
                onChange={(v) => set("probationWage", v)}
                terms={pwTerms}
                endYmd={probation?.endYmd ?? null}
              />
            )}
            {probationOn && f.payScheme === "RATIO" && (
              <p className="text-[11px] text-slate-400 ml-6 break-keep">
                완전비율제는 매출 × 비율로 정해져 수습기간 급여를 따로 적는 칸이 없습니다.
              </p>
            )}
          </div>
        )}
        {iwApplies && (
          <div className="mt-4">
            <InsuredWageField
              value={f.insuredHourlyWage}
              onChange={(v) => set("insuredHourlyWage", v)}
              baseWage={f.baseWage}
              skip={f.skipInsuredWage}
              onSkip={(v) => set("skipInsuredWage", v)}
            />
          </div>
        )}
        {imApplies && (
          <div className="mt-4">
            <InsuredMonthlyField
              value={f.insuredMonthlyWage}
              onChange={(v) => set("insuredMonthlyWage", v)}
              baseWage={f.baseWage}
              positionAllow={f.positionAllow}
              skip={f.skipInsuredWage}
              onSkip={(v) => set("skipInsuredWage", v)}
            />
          </div>
        )}
        {ncApplies && (
          <div className="mt-4">
            <NonCompeteField
              value={f.nonCompetePay}
              onChange={(v) => set("nonCompetePay", v)}
              required={ncRequired}
              terms={ncTerms}
              skip={f.skipNonCompete}
              onSkip={(v) => set("skipNonCompete", v)}
            />
          </div>
        )}
        {ncrApplies && (
          <div className="mt-4">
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
          </div>
        )}
      </div>
      )}

      {/* 근로시간표 */}
      <div className="card p-5">
        <h2 className="font-bold text-slate-800 mb-4">주간 근로시간표</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="th">요일</th>
                <th className="th">근로</th>
                <th className="th">시업</th>
                <th className="th">종업</th>
                <th className="th">휴게(h)</th>
              </tr>
            </thead>
            <tbody>
              {schedule.map((d, i) => (
                <tr key={d.day} className={!d.work ? "opacity-50" : ""}>
                  <td className="td font-semibold">{DAY_KO[d.day]}</td>
                  <td className="td">
                    <input type="checkbox" checked={d.work} onChange={(e) => setDay(i, "work", e.target.checked)} className="w-4 h-4" />
                  </td>
                  <td className="td"><input type="time" step={1800} className="input py-1" value={d.start} disabled={!d.work} onChange={(e) => setDay(i, "start", e.target.value)} /></td>
                  <td className="td"><input type="time" step={1800} className="input py-1" value={d.end} disabled={!d.work} onChange={(e) => setDay(i, "end", e.target.value)} /></td>
                  <td className="td"><input type="number" step="0.5" className="input py-1 w-20" value={d.breakH} disabled={!d.work} onChange={(e) => setDay(i, "breakH", Number(e.target.value))} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {err && <p className="text-sm text-red-600">{err}</p>}
      <div className="flex gap-2 justify-end">
        <button type="button" className="btn-ghost" onClick={() => router.back()}>취소</button>
        <button className="btn-primary" disabled={saving}>{saving ? "저장 중…" : editing ? "수정 저장" : "직원 등록"}</button>
      </div>
    </form>
  );
}

function Field({ label, children, full, hint }: { label: string; children: React.ReactNode; full?: boolean; hint?: string }) {
  return (
    <div className={full ? "md:col-span-3" : ""}>
      <label className="label">{label}</label>
      {children}
      {hint && <p className="text-[11px] text-slate-400 mt-1">{hint}</p>}
    </div>
  );
}
