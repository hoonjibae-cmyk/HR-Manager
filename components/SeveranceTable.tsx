"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { won } from "@/lib/format";
import {
  useTableSort,
  useStoredState,
  normalizeFilter,
  matchesFilter,
  anyFilterActive,
  type FilterValues,
  SortTh,
  FilterSelect,
  FilterBar,
} from "@/components/TableTools";
import type { SeveranceRow, SeveranceTotals } from "@/lib/severance-service";
import { UNPAID_SEVERANCE_NOTE } from "@/lib/unpaid-leave";

const STATUS_LABEL: Record<string, string> = {
  DC: "DC 부담금",
  PROVISION: "충당금",
  EXCLUDED: "대상 아님",
  UNKNOWN: "판정 보류",
};

const STATUS_TONE: Record<string, string> = {
  DC: "bg-brand-50 text-brand-700",
  PROVISION: "bg-amber-50 text-amber-700",
  EXCLUDED: "bg-slate-100 text-slate-400",
  UNKNOWN: "bg-rose-50 text-rose-700",
};

/** 기준급여가 어디서 왔는가 — 실제 급여인지 추산인지 화면에서 바로 갈려야 한다 */
const SOURCE_BADGE: Record<string, { label: string; tone: string; title: string }> = {
  MANUAL: {
    label: "지정",
    tone: "bg-violet-100 text-violet-700",
    title: "관리자가 직접 지정한 금액입니다 (그 달 급여보다 우선합니다)",
  },
  ESTIMATED: {
    label: "추산",
    tone: "bg-amber-100 text-amber-700",
    title: "급여 레코드가 없어 계약 이력에서 추산한 금액입니다",
  },
  PAYROLL: { label: "", tone: "", title: "" },
  NONE: { label: "", tone: "", title: "" },
};

/** 정렬키 → 열 이름 — 여러 단계로 정렬했을 때 순서를 풀어 보여주기 위함 */
const SORT_LABELS: Record<string, string> = {
  name: "성명",
  department: "부서",
  payScheme: "급여형태",
  hireDate: "입사일",
  service: "근속",
  hours: "주 소정",
  status: "구분",
  base: "산정기준 임금",
  amount: "이번 달 적립",
  retention: "인센티브 유보금",
  cumulative: "누계",
};

