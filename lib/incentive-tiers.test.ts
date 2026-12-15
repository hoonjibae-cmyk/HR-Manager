import { describe, it, expect } from "vitest";
import {
  MAX_INCENTIVE_TIERS,
  belowFirstLabel,
  countLabel,
  hasTiers,
  normalizeTiers,
  settleTier,
  tierIndexFor,
  tierRangeLabel,
  tieredIncentive,
  tiersError,
  tiersSummaryText,
} from "./incentive-tiers";

const TABLE = [
  { from: 40, amount: 300000 },
  { from: 45, amount: 500000 },
  { from: 50, amount: 800000 },
];

describe("구간표 — 그 인원이 드는 구간의 금액을 그대로 준다", () => {
  it("구간은 '이상 ~ 다음 구간 미만' 이다", () => {
    expect(tieredIncentive(TABLE, 39)).toBe(0);
    expect(tieredIncentive(TABLE, 40)).toBe(300000);
    expect(tieredIncentive(TABLE, 44)).toBe(300000);
    expect(tieredIncentive(TABLE, 45)).toBe(500000);
    expect(tieredIncentive(TABLE, 49)).toBe(500000);
    expect(tieredIncentive(TABLE, 50)).toBe(800000);
    expect(tieredIncentive(TABLE, 700)).toBe(800000);
  });

  it("첫 구간에 못 미치면 인센티브가 없다", () => {
    expect(tierIndexFor(TABLE, 0)).toBe(-1);
    expect(tierIndexFor(TABLE, 39.875)).toBe(-1);
    expect(settleTier(TABLE, 12)).toEqual({ index: -1, label: "40명 미만", amount: 0 });
  });

  it("환산 인원(0.5명)도 같은 규칙으로 든다", () => {
    expect(tieredIncentive(TABLE, 44.5)).toBe(300000);
    expect(tieredIncentive(TABLE, 45.5)).toBe(500000);
    expect(tieredIncentive([{ from: 40.5, amount: 100000 }], 40)).toBe(0);
    expect(tieredIncentive([{ from: 40.5, amount: 100000 }], 40.5)).toBe(100000);
  });

  it("0.125 단위를 더해 39.9999999 로 남은 인원을 40 미만으로 떨어뜨리지 않는다", () => {
    const sum = Array.from({ length: 320 }, () => 0.125).reduce((a, b) => a + b, 0) - 1e-12;
    expect(tieredIncentive(TABLE, sum)).toBe(300000);
  });

  it("숫자가 아닌 인원은 어느 구간에도 들지 않는다", () => {
    expect(tieredIncentive(TABLE, NaN)).toBe(0);
    expect(tieredIncentive(TABLE, Infinity)).toBe(0);
  });

  it("0원 구간을 명시할 수 있다(금액이 없는 구간과 다르다)", () => {
    const t = normalizeTiers([
      { from: 0, amount: 0 },
      { from: 40, amount: 300000 },
    ])!;
    expect(settleTier(t, 10)).toEqual({ index: 0, label: "0명 이상 40명 미만", amount: 0 });
  });

  it("구간이 든 결과를 엔진·명세서·화면이 같은 모양으로 받는다", () => {
    expect(settleTier(TABLE, 47)).toEqual({ index: 1, label: "45명 이상 50명 미만", amount: 500000 });
    expect(settleTier(TABLE, 63)).toEqual({ index: 2, label: "50명 이상", amount: 800000 });
  });
});

