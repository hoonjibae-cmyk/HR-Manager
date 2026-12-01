"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { won } from "@/lib/format";
import {
  buildPayrollTrend,
  chartPoints,
  labelShown,
  labelStride,
  niceRange,
  shortWon,
  TREND_MODE_LABEL,
  type TrendMode,
  type TrendRecord,
} from "@/lib/payroll-trend";
import { FilterSelect, type FilterValues } from "@/components/TableTools";

/** 계열 색 — 여덟 가지를 돌려 쓴다. 붉은 계열은 경고와 겹쳐 피한다 */
const COLORS = [
  "#2563eb", // blue
  "#059669", // emerald
  "#d97706", // amber
  "#7c3aed", // violet
  "#0891b2", // cyan
  "#65a30d", // lime
  "#c026d3", // fuchsia
  "#475569", // slate
];

/**
 * 그리기 폭의 **첫 값** — 서버와 브라우저의 첫 그림이 같아야 하므로(하이드레이션) 상수로 시작하고,
 * 화면에 붙은 뒤 실제 폭을 재서 갈아 끼운다(`useChartWidth`).
 */
const W0 = 720;
const H = 200;
const PAD = { top: 12, right: 16, bottom: 26, left: 56 };

// 서버에는 레이아웃 단계가 없다 — 브라우저에서만 '그리기 전' 에 재고, 서버에서는 아무 일도 하지 않는다
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * 그래프가 **놓인 자리의 폭**을 따라간다 — viewBox 의 폭을 실제 픽셀 폭과 같게 잡는다.
 *
 * 폭을 720 으로 못박아 두면 높이가 고정이라 그림이 720px 로만 그려지고 **넓은 카드 한가운데에 작게 뜬다**
 * (본문 폭 제한을 풀자 2,200px 카드에 720px 그래프가 남았다). 그렇다고 비율을 풀어 늘리면
 * (`preserveAspectRatio="none"`) 글자와 점이 옆으로 퍼진다. viewBox 를 실제 폭에 맞추면 1:1 이라
 * 글자 크기·선 굵기는 그대로이고 **달 사이 간격만 벌어진다**.
 *
 * 재는 대상은 감싼 칸이 아니라 **svg 자신**이다 — 좁은 화면에서는 `min-w` 가 걸려 svg 가 칸보다 넓다
 * (그때는 칸이 옆으로 밀린다). 칸 폭을 쓰면 그 최소 폭을 무시하고 달 이름끼리 겹친다.
 */
