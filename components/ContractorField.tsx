"use client";

/**
 * 위탁계약(프리랜서) 체크칸 — 직원 등록(초기 계약)·신규 계약 작성·조건 수정 세 폼이 같은 것을 쓴다.
 *
 * 체크하면 급여 산정에서 근로기준법 항목을 **일절 싣지 않는다**:
 * 주휴수당(§55) · 연차(§60) · 퇴직(유보)금 · 4대보험 · 연장/야간/휴일 가산(§56).
 * 주 15시간을 넘겨도 마찬가지다 — 15시간은 '근로자' 일 때 따지는 기준이기 때문.
 *
 * 세무구분은 사업소득(3.3%)으로 맞춰 저장되고(폼이 잠그고 서버도 맞춘다), 위탁 계약에는 수습이 없다.
 * **시급제 위탁의 계약서는 「위탁용역업무계약서」**다(v1.76.0 — 조교팀의 새 계약은 이것이 기본값).
 * 월급제·인센티브 위탁은 아직 전용 서식이 없어 근로계약서 서식으로 나간다 — 그 사실을 체크칸 밑에 적는다.
 *
 * 완전비율제(RATIO)는 성질상 언제나 위탁계약이라 체크칸을 잠그고 항상 켠 것으로 보여 준다
 * (폼은 완전비율제면 이 칸 대신 「계약 형태」(RatioContractField)를 그린다).
 */
export default function ContractorField({
  checked,
  onChange,
  payScheme,
  note,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  payScheme: string;
  /** 체크칸 밑에 덧붙일 안내 — 조교팀 기본값·근로계약에서 위탁으로 바꾸는 경우의 주의 등 */
  note?: React.ReactNode;
}) {
  const forced = payScheme === "RATIO"; // 완전비율제 = 위탁계약서. 끌 수 없다
  const on = forced || checked;
  return (
    <div
      className={`rounded border px-3 py-2 ${
        on ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-slate-50"
      }`}
    >
      <label className="flex items-start gap-2 cursor-pointer">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={on}
          disabled={forced}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="text-xs">
          <b className={on ? "text-amber-800" : "text-slate-700"}>
            위탁계약(프리랜서) — 근로기준법 미적용
          </b>
          {forced && <span className="text-amber-700"> · 완전비율제는 항상 위탁계약입니다</span>}
          <span className="block text-slate-500 mt-0.5 leading-relaxed break-keep">
            체크하면 <b>주휴수당·연차·퇴직금·4대보험·연장/야간/휴일 가산</b>을 일절 산정하지 않고,
            계약서에 정한 <b>시급 또는 비율로만</b> 지급합니다. 주 15시간을 넘겨도 주휴가 붙지 않습니다
            (15시간은 근로자일 때 따지는 기준입니다).
            {on && !forced && (
              <>
                {" "}세무구분은 <b>사업소득(3.3%)</b>으로 맞춰 저장되고 수습 조항은 없습니다.{" "}
                {payScheme === "HOURLY" ? (
                  <>
                    계약서는 <b>「위탁용역업무계약서」</b>로 나갑니다.
                  </>
                ) : (
                  <>월급제·인센티브 위탁은 아직 전용 서식이 없어 계약서가 근로계약서 서식으로 나갑니다.</>
                )}
              </>
            )}
          </span>
          {note && <span className="block mt-1 leading-relaxed break-keep">{note}</span>}
        </span>
      </label>
    </div>
  );
}
