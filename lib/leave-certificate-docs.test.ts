// 휴가 사용 확인서 — 문서에 무엇이 찍히는가.
//
// 못박아 둘 것:
//  ① 회사가 날인하는 서류다 — 법인 인감이 등록돼 있으면 **저절로 찍히고**, 없으면 `(직인)` 글자가 남는다.
//  ② 제출처는 적었을 때만 줄이 생긴다(빈 칸을 남기지 않는다). 용도는 늘 적는다.
//  ③ 문서에는 발급 기록(스냅샷)에 있는 것만 찍힌다 — 사유는 애초에 기록에 없다.
//  ④ 관리자가 적은 글(제출처·용도·사용시간)은 그대로 HTML 이 되지 않는다.
//  ⑤ 한 장짜리 서류다 — 줄이 많으면 조판을 조여 서명란(인감)이 사용 내역과 같은 장에 남게 한다.

import { describe, it, expect } from "vitest";
import { certLeaveUseHtml } from "./documents-pay";
import type { DocCompany } from "./documents";
import type { LeaveCertSnapshot } from "./leave-certificate";

const company: DocCompany = {
  name: "주식회사 가상에듀",
  ceo: "가상대표",
  bizNo: "000-00-00000",
  phone: "02-000-0000",
  address: "서울특별시 가상구 가상로 1",
};

const STAMP = "data:image/png;base64,AAAA";

const snap = (over: Partial<LeaveCertSnapshot> = {}): LeaveCertSnapshot => ({
  v: 1,
  title: "연차휴가 사용 확인서",
  serial: "2026-L00012",
  issueDate: "2026-12-14",
  submitTo: "가상손해보험 보상팀",
  purpose: "보험금 청구용",
  employee: {
    name: "가상직원",
    birth: "1990-01-01",
    department: "교수부",
    position: "선임강사",
    hireDate: "2025-01-02",
    resignDate: null,
  },
  rows: [
    { from: "2026-12-09", to: "2026-12-09", kindLabel: "반차", days: 0.5, time: "14시~18시" },
    { from: "2026-12-10", to: "2026-12-11", kindLabel: "연차", days: 2, time: null },
  ],
  totalsLabel: "연차유급휴가 2.5일",
  statement: "위 사람은 위와 같이 연차유급휴가 2.5일을 사용하였음을 확인합니다.",
  hasHalf: true,
  items: [],
  ...over,
});

const html = (over: Partial<LeaveCertSnapshot> = {}, c: DocCompany = company) =>
  certLeaveUseHtml({ snapshot: snap(over), company: c });

/** 태그를 걷어 낸 글 — 줄 단위 내용을 본다 */
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("휴가 사용 확인서 — 문서 내용", () => {
  it("제목 · 발급번호 · 인적사항", () => {
    const t = text(html());
    expect(t).toContain("연차휴가 사용 확인서");
    expect(t).toContain("발급번호: 2026-L00012");
    expect(t).toContain("성명 가상직원");
    expect(t).toContain("생년월일 1990-01-01");
    expect(t).toContain("소속 교수부");
    expect(t).toContain("직책 선임강사");
    expect(t).toContain("입사일자 2025.01.02");
    expect(t).toContain("재직상태 재직중");
  });

  it("사용 내역 — 날짜 · 구분 · 일수 · 반차 사용시간", () => {
    const t = text(html());
    expect(t).toContain("2026년 12월 9일 (수) 반차 0.5일 사용시간 14시~18시");
    expect(t).toContain("2026년 12월 10일 (목) ~ 12월 11일 (금) 연차 2일");
    expect(t).toContain("합계 연차유급휴가 2.5일");
  });

  it("확인 문구와 발급일 · 회사", () => {
    const t = text(html());
    expect(t).toContain("위 사람은 위와 같이 연차유급휴가 2.5일을 사용하였음을 확인합니다.");
    expect(t).toContain("2026년 12월 14일");
    expect(t).toContain("주식회사 가상에듀");
    expect(t).toContain("대표이사 가상대표");
  });

  it("제출처와 용도를 적는다", () => {
    const t = text(html());
    expect(t).toContain("제출처 가상손해보험 보상팀");
    expect(t).toContain("용도 보험금 청구용");
  });

  it("**제출처를 비우면 그 줄이 없다** — 빈 칸을 남기지 않는다", () => {
    const t = text(html({ submitTo: null }));
    expect(t).not.toContain("제출처");
    expect(t).toContain("용도 보험금 청구용");
  });

  it("반차가 있으면 연차유급휴가 0.5일로 차감된다는 풀이를 붙인다", () => {
    expect(text(html())).toContain("반차는 연차유급휴가 0.5일");
    expect(text(html({ hasHalf: false }))).not.toContain("반차는 연차유급휴가 0.5일");
  });

  it("다른 휴가가 섞인 확인서는 제목과 문구가 「휴가」다", () => {
    const t = text(
      html({
        title: "휴가 사용 확인서",
        rows: [{ from: "2026-12-11", to: "2026-12-11", kindLabel: "병가", days: 1, time: null }],
        totalsLabel: "병가 1일",
        statement: "위 사람은 위와 같이 휴가를 사용하였음을 확인합니다.",
        hasHalf: false,
      })
    );
    expect(t).toContain("휴가 사용 확인서");
    expect(t).not.toContain("연차휴가 사용 확인서");
    expect(t).toContain("2026년 12월 11일 (금) 병가 1일");
    expect(t).toContain("합계 병가 1일");
  });

  it("퇴직자는 재직상태에 퇴직일을 적는다 (퇴사 예정일은 아직 재직중이다)", () => {
    const gone = html({ employee: { ...snap().employee, resignDate: "2026-11-30" } });
    expect(text(gone)).toContain("재직상태 퇴직(2026.11.30)");
    const leaving = html({ employee: { ...snap().employee, resignDate: "2026-12-31" } });
    expect(text(leaving)).toContain("재직상태 재직중");
  });

  it("비어 있는 인적사항은 - 로 적는다", () => {
    const t = text(html({ employee: { name: "가상직원", birth: null, department: null, position: null, hireDate: null, resignDate: null } }));
    expect(t).toContain("생년월일 -");
    expect(t).toContain("소속 -");
    expect(t).toContain("직책 -");
  });
});

