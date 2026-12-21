"use client";

import {
  PROBATION_WAGE_MIN_NOTE,
  PROBATION_WAGE_SIGNED_NOTE,
  probationWageError,
  probationWageLabel,
  probationWagePreview,
  type ProbationWageTerms,
} from "@/lib/probation-pay";

/** 수습이 끝난 다음 날(YYYY-MM-DD) — 원래 급여가 적용되기 시작하는 날 */
function dayAfter(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() + 86400000).toISOString().slice(0, 10);
}

/** 눌러서 금액을 채우는 비율 — 원래 급여의 몇 % (금액이 저장되고 비율은 저장되지 않는다) */
const QUICK_PERCENTS = [90, 80, 70];

/**
 * 수습기간 급여 입력 — 수습이 있는 월급제·월급+인센티브·시급제 근로계약에서만 쓴다(lib/probation-pay.ts).
 *
 * 체크하고 금액을 넣으면 근로계약서 제1조·제4조에 수습기간 급여가 적히고, 급여는 수습 마지막 날까지 이 금액으로,
 * 그 다음 날부터 원래 급여로 산정된다(수습이 한 달의 중간에 끝나면 날짜로 일할). 비워 두면 예전처럼 수습기간에도
 * 같은 급여(계약서 「수습기간 중 급여는 100% 지급한다」)다.
 * 계산(미리보기·검사)은 서버·계약서와 같은 함수를 쓴다 — 화면이 통과시킨 값을 서버가 거절하지 않게.
 */
