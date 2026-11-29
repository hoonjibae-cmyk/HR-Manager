"use client";

/**
 * 시급제 계약에 **화면에 칸이 없는 수당**(직책수당·식대·차량유지비)이 저장돼 있으면 드러낸다.
 *
 * 시급제 폼에는 이 칸들이 없다. 그런데 값이 저장돼 있으면 엔진은 **시급 위에 따로 더해** 지급한다
 * (lib/payroll.ts — 시급제의 식대는 별도 가산). 예전 등록 화면이 4대보험 기본값(식대 20만원)을 시급제에도
 * 그대로 저장해 그런 계약이 남아 있을 수 있다(v1.67 에서 막았다). 보이지 않는 값은 고칠 수도 없으므로
 * **보여 주고, 지울 길을 준다.** 지우지 않고 두는 것도 사람의 선택이다(실제로 식대를 주는 경우).
 */
export default function HiddenAllowanceNotice({
  payScheme,
  positionAllow,
  mealAllow,
  carAllow,
  onClear,
}: {
  payScheme: string;
  positionAllow: string | number;
  mealAllow: string | number;
  carAllow: string | number;
  onClear: () => void;
}) {
  if (payScheme !== "HOURLY") return null;
  const items = [
    ["직책수당", Number(positionAllow) || 0],
    ["식대", Number(mealAllow) || 0],
    ["차량유지비", Number(carAllow) || 0],
  ].filter(([, v]) => (v as number) > 0) as Array<[string, number]>;
  if (!items.length) return null;
  return (
    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 leading-relaxed break-keep">
      이 계약에는 시급제 화면에 칸이 없는 수당이 저장돼 있습니다 —{" "}
      <b>{items.map(([k, v]) => `${k} 월 ${v.toLocaleString()}원`).join(" · ")}</b>. 시급제에서는 이 금액이{" "}
      <b>시급 위에 따로 더해져</b> 지급됩니다. 의도한 것이 아니면{" "}
      <button type="button" className="underline font-semibold text-brand-700" onClick={onClear}>
        0원으로 지우기
      </button>
      를 누르고 저장하세요.
    </div>
  );
}
