import { describe, it, expect } from "vitest";
import { incentiveBasisNote } from "./documents-pay";

const tier = { count: 47, index: 1, label: "45명 이상 50명 미만", amount: 500_000 };
const received = (over: Record<string, any> = {}) => ({ received: true, scope: "OWN", asOf: "2026-12-15", count: 47, ...over });

describe("명세서 각주 — 구간표·15일자 인원으로 산정한 달의 인센티브 근거", () => {
  it("15일자 인원 + 구간표", () => {
    expect(incentiveBasisNote({ incentiveTier: tier, headcount: received() })).toBe(
      "인센티브 산정: 12월 15일 현재 담당 재원생 47명(학생카드 기준) → 구간표 45명 이상 50명 미만 500,000원"
    );
  });

  it("학원 전체 인원이면 그렇게 적는다", () => {
    expect(
      incentiveBasisNote({
        incentiveTier: { count: 652, index: 1, label: "650명 이상", amount: 2_000_000 },
        headcount: received({ scope: "ACADEMY", asOf: "2027-01-15", count: 652 }),
      })
    ).toBe("인센티브 산정: 1월 15일 현재 학원 전체 재원생 652명(학생카드 기준) → 구간표 650명 이상 2,000,000원");
  });

  it("15일자 인원을 못 받아 직접 넣은 학생 수로 산정한 달은 '학생카드 기준' 이라고 적지 않는다", () => {
    expect(incentiveBasisNote({ incentiveTier: tier, headcount: { received: false, scope: "OWN" } })).toBe(
      "인센티브 산정: 학생 47명 → 구간표 45명 이상 50명 미만 500,000원"
    );
  });

  it("받은 인원이 있어도 직접 넣은 학생 수로 산정한 달은 '학생카드 기준' 이라고 적지 않는다", () => {
    expect(
      incentiveBasisNote({
        incentiveTier: { count: 41, index: 0, label: "40명 이상 45명 미만", amount: 300_000 },
        headcount: received({ count: 47, override: 41 }),
      })
    ).toBe("인센티브 산정: 학생 41명 → 구간표 40명 이상 45명 미만 300,000원");
    // 구간표 없이 직접 넣은 값으로 산정한 달은 각주가 없다(예전 명세서 그대로)
    expect(incentiveBasisNote({ headcount: received({ count: 47, override: 41 }) })).toBeNull();
  });

  it("구간표만 있는 계약(명단·직접 입력)", () => {
    expect(incentiveBasisNote({ incentiveTier: { count: 38.125, index: -1, label: "40명 미만", amount: 0 } })).toBe(
      "인센티브 산정: 학생 38.125명 → 구간표 40명 미만 0원"
    );
  });

  it("구간표 없이 15일자 인원만 쓴 달(초과 인원 × 기준금액)은 인원만 적는다", () => {
    expect(incentiveBasisNote({ headcount: received({ count: 43 }) })).toBe(
      "인센티브 산정 인원: 12월 15일 현재 담당 재원생 43명(학생카드 기준)"
    );
  });

  it("둘 다 없는 달은 각주가 없다 — 예전 명세서 그대로", () => {
    expect(incentiveBasisNote(null)).toBeNull();
    expect(incentiveBasisNote({})).toBeNull();
    expect(incentiveBasisNote({ incentiveTier: null, headcount: null })).toBeNull();
    expect(incentiveBasisNote({ headcount: { received: false, scope: "OWN" } })).toBeNull();
  });

  it("모양이 깨진 근거는 적지 않는다(지어내지 않는다)", () => {
    expect(incentiveBasisNote({ incentiveTier: { count: "47", amount: 1 } })).toBeNull();
  });
});