describe("휴가 사용 확인서 — 한 장에 담기", () => {
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) => {
      const date = `2026-11-${String(i + 1).padStart(2, "0")}`;
      return { from: date, to: date, kindLabel: "반차", days: 0.5, time: "14시~18시" };
    });

  it("**줄이 많으면 칸의 위아래 여백을 줄인다** — 서명란(인감)이 다음 장으로 밀리지 않게", () => {
    expect(html({ rows: many(8) })).not.toContain("padding:3.5px");
    expect(html({ rows: many(9) })).toContain("padding:3.5px");
  });

  it("날짜 칸은 줄을 바꾸지 않는다 — 기간이 두 줄로 꺾이면 기간으로 안 읽힌다", () => {
    expect(html()).toMatch(/<td style="[^"]*white-space:nowrap">2026년 12월 10일 \(목\) ~ 12월 11일 \(금\)<\/td>/);
  });
});

describe("휴가 사용 확인서 — 법인 인감", () => {
  it("**인감이 등록돼 있으면 저절로 찍힌다**", () => {
    const h = html({}, { ...company, stamp: STAMP });
    expect(h).toContain(`<img class="stamp-img" src="${STAMP}"`);
    expect(h).not.toContain("(직인)");
  });

  it("인감이 없으면 `(직인)` 글자가 남는다", () => {
    const h = html();
    expect(h).not.toContain("stamp-img");
    expect(h).toContain("(직인)");
  });

  it("인감은 서명란(대표이사 줄)에 한 번만 찍힌다", () => {
    const h = html({}, { ...company, stamp: STAMP });
    expect(h.split("stamp-img").length - 1).toBe(1);
    expect(h.indexOf("대표이사")).toBeLessThan(h.indexOf("stamp-img"));
    expect(h.indexOf("doc-foot")).toBeLessThan(h.indexOf("stamp-img"));
  });
});

describe("휴가 사용 확인서 — 관리자가 적은 글", () => {
  it("**글이 그대로 HTML 이 되지 않는다**", () => {
    const h = html({
      submitTo: `<script>alert(1)</script>`,
      purpose: `<b>굵게</b> & 제출`,
      rows: [{ from: "2026-12-09", to: "2026-12-09", kindLabel: "반차", days: 0.5, time: `<img src=x onerror=1>` }],
    });
    expect(h).not.toContain("<script>");
    expect(h).not.toContain("<b>굵게</b>");
    expect(h).not.toContain("<img src=x");
    expect(h).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(h).toContain("&lt;b&gt;굵게&lt;/b&gt; &amp; 제출");
  });

  it("사유가 찍힐 자리가 없다 — 열 이름에도 없다", () => {
    const t = text(html());
    expect(t).not.toContain("사유");
  });
});
