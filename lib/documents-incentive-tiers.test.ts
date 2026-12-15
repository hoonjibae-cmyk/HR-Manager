// 별지 「인센티브 산정 계약서」 — 구간표·매월 15일 현재 인원으로 산정하는 계약의 조항.
// 구간표가 없는 계약의 원문이 그대로인지는 lib/documents-incentive.test.ts 가 지킨다.

import { describe, it, expect } from "vitest";
import { incentiveContractHtml, type DocCompany, type DocContract, type DocEmployee } from "./documents";

const company: DocCompany = {
  name: "가상학원 주식회사",
  ceo: "가상대표",
  bizNo: "000-00-00000",
  phone: "02-000-0000",
  address: "가상시 가상로 1",
  payday: 7,
  stamp: null,
};
const emp = {
  name: "가상강사",
  department: "교수부",
  position: "강사",
  hireDate: new Date(Date.UTC(2024, 2, 1)),
  incomeType: "EMPLOYEE",
  payScheme: "INCENTIVE",
  baseWage: 3_000_000,
  positionAllow: 0,
  mealAllow: 0,
  carAllow: 0,
  schedule: "[]",
} as DocEmployee;
const TIERS = [
  { from: 40, amount: 300_000 },
  { from: 45, amount: 500_000 },
  { from: 50, amount: 800_000 },
];
const ct = (over: Partial<DocContract> = {}): DocContract =>
  ({
    stage: "RENEWAL_1",
    templateKey: "INCENTIVE",
    startDate: new Date(Date.UTC(2026, 8, 1)),
    endDate: null,
    isProbation: false,
    probationMonths: 3,
    baseWage: 3_000_000,
    positionAllow: 0,
    mealAllow: 0,
    carAllow: 0,
    incThreshold: null,
    incPerStudent: null,
    ...over,
  }) as DocContract;
const html = (over: Partial<DocContract>) =>
  incentiveContractHtml({ employee: emp, contract: ct(over), company, printedAt: new Date(Date.UTC(2026, 11, 15)) });
// 칸·문단의 끝만 띄운다 — 굵은 글씨 태그까지 띄우면 「정규반 의」처럼 문장이 벌어진다
const text = (h: string) =>
  h
    .replace(/<\/(td|th|tr|p|table|div|h3)>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ");

describe("강사(담당 원생) — 구간표", () => {
  const t = text(html({ incTiers: TIERS }));

  it("제3조 ①이 구간의 금액을 지급한다고 적는다", () => {
    expect(t).toContain(
      '① "을"이 담당한 원생 수가 아래 구간표의 구간에 해당하는 경우 그 구간의 금액에서 퇴직금 귀속분을 제외한 나머지 금액을 인센티브로 지급하며, 가장 낮은 구간에 미치지 못하는 달에는 인센티브를 지급하지 아니한다.'
    );
  });

  it("구간표가 구간 이름과 금액으로 실린다", () => {
    expect(t).toContain("담당 원생 수 월 인센티브액");
    expect(t).toContain("40명 이상 45명 미만 300,000원");
    expect(t).toContain("45명 이상 50명 미만 500,000원");
    expect(t).toContain("50명 이상 800,000원");
  });

  it("기준 인원수·기준 금액 표와 '초과 원생수 1인당' 문장은 싣지 않는다", () => {
    expect(t).not.toContain("기준 인원수");
    expect(t).not.toContain("초과 원생수 1인당");
  });

  it("변경 조항이 '구간 및 금액' 을 가리킨다", () => {
    expect(t).toContain('② 상기 구간 및 금액은 "갑"과 "을"의 합의에 따라 변경될 수 있으며, 변경 시 본 계약서를 갱신 작성하기로 한다.');
    expect(t).not.toContain("인센티브 측정 단가");
  });

  it("15일 기준이 아니면 그 조항이 없다", () => {
    expect(t).not.toContain("매월 15일 현재");
  });
});

describe("강사(담당 원생) — 매월 15일 현재 인원", () => {
  it("구간표와 함께면 ② 로 기준일을 적는다", () => {
    const t = text(html({ incTiers: TIERS, incCountMethod: "SNAPSHOT15" }));
    expect(t).toContain('② 원생 수는 매월 15일 현재 "을"이 담당하는 재원생 수를 기준으로 산정한다.');
    expect(t).toContain("③ 상기 구간 및 금액은");
  });

  it("초과 인원 × 기준금액 계약도 기준일 조항이 붙는다", () => {
    const t = text(html({ incThreshold: 40, incPerStudent: 50_000, incCountMethod: "SNAPSHOT15" }));
    expect(t).toContain('① "을"이 담당한 원생 중 "갑"과 "을"의 협의에 따라 정한 기준 인원수를 초과한 경우');
    expect(t).toContain("기준 인원수 40명 기준 금액 50,000원");
    expect(t).toContain('② 원생 수는 매월 15일 현재 "을"이 담당하는 재원생 수를 기준으로 산정한다.');
    expect(t).toContain("③ 상기 인센티브 측정 단가는");
  });

  it("매출 배분율이 있으면 그 뒤로 번호가 밀린다", () => {
    const t = text(html({ incTiers: TIERS, incCountMethod: "SNAPSHOT15", incRevenuePercent: 0.1 }));
    expect(t).toContain('③ "을"이 담당한 원생의 해당 월 수강료 매출에 아래 배분율을 곱한 금액을 인센티브로 지급한다.');
    expect(t).toContain("④ 상기 구간 및 금액은");
  });
});

describe("교수부장(학원 전체) — 구간표", () => {
  const t = text(html({ incScope: "ACADEMY", incCountMethod: "SNAPSHOT15", incTiers: [{ from: 600, amount: 1_000_000 }, { from: 650, amount: 2_000_000 }] }));

  it("제3조 ①이 전체 재원생 수의 구간으로 적힌다", () => {
    expect(t).toContain('① "갑" 학원의 전체 재원생 수가 아래 구간표의 구간에 해당하는 경우 그 구간의 금액에서 퇴직금 귀속분을 제외한 나머지 금액을 인센티브로 지급하며');
    expect(t).toContain('산정 대상은 "을"이 담당한 원생에 한정하지 아니하고 학원 전체 재원생으로 한다.');
    expect(t).toContain("전체 재원생 수 월 인센티브액");
    expect(t).toContain("600명 이상 650명 미만 1,000,000원");
    expect(t).toContain("650명 이상 2,000,000원");
  });

  it("예시 계산 줄(초과 인원 × 기준금액)은 싣지 않는다", () => {
    expect(t).not.toContain("예: 해당 월 재원생");
    expect(t).not.toContain("기준 인원수");
  });

  it("15일 기준·정규반 조항과 번호는 그대로 이어진다", () => {
    expect(t).toContain("② 재원생 수는 매월 15일 현재 재원 중인 원생 수를 기준으로 산정한다.");
    expect(t).toContain("④ 담임이 배정된 정규반의 원생만 산정에 포함하며");
    expect(t).toContain("⑤ 상기 구간 및 금액은");
  });
});

describe("읽을 수 없는 구간표는 없는 것으로 본다", () => {
  it("예전 조항 그대로 나온다", () => {
    const broken = text(html({ incThreshold: 40, incPerStudent: 50_000, incTiers: [{ from: 40, amount: "" }] as any }));
    const plain = text(html({ incThreshold: 40, incPerStudent: 50_000 }));
    expect(broken).toBe(plain);
  });
});
