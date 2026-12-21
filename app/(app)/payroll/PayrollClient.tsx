"use client";

import React, { useEffect, useState, useCallback, useRef } from "react";
import dynamic from 'next/dynamic';
const RevenueReviewDialog=dynamic(()=>import('./RevenueReviewDialog'),{ssr:false});
import { won } from "@/lib/format";
import HeadcountButton from "@/components/HeadcountButton";
import {
  PAY_SCHEME_LABEL,
  INCOME_TYPE_LABEL,
  PAYROLL_STATUS_LABEL,
  isContractorContract,
  paySchemeLabelOf,
} from "@/lib/constants";
import { recordSplit } from "@/lib/ratio-employee";
import { decodeHeaderJson } from "@/lib/header-json";
import { Pill } from "@/components/ui";
import { resignStatusOf, resignBadgeLabel, resignedSummary } from "@/lib/payroll-roster";
import { isEstimatedHourly } from "@/lib/payroll";
import { openPdfTab, closePdfTab, deliverPdf } from "@/lib/open-pdf";
import {
  CARRYOVER_BLOCK_LABEL,
  carryoverPlan,
  payoutNotice,
  payoutTotals,
  type PayoutSuggestion,
} from "@/lib/leave-payout";
import {
  planPayslipSend,
  sendConfirmText,
  nothingToSendNotice,
  payslipEmailOf,
  planHoldChange,
  holdNamesText,
  releaseGuidanceText,
  holdOutlookNote,
} from "@/lib/payslip-send";
import {
  useTableSort,
  useStoredState,
  normalizeFilterSet,
  matchesFilter,
  anyFilterActive,
  type FilterValues,
  SortTh,
  FilterSelect,
  FilterBar,
} from "@/components/TableTools";
import { probationPayNote } from "@/lib/probation-pay";

interface Rec {
  id: number;
  employeeId: number;
  year: number;
  month: number;
  incomeType: string;
  payScheme: string;
  /** 비율제 근로계약으로 산정한 기록(스냅샷) — 같은 RATIO 라도 위탁과 가른다 */
  ratioEmployee?: boolean;
  gross: number;
  totalDeduct: number;
  net: number;
  /** 비율제 근로자의 근로소득 상한 초과분(별도 사업장 사업소득) — gross 안의 일부 */
  bizIncomeP?: number;
  bizTaxD?: number;
  bizLocalTaxD?: number;
  nonCompeteP?:number;
  incentiveP: number;
  bonusP: number;
  status: string;
  extraHours: number;
  overtimeHours: number;
  holidayHours: number;
  nightHours: number;
  studentCount: number | null;
  studentUnits: number | null;
  incentiveManual: number;
  /** 15일자 인원으로 산정하는 계약의 그 달 근거 — 받은 인원으로 산정했는지(received), 못 받아 직접 넣은 학생 수로 했는지 */
  headcount?: { received: boolean; scope: "ACADEMY" | "OWN"; asOf?: string; count?: number; found?: boolean; override?: number | null } | null;
  /** 수습기간 급여로 산정한 달의 근거(lib/probation-pay.ts) — 없으면 null */
  probation?: { wage: number; regular: number; from: string; to: string; days: number; whole: boolean } | null;
  studentCardReview?: { confirmedBy: string; confirmedAt: string; importedAt: string; calculatedAt: string | null; studentCount: number; units: number } | null;
  classRevenue: number | null;
  bonus: number;
  unusedLeaveDays: number;
  hourlyWage: number;
  /** 시급제 실근로시간 — 비어 있으면 계약 근로시간표로 어림잡은 달이다 */
  workedHours: number | null;
  deductMode: string;
  pensionD: number;
  employmentD: number;
  healthD: number;
  longTermD: number;
  incomeTaxD: number;
  localTaxD: number;
  retentionD: number;
  parkingD: number;
  expenseD: number;
  otherD: number;
  otherItems: string | null;
  prorationRatio: number;
  /** 정정 발급 차수 — 0 이면 정정된 적 없는 원본 */
  reissueCount: number;
  /** 최초 발송 시각 (정정본에 '최초 발급일' 로 찍힌다) */
  firstSentAt: string | null;
  emailedAt: string | null;
  /** 그 달 재직 기간이 없는데 관리자가 직접 올린 행 — 배치 산정이 내리지 않는다 */
  manualAdd?: boolean;
  /**
   * 명세서 발송 보류(개인) — 걸려 있으면 해제하기 전까지 예약 자동발송·전체 발송·선택 발송 어디로도 나가지 않는다.
   * 서버가 붙인다(lib/payslip-hold-service.ts). 발송된 행에는 붙지 않는다.
   */
  sendHold?: { reason: string | null; by: string | null; at: string } | null;
  /**
   * 휴직·휴업 표시(서버가 붙인다 — lib/unpaid-leave-service.ts). `applied` 는 이 기록을 산정할 때 쓴 휴직·휴업
   * (유급이면 유급휴직 급여·휴업수당 금액까지), `stale` 은 **산정한 뒤에 등록이 바뀌어 다시 산정해야 한다**는 뜻이다
   * (날짜가 같아도 구분·비율·금액이 다르면 잡힌다). `word` 는 무엇이라 부를지 — 무급휴직·유급휴직·휴업, 섞이면
   * 휴직·휴업. 휴직·휴업과 무관한 행은 null. (이름이 `unpaid` 인 것은 무급휴직만 있던 때의 흔적이다.)
   */
  unpaid?: {
    applied: string | null;
    appliedDays: number;
    word?: string;
    stale: boolean;
    now: string | null;
    /** 비율 지급인데 원급여를 낼 수 없어 0원으로 산정된 행 — 금액을 직접 지정해야 한다 */
    zeroBasis?: boolean;
  } | null;
  employee: {
    name: string;
    empNo: string;
    department: string | null;
    position: string | null;
    isContractor?: boolean;
    parkingFee?: number;
    resignDate?: string | null;
    /** 명세서 발송용 이메일 — 비어 있으면 workEmail 로 발송된다 (payslipEmailOf) */
    email?: string | null;
    /** 업무용 구글메일 — 발송용이 빌 때의 대체 주소 */
    workEmail?: string | null;
  };
}

/** 그 달의 명세서 발송 보류 현황 — 서버(lib/payslip-hold-service.ts 의 holdOverview)가 준다 */
interface HoldOverview {
  /** 그 달 전체 보류 — 예약 자동발송을 건너뛰고 전체 발송을 막는다(골라 보내는 것은 된다) */
  monthHold: { reason: string | null; by: string | null; at: string } | null;
  /** 개인 보류(발송된 사람 제외). `onSheet` 가 거짓이면 이 달 시트에 행이 없다 */
  people: { employeeId: number; name: string; reason: string | null; by: string | null; at: string; onSheet: boolean }[];
  /** 이 달분 예약 자동발송이 남았는가 — OFF | UPCOMING | DUE | PASSED */
  outlook: { state: string; at: string | null; text: string };
}

/** 보류 표시의 툴팁 — 왜·누가·언제 */
const holdTitle = (h: { reason: string | null; by: string | null; at: string }) =>
  [h.reason ? `사유: ${h.reason}` : "사유 없음", [h.by, h.at].filter(Boolean).join(" · ")].filter(Boolean).join("\n");

/** 시트에 없는 직원 — 수동 추가 후보 */
interface Candidate {
  id: number;
  name: string;
  empNo: string;
  department: string | null;
  position: string | null;
  resignDate: string | null;
  hireDate: string;
  employed: boolean;
  reason: string;
  note: string;
}

const now = new Date();

/** 브라우저에 기억해 두는 필터 — 다음에 들어와도 이대로 걸려 있다 */
const FILTER_KEYS = ["scheme", "income", "status"] as const;
const DEFAULT_FILTER: Record<(typeof FILTER_KEYS)[number], FilterValues> = {
  scheme: [],
  income: [],
  status: [],
};

/** 정렬 키 → 비교할 값 */
function pickRec(r: Rec, key: string): any {
  switch (key) {
    case "name":
      return r.employee.name;
    // '형태' 는 급여형태 + 세무구분이 한 칸에 있으므로 보이는 순서대로 이어 붙여 줄 세운다
    case "scheme":
      return `${paySchemeLabelOf(r)} ${INCOME_TYPE_LABEL[r.incomeType] ?? ""}`;
    case "status":
      return PAYROLL_STATUS_LABEL[r.status] ?? r.status;
    default:
      return (r as any)[key];
  }
}

/** 저장된 레코드 → 변동입력 폼 값 */
function rowInputsOf(r: Rec) {
  return {
    extraHours: r.extraHours || "",
    overtimeHours: r.overtimeHours || "",
    holidayHours: r.holidayHours || "",
    nightHours: r.nightHours || "",
    studentCount: r.studentCount ?? "",
    incentiveManual: r.incentiveManual || "",
    classRevenue: r.classRevenue ?? "",
    bonus: r.bonus || "",
    unusedLeaveDays: r.unusedLeaveDays || "",
  };
}

/**
 * 화면에서 **실제로 고친 항목만** 골라낸다.
 *
 * 저장된 값을 그대로 되돌려 보내면 서버가 '관리자가 이번에 지정한 값' 으로 읽는다 —
 * 그래서 월초에 한 번 산정해 0 이 저장된 뒤 보강·초과근무가 확정되면, 재산정 때마다
 * 화면이 그 0 을 명시값으로 돌려보내 **확정된 오버타임 시간이 영영 반영되지 않았다**
 * (김수민 8월: 명세서 별첨에는 나오는데 지급액에는 없었다). 고치지 않은 항목은 아예
 * 싣지 않아야 서버가 원장(확정분)이나 기존 저장값으로 알아서 채운다(lib/overtime-inputs.ts).
 * 빈칸으로 지운 것은 0 으로 바뀐 '고친 값' 이므로 그대로 실린다 — 지우는 길은 남는다.
 */
function dirtyRowInput(v: any, base: any) {
  const c = cleanRowInput(v ?? {});
  if (base === undefined) return c; // 기준이 없으면(저장 전 행) 전부 새 입력이다
  const b = cleanRowInput(base);
  const out: Record<string, any> = {};
  for (const k of Object.keys(c) as (keyof typeof c)[]) {
    if (c[k] !== b[k]) out[k as string] = c[k];
  }
  return out;
}

/** 변동입력 폼 값 → API 전송용 숫자 변환 */
function cleanRowInput(v: any) {
  return {
    extraHours: v.extraHours ? Number(v.extraHours) : 0,
    overtimeHours: v.overtimeHours ? Number(v.overtimeHours) : 0,
    holidayHours: v.holidayHours ? Number(v.holidayHours) : 0,
    nightHours: v.nightHours ? Number(v.nightHours) : 0,
    studentCount: v.studentCount !== "" && v.studentCount != null ? Number(v.studentCount) : null,
    incentiveManual: v.incentiveManual ? Number(v.incentiveManual) : 0,
    classRevenue: v.classRevenue !== "" && v.classRevenue != null ? Number(v.classRevenue) : null,
    bonus: v.bonus ? Number(v.bonus) : 0,
    unusedLeaveDays: v.unusedLeaveDays ? Number(v.unusedLeaveDays) : 0,
  };
}

/** 정렬키 → 열 이름 — 여러 단계로 정렬했을 때 순서를 풀어 보여주기 위함 */
const SORT_LABELS: Record<string, string> = {
  name: "직원",
  scheme: "형태",
  gross: "지급액",
  totalDeduct: "공제액",
  net: "실수령",
  status: "상태",
};

