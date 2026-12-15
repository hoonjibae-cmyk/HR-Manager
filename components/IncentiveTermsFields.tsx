"use client";

import {
  MAX_INCENTIVE_TIERS,
  normalizeTiers,
  tierRangeLabel,
  tiersError,
} from "@/lib/incentive-tiers";

/** 폼이 들고 있는 구간표 한 줄 — 입력 중인 글자 그대로 */
export interface TierRowInput {
  from: string;
  amount: string;
}

export interface IncentiveTermsValue {
  incThreshold: string | number;
  incPerStudent: string | number;
  incRevenuePercent: string | number;
  /** "" = 담당 원생, "ACADEMY" = 학원 전체 */
  incScope: string;
  /** "SNAPSHOT15" | "WEIGHTED" */
  incCountMethod: string;
  /** "LINEAR" = 초과 인원 × 기준금액, "TIERS" = 구간표 */
  incMode: string;
  incTiers: TierRowInput[];
}

/** 저장된 계약 → 폼의 처음 값. 구간표가 있으면 구간표 방식으로 연다 */
export function incentiveFormInitial(c: {
  incScope?: string | null;
  incCountMethod?: string | null;
  incTiers?: unknown;
}): Pick<IncentiveTermsValue, "incScope" | "incCountMethod" | "incMode" | "incTiers"> {
  const tiers = normalizeTiers(c.incTiers);
  const academy = c.incScope === "ACADEMY";
  return {
    incScope: academy ? "ACADEMY" : "",
    // 학원 전체는 예전부터 '매월 15일' 이 기본값이고, 담당 원생은 '회차 비례' 가 기본값이다
    incCountMethod: c.incCountMethod === "SNAPSHOT15" || c.incCountMethod === "WEIGHTED" ? c.incCountMethod : academy ? "SNAPSHOT15" : "WEIGHTED",
    incMode: tiers ? "TIERS" : "LINEAR",
    incTiers: tiers ? tiers.map((t) => ({ from: String(t.from), amount: String(t.amount) })) : [{ from: "", amount: "" }],
  };
}

/** 폼의 값 → API 에 보낼 값. 구간표 방식이 아니면 구간표를 비운다(null) */
export function incentivePayload(f: IncentiveTermsValue) {
  const tiers = f.incMode === "TIERS" ? f.incTiers : null;
  return {
    incThreshold: f.incMode === "TIERS" || f.incThreshold === "" ? null : Number(f.incThreshold),
    incPerStudent: f.incMode === "TIERS" || f.incPerStudent === "" ? null : Number(f.incPerStudent),
    incRevenuePercent: f.incRevenuePercent === "" ? null : Number(f.incRevenuePercent) / 100,
    incScope: f.incScope || null,
    incCountMethod: f.incCountMethod || null,
    incTiers: tiers,
  };
}

/** 저장 전에 화면이 먼저 거르는 검사 — 서버와 같은 함수(tiersError)에 '구간표인데 줄이 없음' 만 더한다 */
export function incentiveFormError(f: IncentiveTermsValue): string | null {
  if (f.incMode !== "TIERS") return null;
  const problem = tiersError(f.incTiers);
  if (problem) return problem;
  if (!normalizeTiers(f.incTiers)) return "구간표에 구간을 한 줄 이상 넣어 주세요.";
  return null;
}

function Cell({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "col-span-full" : undefined}>
      <label className="label">{label}</label>
      {children}
    </div>
  );
}

/**
 * 월급+인센티브 계약의 인센티브 조건 — 신규 계약 작성과 조건 수정이 같은 칸을 쓴다.
 * 부모의 2칸 그리드 안에 그대로 놓인다(구간표만 한 줄을 통째로 쓴다).
 */
