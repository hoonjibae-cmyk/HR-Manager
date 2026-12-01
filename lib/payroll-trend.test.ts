import { describe, it, expect } from "vitest";
import {
  buildPayrollTrend,
  contractBaseOf,
  niceRange,
  overtimeOf,
  grossOf,
  chartPoints,
  chartTicks,
  labelShown,
  labelStride,
  niceMax,
  shortWon,
  trendChoices,
  NO_DEPARTMENT,
  type TrendRecord,
} from "./payroll-trend";

const rec = (over: Partial<TrendRecord> = {}): TrendRecord => ({
  year: 2026,
  month: 6,
  department: "교수부",
  payScheme: "MONTHLY",
  baseP: 3_000_000,
  weeklyHolidayP: 0,
  positionP: 200_000,
  mealP: 200_000,
  carP: 0,
  incentiveP: 0,
  bonusP: 0,
  unusedLeaveP: 0,
  extraP: 0,
  overtimeP: 0,
  nightP: 0,
  holidayP: 0,
  extraHours: 0,
  overtimeHours: 0,
  nightHours: 0,
  holidayHours: 0,
  holidayOverHours: 0,
  hourlyWage: 0,
  ...over,
});

/** 포괄임금 계약자 — 약정 시간외 30만이 baseWage 안에 있고, 이 달 변동 4시간이 더 붙었다 */
const inclusive = (over: Partial<TrendRecord> = {}) =>
  rec({ overtimeP: 420_000, overtimeHours: 4, hourlyWage: 20_000, ...over });

describe("항목 분해 — 계약 기본급 / 오버타임", () => {
  it("계약 기본급에 포괄임금 약정분과 직책수당·식대가 들어간다", () => {
    // 기본 300만 + 직책 20만 + 식대 20만 + 약정 시간외 30만
    expect(contractBaseOf(inclusive())).toBe(3_700_000);
  });

  it("그 달 새로 생긴 오버타임만 오버타임수당으로 뺀다", () => {
    expect(overtimeOf(inclusive())).toBe(120_000); // 4h × 20,000 × 1.5
  });

  it("포괄임금이 아니면 오버타임이 통째로 변동분이다", () => {
    const r = rec({ overtimeP: 120_000, overtimeHours: 4, hourlyWage: 20_000 });
    expect(contractBaseOf(r)).toBe(3_400_000);
    expect(overtimeOf(r)).toBe(120_000);
  });

  it("시급제의 주휴수당은 계약 기본급에 들어간다", () => {
    const r = rec({ baseP: 1_200_000, positionP: 0, mealP: 0, weeklyHolidayP: 240_000 });
    expect(contractBaseOf(r)).toBe(1_440_000);
  });
});

describe("buildPayrollTrend — 갈래가 달라도 월 합계는 같다", () => {
  const records = [
    inclusive({ incentiveP: 600_000, bonusP: 100_000, unusedLeaveP: 50_000 }),
    rec({ department: "조교팀", payScheme: "HOURLY", baseP: 1_200_000, positionP: 0, mealP: 0, weeklyHolidayP: 240_000 }),
  ];

  it("**항목별 분해의 합이 지급액 계와 정확히 맞는다**", () => {
    // 여기가 어긋나면 그래프를 믿을 수 없게 된다
    const t = buildPayrollTrend(records, "ITEM");
    const m = t.months[0];
    const sum = Object.values(m.values).reduce((a, b) => a + b, 0);
    expect(sum).toBe(m.total);
    expect(m.total).toBe(records.reduce((a, r) => a + grossOf(r), 0));
  });

  it("급여형태별·부서별·총계도 같은 합계가 나온다", () => {
    const total = buildPayrollTrend(records, "TOTAL").months[0].total;
    for (const mode of ["ITEM", "SCHEME", "DEPARTMENT"] as const) {
      const m = buildPayrollTrend(records, mode).months[0];
      expect(m.total).toBe(total);
      expect(Object.values(m.values).reduce((a, b) => a + b, 0)).toBe(total);
    }
  });

  it("항목별 계열이 이름을 갖는다", () => {
    const t = buildPayrollTrend(records, "ITEM");
    expect(t.series.map((s) => s.label)).toContain("계약 기본급");
    expect(t.series.map((s) => s.label)).toContain("오버타임수당");
  });

  it("급여형태는 라벨로 나온다", () => {
    const t = buildPayrollTrend(records, "SCHEME");
    expect(t.series.map((s) => s.label).sort()).toEqual(["시급제", "월급제"]);
  });
});