function useChartWidth(shown: boolean) {
  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(W0);

  // `shown` — 급여가 하나도 없으면 그래프 대신 안내문이 나와 잴 svg 가 없다. 나중에 생기면 그때 다시 건다
  useBeforePaint(() => {
    if (!shown) return;
    const measure = () => {
      const w = Math.round(svg.current?.getBoundingClientRect().width ?? 0);
      // 0 은 '아직 화면에 없다'(숨은 탭 등) — 그 값으로 그리면 그림이 통째로 사라진다
      if (w > 0) setWidth(w);
    };
    measure();
    if (!box.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [shown]);

  return { box, svg, width };
}

/**
 * 월별 급여 추이 — 꺾은선.
 *
 * 차트 라이브러리를 넣지 않고 **인라인 SVG** 로 그린다. 점이 많아야 수십 개(월 단위)라
 * 라이브러리를 들일 만큼 복잡하지 않고, 원화 표기·한글 라벨을 그대로 다루기도 쉽다.
 */
export default function PayrollTrendChart({ records }: { records: TrendRecord[] }) {
  const [mode, setMode] = useState<TrendMode>("TOTAL");
  const [only, setOnly] = useState<FilterValues>([]);
  const [hover, setHover] = useState<number | null>(null);

  // 갈래를 바꾸면 이전 갈래의 계열 선택은 뜻이 없어진다
  const changeMode = (m: TrendMode) => {
    setMode(m);
    setOnly([]);
  };

  const all = useMemo(() => buildPayrollTrend(records, mode), [records, mode]);
  const trend = useMemo(() => buildPayrollTrend(records, mode, only), [records, mode, only]);

  const { months, series } = trend;
  const { box, svg, width: W } = useChartWidth(months.length > 0);
  const inner = { w: W - PAD.left - PAD.right, h: H - PAD.top - PAD.bottom };

  // **변동축** — 보이는 계열의 최솟값~최댓값을 축의 아래끝~위끝으로 잡는다(niceRange).
  // 바닥을 0 에 고정하면 큰 값 위에서 조금씩 움직이는 총액이 직선으로 보여 변동이 안 읽힌다.
  // 대신 축이 0 부터가 아니라는 사실을 머리글에 함께 적는다(잘린 축을 숨기면 오독이 된다).
  const { lo, hi, ticks } = useMemo(() => {
    let mn = Infinity;
    let mx = 0;
    for (const mo of months)
      for (const s of series) {
        const v = mo.values[s.key] ?? 0;
        mn = Math.min(mn, v);
        mx = Math.max(mx, v);
      }
    return niceRange(mn === Infinity ? 0 : mn, mx);
  }, [months, series]);

  const xs = useMemo(
    () => chartPoints(months.map(() => 0), 1, inner.w, inner.h).map((p) => p.x),
    [months, inner.w, inner.h]
  );
  // 폭이 화면을 따라가므로 달이 많고 좁으면 달 이름끼리 닿는다 — 그때만 몇 달에 하나씩 적는다
  const stride = labelStride(months.length, inner.w);

  if (!months.length)
    return (
      <div className="card p-6 text-sm text-slate-400 text-center">
        아직 산정된 급여가 없습니다. 급여를 산정하면 월별 추이가 여기에 나옵니다.
      </div>
    );

  const at = hover != null ? months[hover] : null;

  return (
    <div className="card p-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-4">
        <span className="font-bold text-slate-800">월별 급여 추이</span>
        <span className="text-xs text-slate-400">
          급여가 산정된 {months.length}개월 · 합계 {won(trend.grandTotal)}
          {lo > 0 && (
            <span
              className="text-amber-500"
              title="변동이 잘 보이도록 세로축을 기간의 최소~최대 구간에 맞췄습니다. 0부터 그린 그래프보다 차이가 크게 보입니다."
            >
              {" "}
              · 세로축 {shortWon(lo)}~{shortWon(hi)} (0부터 아님)
            </span>
          )}
        </span>

        <div className="flex items-center gap-1.5 text-xs ml-auto">
          <span className="text-slate-400 whitespace-nowrap">분류</span>
          <select
            className={`input py-1 text-xs w-auto ${mode !== "TOTAL" ? "border-brand-300 text-brand-700" : ""}`}
            value={mode}
            onChange={(e) => changeMode(e.target.value as TrendMode)}
          >
            {(Object.keys(TREND_MODE_LABEL) as TrendMode[]).map((m) => (
              <option key={m} value={m}>
                {TREND_MODE_LABEL[m]}
              </option>
            ))}
          </select>
        </div>

        {mode !== "TOTAL" && all.series.length > 1 && (
          <FilterSelect
            label={TREND_MODE_LABEL[mode].replace("별", "")}
            value={only}
            onChange={setOnly}
            options={all.series.map((s) => ({ value: s.key, label: s.label }))}
            allLabel="전부 보기"
          />
        )}
      </div>

      <div ref={box} className="overflow-x-auto">
        <svg
          ref={svg}
          viewBox={`0 0 ${W} ${H}`}
          className="w-full min-w-[32rem]"
          style={{ height: H }}
          role="img"
          aria-label="월별 급여 추이 꺾은선 그래프"
        >
          <g transform={`translate(${PAD.left},${PAD.top})`}>
            {/* 가로 눈금선 + 금액 */}
            {ticks.map((t) => {
              const y = inner.h - (hi > lo ? ((t - lo) / (hi - lo)) * inner.h : 0);
              return (
                <g key={t}>
                  <line x1={0} x2={inner.w} y1={y} y2={y} stroke="#e2e8f0" strokeWidth={1} />
                  <text x={-8} y={y + 3} textAnchor="end" fontSize={10} fill="#94a3b8">
                    {shortWon(t)}
                  </text>
                </g>
              );
            })}

            {/* 마우스가 짚은 달 세로선 */}
            {hover != null && (
              <line
                x1={xs[hover]}
                x2={xs[hover]}
                y1={0}
                y2={inner.h}
                stroke="#94a3b8"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
            )}

            {/* 계열마다 한 줄 */}
            {series.map((s, si) => {
              const color = COLORS[si % COLORS.length];
              const pts = chartPoints(
                months.map((m) => m.values[s.key] ?? 0),
                hi,
                inner.w,
                inner.h,
                lo
              );
              const d = pts.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ");
              return (
                <g key={s.key}>
                  <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
                  {pts.map((p, i) => (
                    <circle
                      key={i}
                      cx={p.x}
                      cy={p.y}
                      r={hover === i ? 4 : 2.5}
                      fill="#fff"
                      stroke={color}
                      strokeWidth={2}
                    />
                  ))}
                </g>
              );
            })}

            {/* 달 이름 + 마우스를 받는 넓은 띠 (점만 노리면 짚기 어렵다) */}
            {months.map((m, i) => (
              <g key={m.ym}>
                {labelShown(i, months.length, stride, hover) && (
                  <text
                    x={xs[i]}
                    y={inner.h + 16}
                    textAnchor="middle"
                    fontSize={10}
                    fill={hover === i ? "#334155" : "#94a3b8"}
                    fontWeight={hover === i ? 700 : 400}
                  >
                    {m.label}
                  </text>
                )}
                <rect
                  x={xs[i] - (months.length > 1 ? inner.w / (months.length - 1) / 2 : inner.w / 2)}
                  y={0}
                  width={months.length > 1 ? inner.w / (months.length - 1) : inner.w}
                  height={inner.h}
                  fill="transparent"
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                />
              </g>
            ))}
          </g>
        </svg>
      </div>

      {/* 짚은 달의 값 — 그래프 위에 띄우면 선을 가린다 */}
      <div className="mt-3 border-t border-slate-100 pt-3 min-h-[3.5rem]">
        {at ? (
          <div className="text-xs">
            <div className="flex items-baseline gap-2 mb-1.5">
              <b className="text-slate-800 text-sm">
                {at.year}년 {at.month}월
              </b>
              <span className="text-slate-400">{at.count}명</span>
              <span className="ml-auto tnum font-semibold text-slate-700">
                지급액 계 {won(at.total)}
              </span>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {series.map((s, si) => (
                <span key={s.key} className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ background: COLORS[si % COLORS.length] }}
                  />
                  <span className="text-slate-500">{s.label}</span>
                  <span className="tnum text-slate-700">{won(at.values[s.key] ?? 0)}</span>
                </span>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {series.map((s, si) => (
              <span key={s.key} className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-sm shrink-0"
                  style={{ background: COLORS[si % COLORS.length] }}
                />
                <span className="text-slate-500">{s.label}</span>
                <span className="tnum text-slate-400">{won(s.total)}</span>
              </span>
            ))}
            <span className="text-slate-300 ml-auto">그래프에 마우스를 올리면 그 달 값이 나옵니다</span>
          </div>
        )}
      </div>

      {only.length > 0 && (
        <p className="text-[11px] text-slate-400 mt-2">
          일부 계열만 보고 있습니다 — 위의 <b>지급액 계</b>는 거른 것과 무관하게 그 달 전체입니다.
        </p>
      )}
    </div>
  );
}
