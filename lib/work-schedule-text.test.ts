import { describe, it, expect } from "vitest";
import type { ScheduleDay } from "./constants";
import { computeWeeklyHours } from "./payroll";
import { breakLabel, certHours, dayRangeLabel, workScheduleText } from "./work-schedule-text";

const ALL = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
type Day = (typeof ALL)[number];

/** 근무일만 적어 주면 나머지 요일은 쉬는 날로 채운다 */
function sched(work: Partial<Record<Day, [string, string, number?]>>): ScheduleDay[] {
  return ALL.map((day) => {
    const w = work[day];
    return w
      ? { day, work: true, start: w[0], end: w[1], breakH: w[2] ?? 0.5 }
      : { day, work: false, start: "", end: "", breakH: 0 };
  });
}
const weekdays = (start = "14:00", end = "22:00", breakH = 0.5) =>
  sched({ mon: [start, end, breakH], tue: [start, end, breakH], wed: [start, end, breakH], thu: [start, end, breakH], fri: [start, end, breakH] });

describe("dayRangeLabel — 요일 묶음의 표기", () => {
  it("사흘 이상 이어지면 물결표로 줄인다", () => {
    expect(dayRangeLabel(["mon", "tue", "wed", "thu", "fri"])).toBe("월~금");
    expect(dayRangeLabel(["mon", "tue", "wed"])).toBe("월~수");
    expect(dayRangeLabel([...ALL])).toBe("월~일");
  });
  it("이틀만 이어지거나 떨어져 있으면 가운뎃점으로 잇는다", () => {
    expect(dayRangeLabel(["mon", "tue"])).toBe("월·화");
    expect(dayRangeLabel(["mon", "wed", "fri"])).toBe("월·수·금");
    expect(dayRangeLabel(["sat", "sun"])).toBe("토·일");
    expect(dayRangeLabel(["tue"])).toBe("화");
  });
  it("이어진 묶음과 떨어진 요일이 섞여도 차례대로 적는다", () => {
    expect(dayRangeLabel(["mon", "tue", "wed", "fri"])).toBe("월~수·금");
    expect(dayRangeLabel(["mon", "wed", "thu", "fri", "sat"])).toBe("월·수~토");
    expect(dayRangeLabel(["mon", "tue", "thu", "fri"])).toBe("월·화·목·금");
  });
  it("넣은 차례와 무관하게 월→일로 세우고, 겹친 요일·모르는 값은 버린다", () => {
    expect(dayRangeLabel(["fri", "mon", "wed"])).toBe("월·수·금");
    expect(dayRangeLabel(["mon", "mon", "tue", "holiday"])).toBe("월·화");
    expect(dayRangeLabel([])).toBe("");
  });
});

describe("breakLabel — 휴게시간 표기", () => {
  it("분·시간으로 풀어 적는다", () => {
    expect(breakLabel(0.5)).toBe("30분");
    expect(breakLabel(1)).toBe("1시간");
    expect(breakLabel(1.5)).toBe("1시간 30분");
    expect(breakLabel(0.25)).toBe("15분");
  });
  it("휴게가 없으면 빈 문자열이다", () => {
    expect(breakLabel(0)).toBe("");
    expect(breakLabel(null)).toBe("");
    expect(breakLabel(undefined)).toBe("");
    expect(breakLabel(-1)).toBe("");
  });
});