describe("급여 레코드가 있는 달만 낸다", () => {
  it("빈 달을 0으로 채우지 않는다", () => {
    // 없는 달을 0으로 그리면 '아직 산정 안 한 달' 이 '0원이었던 달' 로 읽힌다
    const t = buildPayrollTrend([rec({ month: 3 }), rec({ month: 6 })], "TOTAL");
    expect(t.months.map((m) => m.ym)).toEqual(["2026-03", "2026-06"]);
  });

  it("달을 시간순으로 줄 세운다 (해를 넘겨도)", () => {
    const t = buildPayrollTrend(
      [rec({ year: 2026, month: 1 }), rec({ year: 2025, month: 12 }), rec({ year: 2025, month: 2 })],
      "TOTAL"
    );
    expect(t.months.map((m) => m.ym)).toEqual(["2025-02", "2025-12", "2026-01"]);
  });

  it("같은 달의 여러 사람을 합치고 인원수를 센다", () => {
    const t = buildPayrollTrend([rec(), rec({ department: "조교팀" })], "TOTAL");
    expect(t.months).toHaveLength(1);
    expect(t.months[0].count).toBe(2);
    expect(t.months[0].total).toBe(3_400_000 * 2);
  });

  it("레코드가 없으면 빈 결과", () => {
    const t = buildPayrollTrend([], "TOTAL");
    expect(t.months).toEqual([]);
    expect(t.series).toEqual([]);
    expect(t.grandTotal).toBe(0);
  });
});

describe("계열", () => {
  it("한 계열에만 있는 달도 0으로 찍어 선이 끊기지 않게 한다", () => {
    const t = buildPayrollTrend(
      [rec({ month: 5, department: "교수부" }), rec({ month: 6, department: "조교팀" })],
      "DEPARTMENT"
    );
    expect(t.months[0].values["조교팀"]).toBe(0);
    expect(t.months[1].values["교수부"]).toBe(0);
  });

  it("늘 0인 항목은 계열로 만들지 않는다 — 범례만 차지한다", () => {
    const t = buildPayrollTrend([rec()], "ITEM");
    expect(t.series.map((s) => s.key)).toEqual(["BASE"]);
  });

  it("큰 것부터 줄 세운다", () => {
    const t = buildPayrollTrend(
      [rec({ incentiveP: 5_000_000, bonusP: 100_000 })],
      "ITEM"
    );
    expect(t.series.map((s) => s.key)).toEqual(["INCENTIVE", "BASE", "BONUS"]);
  });

  it("부서가 비면 '(부서 미지정)' 으로 묶는다", () => {
    const t = buildPayrollTrend([rec({ department: null })], "DEPARTMENT");
    expect(t.series[0].key).toBe(NO_DEPARTMENT);
    expect(t.series[0].label).toBe("(부서 미지정)");
  });

  it("계열을 좁혀도 **월 합계는 그 달 전체** 그대로다", () => {
    // 화면을 걸렀다고 총액이 줄어들면 안 된다 (급여 화면 합계 카드와 같은 원칙)
    const records = [rec({ department: "교수부" }), rec({ department: "조교팀" })];
    const t = buildPayrollTrend(records, "DEPARTMENT", ["교수부"]);
    expect(t.months[0].total).toBe(3_400_000 * 2);
    expect(Object.keys(t.months[0].values)).toEqual(["교수부"]);
  });
});

describe("trendChoices — 필터 상자를 채운다", () => {
  it("총계 갈래는 고를 것이 없다", () => {
    expect(trendChoices([rec()], "TOTAL")).toEqual([]);
  });

  it("부서 목록을 낸다", () => {
    const c = trendChoices([rec({ department: "교수부" }), rec({ department: "조교팀" })], "DEPARTMENT");
    expect(c.map((x) => x.key).sort()).toEqual(["교수부", "조교팀"]);
  });
});

