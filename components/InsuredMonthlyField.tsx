"use client";

import {
  insuredMonthlyError,
  insuredMonthlyTotal,
  insuredMonthlyWarning,
  insuredWageDiff,
  INSURED_MONTHLY_NOTE,
} from "@/lib/insured-wage";

/**
 * 4대보험 기준 월 급여 총액 입력 — **교수부의 3.3%(사업소득) 월급제·월급+인센티브 근로계약**에서만 쓴다
 * (`insuredMonthlyApplies` — lib/insured-wage.ts. 다른 부서·4대보험·시급제·위탁 계약에는 이 칸이 나오지 않는다).
 * 조교팀 시급제의 `InsuredWageField`(4대보험 기준 시급)와 같은 틀의 월급제 짝이다(v1.78.0).
 *
 * 위의 「월 급여 총액」 칸은 3.3% 로 받는 금액이다. 여기 넣은 금액은 근로계약서 제4조 ① 의 임금 항목 표 아래에
 * 「위 기준급여는 3.3% 기준 월 지급 총액이다. … 4대보험에 가입(전환)하는 경우 또는 사유를 불문하고 4대보험이
 * 소급하여 적용되는 경우에는 위 금액이 아니라 아래의 4대보험 기준 월 지급 총액을 기준급여로 하여 진행한다」와 함께 찍힌다.
 * **급여 산정에는 쓰지 않는다** — 4대보험으로 전환하면 세무구분을 바꾼 새 계약의 월 급여 총액으로 적는다.
 * 새 계약(onSkip 이 있음)에서는 필수다 — 비워 두려면 '적지 않음' 을 직접 체크해야 한다. 조건 수정(onSkip 없음)은
 * 막지 않고 알리기만 한다(이미 서명한 옛 계약의 오타 정정까지 막지 않게).
 * 검사는 서버와 같은 함수를 쓴다 — 화면이 통과시킨 값을 서버가 거절하지 않게.
 */
export default function InsuredMonthlyField({
  value,
  onChange,
  baseWage,
  positionAllow,
  skip,
  onSkip,
}: {
  value: string | number;
  onChange: (v: string) => void;
  /** 위의 월 급여 총액 칸(3.3% 로 받는 금액) — 두 금액의 차이를 미리 보여 준다 */
  baseWage: string | number;
  /** 직책수당 — 계약서는 두 금액 모두 직책수당을 더한 기준급여 꼴로 찍는다 */
  positionAllow?: string | number;
  /** 새 계약만 — 문구 없이 저장(이미 서명한 옛 계약을 옮겨 적는 경우 등) */
  skip?: boolean;
  onSkip?: (v: boolean) => void;
}) {
  const amount = Number(value) || 0;
  const base = Number(baseWage) || 0;
  const position = Math.max(Number(positionAllow) || 0, 0);
  const error = insuredMonthlyError(value === "" ? null : value);
  const diff = !error ? insuredWageDiff(base, amount) : null;
  const warning = !error ? insuredMonthlyWarning(base, amount) : null;
  const won = (n: number) => Math.round(n).toLocaleString();
  const missing = !(amount > 0);
  const warn = missing && !skip;

  return (
    <div className={`border rounded-lg p-3 ${warn ? "border-amber-300 bg-amber-50/60" : "border-slate-200"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="label text-[11px] mb-0 break-keep">4대보험 기준 월 급여 총액 (원)</span>
        <span className="pill bg-brand-100 text-brand-700 whitespace-nowrap">{onSkip ? "교수부 3.3% 필수" : "교수부 3.3% 전용"}</span>
      </div>
      <input
        type="number"
        min={0}
        step={10000}
        className="input mt-1"
        placeholder="예: 3600000"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <p className="text-[11px] text-slate-500 mt-1 leading-relaxed break-keep">
        위의 월 급여 총액은 <b>3.3%(사업소득)로 받는 금액</b>입니다. 여기 넣은 금액이 근로계약서 제4조에 「4대보험에
        가입(전환)하는 경우 또는 4대보험이 <b>소급하여 적용</b>되는 경우에는 위 금액이 아니라 아래의 금액으로 진행한다」와
        함께 <b>4대보험 기준 월 지급 총액</b>으로 찍힙니다. 위 칸과 같은 기준(식대·차량유지비·경업금지 보상금 포함,
        직책수당 제외)으로 넣으세요. 급여 산정에는 쓰지 않습니다 — 4대보험으로 전환하면 세무구분을 4대보험으로 바꾼 새
        계약의 월 급여 총액에 이 금액을 적습니다.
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
          {position > 0 && (
            <span className="block text-slate-500">
              계약서에는 직책수당 {won(position)}원을 더한 기준급여로 찍힙니다 — 3.3% 기준 {won(base + position)}원 · 4대보험
              기준 <b>{won(insuredMonthlyTotal(amount, position))}원</b>
            </span>
          )}
        </p>
      )}
      {warning && <p className="text-[11px] text-amber-700 mt-1 break-keep">{warning}</p>}
      <p className="text-[11px] text-slate-400 mt-1 leading-relaxed break-keep">{INSURED_MONTHLY_NOTE}</p>
      {missing && onSkip && (
        <label className="flex items-start gap-2 text-[11px] text-slate-600 mt-2 cursor-pointer">
          <input type="checkbox" className="mt-0.5" checked={!!skip} onChange={(e) => onSkip(e.target.checked)} />
          <span className="break-keep">
            이번 계약에는 4대보험 기준 월 급여 총액을 적지 않음{" "}
            <span className="text-slate-400">(이미 서명한 옛 계약을 옮겨 적는 경우 등 — 작업 이력에 남습니다)</span>
          </span>
        </label>
      )}
      {warn && (
        <p className="text-[11px] text-amber-700 mt-1 break-keep">
          {onSkip
            ? "교수부의 3.3% 계약서에는 4대보험이 적용될 때의 월 지급 총액이 들어가야 합니다 — 금액을 넣어 주세요."
            : "비워 두면 이 계약서에는 4대보험 기준 월 지급 총액 문구가 들어가지 않습니다 — 서명 전인 계약이면 금액을 넣으세요."}
        </p>
      )}
    </div>
  );
}