describe("workScheduleText — 근로시간표를 한 줄로", () => {
  it("★ 월~금 14~22시 · 휴게 30분 — 이 학원의 기본 근로시간표", () => {
    expect(workScheduleText(weekdays())).toEqual({
      slots: "월~금 14:00~22:00",
      slotsWithBreak: "월~금 14:00~22:00 (휴게 30분)",
      slotList: ["월~금 14:00~22:00"],
      breakSlotList: ["월~금 14:00~22:00"],
      breakNote: "휴게 30분",
      days: 5,
      weeklyHours: 37.5,
    });
  });

  it("조각을 이어 붙이면 한 줄짜리 글과 같다 — 서식은 조각으로, 그 밖에는 글로 써도 같은 내용이다", () => {
    for (const s of [
      weekdays(),
      weekdays("09:00", "13:00", 0),
      sched({ mon: ["16:00", "22:00"], tue: ["17:00", "22:00"], wed: ["16:00", "22:00"], thu: ["17:00", "22:00"] }),
      sched({ mon: ["14:00", "22:00", 0.5], tue: ["14:00", "22:00", 1], sat: ["10:00", "13:00", 0] }),
    ]) {
      const t = workScheduleText(s)!;
      expect(t.slotList.join(", ")).toBe(t.slots);
      expect(t.breakSlotList.join(", ") + (t.breakNote ? ` (${t.breakNote})` : "")).toBe(t.slotsWithBreak);
    }
    // 휴게가 묶음마다 다르면 끝에 따로 적을 말이 없다(묶음마다 붙어 있다)
    expect(workScheduleText(sched({ mon: ["14:00", "22:00", 0.5], tue: ["14:00", "22:00", 1] }))!.breakNote).toBeNull();
    expect(workScheduleText(weekdays("09:00", "13:00", 0))!.breakNote).toBeNull();
  });

  it("시각이 같은 요일끼리 묶는다 — 떨어진 요일은 가운뎃점으로", () => {
    const t = workScheduleText(sched({ mon: ["16:00", "22:00"], wed: ["16:00", "22:00"], fri: ["16:00", "22:00"] }))!;
    expect(t.slots).toBe("월·수·금 16:00~22:00");
    expect(t.slotsWithBreak).toBe("월·수·금 16:00~22:00 (휴게 30분)");
    expect(t.days).toBe(3);
    expect(t.weeklyHours).toBe(16.5);
  });

  it("요일마다 시각이 다르면 묶음을 쉼표로 잇고, 휴게가 같으면 끝에 「각」을 붙여 한 번만 적는다", () => {
    const t = workScheduleText(
      sched({ mon: ["16:00", "22:00"], tue: ["17:00", "22:00"], wed: ["16:00", "22:00"], thu: ["17:00", "22:00"] })
    )!;
    expect(t.slots).toBe("월·수 16:00~22:00, 화·목 17:00~22:00");
    expect(t.slotsWithBreak).toBe("월·수 16:00~22:00, 화·목 17:00~22:00 (각 휴게 30분)");
    expect(t.days).toBe(4);
    expect(t.weeklyHours).toBe(20); // 5.5 × 2 + 4.5 × 2
  });

  it("휴게가 요일마다 다르면 묶음마다 붙인다", () => {
    const t = workScheduleText(
      sched({
        mon: ["14:00", "22:00", 0.5],
        tue: ["14:00", "22:00", 0.5],
        wed: ["14:00", "22:00", 0.5],
        sat: ["10:00", "16:00", 1],
      })
    )!;
    expect(t.slots).toBe("월~수 14:00~22:00, 토 10:00~16:00");
    expect(t.slotsWithBreak).toBe("월~수 14:00~22:00(휴게 30분), 토 10:00~16:00(휴게 1시간)");
  });

  it("시각은 같고 휴게만 다른 요일은 다른 묶음이다", () => {
    const t = workScheduleText(sched({ mon: ["14:00", "22:00", 0.5], tue: ["14:00", "22:00", 1] }))!;
    expect(t.slotsWithBreak).toBe("월 14:00~22:00(휴게 30분), 화 14:00~22:00(휴게 1시간)");
  });

  it("휴게가 없으면 휴게를 적지 않는다", () => {
    const t = workScheduleText(sched({ mon: ["09:00", "13:00", 0], wed: ["09:00", "13:00", 0] }))!;
    expect(t.slotsWithBreak).toBe("월·수 09:00~13:00");
    expect(t.slotsWithBreak).not.toContain("휴게");
    expect(t.weeklyHours).toBe(8);
  });

  it("휴게가 일부 요일에만 있으면 있는 묶음에만 붙인다", () => {
    const t = workScheduleText(sched({ mon: ["14:00", "22:00", 0.5], sat: ["10:00", "13:00", 0] }))!;
    expect(t.slotsWithBreak).toBe("월 14:00~22:00(휴게 30분), 토 10:00~13:00");
  });

  it("넣은 차례와 무관하게 월→일로 세운다", () => {
    const shuffled = [...weekdays()].reverse();
    expect(workScheduleText(shuffled)!.slots).toBe("월~금 14:00~22:00");
  });

  it("같은 요일이 두 번 들어 있으면 뒤의 것을 쓴다(계약서의 근로시간표와 같은 규칙)", () => {
    const dup: ScheduleDay[] = [
      { day: "mon", work: true, start: "09:00", end: "18:00", breakH: 1 },
      { day: "mon", work: true, start: "14:00", end: "22:00", breakH: 0.5 },
    ];
    const t = workScheduleText(dup)!;
    expect(t.slots).toBe("월 14:00~22:00");
    expect(t.days).toBe(1);
  });

  it("★ 1주 소정근로시간은 급여 엔진과 같은 값이다(연차·주휴 판정이 쓰는 숫자)", () => {
    for (const s of [
      weekdays(),
      weekdays("13:00", "22:30", 0.5), // 1일 9시간 — 엔진은 1일 8시간·1주 40시간으로 묶는다
      sched({ mon: ["16:00", "20:30", 0.5], wed: ["16:00", "20:30", 0.5], fri: ["16:00", "20:30", 0.5] }),
      sched({ mon: ["14:00", "22:00"], tue: ["14:00", "22:00"], wed: ["14:00", "22:00"], thu: ["14:00", "22:00"], fri: ["14:00", "22:00"], sat: ["10:00", "16:00", 0.5] }),
    ]) {
      expect(workScheduleText(s)!.weeklyHours).toBe(computeWeeklyHours(s).weeklyContractual);
    }
    expect(workScheduleText(weekdays("13:00", "22:30", 0.5))!.weeklyHours).toBe(40);
  });

  describe("글로 만들지 않는 경우 — 틀린 시간을 서류에 적지 않는다", () => {
    it("근로시간표가 없거나 근무일이 하나도 없으면 null", () => {
      expect(workScheduleText([])).toBeNull();
      expect(workScheduleText(null)).toBeNull();
      expect(workScheduleText(undefined)).toBeNull();
      expect(workScheduleText(sched({}))).toBeNull();
      expect(workScheduleText("월~금" as any)).toBeNull();
    });
    it("근무일인데 시각이 비었거나 형식이 다르면 null", () => {
      expect(workScheduleText(sched({ mon: ["14:00", "22:00"], tue: ["", "22:00"] }))).toBeNull();
      expect(workScheduleText(sched({ mon: ["14:00", ""] }))).toBeNull();
      expect(workScheduleText(sched({ mon: ["오후 2시", "22:00"] }))).toBeNull();
      expect(workScheduleText(sched({ mon: ["25:00", "26:00"] }))).toBeNull();
      expect(workScheduleText(sched({ mon: ["14:70", "22:00"] }))).toBeNull();
    });
    it("종업이 시업보다 이르거나 같으면 null", () => {
      expect(workScheduleText(sched({ mon: ["22:00", "14:00"] }))).toBeNull();
      expect(workScheduleText(sched({ mon: ["14:00", "14:00", 0] }))).toBeNull();
    });
    it("휴게가 근무시간 이상이면 null", () => {
      expect(workScheduleText(sched({ mon: ["14:00", "15:00", 1] }))).toBeNull();
      expect(workScheduleText(sched({ mon: ["14:00", "15:00", 2] }))).toBeNull();
    });
    it("쉬는 날의 빈 시각은 문제 삼지 않는다", () => {
      expect(workScheduleText(weekdays())).not.toBeNull();
    });
  });
});