describe("chartPoints — 좌표", () => {
  it("바닥 인자를 안 주면 예전처럼 0 이 바닥이다", () => {
    const p = chartPoints([0, 50, 100], 100, 200, 80);
    expect(p[0].y).toBe(80); // 0 → 바닥
    expect(p[2].y).toBe(0); // 최댓값 → 천장
    expect(p[1].y).toBe(40);
  });

  it("변동축 — 바닥(lo)을 넘기면 lo→바닥, max→천장으로 편다", () => {
    const p = chartPoints([100, 150, 200], 200, 200, 80, 100);
    expect(p[0].y).toBe(80); // 최솟값(=lo) → 바닥
    expect(p[1].y).toBe(40); // 가운데
    expect(p[2].y).toBe(0); // 최댓값 → 천장
  });

  it("바닥보다 작은 값이 섞여도(있을 수 없지만) 바닥 밑으로 뚫고 내려가지 않는다", () => {
    const p = chartPoints([50, 200], 200, 200, 80, 100);
    expect(p[0].y).toBe(80);
  });

  it("가로로 고르게 편다", () => {
    const p = chartPoints([1, 2, 3], 3, 200, 80);
    expect(p.map((x) => x.x)).toEqual([0, 100, 200]);
  });

  it("점이 하나면 가운데 (0으로 나누지 않는다)", () => {
    expect(chartPoints([5], 5, 200, 80)).toEqual([{ x: 100, y: 0 }]);
  });

  it("값이 없거나 최댓값이 0이어도 터지지 않는다", () => {
    expect(chartPoints([], 0, 200, 80)).toEqual([]);
    expect(chartPoints([0, 0], 0, 200, 80).every((p) => p.y === 80)).toBe(true);
  });
});

describe("labelStride / labelShown — 달 이름이 서로 닿지 않게", () => {
  // 그래프는 놓인 자리의 폭을 따라가므로(넓은 모니터 ↔ 휴대폰) 달 사이 간격이 화면마다 다르다
  it("간격이 이름 한 칸보다 넓으면 달마다 적는다", () => {
    expect(labelStride(12, 648)).toBe(1); // 예전 고정 폭(720)
    expect(labelStride(12, 440)).toBe(1); // 휴대폰 최소 폭(32rem)
    expect(labelStride(36, 2184)).toBe(1); // 넓은 모니터 — 3년치도 달마다
  });

  it("좁으면 몇 달에 하나씩 건너뛴다", () => {
    expect(labelStride(24, 440)).toBe(2);
    expect(labelStride(36, 440)).toBe(3);
    expect(labelStride(60, 440)).toBe(5);
  });

  it("달이 하나뿐이거나 폭을 아직 모르면 1 (0으로 나누지 않는다)", () => {
    expect(labelStride(0, 440)).toBe(1);
    expect(labelStride(1, 440)).toBe(1);
    expect(labelStride(12, 0)).toBe(1);
  });

  it("**가장 최근 달은 늘 적는다** — 거기서부터 거꾸로 센다", () => {
    const shown = (n: number, stride: number) =>
      Array.from({ length: n }, (_, i) => i).filter((i) => labelShown(i, n, stride));
    expect(shown(5, 1)).toEqual([0, 1, 2, 3, 4]);
    expect(shown(5, 2)).toEqual([0, 2, 4]);
    expect(shown(6, 2)).toEqual([1, 3, 5]);
    expect(shown(7, 3)).toEqual([0, 3, 6]);
  });

  it("짚은 달은 건너뛴 달이어도 적고, 그 이름과 닿을 옆 이름은 잠깐 비킨다", () => {
    const shown = (n: number, stride: number, hover: number) =>
      Array.from({ length: n }, (_, i) => i).filter((i) => labelShown(i, n, stride, hover));
    expect(shown(5, 2, 3)).toEqual([0, 3]); // 2·4 가 비킨다
    expect(shown(5, 2, 2)).toEqual([0, 2, 4]); // 원래 적던 달이면 그대로
    expect(shown(7, 3, 4)).toEqual([0, 4]); // 3 은 닿고(1칸) 6 도 닿는다(2칸)
    expect(shown(5, 1, 3)).toEqual([0, 1, 2, 3, 4]); // 달마다 적을 때는 아무도 안 비킨다
  });
});