export default function PayrollClient({
  today,
  open,
}: {
  today: string;
  /** 주소(`?year=&month=`)로 지목해 들어온 달 — 대시보드의 발송 보류 줄이 건다. 없으면 마지막으로 보던 달 */
  open?: { year: number; month: number } | null;
}) {
  // 마지막으로 보던 연·월을 기억한다 — 급여 작업은 한 달을 며칠에 걸쳐 여러 번 드나들며 한다
  const [period, setPeriod] = useStoredState("payroll.period", {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
  });
  // 주소로 지목한 달이 기억해 둔 달보다 앞선다. 기억값을 얹는 이펙트(useStoredState) **뒤에** 두어야 이긴다.
  // 한 번 열고 나면 주소에서 지운다 — 남겨 두면 새로고침할 때마다 그 달로 되돌아가 달을 바꿔도 소용없다.
  useEffect(() => {
    if (!open) return;
    setPeriod(open);
    try {
      window.history.replaceState(null, "", window.location.pathname);
    } catch {}
    // 처음 한 번만 — open 은 서버가 준 값이라 바뀌지 않는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const { year, month } = period;
  const setYear = (y: number) => setPeriod((p) => ({ ...p, year: y }));
  const setMonth = (m: number) => setPeriod((p) => ({ ...p, month: m }));
  const [recs, setRecs] = useState<Rec[]>([]);
  const [revenueTeachers,setRevenueTeachers]=useState<{employeeId:number;name:string;hasReceipt:boolean;finalized:boolean;calculated:boolean;locked:boolean;reason:string}[]>([]);
  const [revenueTarget,setRevenueTarget]=useState<{employeeId:number;year:number;month:number}|null>(null);
  const [revenueError,setRevenueError]=useState('');
  const [inputs, setInputs] = useState<Record<number, any>>({});
  /** 서버에서 읽어 온 그대로의 변동입력 — 무엇을 '고쳤는지' 가려내는 기준(dirtyRowInput) */
  const baseInputs = useRef<Record<number, any>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState("");
  const [openDedId, setOpenDedId] = useState<number | null>(null);
  const [unlockRec, setUnlockRec] = useState<Rec | null>(null);
  /** 그 달의 명세서 발송 보류 현황 — 못 읽으면 null(행의 보류 표시는 급여 목록에 실려 오므로 그대로 뜬다) */
  const [holdInfo, setHoldInfo] = useState<HoldOverview | null>(null);
  const [holdError, setHoldError] = useState("");
  /** 보류 창 — `rows` 는 보류할 직원(비면 '이 달 전체' 만 고를 수 있다) */
  const [holdModal, setHoldModal] = useState<{ rows: Rec[] } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  /** 그 달에 연차기간이 끝나거나 퇴사하는 직원 — 미사용 연차수당을 넣을지 사람이 정한다 */
  const [payout, setPayout] = useState<PayoutSuggestion[]>([]);
  const resignPayout = payout.filter((p) => p.kind === "RESIGN");
  const resignPayoutNotice = payoutNotice(resignPayout);
  const resignNoConsent = resignPayout.filter((p) => !p.done && p.evidenceWarning).length;
  const [payoutOpen, setPayoutOpen] = useState(false);
  const [tsResult, setTsResult] = useState<any>(null);
  const [incResult, setIncResult] = useState<any>(null);
  // 이름 검색은 기억하지 않는다 — 그때그때 한 사람 찾는 동작이지 기본값이 아니다
  const [q, setQ] = useState("");
  /**
   * 선택 발송으로 고른 행(PayrollRecord.id).
   *
   * **기억하지 않는다** — 발송은 되돌릴 수 없어서, 지난번에 고른 것이 남아 있다가 다음에
   * 열었을 때 그대로 나가면 안 된다. 연·월을 바꾸거나 목록을 다시 읽으면 비운다.
   */
  const [selected, setSelected] = useState<number[]>([]);
  // 옛 단일 선택 저장값을 배열 형식으로 받아 준다
  const [filter, setFilter, clearFilter] = useStoredState("payroll.filter", DEFAULT_FILTER, (v) =>
    normalizeFilterSet(FILTER_KEYS, v)
  );

  // ⚠ **늦게 온 응답이 새 달 화면을 덮지 않게 한다.** 첫 렌더는 기본값(이번 달)으로 그리고 기억해 둔
  // 연·월은 그 뒤에 얹히므로(useStoredState) 목록 조회가 두 번 나간다. 이번 달 응답이 늦게 오면
  // '10월' 이라고 적힌 화면에 9월 행이 깔리고, 그 상태로 저장하면 입력값이 엉뚱한 달로 간다.
  // 가장 마지막에 보낸 조회의 응답만 받는다.
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    const [res,revenueRes,holdRes] = await Promise.all([
      fetch(`/api/payroll?year=${year}&month=${month}`),
      fetch(`/api/payroll/revenue-review?year=${year}&month=${month}`).catch(()=>null),
      // 발송 보류 현황 + 이 달분 예약 자동발송이 남았는지 — 못 읽어도 급여 화면은 그대로 뜬다
      fetch(`/api/payroll/send-hold?year=${year}&month=${month}`).catch(()=>null),
    ]);
    const data = res.ok ? await res.json() : [];
    const revenueData=revenueRes?.ok?await revenueRes.json().catch(()=>null):null;
    const holdData: HoldOverview | null = holdRes?.ok ? await holdRes.json().catch(() => null) : null;
    if (seq !== loadSeq.current) return;
    setHoldInfo(holdData);
    // 못 읽었으면 알린다 — 전체 보류가 걸려 있어도 화면에는 안 보이게 된다(발송은 서버가 다시 막는다)
    setHoldError(holdData ? "" : "발송 보류 상태를 불러오지 못했습니다. 새로고침해 주세요.");
    setRevenueTeachers(revenueData?.teachers || []);
    setRevenueError(revenueData?'':'매출 검토 상태를 불러오지 못했습니다. 새로고침해 주세요.');
    setRecs(data);
    // 목록을 다시 읽으면 선택을 비운다 — 발송 뒤에도 여기를 지나므로, 방금 보낸 사람이
    // 체크된 채 남아 다시 누르는 일이 없다.
    setSelected([]);
    const map: Record<number, any> = {};
    data.forEach((r: Rec) => {
      map[r.employeeId] = rowInputsOf(r);
    });
    setInputs(map);
    baseInputs.current = { ...map };
    setLoading(false);
    // 연차 원장을 훑는 조회라 급여 목록과 **따로** 부른다 — 실패해도 급여 화면은 그대로 뜬다
    fetch(`/api/payroll/leave-expiry?year=${year}&month=${month}`)
      .then((r) => (r.ok ? r.json() : { suggestions: [] }))
      .then((j) => {
        if (seq === loadSeq.current) setPayout(j.suggestions ?? []);
      })
      .catch(() => {
        if (seq === loadSeq.current) setPayout([]);
      });
  }, [year, month]);

  const openRevenue=(employeeId:number)=>{
    if(Object.entries(inputs).some(([id,value])=>Object.keys(dirtyRowInput(value,baseInputs.current[Number(id)])).length)) {
      window.alert('급여표의 변경 입력을 먼저 저장한 뒤 매출 검토를 열어 주세요.');return;
    }
    setRevenueTarget({employeeId,year,month});
  };

  useEffect(() => {
    load();
  }, [load]);

  async function run() {
    setBusy("calc");
    // 고친 항목만 싣는다 — 저장된 값을 그대로 돌려보내면 원장(보강 확정분)에서
    // 다시 채우는 오버타임 시간이 옛 값에 눌린다 (dirtyRowInput 주석 참고)
    const cleanInputs: Record<number, any> = {};
    for (const [id, v] of Object.entries(inputs)) {
      const d = dirtyRowInput(v, baseInputs.current[Number(id)]);
      if (Object.keys(d).length) cleanInputs[Number(id)] = d;
    }
    const res = await fetch("/api/payroll/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ year, month, inputs: cleanInputs }),
    });
    const j = await res.json().catch(() => ({}));
    await load();
    setBusy("");
    // 시트에서 빠진 사람은 반드시 알린다 — 조용히 사라지면 왜 없어졌는지 알 수 없고,
    // 퇴직일 오타 하나로 멀쩡한 행이 지워진 것을 알아챌 길이 없다.
    const msgs: string[] = [];
    if (j.removed?.length)
      msgs.push(
        `퇴직·미입사로 시트에서 제외한 ${j.removed.length}명\n` +
          j.removed.map((e: any) => `· ${e.note}`).join("\n") +
          `\n\n실제로는 지급할 몫이 남았다면 «＋ 직원 추가» 로 다시 올릴 수 있습니다.` +
          `\n퇴직일이 잘못 입력된 것이라면 직원 정보를 고친 뒤 다시 산정하세요.`
      );
    if (j.locked?.length)
      msgs.push(
        `⚠️ 재직 기간이 없는데 이미 명세서가 발송돼 그대로 둔 ${j.locked.length}건\n` +
          j.locked.map((e: any) => `· ${e.note}`).join("\n") +
          `\n→ 잘못된 발송이면 상태 필터를 '발송완료' 로 좁혀 «🔓 발송 잠금 해제» 후 다시 산정하세요.`
      );
    // 15일자 인원 — 이번 산정에서 새로 받았거나, 받으려다 못 받았을 때만 알린다
    if (j.headcount?.status === "SYNCED") msgs.push(`👥 ${j.headcount.message}`);
    if (msgs.length) alert(msgs.join("\n\n"));
  }

  /** 시트에서 내리기 — 직접 추가한 행만 (재직자 행은 다음 산정에서 도로 생긴다) */
  async function dropRow(r: Rec) {
    if (!confirm(`${r.employee.name}의 ${year}년 ${month}월 급여 기록을 시트에서 내릴까요?\n직접 추가했던 행이라 되돌리려면 다시 추가해야 합니다.`))
      return;
    setBusy(`drop-${r.id}`);
    const res = await fetch(`/api/payroll/${r.id}`, { method: "DELETE" });
    setBusy("");
    if (!res.ok) return alert("내리기 실패: " + ((await res.json().catch(() => ({}))).error || ""));
    await load();
  }

  /** 한 직원만 변동입력 저장 + 재산정 (다른 행의 입력 중인 값은 유지) */
  async function saveRow(employeeId: number) {
    setBusy(`row-${employeeId}`);
    const res = await fetch("/api/payroll/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        year,
        month,
        // 고친 항목만 — 나머지는 서버가 원장·기존값에서 채운다 (일괄 산정과 같은 규칙)
        inputs: { [employeeId]: dirtyRowInput(inputs[employeeId], baseInputs.current[employeeId]) },
        employeeIds: [employeeId],
      }),
    });
    if (!res.ok) {
      alert("저장 실패: " + ((await res.json().catch(() => ({}))).error || ""));
      setBusy("");
      return;
    }
    // 해당 행만 서버 값으로 갱신 — 다른 행에 입력해 둔 값은 지우지 않는다
    const r2 = await fetch(`/api/payroll?year=${year}&month=${month}`);
    const data: Rec[] = r2.ok ? await r2.json() : [];
    setRecs(data);
    const fresh = data.find((x) => x.employeeId === employeeId);
    if (fresh) {
      setInputs((p) => ({ ...p, [employeeId]: rowInputsOf(fresh) }));
      baseInputs.current[employeeId] = rowInputsOf(fresh);
    }
    setBusy("");
  }

  /** 세무사무소 제출용 급여자료(엑셀) 내려받기 */
  async function exportForTax() {
    setBusy("export");
    try {
      const res = await fetch(`/api/payroll/export?year=${year}&month=${month}`);
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        alert("내려받기 실패: " + (j.error || res.statusText));
        return;
      }
      // 세무사에게 넘기기 전에 확인해야 할 것이 있으면 먼저 알린다
      try {
        const raw = res.headers.get("X-Export-Warnings");
        if (raw) {
          const w = decodeHeaderJson(raw); // atob 만 쓰면 한글 이름이 깨진다 (lib/header-json.ts)
          const msgs = [
            w.missingId?.length
              ? `주민등록번호(ID)가 비어 있는 직원 ${w.missingId.length}명: ${w.missingId.join(", ")}\n→ 직원 정보에 입력한 뒤 다시 받으세요.`
              : "",
            w.mismatches?.length ? `합계가 맞지 않는 행 ${w.mismatches.length}건:\n${w.mismatches.join("\n")}` : "",
            // 비율제 근로자의 상한 초과분은 별도 시트 — 지급처(별도 사업장) 이름이 비어 있으면 알린다
            w.bizPayerMissing?.length
              ? `별도 사업장 지급처 정보가 비어 있습니다: ${w.bizPayerMissing.join("·")}\n→ 설정 → 회사 정보에 넣으세요. 사업소득과 경업금지보상금은 각 별도 시트에서 확인하세요.`
              : "",
            // 산정한 뒤에 휴직·휴업 등록이 바뀐 사람 — 시트의 금액이 지금 등록과 다르다
            w.unpaidStale?.length
              ? `휴직·휴업이 급여에 반영되지 않은 ${w.unpaidStale.length}명: ${w.unpaidStale.join(", ")}\n→ 「급여 일괄 산정」을 다시 누른 뒤 받으세요(발송 완료된 행은 잠금 해제 먼저).`
              : "",
            // 보상금을 과세로 산정한 기록은 원본 공제를 유지하므로 세무 검토 대상자를 알린다.
            w.nonCompeteTaxed?.length
              ? `경업금지보상금을 과세로 산정한 ${w.nonCompeteTaxed.length}명: ${w.nonCompeteTaxed.join(", ")}\n→ 보상금은 2관의 별도 시트로 구분했고, 저장된 공제액은 근로소득 시트에 유지했습니다. 사업장별 세무 처리를 확인한 뒤 전달하세요.`
              : "",
          ].filter(Boolean);
          if (msgs.length) alert("⚠️ 확인이 필요합니다\n\n" + msgs.join("\n\n"));
        }
      } catch {}
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `급여자료_${year}-${String(month).padStart(2, "0")}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setBusy("");
    }
  }

  /**
   * 은행 파일이체(대량이체)용 파일 — 세후 실지급액이 그대로 돈이 되어 나간다.
   * `biz` 면 별도 사업장(2관)이 보내는 돈만 담은 파일이다 — 경업금지 보상금(v1.79.0)과 사업소득(비율제 근로자의
   * 근로소득 상한 초과분). 출금 계좌가 다른 사업자라 이 회사 파일과 따로 받는다.
   */
  async function exportForBank(biz = false) {
    setBusy(biz ? "bankBiz" : "bank");
    try {
      const res = await fetch(`/api/payroll/bank-export?year=${year}&month=${month}${biz ? "&payer=biz" : ""}`);
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        alert("내려받기 실패: " + (j.error || res.statusText));
        return;
      }
      try {
        const raw = res.headers.get("X-Export-Warnings");
        if (raw) {
          const w = decodeHeaderJson(raw); // atob 만 쓰면 한글 이름이 깨진다 (lib/header-json.ts)
          const msgs = [
            w.missingAccount?.length
              ? `계좌가 없어 빠진 ${w.missingAccount.length}건: ${w.missingAccount.join(", ")}\n→ 직원 정보에 은행·계좌번호를 넣은 뒤 다시 받으세요.`
              : "",
            w.zeroAmount?.length ? `지급액이 0원이라 빠진 직원: ${w.zeroAmount.join(", ")}` : "",
            // 별도 사업장(2관)이 보내는 돈 — 경업금지 보상금과 사업소득은 이 회사 파일에 없다. 그 사업장 파일을 따로
            // 받아 올리지 않으면 그 돈이 지급되지 않는다(매달 뜨더라도 알린다 — 빠뜨리면 미지급이다)
            w.nonCompeteExcluded?.length || w.bizExcluded?.length
              ? `별도 사업장이 지급하는 금액은 이 파일에서 뺐습니다.` +
                (w.nonCompeteExcluded?.length
                  ? `\n· 경업금지 보상금 ${w.nonCompeteExcluded.length}명: ${w.nonCompeteExcluded.join(", ")}`
                  : "") +
                (w.bizExcluded?.length
                  ? `\n· 사업소득(근로소득 상한 초과분) ${w.bizExcluded.length}명: ${w.bizExcluded.join(", ")}`
                  : "") +
                `\n→ '🏦 별도 사업장 이체 파일' 을 따로 받아 그 사업장 계좌로 올리세요.`
              : "",
            // 별도 사업장 파일 — 사업소득용 계좌가 없으면 급여(근로소득) 계좌로 나간다. 통장을 가르려던 사람이
            // 모르고 지나가지 않게 알린다(막지는 않는다 — 한 통장으로 받는 것도 정상이다)
            w.bizToSalaryAccount?.length
              ? `사업소득용 계좌가 없어 급여(근로소득) 계좌로 보내는 ${w.bizToSalaryAccount.length}명: ${w.bizToSalaryAccount.join(", ")}\n→ 근로소득과 다른 통장으로 받게 하려면 직원 정보 → 수정의 「사업소득용 계좌」를 넣은 뒤 다시 받으세요.`
              : "",
            // 실지급액이 경업금지 보상금보다 적은 사람 — 「…_보상금」 줄이 명세서의 보상금 금액에 못 미친다
            w.nonCompeteShort?.length
              ? `실지급액이 경업금지 보상금보다 적어 보상금 줄을 실지급액만큼만 실은 ${w.nonCompeteShort.length}명: ${w.nonCompeteShort.join(", ")}\n→ 급여에서 다 떼지 못한 공제가 보상금에서 빠진 달입니다. 공제 금액이 맞는지 확인하세요.`
              : "",
            // 산정한 뒤에 휴직·휴업 등록이 바뀐 사람 — 쉰 날의 급여까지 실려 있을 수 있다 (막지는 않는다)
            w.unpaidStale?.length
              ? `휴직·휴업이 급여에 반영되지 않은 ${w.unpaidStale.length}명: ${w.unpaidStale.join(", ")}\n→ 이 파일의 금액은 휴직 등록 전(또는 수정 전) 기준입니다. 「급여 일괄 산정」을 다시 누른 뒤 받으세요.`
              : "",
            // 돈이 실제로 나가는 파일이라 여기서 한 번 더 걸리게 한다 (막지는 않는다)
            w.resigned?.count
              ? `오늘 기준 이미 퇴직한 직원 ${w.resigned.count}명이 이체 파일에 있습니다 (실지급 ${Number(
                  w.resigned.gross
                ).toLocaleString()}원)\n${w.resigned.names.join(", ")}\n→ 마지막 급여·퇴직 정산이면 정상입니다. 아니라면 올리기 전에 확인하세요.`
              : "",
          ].filter(Boolean);
          if (msgs.length) alert("⚠️ 확인이 필요합니다\n\n" + msgs.join("\n\n"));
        }
      } catch {}
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${biz ? "이체_별도사업장" : "이체"}_${year}-${String(month).padStart(2, "0")}.xls`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setBusy("");
    }
  }

  /**
   * 명세서 이메일 발송 — 전체(`selective=false`)와 선택 발송이 **같은 길**을 탄다.
   *
   * 누구에게 나가는지는 `planPayslipSend()` 로 가린다 — **서버가 쓰는 함수와 같다**.
   * 화면이 따로 세면 "3명" 이라 적고 실제로는 2명에게 나가는 어긋남이 생기는데,
   * 발송은 되돌릴 수 없어 그때는 이미 늦다.
   */
  async function sendEmails(selective: boolean) {
    // 발송 보류를 함께 가린다 — 개인 보류는 골라도 빠지고, 이 달 전체 보류는 전체 발송을 통째로 막는다
    const plan = planPayslipSend(sendCandidates, selective ? selected : null, { monthHold });

    const text = sendConfirmText(plan, year, month, { selective });
    if (!text) {
      alert(nothingToSendNotice(plan, { selective }));
      return;
    }
    if (!confirm(text)) return;

    setBusy(selective ? "email-sel" : "email");
    const res = await fetch("/api/email/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // 화면이 보여준 그 사람들에게만 보낸다 — 확인창의 명단과 서버가 실제로 보내는 대상이
      // 어긋나지 않게, 고른 행이 아니라 **plan 이 추린 대상**의 id 를 넘긴다.
      body: JSON.stringify({
        year,
        month,
        ...(selective ? { payrollIds: plan.targets.map((t) => t.id) } : {}),
      }),
    });
    const j = await res.json().catch(() => ({}));
    alert(
      res.ok
        ? `발송 완료: 성공 ${j.sent ?? 0}건 / 실패 ${j.failed ?? 0}건` +
          (j.skippedSentNames?.length
            ? `\n\n이미 발송되어 제외: ${j.skippedSentNames.join(", ")}`
            : "") +
          (j.noEmailNames?.length ? `\n메일 주소가 없어 발송 못 함: ${j.noEmailNames.join(", ")}` : "") +
          // 확인창을 띄운 뒤에 다른 사람이 건 보류도 서버가 다시 가린다 — 누가 빠졌는지 알린다
          (j.heldNames?.length
            ? `\n⏸ 발송 보류로 제외: ${holdNamesText(j.heldNames, 15)}\n   → 보류를 해제해야 나갑니다.`
            : "")
        : `발송 실패: ${j.error || "SMTP 설정을 확인하세요"}`
    );
    setBusy("");
    await load();
  }

  const toggleRow = (id: number) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  /** 발송 판정에 넘길 값 — 화면·확인창·버튼 문구가 모두 이 하나에서 나온다 */
  const sendCandidates = React.useMemo(
    () =>
      recs.map((r) => ({
        id: r.id,
        name: r.employee.name,
        email: payslipEmailOf(r.employee),
        status: r.status,
        splitIncome: !!recordSplit(r).biz || r.incomeType==='FREELANCE' && (r.nonCompeteP || 0)>0,
        nonCompete: (r.nonCompeteP || 0)>0,
        hold: !!r.sendHold,
      })),
    [recs]
  );

  /** 이 달 전체 발송 보류가 걸려 있는가 */
  const monthHold = !!holdInfo?.monthHold;

  /**
   * 고른 행 중 **보류를 걸 수 있는 행**과 **풀 수 있는 행** — 서버와 같은 함수(planHoldChange)로 가린다.
   * 버튼이 적는 인원과 실제로 바뀌는 인원이 다르면 그 버튼을 못 믿는다(발송된 행은 보류하지 않는다).
   */
  const selHold = React.useMemo(() => {
    const rows = recs.filter((r) => selected.includes(r.id));
    const cand = rows.map((r) => ({ id: r.id, name: r.employee.name, status: r.status, hold: !!r.sendHold }));
    const pick = (ids: number[]) => rows.filter((r) => ids.includes(r.id));
    return {
      toHold: pick(planHoldChange(cand, "HOLD").apply.map((c) => c.id)),
      toRelease: pick(planHoldChange(cand, "RELEASE").apply.map((c) => c.id)),
    };
  }, [recs, selected]);

  /**
   * 발송 보류 해제 — 전체(`MONTH`) · 지목한 사람(`PEOPLE`) · 개인 보류 전부(`ALL_PEOPLE`).
   *
   * **풀면 어떻게 되는지를 확인창에 먼저 적는다** — 예약 발송이 남았으면 거기에 포함되고, 이미 지났으면
   * 자동으로 나가지 않아 직접 보내야 한다. 그 말을 안 하면 저절로 나갈 줄 알고 기다린다.
   */
  async function releaseHold(
    scope: "MONTH" | "PEOPLE" | "ALL_PEOPLE",
    people: { employeeId: number; name: string }[] = []
  ) {
    const guidance = releaseGuidanceText(holdInfo?.outlook, { monthStillHeld: scope !== "MONTH" && monthHold });
    const head =
      scope === "MONTH"
        ? `${year}년 ${month}월분 명세서 전체 발송 보류를 해제합니다.`
        : `${people.length}명의 명세서 발송 보류를 해제합니다.\n  · ${holdNamesText(people.map((x) => x.name), 15)}`;
    // 전체 보류만 풀면 개인 보류는 그대로 남는다 — 다 풀린 줄 알지 않게 적는다
    const still =
      scope === "MONTH" && (holdInfo?.people.length ?? 0) > 0
        ? `\n\n개인 보류 ${holdInfo!.people.length}명은 그대로 남습니다 — 따로 해제해야 나갑니다.`
        : "";
    if (!confirm(`${head}\n\n해제하면: ${guidance}${still}`)) return;
    setBusy("hold");
    const res = await fetch("/api/payroll/send-hold", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        year,
        month,
        action: "RELEASE",
        scope,
        ...(scope === "PEOPLE" ? { employeeIds: people.map((x) => x.employeeId) } : {}),
      }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy("");
    if (!res.ok) return alert("보류 해제 실패: " + (j.error || ""));
    // 확인창에 적은 안내와 서버의 답이 다르면(그 사이에 예약 발송이 지나갔다 등) 서버의 답을 다시 보여 준다
    if (!j.released || j.guidance !== guidance) alert(j.message || "해제할 보류가 없습니다.");
    await load();
  }

  async function uploadTimesheet(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy("ts");
    const fd = new FormData();
    fd.append("file", file);
    fd.append("year", String(year));
    fd.append("month", String(month));
    const res = await fetch("/api/payroll/timesheet", { method: "POST", body: fd });
    const j = await res.json().catch(() => ({}));
    setBusy("");
    if (res.ok) {
      setTsResult(j);
      // 파일에서 감지한 연·월로 화면 전환 (다르면 자동 재조회됨)
      if (j.year === year && j.month === month) await load();
      else {
        setYear(j.year);
        setMonth(j.month);
      }
    } else {
      alert(
        "업로드 실패: " + (j.error || "") +
        (j.unmatched?.length ? "\n\n[직원 카드 없음]\n" + j.unmatched.join(", ") : "") +
        (j.noRecords?.length ? "\n\n[해당 월 기록 없음]\n" + j.noRecords.join(", ") : "")
      );
    }
  }

  async function uploadIncentive(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy("inc");
    const fd = new FormData();
    fd.append("file", file);
    fd.append("year", String(year));
    fd.append("month", String(month));
    const res = await fetch("/api/payroll/incentive", { method: "POST", body: fd });
    const j = await res.json().catch(() => ({}));
    setBusy("");
    if (res.ok) {
      setIncResult(j);
      await load();
    } else {
      alert("업로드 실패: " + (j.error || ""));
    }
  }

  /** 명세서 PDF — 탭은 **누르는 순간** 연다(await 뒤면 팝업 차단. lib/open-pdf.ts 참고) */
  async function openPayslip(id: number) {
    const win = openPdfTab("급여명세서");
    try {
      const res = await fetch("/api/documents/payslip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payrollId: id }),
      });
      if (!res.ok) {
        closePdfTab(win);
        alert("생성 실패: " + (await res.text()));
        return;
      }
      await deliverPdf(win, res, "급여명세서");
    } catch (e: any) {
      closePdfTab(win);
      alert("생성 실패: " + (e?.message ?? "네트워크 오류"));
    }
  }

  const setInput = (id: number, k: string, v: any) =>
    setInputs((p) => ({ ...p, [id]: { ...p[id], [k]: v } }));

  // 합계 카드는 **거른 것과 무관하게 그 달 전체**를 보여 준다 — 은행·세무로 나가는 실제 총액이라
  // 화면을 걸렀다고 줄어들면 안 된다. 대신 필터가 걸려 있으면 카드에 '전체 기준' 을 붙인다.
  const totalNet = recs.reduce((s, r) => s + r.net, 0);
  const totalGross = recs.reduce((s, r) => s + r.gross, 0);

  // 조회 시점 기준 이미 퇴직한 사람 — 합계 카드와 같은 원칙으로 **거른 것과 무관하게**
  // 그 달 전체를 센다. 화면을 걸렀다고 경고가 사라지면 경고가 아니게 된다.
  const resigned = React.useMemo(
    () =>
      resignedSummary(
        recs.map((r) => ({ name: r.employee.name, resignDate: r.employee.resignDate, gross: r.gross })),
        today
      ),
    [recs, today]
  );

  // 휴직·휴업 등록이 급여에 반영되지 않은 행 — 퇴직자 경고와 같은 원칙으로 **거른 것과 무관하게** 센다.
  // 등록·수정·삭제해도 이미 산정한 기록은 저절로 바뀌지 않아, 그대로 이체하면 쉰 날의 급여까지 나가거나
  // (새로 등록) 지운 만큼 덜 나간다(삭제·축소). 유급휴직·휴업은 비율·금액만 고쳐도 잡힌다.
  const unpaidStale = React.useMemo(() => recs.filter((r) => r.unpaid?.stale), [recs]);

  const filtered = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    return recs.filter((r) => {
      if (!matchesFilter(filter.scheme, r.payScheme)) return false;
      if (!matchesFilter(filter.income, r.incomeType)) return false;
      if (!matchesFilter(filter.status, r.status)) return false;
      if (
        needle &&
        ![r.employee.name, r.employee.department, r.employee.position]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(needle))
      )
        return false;
      return true;
    });
  }, [recs, q, filter]);

  const { sorted, sort, toggle, resetSort, hasSort } = useTableSort(filtered, pickRec, "payroll.sort");

  /**
   * 머리글의 전체 선택이 고르는 범위 = **지금 보이는 행 중 발송할 수 있는 것**.
   *
   * 걸러진 것을 넘어 그 달 전체를 고르지 않는다 — 화면에 안 보이는 사람에게 명세서가
   * 나가는 것이 이 기능에서 가장 나쁜 실패다(합계 카드가 전체를 세는 것과는 성질이 다르다.
   * 그쪽은 보여주기만 하고 이쪽은 돌이킬 수 없는 일을 한다).
   */
  const sendableIds = React.useMemo(
    () => sorted.filter((r) => r.status !== "SENT").map((r) => r.id),
    [sorted]
  );
  const allSendableChecked =
    sendableIds.length > 0 && sendableIds.every((id) => selected.includes(id));

  /**
   * 고른 것 중 **실제로 나갈 사람** — 버튼 문구가 확인창과 같은 수를 적게 한다.
   *
   * 체크한 수를 그대로 적으면 메일 주소가 없는 사람이 섞였을 때 버튼은 "28명에게 발송" 인데
   * 확인창은 24명이 된다. 버튼이 약속한 것과 실제로 하는 일이 다르면 그 버튼을 못 믿는다.
   */
  const selPlan = React.useMemo(
    () => planPayslipSend(sendCandidates, selected, { monthHold }),
    [sendCandidates, selected, monthHold]
  );

  /** 아직 발송되지 않은 행 수 — 예약 자동발송 안내가 '몇 명에게 나가는지' 를 적는 데 쓴다(그 달 전체 기준) */
  const unsentCount = recs.filter((r) => r.status !== "SENT").length;
  const heldPeople = holdInfo?.people ?? [];
  const outlook = holdInfo?.outlook ?? null;

  /**
   * 지금 보이는 행의 소계 — 표 맨 아래에 붙여 둔다.
   * 필터를 걸면 그 묶음의 합이 되므로(예: 사업소득만 31명) 위 합계 카드(그 달 전체)와
   * 나란히 놓고 볼 수 있다. 열 밑에 그대로 정렬돼야 읽히므로 카드가 아니라 표 안에 둔다.
   */
  const sub = React.useMemo(
    () =>
      sorted.reduce(
        (a, r) => ({
          gross: a.gross + r.gross,
          deduct: a.deduct + r.totalDeduct,
          net: a.net + r.net,
        }),
        { gross: 0, deduct: 0, net: 0 }
      ),
    [sorted]
  );
  // 정렬도 기억하므로 '되돌릴 게 있는지' 판단에 함께 넣는다
  const dirty = !!q || anyFilterActive(filter) || hasSort;
  const resetView = () => {
    setQ("");
    clearFilter();
    resetSort();
  };
  const setF = (k: keyof typeof DEFAULT_FILTER) => (v: FilterValues) =>
    setFilter((p) => ({ ...p, [k]: v }));

  return (
    /* 화면을 두 층으로 나눈다 — 연·월 선택과 합계는 늘 붙어 있고 **표만 안에서 스크롤**한다.
       47명을 넘어가면 아래로 내려갈수록 어느 입력칸인지 분간이 안 돼 잘못 적기 쉬웠다.
       창이 짧으면 min-h 가 걸려 예전처럼 페이지째 스크롤된다. */
    <div className="flex flex-col lg:h-[calc(100dvh-9rem)] lg:min-h-[28rem]">
      {revenueTarget && <RevenueReviewDialog key={`${revenueTarget.employeeId}-${revenueTarget.year}-${revenueTarget.month}`} {...revenueTarget} onClose={()=>setRevenueTarget(null)} onSaved={()=>{load();}}/>}
      <div className="shrink-0">
      {revenueError && <p role="alert" className="text-amber-700 text-xs mb-2">{revenueError}</p>}
      {revenueTeachers.some(t=>!recs.some(r=>r.employeeId===t.employeeId)) && <div className="card p-3 mb-3 text-sm"><strong>매출액 산정 대상 · 급여표 생성 전</strong><div className="flex gap-3 flex-wrap mt-2">{revenueTeachers.filter(t=>!recs.some(r=>r.employeeId===t.employeeId)).map(t=><div key={t.employeeId} className="flex gap-2 items-center"><span>{t.name}</span><button className="btn text-xs" disabled={!t.hasReceipt || t.locked || !!busy} title={t.reason} onClick={()=>openRevenue(t.employeeId)}>매출액 산정</button><span className="text-xs text-slate-500">{t.reason}</span></div>)}</div></div>}
      <div className="card p-4 mb-5 flex flex-wrap items-center gap-3">
        <select className="input w-28" value={year} onChange={(e) => setYear(Number(e.target.value))}>
          {[year - 1, year, year + 1].map((y) => <option key={y} value={y}>{y}년</option>)}
        </select>
        <select className="input w-24" value={month} onChange={(e) => setMonth(Number(e.target.value))}>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{m}월</option>)}
        </select>
        <button className="btn-primary" onClick={run} disabled={!!busy}>
          {busy === "calc" ? "산정 중…" : "급여 일괄 산정"}
        </button>
        {/* 인원 산정 방식이 「매월 15일 현재 인원」인 인센티브 계약이 있는 달에만 보인다(급여 기록이 없는 달에도) */}
        <HeadcountButton year={year} month={month} disabled={!!busy} reloadKey={recs} onChanged={load} />
        <button
          className="btn-outline"
          onClick={() => setAddOpen(true)}
          disabled={!!busy}
          title="퇴직자에게 남은 지급분(보강 수당·미사용 연차수당·인센티브 정산)을 이 달 시트에 올립니다"
        >
          ＋ 직원 추가
        </button>
        <label className={`btn-outline cursor-pointer ${busy ? "opacity-50 pointer-events-none" : ""}`}>
          {busy === "ts" ? "처리 중…" : "📤 시간기록표 업로드"}
          <input type="file" accept=".xlsx,.xls" className="hidden" onChange={uploadTimesheet} />
        </label>
        <label
          className={`btn-outline cursor-pointer ${busy ? "opacity-50 pointer-events-none" : ""}`}
          title="강사별 탭이 있는 관리시트를 그대로 올리면 됩니다. 선택한 연·월의 명단만 반영하고, 명세서 뒤에 산정 내역서가 따라붙습니다."
        >
          {busy === "inc" ? "처리 중…" : "📤 학생 명단 업로드"}
          <input type="file" accept=".xlsx,.xls" className="hidden" onChange={uploadIncentive} />
        </label>
        <div className="flex-1" />
        {/* 산정이 끝난 뒤에 쓰는 것들 — 좁아져도 셋이 함께 줄바꿈되게 묶어 둔다.
            발송 보류 버튼은 **급여 기록이 없는 달에도** 보여야 한다 — 기록이 없으면 예약 발송이 직전에
            자동 산정해 보내므로, 「아직 산정도 못 했다」 는 달이 전체 보류가 가장 필요한 달이다. */}
        <div className="flex flex-wrap gap-2">
          {recs.length > 0 && (
          <>
            <button
              className="btn-outline"
              onClick={exportForTax}
              disabled={!!busy}
              title="세무대행 업체에 넘기는 급여자료 양식 그대로 엑셀로 받습니다"
            >
              {busy === "export" ? "만드는 중…" : "📊 세무사무소 제출자료"}
            </button>
            <button
              className="btn-outline"
              onClick={() => exportForBank(false)}
              disabled={!!busy}
              title="세후 실지급액을 은행 파일이체(대량이체)에 올릴 수 있는 엑셀로 받습니다 — 퇴직유보금은 급여와 다른 줄로 나가고, 경업금지 보상금은 별도 사업장 이체 파일에 실립니다"
            >
              {busy === "bank" ? "만드는 중…" : "🏦 은행 이체 파일"}
            </button>
            {/* 별도 사업장(2관) 계좌에서 나가는 돈이라 파일을 따로 낸다 — 경업금지 보상금(v1.79.0)과 비율제 근로자의
                근로소득 상한 초과분. 어느 쪽이든 있는 달에 보인다 */}
            {recs.some((r) => (r.bizIncomeP ?? 0) > 0 || (r.nonCompeteP ?? 0) > 0) && (
              <button
                className="btn-outline"
                onClick={() => exportForBank(true)}
                disabled={!!busy}
                title="별도 사업장(2관) 계좌에서 보내는 이체 파일입니다 — 경업금지 보상금과 비율제 근로자의 근로소득 상한 초과분(사업소득 3.3% 공제 후)이 실립니다"
              >
                {busy === "bankBiz" ? "만드는 중…" : "🏦 별도 사업장 이체 파일"}
              </button>
            )}
            <button
              className="btn-outline"
              onClick={() => setPayoutOpen(true)}
              disabled={!!busy}
              title="이 달에 연차기간이 끝나거나 퇴사하는 직원의 미사용 연차수당을 확인하고 반영합니다"
            >
              🍃 연차수당 상세
              {payout.some((p) => !p.done) && (
                <span className="ml-1 rounded-full bg-emerald-100 px-1.5 text-[10px] font-bold text-emerald-700">
                  {payout.filter((p) => !p.done).length}
                </span>
              )}
            </button>
            {/* 고른 사람이 있을 때만 선택 발송 버튼을 낸다 — 평소에 두 버튼이 나란히 있으면
                전체 발송을 누를 자리에 선택 발송이 있어 헷갈린다. */}
            {selected.length > 0 && (
              <button
                className="btn-primary"
                onClick={() => sendEmails(true)}
                disabled={!!busy}
                title="체크한 직원에게만 명세서를 보냅니다"
              >
                {busy === "email-sel"
                  ? "발송 중…"
                  : selPlan.targets.length === selected.length
                    ? `선택한 ${selected.length}명에게 발송`
                    : // 메일 주소가 없어 빠지는 사람이 있으면 **두 수를 함께 적는다**
                      `선택 ${selected.length}명 중 ${selPlan.targets.length}명 발송`}
              </button>
            )}
            <button className="btn-outline" onClick={() => sendEmails(false)} disabled={!!busy}>
              {busy === "email" ? "발송 중…" : "명세서 이메일 발송"}
            </button>
          </>
          )}
          {/* 고른 행에 보류 중인 사람이 있을 때만 — 풀 사람을 체크해 한꺼번에 푼다 */}
          {selHold.toRelease.length > 0 && (
            <button
              className="btn-outline"
              onClick={() =>
                releaseHold(
                  "PEOPLE",
                  selHold.toRelease.map((r) => ({ employeeId: r.employeeId, name: r.employee.name }))
                )
              }
              disabled={!!busy}
              title="체크한 직원 중 보류 중인 사람의 발송 보류를 풉니다"
            >
              ▶ 선택 {selHold.toRelease.length}명 보류 해제
            </button>
          )}
          <button
            className="btn-outline"
            onClick={() => setHoldModal({ rows: selHold.toHold })}
            disabled={!!busy}
            title="급여 계산이 끝나지 않은 직원(또는 이 달 전체)의 명세서가 예약 자동발송으로 나가지 않게 붙잡아 둡니다"
          >
            {selHold.toHold.length > 0 ? `⏸ 선택 ${selHold.toHold.length}명 발송 보류` : "⏸ 발송 보류"}
          </button>
        </div>
        {/* 이 달분 명세서가 언제 자동으로 나가는가 — 보류가 걸려 있으면 아래 보류 줄이 대신 적는다.
            기록이 없는 달은 따로 적는다: 그대로 두면 예약 발송이 직전에 산정해서 보낸다. */}
        {outlook && !monthHold && heldPeople.length === 0 && (outlook.state === "UPCOMING" || outlook.state === "DUE") && (
          <div className="w-full text-[11px] text-slate-400 break-keep">
            📧 {outlook.text}
            {recs.length === 0 ? (
              <>
                {" "}— 급여 기록이 없으면 <b>발송 직전에 자동으로 산정해서 보냅니다</b>. 그때까지 계산을 마치지 못할 것
                같으면 <b>⏸ 발송 보류</b>(이 달 전체)를 걸어 두세요.
              </>
            ) : (
              <>
                {" "}· 미발송 {unsentCount}명에게 나갑니다 — 계산이 끝나지 않은 직원은 <b>⏸ 발송 보류</b>로 붙잡아 둘 수
                있습니다.
              </>
            )}
          </div>
        )}
        {/* 예약 발송이 지나갔는데 아직 안 나간 명세서가 있다 — 저절로 나가지 않는다는 것을 적는다 */}
        {outlook && !monthHold && heldPeople.length === 0 && outlook.state === "PASSED" && unsentCount > 0 && (
          <div className="w-full text-[11px] text-amber-700 break-keep">
            📧 {outlook.text} · 미발송 {unsentCount}명
          </div>
        )}
        {holdError && (
          <div role="alert" className="w-full text-[11px] text-amber-700">
            {holdError}
          </div>
        )}
      </div>

      {tsResult && (
        <div className="card p-4 mb-5 border-emerald-200 bg-emerald-50/40 max-h-[38vh] overflow-auto">
          <div className="flex items-center justify-between mb-2">
            <span className="font-bold text-emerald-800 text-sm">
              ✅ 시간기록표 반영 완료 — {tsResult.year}년 {tsResult.month}월
              {tsResult.periodDetected && <span className="font-normal text-emerald-600"> (파일에서 자동 감지)</span>}
              {" "}· {tsResult.matched.length}명
            </span>
            <button className="text-xs text-slate-400" onClick={() => setTsResult(null)}>닫기 ✕</button>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-slate-500">
                <th className="text-left py-1">직원</th>
                <th className="text-right">근무일</th>
                <th className="text-right">체류</th>
                <th className="text-right">순 근로</th>
                <th className="text-right">연차</th>
                <th className="text-right">산정시간</th>
                <th className="text-right">주휴시간</th>
                <th className="text-left pl-3">휴게 30분</th>
                <th className="text-left">주별 주휴 판정</th>
              </tr>
            </thead>
            <tbody>
              {tsResult.matched.map((m: any) => (
                <tr key={m.employeeId} className="border-t border-emerald-100">
                  <td className="py-1 font-semibold">{m.name}</td>
                  <td className="text-right tnum">{m.workedDays}일</td>
                  <td className="text-right tnum text-slate-500">{fmtHM(m.stayHours)}</td>
                  <td className="text-right tnum">{fmtHM(m.netHours)}</td>
                  <td className="text-right tnum text-slate-500">
                    {m.leaveHours ? `${fmtHM(m.leaveHours)} (${m.leaveDays}일)` : "-"}
                  </td>
                  <td className="text-right tnum font-semibold">{fmtHM(m.workHours)}</td>
                  <td className="text-right tnum font-semibold">{m.weeklyHolidayHours ? fmtHM(m.weeklyHolidayHours) : "-"}</td>
                  <td className="pl-3">{m.breakPaid ? "유급(그대로)" : "무급(−30분/일)"}</td>
                  <td className="text-slate-500">
                    {m.noSchedule && m.leaveDays > 0 && (
                      <div className="text-amber-700 mb-0.5">
                        ⚠️ 근로시간표 없음 — 연차 사용일의 유급 시간을 환산하지 못했습니다
                      </div>
                    )}
                    {m.skippedRows > 0 && (
                      <div className="text-rose-700 mb-0.5">
                        ⚠️ 근무시간을 못 읽은 행 {m.skippedRows}건 — 그날 근로시간이 통째로 빠져
                        그 주 15시간 판정이 틀어질 수 있습니다.
                        해당 칸이 <code>4:47:55</code> 같은 시간 값인지 확인하세요.
                      </div>
                    )}
                    <div className="mb-0.5">
                      {m.weekMode === "fixed" ? (
                        <span className="pill bg-sky-50 text-sky-700">
                          계약 근무요일 개근 판정 (주{m.weeks[0]?.requiredDays ?? 5}일 · {fmtHM(m.contractualHours)})
                        </span>
                      ) : (
                        <span className="pill bg-slate-100 text-slate-500">주 실근로 15시간 판정</span>
                      )}
                    </div>
                    <div className="space-y-0.5">
                      {m.weeks.map((w: any) => (
                        <div key={w.weekStart}>
                          <span className="tnum">{w.weekStart.slice(5)}~{w.weekEnd.slice(5)}</span>{" "}
                          <span
                            className={`tnum ${w.eligible ? "font-semibold text-slate-600" : ""}`}
                            title={w.attendedDates?.length ? `출근·연차: ${w.attendedDates.map((d: string) => d.slice(5)).join(", ")}` : undefined}
                          >
                            {fmtHM(w.actualHours)}
                          </span>
                          <span className="text-slate-300">
                            {" "}· {w.mode === "fixed" ? `${w.attendedDays}/${w.requiredDays}일` : `${w.attendedDays}일`}
                          </span>{" "}
                          {w.qualified ? (
                            w.carriedToNextMonth ? (
                              <span className="text-slate-400">
                                주휴 {fmtHM(w.holidayHours)} → 다음 달에 반영
                              </span>
                            ) : (
                              <span className="text-emerald-700 font-semibold">
                                ✓ 주휴 {fmtHM(w.holidayHours)}
                              </span>
                            )
                          ) : (
                            <span className={w.partial ? "text-amber-700" : "text-slate-400"}>
                              {w.partial ? "⏸" : "✕"} {w.reason}
                            </span>
                          )}
                          {w.attendedDates?.length > 0 && (
                            <span className="text-slate-300 tnum">
                              {" "}({w.attendedDates.map((d: string) => d.slice(8)).join("·")}일)
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {tsResult.unmatched?.length > 0 && (
            <p className="text-xs text-amber-700 mt-2">
              ⚠️ <b>직원 카드 없음</b>: {tsResult.unmatched.join(", ")} — 직원 관리에서 시급제로 등록하면 다음 업로드부터 자동 반영됩니다.
            </p>
          )}
          {tsResult.noRecords?.length > 0 && (
            <p className="text-xs text-slate-500 mt-1">
              ℹ️ 해당 월 기록 없음: {tsResult.noRecords.join(", ")}
            </p>
          )}
        </div>
      )}

      {incResult && (
        <div className="card p-4 mb-5 border-indigo-200 bg-indigo-50/40 max-h-[38vh] overflow-auto">
          <div className="flex items-center justify-between mb-2 sticky top-0 bg-indigo-50/95 -mx-4 px-4 py-1">
            <span className="font-bold text-indigo-900 text-sm">
              ✅ 학생 명단 반영 — {incResult.year}년 {incResult.month}월 · 강사 {incResult.okCount}명
              {incResult.failCount > 0 && (
                <span className="text-rose-700"> · 반영 못 함 {incResult.failCount}명</span>
              )}
            </span>
            <button className="text-xs text-slate-400" onClick={() => setIncResult(null)}>닫기 ✕</button>
          </div>
          <p className="text-[11px] text-slate-500 mb-2">
            명단이 반영된 강사는 급여명세서 뒤에 <b>산정 내역서</b>가 자동으로 따라붙습니다.
            명단이 없는 달은 명세서만 나갑니다.
          </p>
          <div className="space-y-1.5">
            {(incResult.results ?? []).map((r: any, i: number) => (
              <div
                key={i}
                className={`rounded border px-2.5 py-1.5 text-xs ${
                  r.ok ? "border-indigo-100 bg-white" : "border-rose-200 bg-rose-50"
                }`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-semibold text-slate-800">
                    {r.name ?? r.teacherName} 선생님
                    <span className="ml-1.5 font-normal text-[10px] text-slate-400">
                      {r.kind === "REVENUE" ? "매출 기준" : "인원 기준"} · 학생 {r.totalCount}명
                    </span>
                  </span>
                  {r.ok ? (
                    <span className="tnum font-bold text-indigo-800">
                      {r.kind === "REVENUE"
                        ? `매출 ${won(r.revenue)}원 × ${((r.contractPercent ?? 0) * 100).toFixed(1)}% = ${won(r.amount)}원`
                        : `초과 ${Number(r.over ?? 0).toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}명 × ${won(r.perStudent)}원 = ${won(r.amount)}원`}
                    </span>
                  ) : (
                    <span className="text-rose-700 font-semibold">{r.error}</span>
                  )}
                </div>
                {r.warnings?.map((w: string, k: number) => (
                  <div key={k} className="text-[11px] text-amber-700 mt-0.5">
                    ⚠️ {w}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {recs.length > 0 && (
        <div className="grid grid-cols-3 gap-4 mb-5">
          {([
            ["지급 인원", `${recs.length}명`, ""],
            ["지급총액", `${won(totalGross)}원`, ""],
            ["실지급액", `${won(totalNet)}원`, "text-brand-600"],
          ] as Array<[string, string, string]>).map(([label, value, cls]) => (
            <div className="card p-4" key={label}>
              <div className="text-xs text-slate-500">
                {label}
                {/* 걸러 보는 중이라도 카드는 그 달 전체 금액이다 — 오해하지 않게 밝혀 둔다 */}
                {dirty && <span className="text-slate-300 ml-1">· 전체 기준</span>}
              </div>
              <div className={`stat-num ${cls}`}>{value}</div>
            </div>
          ))}
        </div>
      )}

      {/* 명세서 발송 보류 — 누가(또는 이 달 전체가) 붙잡혀 있는지 늘 위에 적는다. 행의 표시는 스크롤해야
          보이고, 보류해 둔 것을 잊으면 그 사람은 명세서를 영영 못 받는다. 급여 기록이 없는 달에도 뜬다. */}
      {(monthHold || heldPeople.length > 0) && (
        <div className="card p-3 mb-5 border-amber-200 bg-amber-50/60 text-sm text-amber-900">
          {holdInfo?.monthHold && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="break-keep">
                <b>
                  ⏸ {year}년 {month}월분 명세서 발송 전체 보류 중
                </b>
                {holdInfo.monthHold.reason && <> — {holdInfo.monthHold.reason}</>}
              </span>
              <span className="text-xs text-amber-700 whitespace-nowrap">
                {[holdInfo.monthHold.by, holdInfo.monthHold.at].filter(Boolean).join(" · ")}
              </span>
              <button className="btn-outline py-1 text-xs" onClick={() => releaseHold("MONTH")} disabled={!!busy}>
                전체 보류 해제
              </button>
              <div className="w-full text-xs text-amber-800/90 break-keep">
                예약 자동발송을 건너뛰고 <b>명세서 이메일 발송</b>(전체)도 막혀 있습니다. 계산이 끝난 직원만 먼저
                보내려면 표에서 체크해 <b>선택한 N명에게 발송</b>을 누르세요.
              </div>
            </div>
          )}
          {heldPeople.length > 0 && (
            <div className={monthHold ? "mt-2 pt-2 border-t border-amber-200" : undefined}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="break-keep">
                  <b>⏸ 발송 보류 {heldPeople.length}명</b> — 해제하기 전에는 예약 자동발송·전체 발송·선택 발송
                  어디로도 나가지 않습니다
                </span>
                <button
                  className="btn-outline py-1 text-xs"
                  onClick={() => releaseHold("ALL_PEOPLE", heldPeople)}
                  disabled={!!busy}
                >
                  모두 해제
                </button>
              </div>
              {/* 이름마다 ✕ 로 한 명씩 푼다 — 시트에 행이 없는 사람(기록이 지워진 경우)은 여기서만 풀 수 있다 */}
              <div className="flex flex-wrap gap-1.5 mt-1.5 max-h-20 overflow-auto">
                {heldPeople.map((h) => (
                  <span
                    key={h.employeeId}
                    className="pill bg-white border border-amber-200 text-amber-900 text-[11px] whitespace-nowrap"
                    title={holdTitle(h)}
                  >
                    {h.name}
                    {!h.onSheet && <span className="text-amber-600"> (시트에 없음)</span>}
                    <button
                      className="ml-1 text-amber-500 hover:text-rose-600"
                      onClick={() => releaseHold("PEOPLE", [h])}
                      disabled={!!busy}
                      title={`${h.name} 보류 해제`}
                      aria-label={`${h.name} 보류 해제`}
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
          {/* 이 달분 예약 자동발송이 남았는지 — 지났으면 풀어도 저절로 나가지 않는다 */}
          <div className="text-xs text-amber-800/80 mt-1.5 break-keep">{holdOutlookNote(outlook)}</div>
        </div>
      )}

      {/* 지급 전에 한 번 걸리게 하는 줄 — 행마다 붙은 표시는 스크롤해야 보이지만
          이 줄은 늘 위에 있다. 몇 명이 얼마짜리인지까지 적어야 실제로 확인하게 된다. */}
      {resigned.count > 0 && (
        <div className="card p-3 mb-5 border-rose-200 bg-rose-50/60 text-sm text-rose-900">
          <b>⚠️ 오늘 기준 이미 퇴직한 직원 {resigned.count}명</b>이 이 달 시트에 있습니다 · 지급액{" "}
          <b>{won(resigned.gross)}원</b>
          <div className="text-xs text-rose-700 mt-1">
            {resigned.names.join(", ")}
          </div>
          <div className="text-xs text-rose-700/80 mt-1">
            그 달에 재직한 마지막 급여이거나 직접 올린 정산분이면 정상입니다. 아니라면
            이체 전에 <b>직원 정보의 퇴사일</b>을 확인하고 <b>급여 일괄 산정</b>을 다시 누르세요.
          </div>
        </div>
      )}

      {/* 휴직·휴업 미반영 — 산정한 뒤에 등록·수정·삭제한 행. 행의 표시는 스크롤해야 보이므로 위에 한 줄로 둔다.
          다시 산정하면 사라진다(발송된 행은 잠금 해제를 먼저 거쳐야 한다). */}
      {unpaidStale.length > 0 && (
        <div className="card p-3 mb-5 border-rose-200 bg-rose-50/60 text-sm text-rose-900">
          <b>⚠️ 휴직·휴업이 급여에 반영되지 않은 직원 {unpaidStale.length}명</b> — 산정한 뒤에 등록이 바뀌었습니다
          <div className="text-xs text-rose-700 mt-1 space-y-0.5">
            {unpaidStale.map((r) => (
              <div key={r.id}>
                · <b>{r.employee.name}</b> — 산정에 쓴 값: {r.unpaid?.applied ?? "휴직·휴업 없음"} → 지금 등록:{" "}
                {r.unpaid?.now ?? "휴직·휴업 없음"}
                {r.status === "SENT" && <span className="ml-1">(명세서 발송 완료)</span>}
              </div>
            ))}
          </div>
          <div className="text-xs text-rose-700/80 mt-1">
            <b>급여 일괄 산정</b>을 다시 눌러야 지급액이 바뀝니다 — 그대로 이체하면 지금 등록과 다른 금액이 나갑니다
            (새로 등록했으면 쉰 날의 급여까지, 지우거나 줄였으면 그만큼 덜. 유급휴직·휴업은 비율·금액을 고친 것도
            여기에 뜹니다).
            {unpaidStale.some((r) => r.status === "SENT") && (
              <> 발송 완료된 행은 <b>발송 잠금 해제</b>를 먼저 거쳐야 다시 산정됩니다.</>
            )}
          </div>
        </div>
      )}

      {/* 퇴사 정산이 아직 안 실린 사람 — 미사용분 지급(놓치면 체불)과 초과사용 공제(근거 확인 필요)를
          버튼 배지만으로 두면 지나친다. 퇴사 정산 줄만 골라 늘 위에 띄운다(기간 만료는 버튼 배지로 충분하다). */}
      {resignPayoutNotice && (
        <div
          className={`card p-3 mb-5 text-sm flex flex-wrap items-center gap-x-3 gap-y-1 ${
            resignNoConsent ? "border-rose-200 bg-rose-50/60 text-rose-900" : "border-amber-200 bg-amber-50/60 text-amber-900"
          }`}
        >
          <span>
            <b>🍃 퇴사 연차 정산 미반영</b> — {resignPayoutNotice.replace(/^이 달 /, "")}
          </span>
          <button className="btn-outline py-1 text-xs" onClick={() => setPayoutOpen(true)}>
            연차수당 상세에서 확인
          </button>
          {resignNoConsent > 0 && (
            <div className="w-full text-xs text-rose-700">
              초과사용 공제 대상 중 <b>동의 기록이 없는 {resignNoConsent}명</b>은 임금공제 동의서 서명본을 확인한 뒤 반영하세요.
            </div>
          )}
        </div>
      )}

      </div>

      {/* 표 — 남은 높이를 채우고 여기 안에서만 스크롤한다(필터 줄과 머리글은 붙어 있다) */}
      <div className="card flex flex-col flex-1 min-h-0">
        {recs.length > 0 && (
          <FilterBar
            shown={sorted.length}
            total={recs.length}
            dirty={dirty}
            onReset={resetView}
            sort={sort}
            sortLabels={SORT_LABELS}
          >
            <input
              className="input py-1 text-xs w-40"
              placeholder="이름·부서·직책 검색"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <FilterSelect
              label="급여형태"
              value={filter.scheme}
              onChange={setF("scheme")}
              // 완전비율제는 위탁·근로를 함께 거른다(세무/보험 필터로 다시 가를 수 있다)
              options={Object.entries(PAY_SCHEME_LABEL).map(([v, l]) => ({ value: v, label: v === "RATIO" ? "완전비율제" : l }))}
            />
            <FilterSelect
              label="세무/보험"
              value={filter.income}
              onChange={setF("income")}
              options={Object.entries(INCOME_TYPE_LABEL).map(([v, l]) => ({ value: v, label: l }))}
            />
            <FilterSelect
              label="상태"
              value={filter.status}
              onChange={setF("status")}
              options={Object.entries(PAYROLL_STATUS_LABEL).map(([v, l]) => ({ value: v, label: l }))}
            />
          </FilterBar>
        )}
        <div className="flex-1 min-h-0 overflow-auto">
        {loading ? (
          <div className="text-center text-slate-400 py-12">불러오는 중…</div>
        ) : recs.length === 0 ? (
          <div className="text-center text-slate-400 py-12">
            {year}년 {month}월 급여 기록이 없습니다. <b>급여 일괄 산정</b>을 눌러 계산하세요.
          </div>
        ) : sorted.length === 0 ? (
          <div className="text-center text-slate-400 py-12">조건에 맞는 직원이 없습니다.</div>
        ) : (
          <table className="w-full min-w-[1180px] text-sm [&_td]:px-2 [&_th]:px-2">
            {/* 머리글 고정 — th 마다 걸어야 한다(thead 만으로는 안 붙는 브라우저가 있다).
                아래 경계선은 border 가 아니라 inset shadow 로 그린다 — sticky 인 셀의 border 는
                스크롤할 때 같이 밀려 사라진다. */}
            <thead className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-slate-50 [&_th]:shadow-[inset_0_-1px_0_#e2e8f0]">
              <tr>
                {/* 선택 발송용 체크칸. 전체 선택은 **지금 보이는 발송 가능한 행**만 고른다. */}
                <th className="th w-px">
                  <input
                    type="checkbox"
                    className="align-middle"
                    checked={allSendableChecked}
                    disabled={sendableIds.length === 0}
                    onChange={(e) => setSelected(e.target.checked ? sendableIds : [])}
                    title={
                      sendableIds.length === 0
                        ? "발송할 수 있는 행이 없습니다 (모두 발송완료)"
                        : `보이는 ${sendableIds.length}명 전체 선택`
                    }
                  />
                </th>
                <SortTh label="직원" sortKey="name" sort={sort} onSort={toggle} />
                <SortTh label="형태" sortKey="scheme" sort={sort} onSort={toggle} />
                <th className="th">
                  {/* 입력칸 라벨은 여기 한 번만 — 행마다 반복하면 폭이 두 배가 되고 값도 라벨에 밀린다.
                      아래 각 행의 그리드와 **같은 열 정의**를 써야 위아래가 맞는다. */}
                  <div className="grid grid-cols-[4.25rem_4.5rem_repeat(4,2.6rem)_4.5rem_2.75rem_auto] items-center gap-x-1.5 font-normal normal-case tracking-normal text-[10px] text-slate-400">
                    <span className="truncate" title="인센티브=학생수 · 완전비율제=반 매출">학생/매출</span>
                    <span
                      className="truncate"
                      title="인센티브 금액을 직접 넣습니다. 학생수 자동산정을 쓰는 달이면 그 위에 더해집니다."
                    >
                      인센티브
                    </span>
                    <span title="평일 소정근로 외·토요일 중 1일 8h·주 40h 이내 (가산 없음)">추가h</span>
                    <span title="1일 8시간·주 40시간 초과분 (×1.5)">연장h</span>
                    <span title="일요일·공휴일 근무 (×1.5)">휴일h</span>
                    <span title="22시~06시 근무 (+0.5)">야간h</span>
                    <span>상여</span>
                    <span title="미사용연차(일)">미사용</span>
                    <span />
                  </div>
                </th>
                <SortTh label="지급액" sortKey="gross" sort={sort} onSort={toggle} align="right" />
                <SortTh label="공제액" sortKey="totalDeduct" sort={sort} onSort={toggle} align="right" />
                <SortTh label="실수령" sortKey="net" sort={sort} onSort={toggle} align="right" />
                <SortTh label="상태" sortKey="status" sort={sort} onSort={toggle} />
                <th className="th">명세서</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => {
                // 근로기준법 항목(가산·연차)을 다루는 행인가 — 위탁계약이면 아니다
                const statutory = !isContractorContract({
                  payScheme: r.payScheme,
                  isContractor: r.employee?.isContractor,
                  // 기록에 새긴 값 — 산정 때 비율제 근로계약이었으면 근로자 행이다
                  ratioEmployee: r.ratioEmployee,
                });
                // 근로소득 상한을 넘은 비율급 — 별도 사업장이 사업소득으로 주는 몫(금액 칸에 따로 적는다)
                const split = recordSplit(r);
                // **조회 시점** 기준 퇴직 여부 — 이 달 시트에 있는 것은 맞아도(마지막 급여)
                // 지금은 이미 나간 사람일 수 있다. 이름만 봐서는 구분이 안 돼 엉뚱한 사람에게
                // 급여가 나갈 수 있으므로 행째로 다르게 그린다.
                const resign = resignStatusOf(r.employee.resignDate, today);
                // 시급제 어림 산출 — 지급액을 붉게 그리는 근거(엔진과 같은 판정)
                const estimated = isEstimatedHourly(r);
                return (
                <React.Fragment key={r.id}>
                <tr
                  className={
                    resign === "RESIGNED"
                      ? "bg-rose-50/50 hover:bg-rose-50"
                      : resign === "LEAVING"
                        ? "bg-amber-50/40 hover:bg-amber-50"
                        : "hover:bg-slate-50"
                  }
                >
                  {/* 발송된 기록은 잠겨 있어 고를 수 없다 — 고르게 두면 확인창에서야
                      '제외됨' 으로 빠져 왜 안 갔는지 눌러 본 뒤에 알게 된다. */}
                  <td className="td w-px">
                    <input
                      type="checkbox"
                      className="align-middle"
                      checked={selected.includes(r.id)}
                      disabled={r.status === "SENT"}
                      onChange={() => toggleRow(r.id)}
                      title={
                        r.status === "SENT"
                          ? "이미 발송돼 잠긴 기록입니다 — «🔓 발송 잠금 해제» 를 먼저 거치세요"
                          : r.sendHold
                            ? `${r.employee.name} — 발송 보류 중입니다. 골라도 나가지 않습니다(보류를 해제해야 나갑니다)`
                          : payslipEmailOf(r.employee)
                            ? `${r.employee.name} <${payslipEmailOf(r.employee)}>`
                            : `${r.employee.name} — 메일 주소가 없어 발송되지 않습니다`
                      }
                    />
                  </td>
                  <td className="td">
                    <div className="font-semibold whitespace-nowrap flex items-center gap-1.5">
                      <span className={resign === "RESIGNED" ? "text-rose-900" : undefined}>
                        {r.employee.name}
                      </span>
                      {resign !== "NONE" && r.employee.resignDate && (
                        <span
                          className={`pill text-[10px] whitespace-nowrap ${
                            resign === "RESIGNED"
                              ? "bg-rose-100 text-rose-800"
                              : "bg-amber-100 text-amber-800"
                          }`}
                          title={
                            resign === "RESIGNED"
                              ? "오늘 기준 이미 퇴직한 직원입니다. 이 달 마지막 급여가 맞는지 확인하고 이체하세요."
                              : "퇴사일이 잡혀 있습니다. 이 달이 마지막 급여가 될 수 있습니다."
                          }
                        >
                          {resignBadgeLabel(r.employee.resignDate, resign)}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-400 whitespace-nowrap">
                      {r.employee.department} {r.employee.position}
                    </div>
                    {r.studentCardReview && (
                      <div className="text-[10px] text-emerald-700 mt-1" title={`${r.studentCardReview.confirmedBy} 확인 · ${new Date(r.studentCardReview.confirmedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} · ${r.studentCardReview.studentCount}명 / 환산 ${r.studentCardReview.units}명`}>
                        학생카드 확인 자료 수신 · {r.studentCardReview.calculatedAt ? "산정 반영" : "산정 대기"}
                      </div>
                    )}
                    {revenueTeachers.filter(t=>t.employeeId===r.employeeId).map(t=><div key={t.employeeId} className="mt-2"><button className="btn text-xs" disabled={!t.hasReceipt || t.locked || !!busy} title={t.reason} onClick={()=>openRevenue(t.employeeId)}>매출액 산정</button><div className={`text-[10px] mt-1 ${t.finalized?'text-emerald-700':'text-amber-700'}`}>{t.reason}{t.finalized && !t.calculated?' · 급여 반영 대기':''}</div></div>)}
                    {r.prorationRatio < 1 && (r.payScheme === "MONTHLY" || r.payScheme === "INCENTIVE") && (
                      <div className="text-[10px] text-amber-600 mt-0.5">일할 {(r.prorationRatio * 100).toFixed(0)}%</div>
                    )}
                    {/* 수습기간 급여로 산정한 달 — 지급액이 계약의 원래 급여보다 적은 까닭이 행에 드러나야 한다
                        (모르면 잘못 산정된 줄 알고 손으로 고친다). 산정 때 기록에 남긴 근거를 그대로 적는다 */}
                    {r.probation && (
                      <div
                        className="text-[10px] text-sky-700 mt-0.5 whitespace-nowrap"
                        title={`근로계약서의 수습기간 급여를 적용했습니다 — 수습기간(${r.probation.from} ~ ${r.probation.to}) 급여 ${r.probation.wage.toLocaleString()}원, 원래 급여 ${r.probation.regular.toLocaleString()}원. 수습이 끝난 다음 날부터 원래 급여로 산정됩니다(달 중간에 끝나면 날짜로 일할).`}
                      >
                        {probationPayNote(r.probation)}
                      </div>
                    )}
                    {/* 휴직·휴업 — 이 기록을 산정할 때 쓴 기간·일수(유급이면 따로 지급한 금액까지). 왜 일할이
                        걸렸는지가 행에 드러나야 한다(재직 중인 사람의 '일할 50%' 는 그것만으로는 입·퇴사로 읽힌다) */}
                    {r.unpaid?.applied && (
                      <div
                        className="text-[10px] text-amber-700 mt-0.5 whitespace-nowrap"
                        title="등록된 휴직·휴업만큼 정상 급여를 역일수로 일할했습니다(월중 입·퇴사와 같은 방식). 유급휴직 급여·휴업수당은 지급액에 따로 들어 있습니다. 기간·비율·금액은 직원 상세의 휴직·휴업에서 고칩니다."
                      >
                        {r.unpaid.applied}
                      </div>
                    )}
                    {/* 비율로 주기로 했는데 원급여가 없어 0원이 된 행 — 조용히 0원이 나가지 않게 한다 */}
                    {r.unpaid?.zeroBasis && (
                      <div className="mt-0.5">
                        <span
                          className="pill bg-rose-100 text-rose-800 text-[10px] whitespace-nowrap"
                          title="유급휴직·휴업을 원급여 대비 비율로 지급하도록 등록돼 있지만 원급여를 계산할 수 없어 0원으로 산정됐습니다(완전비율제이거나, 시급제 근로시간표가 비어 있거나, 소정근로일 기준인데 근로시간표가 비어 있습니다). 직원 정보에 근로시간표를 채우거나 직원 상세의 휴직·휴업에서 금액을 직접 넣고 다시 산정하세요."
                        >
                          원급여 없음 · 금액 지정 필요
                        </span>
                      </div>
                    )}
                    {r.unpaid?.stale && (
                      <div className="mt-0.5">
                        <span
                          className="pill bg-rose-100 text-rose-800 text-[10px] whitespace-nowrap"
                          title={`산정한 뒤에 휴직·휴업 등록이 바뀌었습니다. 지금 등록: ${r.unpaid.now ?? "휴직·휴업 없음"} — 급여 일괄 산정을 다시 눌러야 반영됩니다.`}
                        >
                          {r.unpaid.word ?? "무급휴직"} 미반영 · 다시 산정
                        </span>
                      </div>
                    )}
                    {/* 재직 기간이 없는데 올라와 있는 행 — 왜 여기 있는지가 행에 드러나야 한다 */}
                    {r.manualAdd && (
                      <div className="flex items-center gap-1 mt-0.5">
                        <span
                          className="pill bg-violet-50 text-violet-700 text-[10px]"
                          title={`${r.employee.resignDate ? r.employee.resignDate.slice(0, 10) + " 퇴직 — " : ""}재직 기간이 없지만 직접 올린 행입니다. 기본급은 0원이고 직접 넣은 항목만 지급됩니다.`}
                        >
                          직접 추가
                        </span>
                        {r.status !== "SENT" && (
                          <button
                            className="text-[10px] text-slate-400 hover:text-rose-600"
                            onClick={() => dropRow(r)}
                            disabled={!!busy}
                            title="이 행을 시트에서 내립니다"
                          >
                            내리기 ✕
                          </button>
                        )}
                      </div>
                    )}
                    {/* 인센티브 칸이 없던 시절 상여 칸에 인센티브를 넣던 흔적 —
                        그대로 두면 퇴직유보금(인센티브×1/12)이 잡히지 않는다 */}
                    {r.payScheme === "INCENTIVE" && r.bonusP > 0 && r.incentiveP === 0 && (
                      <div
                        className="text-[10px] text-amber-700 mt-0.5"
                        title="퇴직유보금은 인센티브 금액에만 붙습니다. 상여 칸에 넣은 인센티브는 유보 대상에서 빠집니다."
                      >
                        ⚠️ 상여만 있고 인센티브 0 — 인센티브 칸으로 옮기세요
                      </div>
                    )}
                  </td>
                  <td className="td w-px">
                    <div className="flex flex-col items-start gap-1">
                      <Pill kind={r.payScheme}>{paySchemeLabelOf(r)}</Pill>
                      <Pill kind={r.incomeType}>{r.incomeType === "FREELANCE" ? "사업소득" : "근로소득"}</Pill>
                      {!statutory && (
                        <span
                          className="pill bg-amber-50 text-amber-700"
                          title="위탁계약(프리랜서) — 주휴수당·연차·퇴직금·4대보험·법정가산을 적용하지 않습니다."
                        >
                          위탁
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="td">
                    {/* 급여형태마다 필요한 입력이 달라도 **같은 열에 서도록** 고정폭 그리드로 둔다.
                        예전엔 flex-wrap 이라 인센티브 행만 두 줄로 접히고 위탁 행은 텅 비어
                        행 높이와 라벨 위치가 제각각이었다. 안 쓰는 칸은 빈 칸으로 자리만 지킨다. */}
                    <div className="grid grid-cols-[4.25rem_4.5rem_repeat(4,2.6rem)_4.5rem_2.75rem_auto] items-center gap-x-1.5">
                      {/* ① 학생수(인센티브) / 매출(비율제) */}
                      <div>
                        {/* 15일자 인원으로 산정하는 계약 — 학생 칸은 늘 열어 둔다(직접 넣으면 그 값이 이긴다).
                            받은 인원으로 산정했는지 · 직접 넣은 값으로 했는지 · 아직 못 받았는지를 밑에 적는다 */}
                        {r.payScheme === "INCENTIVE" && r.headcount && (
                          <div>
                            <InlineInput
                              label=""
                              title={
                                r.headcount.received
                                  ? "학생수 — 비워 두면 학생카드 15일자 인원으로 산정합니다. 직접 넣으면 그 값이 이깁니다."
                                  : "학생수 (15일자 인원 미수신 — 직접 입력)"
                              }
                              value={inputs[r.employeeId]?.studentCount ?? ""}
                              onChange={(v) => setInput(r.employeeId, "studentCount", v)}
                            />
                            {r.headcount.received && r.headcount.override == null && (
                              <div
                                className={`text-[10px] whitespace-nowrap ${r.headcount.found === false ? "text-red-600" : "text-emerald-700"}`}
                                title={
                                  `${r.headcount.asOf ?? ""} 현재 ${r.headcount.scope === "ACADEMY" ? "학원 전체 재원생" : "담당 재원생"} — 학생카드에서 받은 인원으로 산정했습니다` +
                                  (r.headcount.found === false ? " · 학생카드에 이 이름의 담임이 없습니다(성명 확인)" : "")
                                }
                              >
                                15일 {Number(r.headcount.count ?? 0).toLocaleString("ko-KR")}명
                              </div>
                            )}
                            {r.headcount.received && r.headcount.override != null && (
                              <div
                                className="text-[10px] leading-tight text-amber-700 whitespace-nowrap"
                                title={`직접 넣은 학생 수(${r.headcount.override}명)로 산정했습니다. 학생카드 15일자 인원은 ${Number(r.headcount.count ?? 0).toLocaleString("ko-KR")}명입니다 — 그 인원으로 산정하려면 이 칸을 비우고 저장하세요.`}
                              >
                                {/* 칸 폭(4.25rem)에 한 줄로 안 들어가 옆 입력칸에 가렸다 — 두 줄로 나눈다 */}
                                <span className="block">직접 입력</span>
                                <span className="block text-slate-500">15일 {Number(r.headcount.count ?? 0).toLocaleString("ko-KR")}명</span>
                              </div>
                            )}
                            {!r.headcount.received && (
                              <div className="text-[10px] leading-tight text-amber-700 whitespace-nowrap" title="학생카드 15일자 인원을 아직 받지 못해 직접 넣은 학생 수로 산정했습니다. 위의 «학생카드 15일자 인원» 에서 받아 올 수 있습니다.">
                                <span className="block">15일 인원</span>
                                <span className="block">미수신</span>
                              </div>
                            )}
                          </div>
                        )}
                        {r.payScheme === "INCENTIVE" && !r.headcount &&
                          (r.studentUnits != null ? (
                            <span
                              className="text-[11px] bg-indigo-50 text-indigo-700 rounded px-2 py-1 whitespace-nowrap"
                              title="인센티브 명단(회차 비례) 기준 가중 인원 — 명단 업로드로 자동 산정됩니다"
                            >
                              명단 {Number(r.studentUnits).toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}명
                            </span>
                          ) : (
                            <InlineInput label="" title="학생수" value={inputs[r.employeeId]?.studentCount ?? ""} onChange={(v) => setInput(r.employeeId, "studentCount", v)} />
                          ))}
                        {r.payScheme === "RATIO" && (
                          <InlineInput label="" title="매출" value={inputs[r.employeeId]?.classRevenue ?? ""} onChange={(v) => setInput(r.employeeId, "classRevenue", v)} />
                        )}
                      </div>

                      {/* ② 인센티브 금액 직접 입력 (월급+인센티브 계약자만) */}
                      <div>
                        {r.payScheme === "INCENTIVE" && (
                          <InlineInput
                            label=""
                            title="인센티브 금액 (학생수 자동산정분이 있으면 그 위에 더해집니다)"
                            value={inputs[r.employeeId]?.incentiveManual ?? ""}
                            onChange={(v) => setInput(r.employeeId, "incentiveManual", v)}
                          />
                        )}
                      </div>

                      {/* ③~⑥ 법정가산 시간 — 위탁계약은 대상이 아니라 칸 자체를 비운다 */}
                      {statutory ? (
                        <>
                          <InlineInput label="" title="추가h (법내연장)" value={inputs[r.employeeId]?.extraHours ?? ""} onChange={(v) => setInput(r.employeeId, "extraHours", v)} />
                          <InlineInput label="" title="연장h (법정 초과 ×1.5)" value={inputs[r.employeeId]?.overtimeHours ?? ""} onChange={(v) => setInput(r.employeeId, "overtimeHours", v)} />
                          <InlineInput label="" title={r.payScheme === "HOURLY" ? "휴일h — 시급제: 출퇴근 기록에서 자동(일요일·공휴일 순 근로). 시간은 기본급에 이미 포함되어 가산 ×0.5 만 더한다. 직접 넣으면 그 값이 우선" : "휴일h (×1.5)"} value={inputs[r.employeeId]?.holidayHours ?? ""} onChange={(v) => setInput(r.employeeId, "holidayHours", v)} />
                          <InlineInput label="" title="야간h (+0.5)" value={inputs[r.employeeId]?.nightHours ?? ""} onChange={(v) => setInput(r.employeeId, "nightHours", v)} />
                        </>
                      ) : (
                        <div
                          className="col-span-4 text-[10px] text-slate-300 whitespace-nowrap"
                          title="위탁계약(프리랜서)은 연장·야간·휴일 가산과 연차 대상이 아닙니다"
                        >
                          가산·연차 항목 없음
                        </div>
                      )}

                      {/* ⑥ 상여 (모든 형태 공통) */}
                      <InlineInput label="" title="상여" value={inputs[r.employeeId]?.bonus ?? ""} onChange={(v) => setInput(r.employeeId, "bonus", v)} />

                      {/* ⑦ 미사용연차 */}
                      <div>
                        {statutory && (
                          <InlineInput label="" title="미사용연차(일)" value={inputs[r.employeeId]?.unusedLeaveDays ?? ""} onChange={(v) => setInput(r.employeeId, "unusedLeaveDays", v)} />
                        )}
                      </div>

                      <button
                        className="btn-primary justify-self-start py-1 px-2.5 text-xs whitespace-nowrap disabled:opacity-40"
                        disabled={!!busy || r.status === "SENT"}
                        title={r.status === "SENT" ? "명세서가 발송된 기록은 잠겨 있어 재계산되지 않습니다" : "이 직원만 저장하고 재산정"}
                        onClick={() => saveRow(r.employeeId)}
                      >
                        {busy === `row-${r.employeeId}` ? "저장 중…" : "저장"}
                      </button>
                    </div>
                  </td>
                  {/* 시급제인데 실근로시간이 없어 계약 근로시간표로 어림잡은 달은 붉게.
                      만근 가정이라 **실제보다 많이 나오는 쪽으로 틀리므로** 그대로 이체하면
                      과지급이 된다. 판정은 엔진과 같은 함수(isEstimatedHourly)를 쓴다. */}
                  <td className="td text-right whitespace-nowrap">
                    {estimated ? (
                      <>
                        <div
                          className="tnum font-semibold text-rose-600"
                          title="시간기록표를 올리지도, 근로시간을 직접 넣지도 않아 계약 근로시간표로 만근을 가정해 어림잡은 금액입니다. 결근·지각이 반영되지 않아 실제보다 많을 수 있습니다."
                        >
                          {won(r.gross)}
                        </div>
                        <div className="text-[10px] text-rose-500 leading-tight">
                          추정 · 기록표 미반영
                        </div>
                      </>
                    ) : (
                      <span className="tnum">{won(r.gross)}</span>
                    )}
                    {split.biz && (
                      <div
                        className="text-[10px] text-violet-700 leading-tight"
                        title="근로소득 상한을 넘은 비율급 — 이 회사의 임금이 아니라 별도 사업장이 사업소득(3.3%)으로 지급합니다. 명세서·세무 자료·이체 파일이 따로 나갑니다."
                      >
                        근로 {won(split.wage.gross)} · 별도 사업장 {won(split.biz.gross)}
                      </div>
                    )}
                  </td>
                  <td className="td text-right whitespace-nowrap">
                    <button
                      className="tnum text-slate-600 underline decoration-dotted underline-offset-2 hover:text-brand-600"
                      onClick={() => setOpenDedId(openDedId === r.id ? null : r.id)}
                      title="공제 편집 (클릭)"
                    >
                      {won(r.totalDeduct)}
                    </button>
                    <div
                      className={`text-[10px] ${r.deductMode === "AUTO" ? "text-emerald-600" : "text-amber-600"}`}
                    >
                      {r.deductMode === "AUTO" ? "자동" : "수동"} ▾
                    </div>
                  </td>
                  <td className="td text-right whitespace-nowrap">
                    <span className="tnum font-bold">{won(r.net)}</span>
                    {split.biz && (
                      <div className="text-[10px] text-violet-700 leading-tight tnum" title="실수령 = 근로분 + 별도 사업장 사업소득(3.3% 공제 후)">
                        {won(split.wage.net)} + {won(split.biz.net)}
                      </div>
                    )}
                  </td>
                  <td className="td w-px whitespace-nowrap">
                    <Pill kind={r.status}>{PAYROLL_STATUS_LABEL[r.status] ?? r.status}</Pill>
                    {r.reissueCount > 0 && (
                      <div
                        className="text-[10px] text-rose-600 font-semibold"
                        title="발송 잠금을 풀고 고쳐 다시 발급한 건입니다. 명세서에 '정정 발급' 이 찍힙니다."
                      >
                        정정 {r.reissueCount}차
                      </div>
                    )}
                    {/* 명세서 발송 보류 — 걸려 있으면 표시(「보류 중」)와 해제, 아니면 거는 길(「보류하기」). 두 글자를
                        같게 두지 않는다 — 걸린 줄 알거나 안 걸린 줄 안다. 발송된 행은 붙잡을 것이 없다. */}
                    {r.status !== "SENT" &&
                      (r.sendHold ? (
                        <div className="mt-0.5 flex items-center gap-1">
                          <span className="pill bg-amber-100 text-amber-800 text-[10px]" title={holdTitle(r.sendHold)}>
                            ⏸ 발송 보류 중
                          </span>
                          <button
                            className="text-[10px] text-slate-400 hover:text-emerald-700 underline decoration-dotted underline-offset-2"
                            onClick={() => releaseHold("PEOPLE", [{ employeeId: r.employeeId, name: r.employee.name }])}
                            disabled={!!busy}
                            title="보류를 풀어 다시 발송 대상에 넣습니다"
                          >
                            해제
                          </button>
                        </div>
                      ) : (
                        <button
                          className="mt-0.5 block text-[10px] text-slate-400 hover:text-amber-700 underline decoration-dotted underline-offset-2"
                          onClick={() => setHoldModal({ rows: [r] })}
                          disabled={!!busy}
                          title="급여 계산이 끝나지 않았으면 이 직원의 명세서가 예약 자동발송·전체 발송으로 나가지 않게 붙잡아 둡니다"
                        >
                          ⏸ 보류하기
                        </button>
                      ))}
                    {/* 발송된 기록은 잠긴다. 되돌리기 어려운 작업이라 평소에는 버튼을 숨기고,
                        상태 필터를 '발송완료' 로 좁혀 **정정하러 들어왔을 때만** 보여준다. */}
                    {r.status === "SENT" && filter.status.includes("SENT") && (
                      <button
                        className="mt-0.5 block text-[10px] text-slate-400 hover:text-rose-600 underline decoration-dotted underline-offset-2"
                        onClick={() => setUnlockRec(r)}
                        title="사유를 남기고 잠금을 풀면 수정·재발송할 수 있습니다"
                      >
                        🔓 발송 잠금 해제
                      </button>
                    )}
                  </td>
                  <td className="td w-px">
                    <button
                      className="text-xs text-brand-600 font-semibold whitespace-nowrap"
                      onClick={() => openPayslip(r.id)}
                    >
                      PDF
                    </button>
                  </td>
                </tr>
                {openDedId === r.id && (
                  <tr>
                    <td colSpan={9} className="bg-slate-50 border-t border-slate-100 px-4 py-3">
                      <DeductionEditor rec={r} onSaved={async () => { setOpenDedId(null); await load(); }} onClose={() => setOpenDedId(null)} />
                    </td>
                  </tr>
                )}
                </React.Fragment>
                );
              })}
            </tbody>
            {/* 소계 — 지금 보이는 행의 합. 스크롤해도 바닥에 붙어 금액 열 밑에 그대로 정렬된다.
                열은 9개(선택·직원·형태·변동입력·지급액·공제액·실수령·상태·명세서)라 4 + 3 + 2 로 나눈다. */}
            <tfoot className="sticky-foot">
              <tr>
                <td className="td" colSpan={4}>
                  {dirty ? (
                    <>
                      <span className="text-brand-700">거른 {sorted.length}명 소계</span>
                      <span className="font-normal text-slate-400"> · 전체 {recs.length}명</span>
                    </>
                  ) : (
                    `합계 ${recs.length}명`
                  )}
                </td>
                <td className="td text-right tnum">{won(sub.gross)}</td>
                <td className="td text-right tnum">{won(sub.deduct)}</td>
                <td className="td text-right tnum text-brand-700">{won(sub.net)}</td>
                <td className="td" colSpan={2} />
              </tr>
            </tfoot>
          </table>
        )}
        </div>
      </div>
      {/* 계산 규칙 설명 — 표 높이를 뺏지 않게 접어 둔다. 표가 화면에 고정된 뒤로는
          400px 짜리 설명이 늘 펼쳐져 있으면 정작 볼 행이 두 줄밖에 남지 않는다. */}
      {recs.length > 0 && (
        <details className="shrink-0 mt-3">
          <summary className="cursor-pointer text-xs font-semibold text-slate-500 hover:text-slate-700 select-none">
            표 보는 법 · 계산 규칙
          </summary>
        <div className="text-xs text-slate-400 mt-2 space-y-1 max-h-[40vh] overflow-auto">
          <p>
            ※ 변동입력은 각 행의 <b>저장</b> 버튼(해당 직원만 즉시 반영) 또는 상단 <b>급여 일괄 산정</b>(전체 반영)으로 저장·재계산됩니다.
            명세서 <b>이메일 발송이 완료된 기록은 자동으로 잠겨</b>(발송완료) 재계산·공제 수정이 되지 않으며, 재발송 시에도 제외됩니다.
          </p>
          <p>
            · 발송 뒤에 잘못이 드러났다면 <b>상태 필터를 '발송완료' 로 좁힌 뒤</b> 그 행의
            <b> 🔓 발송 잠금 해제</b>로 되돌릴 수 있습니다. <b>사유를 반드시 남겨야</b> 하고 작업 이력에 기록됩니다.
            푼 뒤에 고쳐 다시 보내면 메일 제목에 <b>[정정]</b>이, 명세서에 <b>정정 발급</b>과 최초 발급일이 찍혀
            직원이 받은 두 통 중 어느 것이 최종본인지 드러납니다.
            세무사무소 제출자료·은행 이체 파일을 이미 넘겼다면 <b>그쪽도 다시 받아 전달</b>해야 합니다.
          </p>
          <p>
            · <b>발송 보류</b>: 급여 계산이 예약 발송일까지 끝나지 않을 것 같으면 행의 <b>⏸ 보류하기</b>(여러 명은
            체크한 뒤 위의 <b>⏸ 선택 N명 발송 보류</b>)로 그 직원의 명세서를 붙잡아 둡니다. 보류한 명세서는
            <b> 해제하기 전까지</b> 예약 자동발송·전체 발송·선택 발송 어디로도 나가지 않습니다.
            <b> 이 달 전체</b>를 보류하면 예약 자동발송을 건너뛰고 전체 발송이 막히며(체크해서 골라 보내는 것은
            됩니다), 급여를 아직 산정하지 않은 달에도 걸 수 있습니다. 보류는 명세서 메일만 붙잡으므로 산정·공제
            수정·세무 자료·이체 파일은 그대로 됩니다. 예약 발송이 지나간 뒤에 해제한 명세서는
            <b> 자동으로 나가지 않으니</b> 직접 발송하세요.
          </p>
          <p>
            · <b>추가h</b>: 평일 소정근로 외·토요일 근무 중 <b>1일 8h·주 40h 이내</b>(법내연장) → 가산 없음(통상시급×1.0) &nbsp;
            · <b>연장h</b>: 1일 8시간·주 40시간 <b>초과분</b> → 연장근로수당(×1.5)
          </p>
          <p>
            · <b>휴일h</b>: 일요일(주휴일)·공휴일 근무시간 → 휴일근로수당(×1.5) &nbsp;
            · <b>야간h</b>: 22시~06시 근무시간 → 야간가산(+0.5)
          </p>
          <p>
            · <b className="text-rose-600">지급액이 붉게 나오는 시급제 행</b>은 시간기록표를 올리지도,
            근로시간을 직접 넣지도 않아 <b>계약 근로시간표로 만근을 가정해 어림잡은 금액</b>이다.
            결근·지각이 하나도 반영되지 않아 <b>실제보다 많이 나오는 쪽으로 틀리므로</b> 그대로
            이체하면 과지급이 된다. <b>📤 시간기록표 업로드</b>를 하면 실근로 기준으로 다시 계산되고
            붉은 표시가 사라진다.
          </p>
          <p>
            · <b>주휴수당(시급제)</b>은 <b>1주 단위</b>로 판정하고, 근무 형태에 따라 기준이 갈린다
            (근로기준법 §55·시행령 §30·§18③). 어느 쪽이든 그 주(월~일) 내내 근로관계가 있어야 하며,
            주휴일(일요일) 전에 퇴사하면 그 주는 미발생.
          </p>
          <p>
            · <b className="text-sky-700">주5일 계약</b> — 근무 요일이 바뀔 이유가 없으므로
            <b> 계약서에 정해진 근무요일을 다 채웠는지(개근)</b>로 본다. 그 주 공휴일은 채울 날에서 빠지고,
            연차 사용일은 출근으로 센다. 주휴시간 = 계약 주 소정근로시간 ÷ 5 (상한 8h).
          </p>
          <p>
            · <b>주2~4일 계약</b> — <b>매월 학원이 짜서 공지하는 근로계획표가 그 달의 소정근로</b>라
            계약 요일로는 판정할 수 없다. <b>그 주 실제 근로시간이 15시간 이상</b>이면 그 주에 한해 발생하며,
            다른 주가 미달이어도 무관하다. 주휴시간 = 그 주 근로시간 ÷ 5 (상한 8h).
          </p>
          <p>
            · <b>15시간을 잴 때는 휴게 30분을 유급·무급과 관계없이 항상 뺀다</b> — 휴게가 유급이라는 건
            그 시간도 돈을 준다는 뜻이지 소정근로시간이라는 뜻이 아니기 때문(§18③).
            그래서 <b>주휴 판정에 쓰는 시간은 위 산정시간과 다를 수 있다</b>.
            연차 사용일은 1일 소정근로시간(계약 주 시간 ÷ 주 근무일수)을 채운 것으로 센다.
          </p>
          <p>
            · <b>시급제에는 연장·휴일 가산을 붙이지 않는다</b> — 15시간을 넘긴 주마다 주휴를 인정하는 것이
            그 자리를 대신해 왔고, 1일 4.5시간 내외라 법정 가산 요건(1일 8h·주 40h 초과)에 닿지 않는다.
            보강 근무분만 <b>보강·오버타임</b> 화면에서 따로 산정된다.
          </p>
          <p>
            · <b>달을 걸친 주</b>는 <b>주휴일(일요일)이 속한 달</b>에서 한 번만 지급된다 —
            그 달 화면에 "다음 달에 반영"으로 뜨고, 다음 달을 산정할 때 그 주의 주휴가 실제로 붙는다.
            업로드한 일별 기록은 저장돼 있어서 <b>다음 달 파일에 앞달 며칠이 없어도</b> 개근을 판정할 수 있다.
          </p>
          <p>
            · <b>⏸ 판정 보류</b>: 그 주의 일부 날짜가 아직 한 번도 업로드된 적이 없어 그 주를 다 알 수
            없는 경우다. 모르는 날을 0시간·결근으로 깔면 주휴가 부당하게 빠지므로 추측하지 않고
            보류한다 — 그 주가 포함된 앞달 기록표를 한 번 올리면 자동으로 확정된다.
          </p>
          <p>
            · <b>체류 / 순 근로 / 산정시간</b>: 체류는 출근~퇴근 기록 그대로, 순 근로는 휴게 30분을 뺀 시간.
            급여는 휴게가 <b>유급이면 체류</b>, <b>무급이면 순 근로</b> 기준으로 산정하며, 여기에
            <b>연차 유급시간</b>(연차 일수 × 1일 소정근로시간)을 더한 것이 산정시간이다.
          </p>
          <p>
            · <b>상여</b>: 특별상여 금액(원) &nbsp;
            · <b>미사용연차(일)</b>: 소멸 예정 연차를 수당으로 정산할 일수 — 연차미사용수당 = 일수 × 통상시급 × 8시간
          </p>
          <p>
            · <b>공제</b>: 공제액 숫자를 클릭하면 편집창이 열립니다. 기본은 <b>수동입력</b>(세무사 지정값)이며,
            "자동 산출"로 전환하면 4대보험·간이세액표 기준으로 자동 계산됩니다.
            <b>퇴직유보금</b>(인센티브×8.3%)과 <b>주차비</b>(직원 정보의 월 정기주차×50%)는
            <b>기본값이 자동으로 채워지고</b>, 편집창에서 그 달만 다르게 고칠 수 있습니다.
            실비(±)·기타공제도 편집창에서 입력합니다.
            &nbsp;· 월중 입·퇴사자는 <b>일할계산</b>이 자동 적용됩니다.
          </p>
          <p>
            · <b>휴직·휴업</b>: 직원 상세의 <b>휴직·휴업</b>에 기간을 등록하면 그 달 정상 급여가 <b>역일수</b>로 일할됩니다
            (그 달 재직일수 − 휴직·휴업일수) ÷ 그 달 일수 — 월중 입·퇴사와 같은 방식. 기본급과 월 정액 수당에 걸리고,
            완전비율제는 매출 기준이라 그대로입니다. 한 달을 통째로 쉬어도 재직자라 <b>0원 행으로 남습니다</b>.
            <b>유급휴직·휴업</b>은 그 기간의 급여를 <b>원급여 대비 비율</b>(예: 휴업수당 70%)이나 <b>직접 넣은 금액</b>으로
            따로 지급합니다 — 명세서에 「유급휴직 급여」·「휴업수당」 줄로 나갑니다.
            산정한 뒤에 등록·수정하면 행에 <b>미반영</b>이 뜨므로 <b>급여 일괄 산정</b>을 다시 누르세요.
          </p>
        </div>
        </details>
      )}
      {holdModal && (
        <HoldModal
          year={year}
          month={month}
          rows={holdModal.rows}
          monthHeld={monthHold}
          outlook={outlook}
          onClose={() => setHoldModal(null)}
          onDone={async () => {
            setHoldModal(null);
            await load();
          }}
        />
      )}
      {unlockRec && (
        <UnlockModal
          rec={unlockRec}
          onClose={() => setUnlockRec(null)}
          onDone={async () => {
            setUnlockRec(null);
            await load();
          }}
        />
      )}
      {payoutOpen && (
        <LeavePayoutModal
          year={year}
          month={month}
          list={payout}
          hasRecords={recs.length > 0}
          today={today}
          onClose={() => setPayoutOpen(false)}
          onDone={async () => {
            setPayoutOpen(false);
            await load();
          }}
        />
      )}
      {addOpen && (
        <AddEmployeeModal
          year={year}
          month={month}
          onClose={() => setAddOpen(false)}
          onDone={async () => {
            setAddOpen(false);
            await load();
          }}
        />
      )}
    </div>
  );
}

/**
 * 시트에 없는 직원을 이 달 시트에 올리는 창.
 *
 * 쓰는 자리는 대개 **퇴직자 정산**이다 — 마지막 급여를 보낸 뒤에 보강 수당이 확정되거나,
 * 미사용 연차수당·인센티브 정산이 남았을 때. 그래서 퇴직자를 목록 맨 위에 세우고,
 * **기본급이 0원이라는 사실을 미리 적는다** — 그걸 모르고 올리면 '왜 0원이냐' 가 되고,
 * 반대로 만근 금액이 나올 줄 알고 그대로 발송하면 되돌리기 어렵다.
 */
function AddEmployeeModal({
  year,
  month,
  onClose,
  onDone,
}: {
  year: number;
  month: number;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [list, setList] = useState<Candidate[] | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch(`/api/payroll/add?year=${year}&month=${month}`)
      .then((r) => (r.ok ? r.json() : { candidates: [] }))
      .then((j) => setList(j.candidates ?? []))
      .catch(() => setList([]));
  }, [year, month]);

  const shown = (list ?? []).filter((c) => {
    const needle = q.trim().toLowerCase();
    if (!needle) return true;
    return [c.name, c.empNo, c.department, c.position]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(needle));
  });
  const toggle = (id: number) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  async function submit() {
    if (!picked.length) return;
    setSaving(true);
    const res = await fetch("/api/payroll/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ year, month, employeeIds: picked }),
    });
    setSaving(false);
    if (res.ok) await onDone();
    else alert("추가 실패: " + ((await res.json().catch(() => ({}))).error || ""));
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onClick={onClose}
    >
      <div
        className="card w-full max-w-2xl p-5 bg-white flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="font-bold text-slate-800 mb-1">
          ＋ 급여 시트에 직원 추가 — {year}년 {month}월
        </h3>
        <p className="text-xs text-slate-500 mb-3">
          이 달 시트에 없는 직원입니다. 퇴직자가 먼저 나옵니다.
        </p>

        <div className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1 mb-3">
          <div className="font-semibold">퇴직자를 올릴 때 알아두세요</div>
          <div>
            · 그 달 재직 기간이 없으므로 <b>일할계산 0% — 기본급·수당은 0원</b>입니다.
            보강 수당·미사용 연차수당·인센티브 정산처럼 <b>직접 넣는 항목만</b> 지급됩니다.
          </div>
          <div>
            · 올린 행은 <b>직접 추가</b> 표시가 붙어 다음 일괄 산정에서 사라지지 않습니다.
            잘못 올렸으면 행의 <b>내리기 ✕</b> 로 뺍니다.
          </div>
          <div>
            · 실제로는 그 달에도 재직한 것이라면 여기가 아니라 <b>직원 정보의 퇴사일</b>을
            고친 뒤 일괄 산정하세요 — 그래야 기본급이 제대로 잡힙니다.
          </div>
        </div>

        <input
          className="input mb-2"
          placeholder="이름·사번·부서로 찾기"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />

        <div className="flex-1 min-h-0 overflow-auto border border-slate-200 rounded">
          {list === null ? (
            <div className="text-center text-slate-400 py-10 text-sm">불러오는 중…</div>
          ) : shown.length === 0 ? (
            <div className="text-center text-slate-400 py-10 text-sm">
              {list.length === 0 ? "모든 직원이 이미 시트에 있습니다." : "조건에 맞는 직원이 없습니다."}
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {shown.map((c) => (
                <li key={c.id}>
                  <label className="flex items-start gap-2 px-3 py-2 cursor-pointer hover:bg-slate-50">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={picked.includes(c.id)}
                      onChange={() => toggle(c.id)}
                    />
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-2 flex-wrap">
                        <b className="text-sm">{c.name}</b>
                        <span className="text-xs text-slate-400">{c.empNo}</span>
                        <span className="text-xs text-slate-400">
                          {c.department} {c.position}
                        </span>
                        {c.reason === "RESIGNED" && (
                          <span className="pill bg-rose-50 text-rose-700 text-[10px]">
                            {c.resignDate} 퇴직
                          </span>
                        )}
                        {c.reason === "NOT_HIRED" && (
                          <span className="pill bg-slate-100 text-slate-600 text-[10px]">
                            {c.hireDate} 입사 예정
                          </span>
                        )}
                        {c.employed && (
                          <span className="pill bg-emerald-50 text-emerald-700 text-[10px]">재직 중</span>
                        )}
                      </span>
                      <span className="block text-[11px] text-slate-400 mt-0.5">
                        {c.employed
                          ? "재직 중인데 시트에 없습니다 — 일괄 산정을 돌리면 정상적으로 올라옵니다."
                          : "재직 기간 없음 — 기본급 0원, 직접 넣은 항목만 지급됩니다."}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 mt-3">
          <span className="text-xs text-slate-500 mr-auto">
            {picked.length ? `${picked.length}명 선택` : "추가할 직원을 고르세요"}
          </span>
          <button className="btn-outline" onClick={onClose} disabled={saving}>
            취소
          </button>
          <button className="btn-primary" onClick={submit} disabled={saving || !picked.length}>
            {saving ? "추가 중…" : "시트에 추가"}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * 명세서 발송 보류 창 — 고른 직원, 또는 그 달 전체.
 *
 * 급여 계산이 예약 발송일(매달 7일)까지 끝나지 않는 달이 있다. 그대로 두면 계산이 덜 끝난 명세서가
 * 자동으로 나가 잠긴다(발송은 되돌릴 수 없다). 그래서 **거는 창에서 무엇이 막히고, 풀면 어떻게 되는지**를
 * 먼저 적는다 — 특히 예약 발송이 지나간 뒤에 푼 보류는 저절로 나가지 않는다.
 */
function HoldModal({
  year,
  month,
  rows,
  monthHeld,
  outlook,
  onClose,
  onDone,
}: {
  year: number;
  month: number;
  /** 보류할 직원(발송 전 · 보류 중이 아닌 행). 비면 '이 달 전체' 만 고를 수 있다 */
  rows: Rec[];
  /** 이미 그 달 전체 보류가 걸려 있는가 */
  monthHeld: boolean;
  outlook: HoldOverview["outlook"] | null;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [scope, setScope] = useState<"PEOPLE" | "MONTH">(rows.length ? "PEOPLE" : "MONTH");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const ok = scope === "PEOPLE" ? rows.length > 0 : !monthHeld;

  async function submit() {
    if (!ok) return;
    setSaving(true);
    const res = await fetch("/api/payroll/send-hold", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        year,
        month,
        action: "HOLD",
        scope,
        ...(scope === "PEOPLE" ? { employeeIds: rows.map((r) => r.employeeId) } : {}),
        reason: reason.trim(),
      }),
    });
    const j = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) return alert("보류 실패: " + (j.error || ""));
    // 그 사이에 이미 발송됐거나 이미 보류 중이던 사람이 있으면 알린다(조용히 빼지 않는다)
    if (j.already === true || j.already?.length || j.sent?.length) alert(j.message);
    await onDone();
  }

  const box = (on: boolean, disabled: boolean) =>
    `flex gap-2 rounded border p-3 text-sm ${on ? "border-brand-300 bg-brand-50/40" : "border-slate-200"} ${
      disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
    }`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        className="card w-full max-w-lg p-5 bg-white max-h-[85vh] overflow-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="font-bold text-slate-800 mb-1">
          ⏸ 명세서 발송 보류 — {year}년 {month}월분
        </h3>
        <p className="text-xs text-slate-500 mb-3 break-keep">
          급여 계산이 끝나지 않은 명세서가 자동으로 나가지 않게 붙잡아 둡니다. 해제하기 전까지 나가지 않습니다.
        </p>

        <div className="space-y-2 mb-3">
          <label className={box(scope === "PEOPLE", rows.length === 0)}>
            <input
              type="radio"
              name="hold-scope"
              className="mt-0.5"
              checked={scope === "PEOPLE"}
              disabled={rows.length === 0}
              onChange={() => setScope("PEOPLE")}
            />
            <span className="min-w-0">
              <b>선택한 직원 {rows.length}명</b>
              <span className="block text-xs text-slate-500 mt-0.5 break-keep">
                {rows.length
                  ? holdNamesText(rows.map((r) => r.employee.name), 12)
                  : "표에서 직원을 체크한 뒤 다시 누르거나, 행의 «⏸ 보류하기» 를 누르세요."}
              </span>
              {rows.length > 0 && (
                <span className="block text-xs text-slate-500 mt-0.5 break-keep">
                  이 직원의 명세서는 예약 자동발송·전체 발송·선택 발송 <b>어디로도</b> 나가지 않습니다.
                </span>
              )}
            </span>
          </label>
          <label className={box(scope === "MONTH", monthHeld)}>
            <input
              type="radio"
              name="hold-scope"
              className="mt-0.5"
              checked={scope === "MONTH"}
              disabled={monthHeld}
              onChange={() => setScope("MONTH")}
            />
            <span className="min-w-0">
              <b>이 달 전체</b>
              <span className="block text-xs text-slate-500 mt-0.5 break-keep">
                {monthHeld
                  ? "이미 전체 보류 중입니다."
                  : "예약 자동발송을 건너뛰고 «명세서 이메일 발송»(전체)을 막습니다. 계산이 끝난 직원만 체크해 골라 보내는 것은 됩니다. 아직 급여를 산정하지 않은 달에도 걸 수 있습니다(자동 산정·발송을 하지 않습니다)."}
              </span>
            </span>
          </label>
        </div>

        <div className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1 mb-3 break-keep">
          <div className="font-semibold">알아두세요</div>
          <div>· {holdOutlookNote(outlook)}</div>
          <div>
            · 예약 발송이 지나간 뒤에 해제하면 <b>자동으로 나가지 않습니다</b> — 그때는 해제한 뒤 직접 발송해야
            합니다.
          </div>
          <div>
            · 보류는 <b>명세서 메일만</b> 붙잡습니다. 급여 산정·공제 수정·세무사무소 제출자료·은행 이체 파일은
            그대로 됩니다.
          </div>
          <div>· 누가·언제·왜 보류했는지 작업 이력에 남습니다.</div>
        </div>

        <label className="block text-xs font-semibold text-slate-600 mb-1">
          사유 <span className="font-normal text-slate-400">(선택) — 이 화면과 작업 이력에만 남고 직원에게는 나가지 않습니다</span>
        </label>
        <input
          className="input w-full"
          placeholder="예) 매출 확정 대기 · 시간기록표 미수령"
          value={reason}
          maxLength={200}
          onChange={(e) => setReason(e.target.value)}
          autoFocus
        />

        <div className="flex justify-end gap-2 mt-4">
          <button className="btn-outline" onClick={onClose} disabled={saving}>
            취소
          </button>
          <button className="btn-primary disabled:opacity-40" onClick={submit} disabled={!ok || saving}>
            {saving ? "보류 중…" : scope === "MONTH" ? "이 달 전체 발송 보류" : `${rows.length}명 발송 보류`}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * 발송 잠금 해제 창.
 *
 * 되돌리기 어려운 작업이라 confirm 한 줄로 끝내지 않는다 — **사유를 받아야** 하고,
 * 푼 뒤에 무엇을 더 해야 하는지(재산정 → 재발송, 세무·은행 자료 재전달)를 함께 알려야
 * '풀어만 놓고 잊는' 상태가 생기지 않는다.
 */
function UnlockModal({
  rec,
  onClose,
  onDone,
}: {
  rec: Rec;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const ok = reason.trim().length >= 2;

  async function submit() {
    if (!ok) return;
    setSaving(true);
    const res = await fetch(`/api/payroll/${rec.id}/unlock`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: reason.trim() }),
    });
    setSaving(false);
    if (res.ok) await onDone();
    else alert("잠금 해제 실패: " + ((await res.json().catch(() => ({}))).error || ""));
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onClick={onClose}
    >
      <div
        className="card w-full max-w-lg p-5 bg-white max-h-[85vh] overflow-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="font-bold text-slate-800 mb-1">
          🔓 발송 잠금 해제 — {rec.employee.name} · {rec.year}년 {rec.month}월
        </h3>
        <p className="text-xs text-slate-500 mb-3">
          발송일 {rec.emailedAt ? new Date(rec.emailedAt).toLocaleDateString("ko-KR") : "-"} · 실수령{" "}
          {won(rec.net)}원
          {rec.reissueCount > 0 && (
            <span className="text-rose-600 font-semibold"> · 이미 {rec.reissueCount}차 정정된 기록입니다</span>
          )}
        </p>

        <div className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1 mb-3">
          <div className="font-semibold">풀기 전에 알아두세요</div>
          <div>
            · <b>직원이 받은 메일은 되돌릴 수 없습니다.</b> 고친 뒤 다시 보내면 메일 제목에 <b>[정정]</b>,
            명세서에 <b>정정 발급</b>과 최초 발급일이 찍혀 어느 것이 최종본인지 드러납니다.
          </div>
          <div>
            · 푼 뒤에는 <b>재산정 → 이메일 재발송</b>까지 마쳐야 끝납니다. 풀어만 두면 그 달이
            '작성중' 으로 남습니다.
          </div>
          <div>
            · <b>세무사무소 제출자료·은행 이체 파일</b>을 이미 넘겼다면 금액이 바뀌므로
            <b> 다시 받아 전달</b>해야 합니다.
          </div>
          <div>· 누가·언제·왜 풀었는지 작업 이력에 남습니다.</div>
        </div>

        <label className="block text-xs font-semibold text-slate-600 mb-1">
          잠금 해제 사유 <span className="text-rose-600">*</span>
          <span className="font-normal text-slate-400"> — 작업 이력에만 남고 직원에게는 나가지 않습니다</span>
        </label>
        <textarea
          className="input w-full h-20 resize-none"
          placeholder="예) 7월 보강 오버타임 3시간이 누락되어 재산정 필요"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          autoFocus
        />

        <div className="flex justify-end gap-2 mt-4">
          <button className="btn-outline" onClick={onClose} disabled={saving}>
            취소
          </button>
          <button
            className="btn-primary disabled:opacity-40"
            onClick={submit}
            disabled={!ok || saving}
            title={ok ? "" : "사유를 입력해야 풀 수 있습니다"}
          >
            {saving ? "해제 중…" : "잠금 해제"}
          </button>
        </div>
      </div>
    </div>
  );
}

interface OtherItem {
  name: string;
  amount: string; // 입력 중 문자열 유지
}

function parseOtherItems(rec: Rec): OtherItem[] {
  try {
    const arr = rec.otherItems ? JSON.parse(rec.otherItems) : null;
    if (Array.isArray(arr) && arr.length) {
      return arr.map((it: any) => ({ name: String(it.name ?? ""), amount: String(it.amount ?? 0) }));
    }
  } catch {}
  // 과거 데이터: 합계만 있으면 단일 항목으로 노출
  return rec.otherD ? [{ name: "기타공제", amount: String(rec.otherD) }] : [];
}

function DeductionEditor({ rec, onSaved, onClose }: { rec: Rec; onSaved: () => Promise<void>; onClose: () => void }) {
  const [mode, setMode] = useState<string>(rec.deductMode || "MANUAL");
  const [f, setF] = useState({
    pensionD: rec.pensionD || "",
    healthD: rec.healthD || "",
    longTermD: rec.longTermD || "",
    employmentD: rec.employmentD || "",
    incomeTaxD: rec.incomeTaxD || "",
    localTaxD: rec.localTaxD || "",
    retentionD: rec.retentionD || "",
    parkingD: rec.parkingD || "",
    expenseD: rec.expenseD || "",
  });
  const [items, setItems] = useState<OtherItem[]>(() => parseOtherItems(rec));
  const [saving, setSaving] = useState(false);
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  const setItem = (i: number, k: keyof OtherItem, v: string) =>
    setItems((arr) => arr.map((it, idx) => (idx === i ? { ...it, [k]: v } : it)));
  const otherSum = items.reduce((a, it) => a + (Number(it.amount) || 0), 0);

  async function save(nextMode: string) {
    setSaving(true);
    const body: any = { deductMode: nextMode };
    for (const [k, v] of Object.entries(f)) body[k] = v === "" ? 0 : Number(v);
    body.otherItems = items
      .map((it) => ({ name: it.name.trim(), amount: Number(it.amount) || 0 }))
      .filter((it) => it.name !== "" || it.amount !== 0);
    const res = await fetch(`/api/payroll/${rec.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setSaving(false);
    if (res.ok) await onSaved();
    else alert("저장 실패: " + ((await res.json().catch(() => ({}))).error || ""));
  }

  const isFree = rec.incomeType === "FREELANCE";
  const manual = mode === "MANUAL";

  return (
    <div>
      <div className="flex items-center gap-3 mb-2">
        <span className="text-sm font-bold text-slate-700">{rec.employee.name} — 공제 편집</span>
        <label className="inline-flex items-center gap-1 text-xs">
          <input type="radio" checked={manual} onChange={() => setMode("MANUAL")} /> 수동입력(세무사 값)
        </label>
        <label className="inline-flex items-center gap-1 text-xs">
          <input type="radio" checked={!manual} onChange={() => setMode("AUTO")} /> 자동 산출
        </label>
        <div className="flex-1" />
        <button className="btn-ghost py-1 px-2.5 text-xs" onClick={onClose}>닫기</button>
        <button className="btn-primary py-1 px-3 text-xs" disabled={saving} onClick={() => save(mode)}>
          {saving ? "저장 중…" : manual ? "저장" : "자동 산출 적용"}
        </button>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        {!isFree && (
          <>
            <DedField label="국민연금" v={f.pensionD} onChange={(v) => set("pensionD", v)} disabled={!manual} />
            <DedField label="건강보험" v={f.healthD} onChange={(v) => set("healthD", v)} disabled={!manual} />
            <DedField label="장기요양" v={f.longTermD} onChange={(v) => set("longTermD", v)} disabled={!manual} />
            <DedField label="고용보험" v={f.employmentD} onChange={(v) => set("employmentD", v)} disabled={!manual} />
          </>
        )}
        <DedField label={isFree ? "소득세(3%)" : "근로소득세"} v={f.incomeTaxD} onChange={(v) => set("incomeTaxD", v)} disabled={!manual} />
        <DedField label="지방소득세" v={f.localTaxD} onChange={(v) => set("localTaxD", v)} disabled={!manual} />
        {rec.payScheme === "INCENTIVE" &&
          !isContractorContract({
            payScheme: rec.payScheme,
            isContractor: rec.employee?.isContractor,
            ratioEmployee: rec.ratioEmployee,
          }) && (
            <DedField label="퇴직유보금 (인센티브 × 1/12)" v={f.retentionD} onChange={(v) => set("retentionD", v)} />
          )}
        <DedField
          label={
            !rec.employee?.parkingFee
              ? "주차비 공제(±)"
              : rec.employee.parkingFee < 0
              ? `주차비 환급(±) (월 ${Math.abs(rec.employee.parkingFee).toLocaleString()}원 × 50%)`
              : `주차비 공제(±) (월 ${rec.employee.parkingFee.toLocaleString()}원 × 50%)`
          }
          v={f.parkingD}
          onChange={(v) => set("parkingD", v)}
          allowNegative
        />
        <DedField label="실비 정산(±)" v={f.expenseD} onChange={(v) => set("expenseD", v)} allowNegative />
      </div>
      {/* 기타공제 — 이름을 직접 기입하는 항목 리스트 */}
      <div className="mt-2 border border-slate-200 rounded-lg p-2.5">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11px] font-semibold text-slate-500">기타공제 항목</span>
          {items.length > 0 && (
            <span className="text-[11px] text-slate-500 tnum">
              합계 <b>{otherSum.toLocaleString()}원</b>
            </span>
          )}
        </div>
        <div className="space-y-1.5">
          {items.map((it, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                className="input py-1 text-xs flex-1"
                placeholder="공제 이름 (예: 가불 상환, 동호회비)"
                value={it.name}
                onChange={(e) => setItem(i, "name", e.target.value)}
              />
              <input
                type="number"
                step={10}
                className="input py-1 text-xs w-36"
                placeholder="금액(원)"
                value={it.amount}
                onChange={(e) => setItem(i, "amount", e.target.value)}
              />
              <button
                type="button"
                className="text-slate-400 hover:text-red-500 text-sm px-1"
                title="항목 삭제"
                onClick={() => setItems((arr) => arr.filter((_, idx) => idx !== i))}
              >
                ✕
              </button>
            </div>
          ))}
          <button
            type="button"
            className="text-xs text-brand-600 font-semibold"
            onClick={() => setItems((arr) => [...arr, { name: "", amount: "" }])}
          >
            + 항목 추가
          </button>
        </div>
      </div>
      <p className="text-[11px] text-slate-400 mt-2">
        {manual
          ? "수동입력: 4대보험·소득세는 세무사 지정값을 입력하세요. 저장 시 실수령액이 재계산됩니다."
          : "자동 산출: 4대보험·소득세를 요율·간이세액표로 재계산합니다. 회색 칸은 자동으로 채워집니다."}
        &nbsp;<b>주차비·실비 정산은 음수(−)</b> 입력 시 환급(지급 증가)으로 처리됩니다 — 앞달 과다공제분을 되돌릴 때 씁니다.
        {rec.payScheme === "INCENTIVE" && " 퇴직유보금 기본값은 인센티브 원천액의 8.3%(1/12)입니다(확인서 기준) — 상여금은 대상이 아니므로 인센티브는 '인센티브' 칸에 넣으세요."}
        {rec.employee?.parkingFee
          ? ` 주차비 기본값은 직원 정보의 월 정기주차 ${rec.employee.parkingFee.toLocaleString()}원의 50%입니다 — 0 으로 비우면 다음 재산정 때 기본값이 다시 채워지니, 그 달만 빼려면 (−)로 상계하세요.`
          : " 주차비를 매달 자동으로 넣으려면 직원 정보에 '월 정기주차 비용' 을 입력하세요."}
      </p>
    </div>
  );
}

function DedField({ label, v, onChange, disabled, allowNegative }: { label: string; v: any; onChange: (v: string) => void; disabled?: boolean; allowNegative?: boolean }) {
  return (
    <label className="text-[11px] text-slate-500">
      {label}
      <input
        type="number"
        step={10}
        min={allowNegative ? undefined : 0}
        className={`input py-1 mt-0.5 text-xs ${disabled ? "bg-slate-100 text-slate-400" : ""}`}
        value={v}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function Stat({ k, v, accent }: { k: string; v: string; accent?: boolean }) {
  return (
    <div className="bg-white/70 rounded-lg px-2.5 py-1.5">
      <div className="text-[10px] text-slate-400">{k}</div>
      <div className={`font-semibold tnum ${accent ? "text-indigo-700" : "text-slate-700"}`}>{v}</div>
    </div>
  );
}

function fmtHM(n: number): string {
  let h = Math.floor(n);
  let m = Math.round((n - h) * 60);
  if (m === 60) { h += 1; m = 0; }
  return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
}

function InlineInput({
  label,
  value,
  onChange,
  title,
}: {
  /** 보통 빈 문자열 — 라벨은 표 머리글에 한 번만 둔다 */
  label: string;
  value: any;
  onChange: (v: string) => void;
  /** 마우스를 올렸을 때 뜨는 항목 이름 */
  title?: string;
}) {
  return (
    <label
      className="inline-flex items-center gap-1 text-[10px] text-slate-400 whitespace-nowrap"
      title={title ?? label}
    >
      {label}
      <input
        className="w-full min-w-0 border border-slate-200 rounded px-1 py-0.5 text-xs"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/**
 * 연차수당 상세 — **이 달에 연차기간이 끝나거나 퇴사하는 직원**과 미사용 일수를 모아 보여 준다.
 * 퇴사자는 기간이 안 끝났어도 남은 연차를 더 쓸 수 없게 되므로 마지막 급여에서 정산해야 한다.
 *
 * 급여 표에 열을 더하지 않고 따로 둔 이유: 연차기간 종료월은 입사일에 따라 사람마다 달라
 * 한 달에 많아야 두어 명이다. 47명짜리 표에 그 두 명을 위한 칸을 상시로 두면
 * 늘 비어 있는 열이 하나 생기고, 정작 볼 사람은 스크롤해서 찾아야 한다.
 *
 * ⚠ **자동으로 넣지 않는다.** 미사용 연차를 수당으로 줄지, 이월할지, 사용촉진(§61)을
 * 했는지는 회사가 정할 일이다. 금액까지 계산해 보여 주고 **넣을지는 사람이 고른다**.
 */
function LeavePayoutModal({
  year,
  month,
  list,
  hasRecords,
  today,
  onClose,
  onDone,
}: {
  year: number;
  month: number;
  list: PayoutSuggestion[];
  /** 그 달 급여 시트에 행이 있는가 — 없으면 '대상 없음' 이 아니라 '아직 산정 전' 이다 */
  hasRecords: boolean;
  /** 오늘(KST, 서버가 넘긴 값) — 이월은 연차기간이 끝난 다음 날부터만 된다 */
  today: string;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const todo = list.filter((s) => !s.done);
  // 동의 기록 없는 초과사용 공제는 **미리 체크하지 않는다** — 근거를 확인한 사람이 직접 고르게 한다
  const [picked, setPicked] = useState<number[]>(todo.filter((s) => !s.evidenceWarning).map((s) => s.employeeId));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  const toggle = (id: number) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const chosen = list.filter((s) => picked.includes(s.employeeId));
  const totals = payoutTotals(chosen);
  const chosenNoConsent = chosen.filter((s) => !s.done && s.evidenceWarning);

  // 이월 — 고른 줄 가운데 이월할 수 있는 것(기간 만료 · 기간이 끝난 뒤 · 남은 일수 있음)만 간다.
  // 서버도 같은 판정(carryoverPlan)을 다시 하므로 여기 표시는 미리 보여 주는 것이다.
  const [carryMode, setCarryMode] = useState(false);
  const [carryConsent, setCarryConsent] = useState(false);
  const carryOk: Array<{ s: PayoutSuggestion; days: number }> = [];
  const carryBlocked: Array<{ s: PayoutSuggestion; reason: string }> = [];
  for (const s of chosen) {
    const plan = carryoverPlan(s, today);
    if (plan.ok) carryOk.push({ s, days: plan.days });
    else carryBlocked.push({ s, reason: CARRYOVER_BLOCK_LABEL[plan.reason] });
  }
  const carryDays = Math.round(carryOk.reduce((a, p) => a + p.days, 0) * 10) / 10;

  async function applyCarryover() {
    if (!carryOk.length || !carryConsent) return;
    setSaving(true);
    setErr("");
    try {
      const res = await fetch("/api/leave/carryover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year, month, employeeIds: carryOk.map((p) => p.s.employeeId), consent: true }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "이월 처리 실패");
      const lines: string[] = [];
      if (j.applied?.length)
        lines.push(`이월 처리: ${j.applied.map((a: any) => `${a.name} ${a.days}일`).join(", ")}`);
      if (j.skipped?.length)
        lines.push(`처리하지 않음: ${j.skipped.map((a: any) => `${a.name} — ${a.reason}`).join(" / ")}`);
      if (j.sentNotice?.length)
        lines.push(
          `이미 명세서가 발송된 ${j.sentNotice.join(", ")}: 발송된 명세서에는 이월 안내가 없습니다. ` +
            `잠금 해제 후 정정 재발송해야 실립니다.`
        );
      if (lines.length) alert(lines.join("\n\n"));
      await onDone();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function apply() {
    if (!chosen.length) return;
    if (
      chosenNoConsent.length &&
      !confirm(
        `동의 기록이 없는 초과사용 공제가 포함돼 있습니다: ${chosenNoConsent.map((s) => s.name).join(", ")}\n\n` +
          "임금공제 동의서(연차 초과사용 정산 조항) 서명본을 확인했을 때만 반영하세요. 근거 없이 공제하면 근로기준법 §43 위반이 될 수 있습니다.\n\n그래도 반영할까요?"
      )
    )
      return;
    setSaving(true);
    setErr("");
    try {
      const res = await fetch("/api/payroll/leave-expiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          year,
          month,
          // 이미 넣어 둔 일수가 있으면 그만큼 더한 값이 최종값이다
          items: chosen.map((s) => ({ employeeId: s.employeeId, days: s.remaining })),
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "반영 실패");
      if (j.skippedSent?.length)
        alert(`발송 완료라 건너뛴 직원: ${j.skippedSent.join(", ")}\n잠금을 해제한 뒤 다시 시도하세요.`);
      await onDone();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onClick={onClose}
    >
      <div
        className="card w-full max-w-3xl p-5 bg-white flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="font-bold text-slate-800 mb-1">
          🍃 연차수당 상세 — {year}년 {month}월
        </h3>
        <p className="text-xs text-slate-500 mb-3">
          이 달에 <b>연차기간이 끝나거나</b>(§60⑦ — 기간이 끝나면 남은 연차는 소멸)
          <b> 퇴사하는</b>(남은 연차를 더 쓸 수 없어 미사용분을 수당으로 정산) 직원입니다.
          정산하려면 <b>이 달 급여</b>에 실어야 합니다.
        </p>

        {list.length === 0 ? (
          // 시트가 비어 있으면 '대상 없음' 으로 읽히면 안 된다 — 시트에 오른 사람만 보기 때문이다
          <div className="text-center text-slate-400 py-10 text-sm break-keep">
            {hasRecords ? (
              <>
                이 달에 연차기간이 끝나거나 퇴사하는 직원이 없습니다.
                <div className="text-xs mt-1 text-slate-400">
                  연차기간은 <b>입사일 기준 1년 단위</b>라 사람마다 종료월이 다르고,
                  기간의 <b>마지막 날이 드는 달</b>에 올라옵니다 (입사일 11/2 → 11/1 종료 → 11월 급여).
                </div>
              </>
            ) : (
              <>
                아직 {month}월 급여를 산정하지 않았습니다.
                <div className="text-xs mt-1 text-slate-400">
                  급여 시트에 오른 직원만 봅니다 — <b>급여 일괄 산정</b>을 먼저 누르세요.
                </div>
              </>
            )}
          </div>
        ) : (
          <>
            <div className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1 mb-3">
              <div>
                · <b>자동으로 넣지 않습니다.</b> 수당으로 정산할지, 다음 기간으로 이월할지,
                사용촉진(§61)을 했는지는 회사가 정할 일입니다.
              </div>
              <div>
                · 금액은 <b>미사용 일수 × 통상시급 × 1일 소정근로시간</b>(휴게 제외, 상한 8시간)으로,
                급여명세서에 찍히는 식과 같습니다.
              </div>
              <div>
                · 잔여는 <b>그 달 말일 기준</b>(퇴사자는 <b>퇴사일 기준</b>)입니다. 남은 기간에
                연차를 더 쓰면 줄어드니, 기간이 끝난 뒤 반영하는 편이 정확합니다.
              </div>
              <div>
                · <b>퇴사 정산</b>은 사용촉진(§61)을 적법하게 거친 경우가 아니면 지급 의무가
                있습니다 — 판단이 서지 않으면 노무 자문을 거쳐 반영하세요.
              </div>
              <div>
                · <b>수당 대신 이월</b>할 수도 있습니다(<b>이월 처리…</b>) — 근로자 동의(또는 노사 합의)가
                있어야 하고, 이월분은 다음 연차기간 안에서 쓰며 못 쓰면 그때 수당으로 정산합니다.
                이월하면 <b>이 달 급여명세서</b>에 그 사실이 적힙니다(명세서 발송 전에 처리하세요).
              </div>
              <div>
                · 잔여가 <b className="text-rose-600">마이너스(초과 사용)</b>인 퇴사자는 초과
                일수를 (−)로 정산해 마지막 급여에서 <b>공제</b>합니다 — 근거는 신청 때 받은
                <b> 초과사용 급여공제 동의 기록</b>과 임금공제 동의서의 연차 정산 조항입니다.
                동의 기록이 없는 사람은 <b>미리 체크하지 않았습니다</b> — 서명본을 확인한 뒤 고르세요.
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-auto border border-slate-200 rounded">
              <table className="w-full text-sm">
                <thead className="[&_th]:sticky [&_th]:top-0 [&_th]:bg-slate-50 [&_th]:z-10 [&_th]:shadow-[inset_0_-1px_0_#e2e8f0]">
                  <tr className="text-slate-500 text-xs">
                    <th className="px-2 py-2 w-8"></th>
                    <th className="px-2 py-2 text-left">직원</th>
                    <th className="px-2 py-2 text-left">구분 · 기준일</th>
                    <th className="px-2 py-2 text-right">잔여</th>
                    <th className="px-2 py-2 text-right">반영·이월</th>
                    <th className="px-2 py-2 text-right">추가 반영</th>
                    <th className="px-2 py-2 text-right">예상 수당</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((s) => (
                    <tr
                      key={s.employeeId}
                      className={`border-t border-slate-100 ${s.done ? "text-slate-400" : ""}`}
                    >
                      <td className="px-2 py-2">
                        <input
                          type="checkbox"
                          checked={picked.includes(s.employeeId)}
                          onChange={() => toggle(s.employeeId)}
                        />
                      </td>
                      <td className="px-2 py-2 font-semibold">
                        {s.name}
                        {s.done && (
                          <span className="ml-1.5 pill bg-emerald-50 text-emerald-700 text-[10px]">
                            {s.carriedDays && !s.alreadyDays ? "이월 완료" : s.carriedDays ? "반영·이월 완료" : "반영 완료"}
                          </span>
                        )}
                        {s.overdraft && (
                          <div className="mt-0.5 text-[11px] font-normal">
                            <span className="pill bg-rose-50 text-rose-700 text-[10px] mr-1">초과사용 공제</span>
                            {s.consentRequestIds.length ? (
                              <a
                                href={`/leave/${s.employeeId}#overdraft-consents`}
                                target="_blank"
                                rel="noopener"
                                className="text-brand-700 hover:underline"
                                title="신청 때 받은 초과사용 급여공제 동의 기록 — 원문·PDF"
                              >
                                동의 기록 {s.consentRequestIds.length}건 ↗
                              </a>
                            ) : (
                              <span className="text-rose-600" title={s.evidenceWarning ?? ""}>
                                동의 기록 없음 — 서명본 확인 필요
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-2 tnum text-slate-500 whitespace-nowrap">
                        {/* 왜 이 달에 정산해야 하는지가 한눈에 갈려야 한다 — 퇴사 정산은 놓치면 체불이다 */}
                        <span
                          className={`pill mr-1.5 text-[10px] ${
                            s.kind === "RESIGN"
                              ? "bg-rose-50 text-rose-600"
                              : "bg-slate-100 text-slate-500"
                          }`}
                        >
                          {s.kind === "RESIGN" ? "퇴사 정산" : "기간 만료"}
                        </span>
                        {s.expiry}
                      </td>
                      <td className={`px-2 py-2 text-right tnum whitespace-nowrap ${s.remaining < 0 ? "text-rose-600 font-semibold" : ""}`}>
                        {s.remaining}일
                      </td>
                      <td className="px-2 py-2 text-right tnum text-slate-400 whitespace-nowrap">
                        {/* 수당으로 넣은 일수와 이월한 일수를 갈라 적는다 — 둘 다 '처리됨' 이지만 뜻이 다르다 */}
                        {s.alreadyDays ? `${s.alreadyDays}일` : ""}
                        {s.alreadyDays && s.carriedDays ? " · " : ""}
                        {s.carriedDays ? <span className="text-sky-700">이월 {s.carriedDays}일</span> : ""}
                        {!s.alreadyDays && !s.carriedDays ? "-" : ""}
                      </td>
                      <td className={`px-2 py-2 text-right tnum font-semibold whitespace-nowrap ${s.suggestDays < 0 ? "text-rose-600" : ""}`}>
                        {s.suggestDays ? `${s.suggestDays}일` : "-"}
                      </td>
                      <td className={`px-2 py-2 text-right tnum font-semibold whitespace-nowrap ${s.suggestAmount < 0 ? "text-rose-600" : "text-brand-600"}`}>
                        {s.suggestAmount ? `${won(s.suggestAmount)}원` : "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {err && <div className="text-xs text-rose-600 mt-2">{err}</div>}

            {carryMode && (
              // 수당 대신 이월 — 누구를 며칠 넘기는지, 왜 빠지는지, 무엇에 동의해야 하는지를 한 판에 보여 준다
              <div className="mt-3 rounded border border-sky-200 bg-sky-50 p-3 text-xs text-slate-700 space-y-2">
                <div className="font-semibold text-slate-800">수당 대신 다음 연차기간으로 이월</div>
                {carryOk.length ? (
                  <div className="break-keep">
                    이월:{" "}
                    {carryOk.map((p) => `${p.s.name} ${p.days}일 (${p.s.expiry} 만료분 → 다음 날부터 1년)`).join(", ")}
                    {" "}· 합계 <b>{carryDays}일</b>
                  </div>
                ) : (
                  <div className="text-rose-600">고른 직원 중 이월할 수 있는 줄이 없습니다.</div>
                )}
                {carryBlocked.length > 0 && (
                  <div className="text-slate-500 break-keep">
                    제외: {carryBlocked.map((p) => `${p.s.name} — ${p.reason}`).join(" / ")}
                  </div>
                )}
                <div className="text-slate-500 break-keep">
                  이월분은 다음 기간 첫날 날짜의 「이월」 줄로 연차 원장에 적히고 그 기간 안에서 쓸 수 있습니다.
                  다음 기간에도 못 쓰면 그때 수당으로 정산해야 합니다(소멸시키면 체불). 이 달 급여명세서에
                  이월 사실이 함께 적히므로 <b>명세서 발송 전에</b> 처리하세요. 되돌리려면 직원별 연차 내역에서
                  그 줄을 지우면 됩니다.
                </div>
                <label className="flex items-start gap-2 text-slate-800">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={carryConsent}
                    onChange={(e) => setCarryConsent(e.target.checked)}
                  />
                  <span className="break-keep">
                    근로자 본인의 동의(또는 노사 합의)를 받았습니다 — 미사용 연차는 수당 지급이 원칙이라 동의 없이
                    이월하면 수당 미지급(체불)이 됩니다.
                  </span>
                </label>
                <div className="flex justify-end gap-2">
                  <button className="btn-outline py-1 text-xs" onClick={() => setCarryMode(false)} disabled={saving}>
                    취소
                  </button>
                  <button
                    className="btn-primary py-1 text-xs"
                    onClick={applyCarryover}
                    disabled={saving || !carryOk.length || !carryConsent}
                  >
                    {saving ? "처리 중…" : `${carryOk.length}명 이월 확정`}
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 mt-3">
              <span className="text-xs text-slate-500 mr-auto">
                {chosen.length
                  ? // 지급과 공제를 갈라 적는다 — 한데 더하면 서로 상쇄돼 공제가 있다는 사실이 사라진다
                    `${chosen.length}명` +
                    (totals.payDays ? ` · 지급 ${totals.payDays}일 ${won(totals.payAmount)}원` : "") +
                    (totals.deductDays ? ` · 공제 ${totals.deductDays}일 ${won(totals.deductAmount)}원` : "")
                  : "반영할 직원을 고르세요"}
              </span>
              <button className="btn-outline" onClick={onClose} disabled={saving}>
                닫기
              </button>
              {/* 수당 대신 이월 — 고른 줄이 있을 때만 (이월할 수 없는 줄은 판에서 이유와 함께 빠진다) */}
              <button
                className="btn-outline"
                onClick={() => setCarryMode((v) => !v)}
                disabled={saving || !chosen.length}
                title="수당으로 지급하지 않고 다음 연차기간으로 넘깁니다 (근로자 동의 필요)"
              >
                이월 처리…
              </button>
              <button className="btn-primary" onClick={apply} disabled={saving || !chosen.length || carryMode}>
                {saving ? "반영 중…" : "급여에 반영"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