export default function ProbationPayField({
  on,
  onToggle,
  value,
  onChange,
  terms,
  endYmd,
  signedNote,
}: {
  /** 「수습기간 급여를 다르게 정함」 체크 */
  on: boolean;
  onToggle: (v: boolean) => void;
  value: string | number;
  onChange: (v: string) => void;
  /** 수습기간에도 그대로인 계약 조건(원래 급여·식대·보상금·약정시간·근로시간표) */
  terms: ProbationWageTerms;
  /** 수습 마지막 날 — 시작일을 아직 안 넣었으면 null */
  endYmd?: string | null;
  /** 이미 만든 계약을 고치는 화면 — 서명본과 달라질 수 있다는 주의를 띄운다 */
  signedNote?: boolean;
}) {
  const hourly = terms.payScheme === "HOURLY";
  const label = probationWageLabel(terms.payScheme);
  const regular = Math.round(Number(terms.baseWage) || 0);
  const amount = Number(value) || 0;
  const error = on ? probationWageError(terms, value === "" ? null : value) : null;
  const p = on && amount > 0 && !error ? probationWagePreview(terms, amount) : null;
  const won = (n: number) => Math.round(n).toLocaleString();
  const after = endYmd ? dayAfter(endYmd) : "";
  const missing = on && value === "";

  return (
    <div className={`border rounded-lg p-3 ${missing ? "border-amber-300 bg-amber-50/60" : "border-slate-200"}`}>
      <label className="flex items-start gap-2 cursor-pointer">
        <input type="checkbox" className="w-4 h-4 mt-0.5" checked={on} onChange={(e) => onToggle(e.target.checked)} />
        <span className="break-keep">
          <span className="font-semibold text-slate-700">수습기간 급여를 원래 급여와 다르게 정함</span>{" "}
          <span className="text-[11px] text-slate-400">
            (끄면 수습기간에도 같은 급여 — 계약서에 「수습기간 중 급여는 100% 지급한다」)
          </span>
        </span>
      </label>
      {on && (
        <div className="mt-2">
          <span className="label text-[11px] mb-0">{label} (원)</span>
          <div className="flex flex-wrap items-center gap-2 mt-1">
            <input
              type="number"
              min={0}
              step={hourly ? 10 : 10000}
              className="input w-48"
              placeholder={hourly ? "예: 10800" : "예: 2700000"}
              value={value}
              onChange={(e) => onChange(e.target.value)}
            />
            {regular > 0 &&
              QUICK_PERCENTS.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  className="text-[11px] px-2 py-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                  title={`원래 ${hourly ? "시급" : "월 급여 총액"}의 ${pct}% = ${won(Math.round((regular * pct) / 100))}원`}
                  onClick={() => onChange(String(Math.round((regular * pct) / 100)))}
                >
                  {pct}%
                </button>
              ))}
          </div>
          <p className="text-[11px] text-slate-500 mt-1 leading-relaxed break-keep">
            {hourly ? (
              <>수습기간의 <b>시급</b>입니다.</>
            ) : (
              <>
                수습기간의 <b>월 급여 총액</b>입니다 — 위의 「월 급여 총액」과 같은 기준(식대·차량유지비·경업금지 보상금 포함,
                직책수당 제외)으로 넣습니다. 식대·보상금·직책수당·약정시간은 수습기간에도 그대로입니다.
              </>
            )}{" "}
            근로계약서 제1조·제4조에 적히고, 급여는{" "}
            {endYmd ? (
              <>
                수습 마지막 날(<b className="tnum whitespace-nowrap">{endYmd}</b>)까지 이 금액으로,{" "}
                <b className="tnum whitespace-nowrap">{after}</b>부터 원래 급여로
              </>
            ) : (
              <>수습 마지막 날까지 이 금액으로, 그 다음 날부터 원래 급여로</>
            )}{" "}
            자동 산정됩니다(수습이 한 달의 중간에 끝나면 날짜로 일할).
          </p>
          {missing && (
            <p className="text-[11px] text-amber-700 mt-1 break-keep">
              금액을 넣어 주세요 — 수습기간에도 같은 급여면 위의 체크를 끄세요.
            </p>
          )}
          {error && <p className="text-[11px] text-red-600 mt-1 break-keep">{error}</p>}
          {p && (
            <p className="text-[11px] text-slate-600 mt-1 leading-relaxed break-keep">
              {p.percent != null && (
                <>
                  원래 {hourly ? "시급" : "월 급여 총액"} {won(regular)}원의 <b>{p.percent}%</b>
                </>
              )}
              {p.monthly && (
                <>
                  {" · "}기본급 <b>{won(p.monthly.basePay)}원</b>
                  {p.monthly.otHours > 0 && <> + 시간외(고정) {won(p.monthly.overtimePay)}원</>}
                  {p.monthly.nightHours > 0 && <> + 야간(고정) {won(p.monthly.nightPay)}원</>}
                  {p.monthly.mealAllow > 0 && <> + 식대 {won(p.monthly.mealAllow)}원</>}
                  {p.monthly.carAllow > 0 && <> + 차량유지비 {won(p.monthly.carAllow)}원</>}
                  {p.monthly.nonCompetePay > 0 && <> + 경업금지 보상금 {won(p.monthly.nonCompetePay)}원</>} = 월{" "}
                  {won(p.wage)}원
                  {p.monthly.positionAllow > 0 && <> (직책수당 {won(p.monthly.positionAllow)}원 별도)</>}
                  <br />
                  통상시급 {won(p.monthly.hourlyRegular)}원 → <b>{won(p.monthly.hourlyWage)}원</b>{" "}
                  <span className="text-slate-400">
                    (수습기간에는 연장·휴일·야간수당과 연차수당의 단가도 이 금액 기준입니다)
                  </span>
                  <br />
                  최저임금 비교용 시간당 임금 약 <b>{won(p.monthly.minWageHourly)}원</b>{" "}
                  <span className="text-slate-400">
                    (기본급·직책수당·식대·차량유지비 ÷ {Number(p.monthly.baseHours.toFixed(2))}시간)
                  </span>
                </>
              )}
            </p>
          )}
          {p?.higher && (
            <p className="text-[11px] text-amber-700 mt-1 break-keep">
              수습기간 급여가 원래 급여보다 높습니다 — 맞는지 확인하세요.
            </p>
          )}
          <p className="text-[11px] text-slate-400 mt-1 leading-relaxed break-keep">⚠ {PROBATION_WAGE_MIN_NOTE}</p>
          {signedNote && (
            <p className="text-[11px] text-amber-700 mt-1 leading-relaxed break-keep">⚠ {PROBATION_WAGE_SIGNED_NOTE}</p>
          )}
        </div>
      )}
    </div>
  );
}