export default function IncentiveTermsFields({
  value: f,
  set,
  perStudentLabel = "초과 1명당 금액 (원)",
}: {
  value: IncentiveTermsValue;
  set: (key: string, value: any) => void;
  perStudentLabel?: string;
}) {
  const academy = f.incScope === "ACADEMY";
  const snapshot = f.incCountMethod === "SNAPSHOT15";
  const tiers = f.incMode === "TIERS";
  const rows = f.incTiers.length ? f.incTiers : [{ from: "", amount: "" }];
  const setRow = (i: number, key: keyof TierRowInput, v: string) =>
    set(
      "incTiers",
      rows.map((r, j) => (j === i ? { ...r, [key]: v } : r))
    );
  const problem = tiers ? tiersError(rows) : null;
  const sorted = tiers && !problem ? normalizeTiers(rows) : null;
  const who = academy ? "학원 전체 재원생" : "담당 원생";

  return (
    <>
      {/* 산정 대상 — 교수부장은 담당 원생이 아니라 학원 전체 재원생 기준. 별지 제1·3조 문구가 갈린다 */}
      <Cell label="인센티브 산정 대상">
        <select
          className="input"
          value={f.incScope}
          onChange={(e) => {
            set("incScope", e.target.value);
            // 대상을 바꾸면 그 대상의 기본 방식으로 맞춘다(학원 전체 = 매월 15일, 담당 원생 = 회차 비례)
            set("incCountMethod", e.target.value === "ACADEMY" ? "SNAPSHOT15" : "WEIGHTED");
          }}
        >
          <option value="">담당 원생 기준 (강사)</option>
          <option value="ACADEMY">학원 전체 재원생 기준 (교수부장)</option>
        </select>
      </Cell>
      <Cell label="인원 산정 방식">
        <select className="input" value={f.incCountMethod} onChange={(e) => set("incCountMethod", e.target.value)}>
          <option value="SNAPSHOT15">매월 15일 현재 인원 (학생카드에서 자동 수신)</option>
          <option value="WEIGHTED">가중인원 (수업 회차 비례 · 명단)</option>
        </select>
      </Cell>
      {snapshot && (
        <p className="col-span-full -mt-1 text-xs text-slate-500 break-keep">
          매월 15일의 {who} 수를 학생카드에서 받아 그 달 인센티브를 자동으로 산정합니다. 15일이 지나면(16일부터) 자동으로 받아 오고,
          급여 화면의 「학생카드 15일자 인원」에서 받은 인원과 명단을 확인할 수 있습니다.
        </p>
      )}

      <Cell label="인센티브 산정 방법" wide>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          <label className="inline-flex items-center gap-1.5 break-keep">
            <input type="radio" checked={!tiers} onChange={() => set("incMode", "LINEAR")} />
            기준 인원 초과 1명당 금액
          </label>
          <label className="inline-flex items-center gap-1.5 break-keep">
            <input type="radio" checked={tiers} onChange={() => set("incMode", "TIERS")} />
            구간표 (인원 구간별 정액)
          </label>
        </div>
      </Cell>

      {!tiers && (
        <>
          <Cell label="인센티브 기준 학생수">
            <input type="number" className="input" value={f.incThreshold} onChange={(e) => set("incThreshold", e.target.value)} />
          </Cell>
          <Cell label={perStudentLabel}>
            <input type="number" className="input" value={f.incPerStudent} onChange={(e) => set("incPerStudent", e.target.value)} />
          </Cell>
        </>
      )}

      {tiers && (
        <div className="col-span-full rounded border border-slate-200 bg-slate-50/60 p-3">
          <p className="text-xs text-slate-600 break-keep">
            줄마다 「몇 명 이상이면 그 달 인센티브가 얼마인지」를 적습니다. 구간은 <b>그 인원 이상 ~ 다음 줄의 인원 미만</b>이고,
            첫 줄에 못 미치면 인센티브가 없습니다. 금액은 1명당 금액이 아니라 <b>그 구간의 월 인센티브 총액</b>입니다.
            「40명 초과」로 정한 계약은 41명 이상으로 적습니다.
          </p>
          <div className="mt-2 space-y-1.5">
            {rows.map((r, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  className="input w-24"
                  placeholder="인원"
                  aria-label={`${i + 1}번째 구간 인원(이상)`}
                  value={r.from}
                  onChange={(e) => setRow(i, "from", e.target.value)}
                />
                <span className="text-sm text-slate-600 whitespace-nowrap">명 이상 →</span>
                <input
                  type="number"
                  min="0"
                  className="input w-36"
                  placeholder="금액"
                  aria-label={`${i + 1}번째 구간 금액(원)`}
                  value={r.amount}
                  onChange={(e) => setRow(i, "amount", e.target.value)}
                />
                <span className="text-sm text-slate-600">원</span>
                {rows.length > 1 && (
                  <button
                    type="button"
                    className="text-xs text-slate-500 hover:text-red-600 whitespace-nowrap"
                    onClick={() => set("incTiers", rows.filter((_, j) => j !== i))}
                  >
                    줄 삭제
                  </button>
                )}
              </div>
            ))}
          </div>
          {rows.length < MAX_INCENTIVE_TIERS && (
            <button
              type="button"
              className="mt-2 text-xs text-indigo-700 hover:underline"
              onClick={() => set("incTiers", [...rows, { from: "", amount: "" }])}
            >
              ＋ 구간 추가
            </button>
          )}
          {problem && <p className="mt-2 text-xs text-red-600 break-keep">{problem}</p>}
          {sorted && (
            <ul className="mt-2 text-xs text-slate-700 space-y-0.5">
              {sorted.map((t, i) => (
                <li key={i} className="break-keep">
                  {who} {tierRangeLabel(sorted, i)} → <b>{t.amount.toLocaleString("ko-KR")}원</b>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <Cell label="매출 비율 인센티브 (%)">
        <input
          type="number"
          step="0.1"
          className="input"
          placeholder="없으면 비움"
          value={f.incRevenuePercent}
          onChange={(e) => set("incRevenuePercent", e.target.value)}
        />
      </Cell>
    </>
  );
}
