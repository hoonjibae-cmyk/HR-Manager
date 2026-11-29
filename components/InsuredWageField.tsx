"use client";

import {
  insuredWageError,
  insuredWageDiff,
  insuredWageWarning,
  INSURED_WAGE_NOTE,
} from "@/lib/insured-wage";

/**
 * 4대보험 기준 시급 입력 — **3.3%(사업소득)로 맺는 시급제 근로계약**에서만 쓴다(lib/insured-wage.ts).
 *
 * 위의 「시급」 칸은 3.3% 기준 시급이다. 여기 넣은 금액은 근로계약서 제4조 ① 아래에
 * 「위 시급은 3.3% 기준 시급이며 4대보험으로 진행할 경우의 시급은 아래 기준을 따른다」와 함께 찍힌다.
 * **급여 산정에는 쓰지 않는다** — 4대보험으로 전환하면 세무구분을 바꾼 새 계약의 시급으로 적는다.
 * 조교팀은 필수다 — 새 계약(onSkip 이 있음)에서 비워 두려면 '적지 않음' 을 직접 체크해야 한다.
 * 검사는 서버와 같은 함수를 쓴다 — 화면이 통과시킨 값을 서버가 거절하지 않게.
 */
export default function InsuredWageField({
  value,
  onChange,
  baseWage,
  required,
  skip,
  onSkip,
}: {
  value: string | number;
  onChange: (v: string) => void;
  /** 위의 시급 칸(3.3% 기준 시급) — 두 시급의 차이를 미리 보여 준다 */
  baseWage: string | number;
  /** 조교팀의 3.3% 시급제 근로계약 */
  required: boolean;
  /** 새 계약만 — 문구 없이 저장(이미 서명한 옛 계약을 옮겨 적는 경우 등) */
  skip?: boolean;
  onSkip?: (v: boolean) => void;
}) {
  const amount = Number(value) || 0;
  const base = Number(baseWage) || 0;
  const error = insuredWageError(value === "" ? null : value);
  const diff = !error ? insuredWageDiff(base, amount) : null;
  const warning = !error ? insuredWageWarning(base, amount) : null;
  const won = (n: number) => Math.round(n).toLocaleString();
  const missing = required && !(amount > 0);
  const warn = missing && !skip;

  return (
    <div className={`border rounded-lg p-3 ${warn ? "border-amber-300 bg-amber-50/60" : "border-slate-200"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="label text-[11px] mb-0">4대보험 기준 시급 (원)</span>
        {required ? (
          <span className="pill bg-brand-100 text-brand-700">조교팀 필수</span>
        ) : (
          <span className="text-[11px] text-slate-400">선택 — 비우면 계약서에 그 문구가 들어가지 않습니다</span>
        )}
      </div>
      <input
        type="number"
        min={0}
        step={10}
        className="input mt-1"
        placeholder={required ? "예: 11000" : "없으면 비움"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <p className="text-[11px] text-slate-500 mt-1 leading-relaxed break-keep">
        위의 시급은 <b>3.3%(사업소득) 기준 시급</b>입니다. 여기 넣은 금액이 근로계약서 제4조에 「위 시급은 3.3% 기준
        시급이며 4대보험으로 진행할 경우의 시급은 아래 기준을 따른다」와 함께 <b>4대보험 기준 시급</b>으로 찍힙니다.
        급여 산정에는 쓰지 않습니다 — 4대보험으로 전환하면 세무구분을 4대보험으로 바꾼 새 계약에 이 시급을 적습니다.
      </p>
      {error && <p className="text-[11px] text-red-600 mt-1 break-keep">{error}</p>}
      {diff && (
        <p className="text-[11px] text-slate-600 mt-1 tnum break-keep">
          3.3% 기준 {won(base)}원 → 4대보험 기준 <b>{won(amount)}원</b>{" "}
          <span className="text-slate-400">
            ({diff.diff > 0 ? "+" : ""}
            {won(diff.diff)}원 · {diff.pct > 0 ? "+" : ""}
            {diff.pct}%)
          </span>
        </p>
      )}
      {warning && <p className="text-[11px] text-amber-700 mt-1 break-keep">{warning}</p>}
      <p className="text-[11px] text-slate-400 mt-1 leading-relaxed break-keep">{INSURED_WAGE_NOTE}</p>
      {missing && onSkip && (
        <label className="flex items-start gap-2 text-[11px] text-slate-600 mt-2 cursor-pointer">
          <input type="checkbox" className="mt-0.5" checked={!!skip} onChange={(e) => onSkip(e.target.checked)} />
          <span className="break-keep">
            이번 계약에는 4대보험 기준 시급을 적지 않음{" "}
            <span className="text-slate-400">(이미 서명한 옛 계약을 옮겨 적는 경우 등 — 작업 이력에 남습니다)</span>
          </span>
        </label>
      )}
      {warn && (
        <p className="text-[11px] text-amber-700 mt-1 break-keep">
          {onSkip
            ? "조교팀의 3.3% 계약서에는 4대보험으로 진행할 때의 시급이 들어가야 합니다 — 금액을 넣어 주세요."
            : "비워 두면 이 계약서에는 4대보험 기준 시급 문구가 들어가지 않습니다 — 조교팀 계약이면 금액을 넣으세요."}
        </p>
      )}
    </div>
  );
}
