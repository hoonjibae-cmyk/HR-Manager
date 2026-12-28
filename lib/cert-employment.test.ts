// 재직증명서 — 근로시간·사업장 전화번호 (v1.84.0 · 위탁계약자는 v1.84.1)
//
// 2026-12 요청: 「재직증명서 양식에 ① 사업장 전화번호 ② 직원 근로시간(계약서에 명시된 근로시간)도 추가」.
//  · 근로시간은 근로계약서 제3조의 근로시간표와 같은 재료(직원 정보의 근로시간표)를 한 줄로 적는다.
//  · 위탁계약자의 증명서에는 근로시간(일정)을 **적지 않는다**(2026-12 결정 — v1.84.1: 「위탁은 일정 빼기」.
//    v1.84.0 은 「업무 수행 일정」으로 요일·시각만 적었다). 근로시간표가 있어도 줄이 없다.
//  · 적을 값이 없으면 줄을 통째로 뺀다(빈 칸을 남기지 않는다).
import { describe, it, expect } from "vitest";
import type { ScheduleDay } from "./constants";
import type { DocCompany, DocEmployee } from "./documents";
import { certCareerHtml, certEmploymentHtml } from "./documents-pay";

const company = (over: Partial<DocCompany> = {}): DocCompany => ({
  name: "주식회사 가상에듀",
  ceo: "가상대표",
  bizNo: "000-00-00000",
  phone: "031-000-0000",
  address: "경기도 가상시 가상대로 1",
  payday: 7,
  stamp: null,
  ...over,
});

const ALL = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
type Day = (typeof ALL)[number];
const sched = (work: Partial<Record<Day, [string, string, number?]>>): string =>
  JSON.stringify(
    ALL.map((day): ScheduleDay => {
      const w = work[day];
      return w
        ? { day, work: true, start: w[0], end: w[1], breakH: w[2] ?? 0.5 }
        : { day, work: false, start: "", end: "", breakH: 0 };
    })
  );
const WEEKDAYS = sched({
  mon: ["14:00", "22:00"],
  tue: ["14:00", "22:00"],
  wed: ["14:00", "22:00"],
  thu: ["14:00", "22:00"],
  fri: ["14:00", "22:00"],
});

const employee = (over: Partial<DocEmployee> = {}): DocEmployee =>
  ({
    name: "가상직원",
    birth: "1990-01-01",
    address: "서울시 가상구 가상로 1",
    phone: "010-0000-0000",
    department: "교육운영팀",
    position: "사원",
    duty: "운영 지원",
    hireDate: new Date(Date.UTC(2025, 2, 3)),
    resignDate: null,
    incomeType: "EMPLOYEE",
    payScheme: "MONTHLY",
    isContractor: false,
    ratioEmployee: false,
    baseWage: 3_000_000,
    positionAllow: 0,
    mealAllow: 200_000,
    carAllow: 0,
    schedule: WEEKDAYS,
    ...over,
  }) as DocEmployee;

const cert = (e: Partial<DocEmployee> = {}, c: Partial<DocCompany> = {}) =>
  certEmploymentHtml({ employee: employee(e), company: company(c), purpose: "제출용", serial: "2026-0001" });