describe("niceMax — 눈금 위끝", () => {
  it("최댓값보다 조금 위의 깔끔한 수로 올린다", () => {
    // 그대로 쓰면 가장 높은 점이 천장에 붙고 눈금이 '1,734만' 처럼 읽을 수 없게 된다
    expect(niceMax(17_340_000)).toBe(20_000_000);
    expect(chartTicks(niceMax(17_340_000))).toEqual([
      0, 5_000_000, 10_000_000, 15_000_000, 20_000_000,
    ]);
  });

  it("자릿수가 달라도 깔끔한 간격을 고른다", () => {
    // 간격은 1·2·2.5·5 × 10ⁿ 중에서만 고른다 — 그래야 눈금이 읽히는 수가 된다
    expect(niceMax(87)).toBe(100); // 간격 25
    expect(niceMax(1_100)).toBe(1_500); // 간격 500
    expect(niceMax(4_800_000)).toBe(6_000_000); // 간격 150만
  });

  it("이미 딱 떨어지면 그대로 둔다 — 괜히 한 칸 더 올리지 않는다", () => {
    expect(niceMax(20_000_000)).toBe(20_000_000);
  });

  it("0 이하는 1 로 (0으로 나누지 않기 위함)", () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(-5)).toBe(1);
  });
});

describe("niceRange — 변동축 (기간 최소~최대)", () => {
  it("최솟값 바로 아래·최댓값 바로 위의 깔끔한 수로 감싼다", () => {
    // 화면 사례: 두 달이 1.28억~1.29억 — 0 부터 그리면 직선으로 보였다
    const r = niceRange(128_000_000, 129_500_000);
    expect(r.lo).toBeLessThanOrEqual(128_000_000);
    expect(r.hi).toBeGreaterThanOrEqual(129_500_000);
    // 감싸되 헐렁하지 않아야 변동이 크게 보인다 — 한 눈금(step) 안쪽
    const step = r.ticks[1] - r.ticks[0];
    expect(128_000_000 - r.lo).toBeLessThan(step);
    expect(r.hi - 129_500_000).toBeLessThan(step);
    // 눈금은 lo 에서 시작해 hi 에서 끝난다
    expect(r.ticks[0]).toBe(r.lo);
    expect(r.ticks[r.ticks.length - 1]).toBe(r.hi);
  });

  it("눈금이 깔끔한 수다 (간격 1·2·2.5·5 × 10ⁿ 의 배수)", () => {
    const r = niceRange(128_000_000, 129_500_000);
    const step = r.ticks[1] - r.ticks[0];
    for (const t of r.ticks) expect(t % step).toBe(0);
  });

  it("모든 달이 같은 값이면 10% 를 벌려 가운데에 눕힌다 (높이 0 방지)", () => {
    const r = niceRange(100_000_000, 100_000_000);
    expect(r.lo).toBeLessThan(100_000_000);
    expect(r.hi).toBeGreaterThan(100_000_000);
  });

  it("바닥은 0 밑으로 내려가지 않는다 — 금액 축이다", () => {
    const r = niceRange(0, 100);
    expect(r.lo).toBe(0);
    expect(niceRange(3, 100).lo).toBeGreaterThanOrEqual(0);
  });

  it("값이 전부 0 이거나 없으면 0~1 (0으로 나누지 않는다)", () => {
    expect(niceRange(0, 0)).toEqual({ lo: 0, hi: 1, ticks: [0, 1] });
  });
});

describe("chartTicks / shortWon", () => {
  it("0 부터 고르게", () => {
    expect(chartTicks(100, 4)).toEqual([0, 25, 50, 75, 100]);
    expect(chartTicks(0)).toEqual([0]);
  });

  it("금액을 짧게", () => {
    expect(shortWon(3_400_000)).toBe("340만");
    expect(shortWon(123_000_000)).toBe("1.2억"); // 1억 = 1e8
    expect(shortWon(1_234_000_000)).toBe("12.3억");
    expect(shortWon(10_000)).toBe("1만");
    // 1만 미만은 만으로 접지 않는다 — 5,000 을 '1만' 이라 적으면 두 배로 읽힌다
    expect(shortWon(5_000)).toBe("5000");
    expect(shortWon(900)).toBe("900");
    expect(shortWon(0)).toBe("0");
  });
});