export default function SeveranceTable({
  year,
  month,
  rows,
  totals,
  warnings,
}: {
  year: number;
  month: number;
  rows: SeveranceRow[];
  totals: SeveranceTotals;
  warnings: string[];
}) {
  const [q, setQ] = useState("");
  // 옛 단일 선택 저장값을 배열 형식으로 받아 준다
  const [dept, setDept, resetDept] = useStoredState<FilterValues>(
    "yoossam.table.severance.dept",
    [],
    normalizeFilter
  );
  const [status, setStatus, resetStatus] = useStoredState<FilterValues>(
    "yoossam.table.severance.status",
    [],
    normalizeFilter
  );
  const [open, setOpen] = useState<SeveranceRow | null>(null);

  const depts = useMemo(
    () => Array.from(new Set(rows.map((r) => r.department).filter(Boolean) as string[])).sort(),
    [rows]
  );

  const filtered = useMemo(
    () =>
      rows.filter(
        (r) =>
          matchesFilter(dept, r.department) &&
          matchesFilter(status, r.status) &&
          (!q || r.name.includes(q) || r.empNo.includes(q))
      ),
    [rows, dept, status, q]
  );

  const { sorted, sort, toggle, resetSort, hasSort } = useTableSort(
    filtered,
    (r, k) =>
      k === "service"
        ? r.serviceMonths
        : k === "hours"
          ? r.weeklyContractual
          : (r as any)[k],
    "yoossam.table.severance.sort"
  );

  const dirty = anyFilterActive({ dept, status }) || hasSort;
  const reset = () => {
    resetDept();
    resetStatus();
    resetSort();
  };

  // 거른 묶음의 소계 — 카드(전체)와 나란히 읽히도록 표 맨 아래 고정 줄에 둔다
  const sub = useMemo(() => {
    let dc = 0;
    let provision = 0;
    let retention = 0;
    let cumulative = 0;
    // DC 로 넘어간 사람 옆에 붙는 '소급' 몫 — 누계 안에 든 값이라 따로 세어 밑줄에 적는다
    let cumulativeProvision = 0;
    let estimatedCount = 0;
    let settledCount = 0;
    let deptExemptCount = 0;
    for (const r of sorted) {
      // 합계 제외 부서(경영지원) — 카드와 같은 규칙으로 소계의 모든 합에서 뺀다
      if (r.totalsExempt) {
        deptExemptCount++;
        continue;
      }
      if (r.status === "DC") dc += r.amount;
      else if (r.status === "PROVISION") provision += r.amount;
      retention += r.retention;
      // 정산 완료자는 누계에서 뺀다 — 카드와 같은 규칙 (이미 지급·납입이 끝난 몫)
      if (r.settled) settledCount++;
      else {
        cumulative += r.cumulative;
        if (r.status === "DC") cumulativeProvision += r.cumulativeProvision;
      }
      if (r.estimatedMonths > 0) estimatedCount++;
    }
    return {
      dc,
      provision,
      retention,
      cumulative,
      cumulativeProvision,
      estimatedCount,
      settledCount,
      deptExemptCount,
    };
  }, [sorted]);

  return (
    <>
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <Card
          label="이번 달 DC 부담금"
          value={won(totals.dc)}
          sub={`${totals.dcCount}명 · 실제 납입`}
          tone="brand"
        />
        <Card
          label="이번 달 충당금"
          value={won(totals.provision)}
          sub={`${totals.provisionCount}명 · 근속 1년 미만`}
          tone="amber"
        />
        <Card
          label="적립 누계 (충당금+DC)"
          value={won(totals.cumulativeAll)}
          sub={
            "재직자가 지금까지 쌓은 몫" +
            (totals.deptExemptCount ? ` · 경영지원 ${totals.deptExemptCount}명 제외` : "") +
            (totals.settledCount ? ` · 정산 완료 ${totals.settledCount}명 제외` : "")
          }
          tone="amber"
        />
        <Card
          label="인센티브 퇴직유보금"
          value={won(totals.retention)}
          sub="별도 통장 송금분 (기존)"
          tone="slate"
        />
      </div>

      {(warnings.length > 0 || totals.unknownCount > 0 || totals.noPayrollCount > 0) && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 mb-4 space-y-1">
          {totals.unknownCount > 0 && (
            <div>
              ⚠ <b>{totals.unknownCount}명</b>은 근로시간표가 없어 <b>판정을 보류</b>했습니다 —
              주 소정근로시간을 모르면 초단시간(주 15시간 미만)인지 가릴 수 없습니다. 직원 정보에
              근로시간표를 넣어 주세요. <b>제외가 아니라 미판정</b>이므로 그대로 두면 적립이 빠집니다.
            </div>
          )}
          {totals.noPayrollCount > 0 && (
            <div>
              ⚠ 대상자 중 <b>{totals.noPayrollCount}명</b>은 이 달 급여가 아직 산정되지 않아 금액이
              0원입니다. 급여를 산정하면 자동으로 채워집니다.
            </div>
          )}
          {warnings.slice(0, 3).map((w) => (
            <div key={w}>⚠ {w}</div>
          ))}
          {warnings.length > 3 && <div className="text-amber-600">…외 {warnings.length - 3}건</div>}
        </div>
      )}

      <div className="card flex-1 min-h-0 flex flex-col overflow-hidden">
        <FilterBar
          shown={sorted.length}
          total={rows.length}
          onReset={reset}
          dirty={dirty}
          sort={sort}
          sortLabels={SORT_LABELS}
        >
          <input
            className="input py-1 text-xs w-40"
            placeholder="이름·사번 검색"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <FilterSelect
            label="부서"
            value={dept}
            onChange={setDept}
            options={depts.map((d) => ({ value: d, label: d }))}
          />
          <FilterSelect
            label="구분"
            value={status}
            onChange={setStatus}
            options={Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))}
          />
        </FilterBar>

        <div className="flex-1 min-h-0 overflow-auto">
          {/* `w-full` — 폭을 주지 않으면 표가 내용 폭만큼만 서서, 넓은 화면에서 카드 왼쪽에 몰리고 오른쪽이 빈다 */}
          <table className="w-full">
            <thead className="sticky-head">
              <SortHead sort={sort} onSort={toggle} />
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr
                  key={r.employeeId}
                  className="hover:bg-slate-50 cursor-pointer"
                  onClick={() => setOpen(r)}
                >
                  <td className="td whitespace-nowrap">
                    <Link
                      href={`/employees/${r.employeeId}`}
                      className="font-medium text-slate-700 hover:text-brand-600"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {r.name}
                    </Link>
                    <div className="text-[11px] text-slate-400">{r.empNo}</div>
                  </td>
                  <td className="td text-slate-500">{r.department ?? "—"}</td>
                  <td className="td text-slate-500">{r.paySchemeLabel}</td>
                  <td className="td text-slate-500 tnum">{r.hireDate}</td>
                  <td className="td text-slate-500 tnum">{r.serviceLabel}</td>
                  <td className="td text-right text-slate-500 tnum">
                    {r.status === "UNKNOWN" ? "—" : `${r.weeklyContractual}h`}
                  </td>
                  <td className="td">
                    <span className={`pill ${STATUS_TONE[r.status]}`} title={r.statusReason}>
                      {STATUS_LABEL[r.status]}
                    </span>
                  </td>
                  <td className="td text-right tnum text-slate-500">
                    {r.baseSource === "NONE" ? (
                      <span className="text-slate-300">급여 미산정</span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5">
                        {SOURCE_BADGE[r.baseSource].label && (
                          <span
                            className={`pill text-[10px] ${SOURCE_BADGE[r.baseSource].tone}`}
                            title={SOURCE_BADGE[r.baseSource].title}
                          >
                            {SOURCE_BADGE[r.baseSource].label}
                          </span>
                        )}
                        {won(r.base)}
                      </span>
                    )}
                    {/* 휴직·휴업으로 일할된 달 — 기준급여가 왜 달라졌는지가 표에서 바로 보여야 한다 */}
                    {r.unpaidNote && (
                      <div
                        className="text-[11px] text-amber-600 whitespace-nowrap"
                        title="이 달 정상 급여가 휴직·휴업만큼 역일수로 일할돼 산정기준 임금도 함께 달라졌습니다 (유급휴직 급여·휴업수당은 산정기준에 듭니다)"
                      >
                        {r.unpaidNote}
                      </div>
                    )}
                  </td>
                  <td className="td text-right tnum font-semibold text-slate-800">
                    {r.amount ? won(r.amount) : <span className="text-slate-300">—</span>}
                  </td>
                  <td className="td text-right tnum text-slate-500">
                    {r.retention ? won(r.retention) : <span className="text-slate-300">—</span>}
                  </td>
                  <td className="td text-right tnum text-slate-500">
                    <span className={r.settled ? "line-through text-slate-300" : ""}>
                      {r.cumulative ? won(r.cumulative) : <span className="text-slate-300">—</span>}
                    </span>
                    {r.settled && (
                      <div
                        className="text-[11px] text-emerald-600"
                        title="직원 정보의 '퇴직정산 완료' 가 체크된 직원 — 적립 누계 집계에서 빠집니다"
                      >
                        정산 완료 · 누계 제외
                      </div>
                    )}
                    {r.totalsExempt && (
                      <div
                        className="text-[11px] text-slate-400"
                        title="경영지원(원장·부원장)은 위 카드·소계의 모든 합계에서 빠집니다 — 개인별 수치는 그대로 보여줍니다"
                      >
                        경영지원 · 합계 제외
                      </div>
                    )}
                    {!r.settled && r.cumulativeProvision > 0 && r.status === "DC" && (
                      <div
                        className="text-[11px] text-amber-600"
                        title="DC 가입 전 기간에 쌓은 충당금 — 소급 납입 대상입니다"
                      >
                        소급 {won(r.cumulativeProvision)}
                      </div>
                    )}
                    {r.estimatedMonths > 0 && (
                      <div
                        className="text-[11px] text-slate-400"
                        title="급여 레코드가 없어 계약에서 추산한 달이 누계에 섞여 있습니다"
                      >
                        추산 {r.estimatedMonths}개월 포함
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {!sorted.length && (
                <tr>
                  <td className="td text-center text-slate-400 py-8" colSpan={11}>
                    해당하는 직원이 없습니다.
                  </td>
                </tr>
              )}
            </tbody>
            {sorted.length > 0 && (
              <tfoot className="sticky-foot">
                <tr>
                  <td className="td font-semibold text-slate-600" colSpan={8}>
                    {dirty ? "거른 묶음 소계" : "합계"}
                  </td>
                  <td className="td text-right tnum font-bold text-slate-800">
                    {won(sub.dc + sub.provision)}
                  </td>
                  <td className="td text-right tnum text-slate-600">{won(sub.retention)}</td>
                  {/* 누계도 합을 낸다 — 이 묶음이 지금까지 쌓아 둔 퇴직급여 전체다 */}
                  <td className="td text-right tnum font-bold text-slate-800">
                    {won(sub.cumulative)}
                    {sub.cumulativeProvision > 0 && (
                      <div
                        className="text-[11px] font-normal text-amber-600"
                        title="DC 가입 전 기간에 쌓은 충당금 — 소급 납입 대상입니다"
                      >
                        소급 {won(sub.cumulativeProvision)}
                      </div>
                    )}
                    {sub.estimatedCount > 0 && (
                      <div
                        className="text-[11px] font-normal text-slate-400"
                        title="급여 레코드가 없어 계약에서 추산한 달이 섞인 직원 수"
                      >
                        추산 포함 {sub.estimatedCount}명
                      </div>
                    )}
                    {sub.deptExemptCount > 0 && (
                      <div
                        className="text-[11px] font-normal text-slate-400"
                        title="경영지원(원장·부원장)은 모든 합계에서 빠집니다"
                      >
                        경영지원 {sub.deptExemptCount}명 제외
                      </div>
                    )}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {open && <DetailPanel row={open} year={year} month={month} onClose={() => setOpen(null)} />}
    </>
  );
}

function SortHead({ sort, onSort }: { sort: any; onSort: (k: string) => void }) {
  return (
    <tr>
      <SortTh label="성명" sortKey="name" sort={sort} onSort={onSort} />
      <SortTh label="부서" sortKey="department" sort={sort} onSort={onSort} />
      <SortTh label="급여형태" sortKey="payScheme" sort={sort} onSort={onSort} />
      <SortTh label="입사일" sortKey="hireDate" sort={sort} onSort={onSort} />
      <SortTh label="근속" sortKey="service" sort={sort} onSort={onSort} />
      <SortTh label="주 소정" sortKey="hours" sort={sort} onSort={onSort} align="right" />
      <SortTh label="구분" sortKey="status" sort={sort} onSort={onSort} />
      <SortTh
        label="산정기준 임금"
        sortKey="base"
        sort={sort}
        onSort={onSort}
        align="right"
        title="계약서에 합의된 월 급여총액 — 포괄임금 약정 시간외·야간은 포함, 상여·인센티브·그 달 발생한 오버타임은 제외 (설정에 따라 다름). 경업금지 보상금은 근로의 대가가 아니라 언제나 제외"
      />
      <SortTh label="이번 달 적립" sortKey="amount" sort={sort} onSort={onSort} align="right" />
      <SortTh
        label="인센티브 유보금"
        sortKey="retention"
        sort={sort}
        onSort={onSort}
        align="right"
        title="인센티브 원천액의 1/12 — 별도 통장으로 송금하는 기존 적립분"
      />
      <SortTh label="누계" sortKey="cumulative" sort={sort} onSort={onSort} align="right" />
    </tr>
  );
}

function Card({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub: string;
  tone: "brand" | "amber" | "slate";
}) {
  const tones = {
    brand: "bg-brand-50 border-brand-100 text-brand-700",
    amber: "bg-amber-50 border-amber-100 text-amber-700",
    slate: "bg-slate-50 border-slate-200 text-slate-600",
  };
  return (
    <div className={`rounded-xl border p-4 ${tones[tone]}`}>
      <div className="text-xs opacity-80">{label}</div>
      <div className="text-xl font-bold tnum mt-1">{value}</div>
      <div className="text-[11px] opacity-70 mt-0.5">{sub}</div>
    </div>
  );
}

/** 한 사람의 산정 근거 — 무엇을 넣고 무엇을 뺐는지 그대로 펼친다 */
function DetailPanel({
  row,
  year,
  month,
  onClose,
}: {
  row: SeveranceRow;
  year: number;
  month: number;
  onClose: () => void;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [base, setBase] = useState(String(row.base || ""));
  const [note, setNote] = useState(row.baseSource === "MANUAL" ? row.baseNote : "");

  async function save() {
    setBusy(true);
    setErr("");
    const res = await fetch("/api/severance/base", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ employeeId: row.employeeId, year, month, base: Number(base), note }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(j.error || "저장하지 못했습니다.");
    onClose();
    router.refresh();
  }

  async function clear() {
    if (!confirm("지정을 해제하고 그 달 급여(또는 추산값) 기준으로 되돌릴까요?")) return;
    setBusy(true);
    setErr("");
    const res = await fetch(
      `/api/severance/base?employeeId=${row.employeeId}&year=${year}&month=${month}`,
      { method: "DELETE" }
    );
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(j.error || "해제하지 못했습니다.");
    onClose();
    router.refresh();
  }

  const accrues = row.status === "DC" || row.status === "PROVISION";

  return (
    <div className="fixed inset-0 bg-black/30 z-50 flex items-start justify-center p-4 overflow-y-auto">
      <div className="card w-full max-w-lg my-8 p-6">
        <div className="flex items-start justify-between mb-4">
          <div>
            <h2 className="font-bold text-slate-800 text-lg">
              {row.name} · {year}년 {month}월
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {row.paySchemeLabel} · 입사 {row.hireDate} · 근속 {row.serviceLabel}
            </p>
          </div>
          <button className="btn-ghost" onClick={onClose}>
            닫기
          </button>
        </div>

        <div className={`rounded-lg p-3 text-sm mb-4 ${STATUS_TONE[row.status]}`}>
          <b>{STATUS_LABEL[row.status]}</b>
          <div className="text-xs mt-1 opacity-90">{row.statusReason}</div>
        </div>

        {row.baseSource === "NONE" ? (
          <p className="text-sm text-slate-500 mb-4">
            이 달 급여가 아직 산정되지 않았습니다. 급여를 산정하면 적립액이 자동으로 채워집니다.
            급여와 무관하게 기준급여를 직접 정하려면 아래에서 지정하세요.
          </p>
        ) : (
          <>
            {row.baseSource === "PAYROLL" ? (
              <table className="w-full text-sm mb-4">
                <tbody>
                  {row.included.map(([label, v]) => (
                    <tr key={label} className="border-b border-slate-100">
                      <td className="py-1.5 text-slate-500">{label}</td>
                      <td className="py-1.5 text-right tnum">{won(v)}</td>
                    </tr>
                  ))}
                  <tr className="border-b-2 border-slate-200">
                    <td className="py-1.5 font-semibold">산정기준 임금</td>
                    <td className="py-1.5 text-right tnum font-semibold">{won(row.base)}</td>
                  </tr>
                  <tr>
                    <td className="py-2 font-semibold text-brand-700">
                      ÷ 12 = {row.status === "DC" ? "DC 부담금" : "충당금"}
                    </td>
                    <td className="py-2 text-right tnum font-bold text-brand-700 text-base">
                      {won(row.amount)}
                    </td>
                  </tr>
                </tbody>
              </table>
            ) : (
              // 지정·추산값은 항목별 내역이 없다 — 금액과 근거만 보여준다
              <div
                className={`rounded-lg border p-3 mb-4 ${
                  row.baseSource === "MANUAL"
                    ? "bg-violet-50 border-violet-200"
                    : "bg-amber-50 border-amber-200"
                }`}
              >
                <div className="flex justify-between items-baseline">
                  <span className="text-sm font-semibold text-slate-700">
                    산정기준 임금 ({row.baseSource === "MANUAL" ? "관리자 지정" : "계약 추산"})
                  </span>
                  <span className="tnum font-semibold">{won(row.base)}</span>
                </div>
                <div className="flex justify-between items-baseline mt-1">
                  <span className="text-sm font-semibold text-brand-700">
                    ÷ 12 = {row.status === "DC" ? "DC 부담금" : "충당금"}
                  </span>
                  <span className="tnum font-bold text-brand-700 text-base">{won(row.amount)}</span>
                </div>
                {row.baseNote && (
                  <p className="text-[11px] text-slate-500 mt-2 leading-relaxed">{row.baseNote}</p>
                )}
              </div>
            )}

            {row.excluded.length > 0 && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs mb-4">
                <div className="font-semibold text-slate-600 mb-1.5">산정기준에서 뺀 항목</div>
                {row.excluded.map(([label, v, why]) => (
                  <div key={label} className="flex justify-between gap-3 py-0.5">
                    <span className="text-slate-500">
                      {label} <span className="text-slate-400">({why})</span>
                    </span>
                    <span className="tnum text-slate-400">{won(v)}</span>
                  </div>
                ))}
              </div>
            )}

            {row.warning && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 mb-4">
                ⚠ {row.warning}
              </div>
            )}

            {/* 휴직·휴업으로 달라진 달 — 왜 달라졌는지와, 달리 쌓아야 하는 기간이면 어떻게 하는지를 함께 적는다 */}
            {row.unpaidNote && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 mb-4 leading-relaxed">
                <b>{row.unpaidNote}</b> — 이 달 정상 급여가 역일수로 일할돼 산정기준 임금이 그만큼 달라졌습니다
                (유급휴직 급여·휴업수당은 산정기준에 듭니다).
                <div className="mt-1.5 text-amber-700">{UNPAID_SEVERANCE_NOTE}</div>
              </div>
            )}
          </>
        )}

        {/* 기준급여 직접 지정 — 추산이 틀렸거나 계약에 안 잡히는 사정이 있을 때 */}
        {accrues && (
          <div className="rounded-lg border border-slate-200 p-3 mb-4">
            {!editing ? (
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-slate-500 leading-relaxed">
                  {row.baseSource === "MANUAL"
                    ? "이 달은 관리자가 지정한 기준급여를 쓰고 있습니다 (그 달 급여보다 우선)."
                    : "추산이 틀렸거나 계약에 안 잡히는 사정이 있으면 기준급여를 직접 정할 수 있습니다."}
                </span>
                <div className="flex gap-2 shrink-0">
                  {row.baseSource === "MANUAL" && (
                    <button className="btn-ghost text-red-500" onClick={clear} disabled={busy}>
                      지정 해제
                    </button>
                  )}
                  <button className="btn-outline" onClick={() => setEditing(true)}>
                    기준급여 수정
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <label className="text-xs block">
                  <span className="text-slate-500">
                    기준급여 (원) — {year}년 {month}월
                  </span>
                  <input
                    type="number"
                    step="1000"
                    className="input py-1 text-sm mt-0.5"
                    value={base}
                    onChange={(e) => setBase(e.target.value)}
                  />
                </label>
                <label className="text-xs block">
                  <span className="text-slate-500">사유 (선택)</span>
                  <input
                    className="input py-1 text-sm mt-0.5"
                    placeholder="예: 세무사 확인분으로 정정"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  지정하면 <b>그 달 급여 레코드보다 우선</b>합니다. 나중에 급여를 정정해도 이
                  금액에 묶이므로, 필요가 없어지면 <b>지정 해제</b>로 되돌려 주세요. 월 적립액 ={" "}
                  {won(Math.round((Number(base) || 0) / 12))}
                </p>
                {err && <p className="text-xs text-red-600">{err}</p>}
                <div className="flex justify-end gap-2">
                  <button className="btn-ghost" onClick={() => setEditing(false)} disabled={busy}>
                    취소
                  </button>
                  <button className="btn-primary" onClick={save} disabled={busy}>
                    {busy ? "저장 중…" : "지정 저장"}
                  </button>
                </div>
              </div>
            )}
            {!editing && err && <p className="text-xs text-red-600 mt-2">{err}</p>}
          </div>
        )}

        <div className="rounded-lg border border-slate-200 p-3 text-xs space-y-1">
          <Line label="충당금 누계 (근속 1년 미만분)" value={won(row.cumulativeProvision)} />
          <Line label="DC 부담금 누계" value={won(row.cumulativeDc)} />
          <Line label="합계" value={won(row.cumulative)} bold />
          {row.retention > 0 && (
            <Line label="이 달 인센티브 퇴직유보금 (별도 통장)" value={won(row.retention)} />
          )}
          {row.cumulativeProvision > 0 && (
            <p className="text-slate-400 pt-1 leading-relaxed">
              계속근로가 1년을 넘기면 퇴직급여는 <b>입사일부터 전체 기간</b>에 대해 지급 의무가
              생깁니다(근로자퇴직급여보장법 §8①). 위 충당금 누계가 <b>DC 가입 시 소급 납입할 몫</b>
              입니다.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function Line({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${bold ? "font-semibold text-slate-700" : ""}`}>
      <span className={bold ? "" : "text-slate-500"}>{label}</span>
      <span className="tnum">{value}</span>
    </div>
  );
}