/** 표의 한 줄 — 머리칸 글자로 찾아 값 칸의 글자만 돌려준다(없으면 null) */
function row(html: string, label: string): string | null {
  const m = new RegExp(`<tr><th>${label}</th><td[^>]*>([\\s\\S]*?)</td></tr>`).exec(html);
  return m ? m[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() : null;
}
const labels = (html: string) => [...html.matchAll(/<th>([^<]*)<\/th>/g)].map((m) => m[1]);

describe("재직증명서 — 근로시간", () => {
  it("★ 계약서의 근로시간표를 한 줄로 적는다 — 요일·시각·휴게·주 근무일수·1주 소정근로시간", () => {
    expect(row(cert(), "근로시간")).toBe(
      "월~금 14:00~22:00 (휴게 30분) · 주 5일 · 1주 소정근로 37.5시간 (근로계약서 기준)"
    );
  });

  it("요일마다 시각이 다르면 묶어서 적는다", () => {
    const html = cert({
      department: "조교팀",
      payScheme: "HOURLY",
      baseWage: 12_000,
      schedule: sched({ mon: ["16:00", "22:00"], tue: ["17:00", "22:00"], wed: ["16:00", "22:00"], thu: ["17:00", "22:00"] }),
    });
    expect(row(html, "근로시간")).toBe(
      "월·수 16:00~22:00, 화·목 17:00~22:00 (각 휴게 30분) · 주 4일 · 1주 소정근로 20시간 (근로계약서 기준)"
    );
  });

  it("입사일자·재직상태 다음 줄에 놓인다 — 원래 있던 줄의 차례는 그대로다", () => {
    expect(labels(cert())).toEqual([
      "성명",
      "생년월일",
      "소속",
      "직책",
      "담당업무",
      "입사일자",
      "재직상태",
      "근로시간",
      "주소",
      "사업장 전화번호",
      "용도",
    ]);
  });

  it("근로시간표가 없으면 줄을 통째로 뺀다 — 빈 칸을 남기지 않는다", () => {
    for (const schedule of ["", "[]", "null", "{not json", sched({})]) {
      const html = cert({ schedule });
      expect(row(html, "근로시간")).toBeNull();
      expect(html).not.toContain("근로시간");
      expect(html).not.toContain("소정근로");
    }
  });

  it("읽을 수 없는 근로시간표(시각이 빈 근무일)는 적지 않는다 — 틀린 시간을 증명하지 않는다", () => {
    const html = cert({ schedule: sched({ mon: ["14:00", "22:00"], tue: ["", ""] }) });
    expect(html).not.toContain("근로시간");
    expect(html).not.toContain("14:00");
  });

  it("비율제 근로계약(4대보험)은 근로자다 — 「근로시간」으로 적는다", () => {
    const html = cert({ payScheme: "RATIO", ratioEmployee: true, isContractor: false, baseWage: 0 });
    expect(row(html, "근로시간")).toContain("월~금 14:00~22:00 (휴게 30분)");
    expect(html).not.toContain("업무 수행 일정");
  });

  it("3.3% 로 진행하는 근로계약자도 근로자다 — 세무구분으로 가르지 않는다", () => {
    const html = cert({ incomeType: "FREELANCE", payScheme: "HOURLY", isContractor: false, baseWage: 12_000 });
    expect(row(html, "근로시간")).toContain("(근로계약서 기준)");
  });

  it("퇴사 예정일이 있어도 근로시간은 그대로 적는다", () => {
    const html = cert({ resignDate: new Date(Date.UTC(2099, 0, 31)) });
    expect(row(html, "근로시간")).toContain("월~금 14:00~22:00");
  });
});

describe("재직증명서 — 위탁계약자의 증명서에는 근로시간(일정)을 적지 않는다 (v1.84.1 — 「위탁은 일정 빼기」)", () => {
  const contractors: Array<[string, Partial<DocEmployee>]> = [
    ["강의위탁(완전비율제)", { payScheme: "RATIO", ratioEmployee: false, incomeType: "FREELANCE", baseWage: 0 }],
    ["위탁용역(시급제 위탁)", { payScheme: "HOURLY", isContractor: true, incomeType: "FREELANCE", baseWage: 12_000 }],
    ["월급제 위탁", { payScheme: "MONTHLY", isContractor: true, incomeType: "FREELANCE" }],
  ];
  for (const [name, over] of contractors) {
    it(`${name} — 근로시간표가 있어도 일정 줄이 없다`, () => {
      const html = cert(over);
      expect(labels(html)).toEqual([
        "성명",
        "생년월일",
        "소속",
        "직책",
        "담당업무",
        "입사일자",
        "재직상태",
        "주소",
        "사업장 전화번호",
        "용도",
      ]);
      // 요일·시각이 다른 칸으로도 새지 않는다
      for (const word of ["14:00", "22:00", "월~금", "업무 수행 일정", "근로시간", "소정근로", "휴게", "근로계약서", "위탁계약서"]) {
        expect(html).not.toContain(word);
      }
    });
  }

  it("근로시간표가 없는 위탁계약자의 증명서와 한 글자도 다르지 않다 — 근로시간표가 증명서에 닿지 않는다", () => {
    for (const [, over] of contractors) {
      expect(cert(over)).toBe(cert({ ...over, schedule: "[]" }));
      expect(cert(over)).toBe(cert({ ...over, schedule: null as unknown as string }));
    }
  });

  it("같은 근로시간표라도 근로계약자에게는 적힌다 — 가르는 것은 위탁 여부 하나다", () => {
    const hourly: Partial<DocEmployee> = { payScheme: "HOURLY", incomeType: "FREELANCE", baseWage: 12_000 };
    expect(row(cert({ ...hourly, isContractor: false }), "근로시간")).toContain("월~금 14:00~22:00 (휴게 30분)");
    expect(row(cert({ ...hourly, isContractor: true }), "근로시간")).toBeNull();
  });

  // 2026-12 결정: 「문구 그대로 두기」 — 위탁계약자의 증명서도 제목·「입사일자」·「재직하고 있음을 증명」은 근로계약자와 같다.
  // 위탁용 제목·문구를 따로 두지 않는다(일정 줄이 없다는 것 말고는 같은 서식). 바꾸려면 다시 정해야 한다.
  it("제목·문구는 근로계약자의 증명서와 같다 — 달라지는 것은 일정 줄 하나다", () => {
    const worker = cert({ schedule: "[]" });
    for (const [, over] of contractors) {
      const html = cert({ ...over, schedule: "[]" });
      expect(html).toContain("재 직 증 명 서");
      expect(labels(html)).toContain("입사일자");
      expect(html).toContain("에 재직하고 있음을 증명합니다.");
      // 급여형태·세무구분·위탁 여부는 증명서의 다른 어느 글자도 바꾸지 않는다
      expect(html).toBe(worker);
    }
  });

  it("「업무 수행 일정」 줄은 어떤 계약의 증명서에도 없다", () => {
    for (const over of [{}, ...contractors.map(([, o]) => o), { payScheme: "RATIO", ratioEmployee: true, baseWage: 0 }]) {
      expect(cert(over as Partial<DocEmployee>)).not.toContain("업무 수행 일정");
    }
  });
});

describe("재직증명서 — 사업장 전화번호", () => {
  it("★ 설정의 회사 전화번호를 「사업장 전화번호」 줄에 적는다", () => {
    expect(row(cert(), "사업장 전화번호")).toBe("031-000-0000");
    expect(row(cert({}, { phone: " 02-123-4567 " }), "사업장 전화번호")).toBe("02-123-4567");
  });

  it("전화번호가 비어 있으면 줄을 빼고, 아래 주소 줄에 이음표만 덩그러니 남기지 않는다", () => {
    for (const phone of ["", "   "]) {
      const html = cert({}, { phone });
      expect(html).not.toContain("사업장 전화번호");
      expect(html).toContain('<div class="small" style="margin-top:3px">경기도 가상시 가상대로 1</div>');
    }
  });

  it("전화번호가 있으면 아래 주소 줄은 예전처럼 주소 · 전화번호다", () => {
    expect(cert()).toContain('<div class="small" style="margin-top:3px">경기도 가상시 가상대로 1 · 031-000-0000</div>');
  });

  it("위탁계약자·근로시간표 없는 직원의 증명서에도 들어간다", () => {
    expect(row(cert({ payScheme: "RATIO", ratioEmployee: false }), "사업장 전화번호")).toBe("031-000-0000");
    expect(row(cert({ schedule: "[]" }), "사업장 전화번호")).toBe("031-000-0000");
  });

  it("값에 든 꺾쇠는 글자로 적힌다", () => {
    const html = cert({}, { phone: "<b>031</b>" });
    expect(html).toContain("&lt;b&gt;031&lt;/b&gt;");
    expect(html).not.toContain("<b>031</b>");
  });
});

describe("재직증명서 — 그 밖의 내용은 그대로다", () => {
  it("인적사항·재직사항·증명 문구·발급번호가 그대로 있다", () => {
    const html = cert();
    expect(row(html, "담당업무")).toBe("운영 지원");
    expect(row(html, "주소")).toBe("서울시 가상구 가상로 1");
    expect(row(html, "용도")).toBe("제출용");
    expect(html).toContain("재 직 증 명 서");
    expect(html).toContain("위 사람은 상기와 같이 <b>주식회사 가상에듀</b>에 재직하고 있음을 증명합니다.");
    expect(html).toContain("발급번호: 2026-0001");
    expect(html).toContain("(직인)");
  });

  it("경력증명서에는 넣지 않는다 — 요청은 재직증명서다", () => {
    const html = certCareerHtml({ employee: employee(), company: company() });
    expect(html).not.toContain("근로시간");
    expect(html).not.toContain("사업장 전화번호");
  });
});