describe("구간표 정리 — 저장·계산에 쓰는 모양", () => {
  it("빈 줄을 버리고 인원 오름차순으로 세운다", () => {
    expect(
      normalizeTiers([
        { from: "45", amount: "500,000" },
        { from: "", amount: "" },
        { from: 40, amount: 300000 },
      ])
    ).toEqual([
      { from: 40, amount: 300000 },
      { from: 45, amount: 500000 },
    ]);
  });

  it("저장된 JSON 문자열도 읽는다", () => {
    expect(normalizeTiers(JSON.stringify(TABLE))).toEqual(TABLE);
  });

  it("줄이 없으면 구간표가 없는 것이다", () => {
    expect(normalizeTiers(null)).toBeNull();
    expect(normalizeTiers([])).toBeNull();
    expect(normalizeTiers([{ from: "", amount: "" }])).toBeNull();
    expect(hasTiers(undefined)).toBe(false);
    expect(hasTiers(TABLE)).toBe(true);
  });

  it("검사에 걸린 표는 반쯤 살려 쓰지 않는다", () => {
    expect(normalizeTiers([{ from: 40, amount: 300000 }, { from: 45, amount: "" }])).toBeNull();
    expect(normalizeTiers("{not json")).toBeNull();
    expect(normalizeTiers({ from: 40, amount: 1 })).toBeNull();
  });

  it("'명'·'원'·쉼표가 붙은 입력을 받는다", () => {
    expect(normalizeTiers([{ from: "40명", amount: "300,000원" }])).toEqual([{ from: 40, amount: 300000 }]);
  });
});

describe("구간표 입력 검사 — 화면·서버 같은 함수", () => {
  it("문제 없는 표와 빈 값은 통과한다", () => {
    expect(tiersError(TABLE)).toBeNull();
    expect(tiersError(null)).toBeNull();
    expect(tiersError("")).toBeNull();
    expect(tiersError([])).toBeNull();
  });

  it("한 칸만 빈 줄은 막는다 — 금액 없는 구간을 0원으로 넘겨짚지 않는다", () => {
    expect(tiersError([{ from: 40, amount: "" }])).toMatch(/1번째 줄의 금액/);
    expect(tiersError([{ from: "", amount: 300000 }])).toMatch(/1번째 줄의 인원/);
  });

  it("음수·소수 금액·같은 인원을 막는다", () => {
    expect(tiersError([{ from: -1, amount: 1000 }])).toMatch(/0 이상의 숫자/);
    expect(tiersError([{ from: 40, amount: -1 }])).toMatch(/0원 이상의 정수/);
    expect(tiersError([{ from: 40, amount: 1000.5 }])).toMatch(/0원 이상의 정수/);
    expect(tiersError([{ from: 40, amount: 1 }, { from: 40, amount: 2 }])).toMatch(/두 번/);
    expect(tiersError([{ from: "사십", amount: 1 }])).toMatch(/0 이상의 숫자/);
    expect(tiersError([{ from: 40.1234, amount: 1 }])).toMatch(/소수 셋째 자리/);
  });

  it("줄 수 상한을 넘기면 막는다", () => {
    const many = Array.from({ length: MAX_INCENTIVE_TIERS + 1 }, (_, i) => ({ from: i, amount: i * 1000 }));
    expect(tiersError(many)).toMatch(/15줄까지/);
    expect(tiersError(many.slice(0, MAX_INCENTIVE_TIERS))).toBeNull();
  });

  it("배열이 아닌 값은 읽을 수 없다고 답한다", () => {
    expect(tiersError("{bad")).toMatch(/읽을 수 없습니다/);
    expect(tiersError({ from: 1, amount: 2 })).toMatch(/읽을 수 없습니다/);
  });
});

describe("구간표 표기", () => {
  it("구간 이름 — 마지막 구간은 끝이 없다", () => {
    expect(tierRangeLabel(TABLE, 0)).toBe("40명 이상 45명 미만");
    expect(tierRangeLabel(TABLE, 2)).toBe("50명 이상");
    expect(tierRangeLabel(TABLE, 9)).toBe("");
    expect(belowFirstLabel(TABLE)).toBe("40명 미만");
    expect(belowFirstLabel([])).toBe("");
  });

  it("인원은 정수면 그대로, 환산 인원은 있는 만큼만 적는다", () => {
    expect(countLabel(43)).toBe("43");
    expect(countLabel(40.5)).toBe("40.5");
    expect(countLabel(38.125)).toBe("38.125");
    expect(countLabel(NaN)).toBe("0");
  });

  it("한 줄 요약", () => {
    expect(tiersSummaryText(TABLE)).toBe("40명 이상 300,000원 · 45명 이상 500,000원 · 50명 이상 800,000원");
  });
});