describe("certHours — 재직증명서에 근로시간이 어떻게 적히는가(서식과 화면이 같은 판정)", () => {
  const schedule = JSON.stringify(weekdays());
  it("근로계약자는 WORK — 월급제·인센티브·시급제·비율제 근로계약, 3.3% 로 진행해도 같다", () => {
    for (const e of [
      { payScheme: "MONTHLY", isContractor: false },
      { payScheme: "INCENTIVE", isContractor: false },
      { payScheme: "HOURLY", isContractor: false },
      { payScheme: "HOURLY", isContractor: null },
      { payScheme: "RATIO", ratioEmployee: true },
    ]) {
      const r = certHours({ ...e, schedule });
      expect(r.kind).toBe("WORK");
      expect(r.text?.slots).toBe("월~금 14:00~22:00");
    }
  });
  it("위탁계약자는 SERVICE — 완전비율제(근로계약 아님)와 위탁 체크가 켜진 계약", () => {
    for (const e of [
      { payScheme: "RATIO", ratioEmployee: false },
      { payScheme: "RATIO" },
      { payScheme: "HOURLY", isContractor: true },
      { payScheme: "MONTHLY", isContractor: true },
    ]) {
      expect(certHours({ ...e, schedule }).kind).toBe("SERVICE");
    }
  });
  it("근로시간표가 없거나 읽을 수 없으면 NONE — 위탁 여부와 무관하다", () => {
    for (const s of [null, undefined, "", "[]", "{깨진 값", JSON.stringify(sched({})), JSON.stringify(sched({ mon: ["", ""] }))]) {
      expect(certHours({ payScheme: "MONTHLY", schedule: s })).toEqual({ kind: "NONE", text: null });
      expect(certHours({ payScheme: "RATIO", schedule: s }).kind).toBe("NONE");
    }
  });
});
