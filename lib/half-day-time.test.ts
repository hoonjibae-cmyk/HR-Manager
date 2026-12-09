// 반차 사용시간 — 쓰는 쪽(휴가신청서 저장)과 읽는 쪽(운영진 일일 안내)이 **같은 모양**을 써야 한다.
//
// 못박아 둘 것:
//  ① 저장 모양은 예전 그대로(`사유 (사용시간 14시~18시)`) — 이미 저장된 신청서를 같은 함수로 읽는다.
//  ② 읽는 순서: 신청서 칸에 적은 값 → 사유에 적힌 시각 범위 → 옛 오전·오후반차 → 없음(null).
//  ③ 사유에서 넘겨짚지 않는다 — 시각 하나(「3시 병원 예약」)·날짜 범위·「2-3시간」 은 사용시간이 아니다.

import { describe, it, expect } from "vitest";
import {
  withHalfTimeNote,
  halfTimeNoteOf,
  timeRangeIn,
  halfDayTimeOf,
  HALF_TIME_TAG,
  HALF_TIME_MAX,
  HALF_TIME_MISSING,
} from "./half-day-time";
import { parseLeaveText } from "./slack";

describe("저장 — 사유 끝에 붙인다", () => {
  it("예전과 같은 모양이다 — 이미 저장된 신청서가 이 모양이라 바꾸면 못 읽는다", () => {
    expect(withHalfTimeNote("병원", "14시~18시")).toBe("병원 (사용시간 14시~18시)");
    expect(HALF_TIME_TAG).toBe("사용시간");
  });

  it("사용시간을 적지 않았으면 사유 그대로", () => {
    expect(withHalfTimeNote("병원", "")).toBe("병원");
    expect(withHalfTimeNote("병원", null)).toBe("병원");
    expect(withHalfTimeNote("병원", undefined)).toBe("병원");
    expect(withHalfTimeNote("병원")).toBe("병원");
  });

  it("사유가 비어도 붙인다 (저장하는 쪽이 빈 사유를 '개인사유' 로 바꾸기 전의 값)", () => {
    expect(withHalfTimeNote("", "18시~22시")).toBe(" (사용시간 18시~22시)");
  });
});

describe("읽기 — 신청서 칸에 적은 값", () => {
  it("붙인 것을 그대로 되읽는다", () => {
    expect(halfTimeNoteOf(withHalfTimeNote("병원", "14시~18시"))).toBe("14시~18시");
    expect(halfTimeNoteOf(withHalfTimeNote("", "18시~22시"))).toBe("18시~22시");
    expect(halfTimeNoteOf(withHalfTimeNote("개인사유", "14:00-18:00"))).toBe("14:00-18:00");
  });

  it("값 안에 괄호가 있어도 짝을 맞춰 읽는다", () => {
    expect(halfTimeNoteOf(withHalfTimeNote("병원", "14시~18시 (수업 전)"))).toBe("14시~18시 (수업 전)");
  });

  it("사유에 다른 괄호가 있어도 사용시간만 꺼낸다", () => {
    expect(halfTimeNoteOf("병원(치과) 진료 (사용시간 18시~22시)")).toBe("18시~22시");
  });

  it("사유 중간에 있어도 읽는다 (손으로 적은 경우)", () => {
    expect(halfTimeNoteOf("병원 (사용시간 14시~18시) 진료 후 복귀")).toBe("14시~18시");
  });

  it("앞뒤·사이 공백을 다듬는다", () => {
    expect(halfTimeNoteOf("병원 (사용시간   14시  ~ 18시  )")).toBe("14시 ~ 18시");
  });

  it("없으면 null", () => {
    expect(halfTimeNoteOf("병원 진료")).toBeNull();
    expect(halfTimeNoteOf("")).toBeNull();
    expect(halfTimeNoteOf(null)).toBeNull();
    expect(halfTimeNoteOf(undefined)).toBeNull();
  });

  it("값이 비었으면 null — 빈 괄호를 시간으로 적지 않는다", () => {
    expect(halfTimeNoteOf("병원 (사용시간 )")).toBeNull();
    expect(halfTimeNoteOf("병원 (사용시간)")).toBeNull();
  });

  it("비슷한 말은 꼬리표가 아니다", () => {
    expect(halfTimeNoteOf("문의 (사용시간대 확인 필요)")).toBeNull();
  });

  it("닫는 괄호가 잘려도 남은 데까지 읽는다", () => {
    expect(halfTimeNoteOf("병원 (사용시간 14시~18시")).toBe("14시~18시");
  });
});

describe("읽기 — 사유·메모에 적힌 시각 범위 (칸이 없는 경로: 빠른 신청 명령 · 관리자 직접 반영)", () => {
  it.each([
    ["병원 14시~18시", "14시~18시"],
    ["14:00-18:00 병원", "14:00-18:00"],
    ["14~18시 병원 진료", "14~18시"],
    ["오후 2시~6시 병원", "오후 2시~6시"],
    ["14시부터 18시까지 병원", "14시부터 18시까지"],
    ["2시 30분~6시 은행", "2시 30분~6시"],
    ["18시반~22시", "18시반~22시"],
    ["반차 14시 ~ 18시", "14시 ~ 18시"],
    ["관리자 직접 반영 — 반차 18:00~22:00", "18:00~22:00"],
  ])("「%s」 → %s", (text, expected) => {
    expect(timeRangeIn(text)).toBe(expected);
  });

  it("이음표가 지워진 옛 빠른 신청 사유(「14시 18시 병원」)는 두 시각을 ~ 로 잇는다", () => {
    expect(timeRangeIn("14시 18시 병원")).toBe("14시~18시");
    expect(timeRangeIn("병원 14:00 18:00")).toBe("14:00~18:00");
  });

  it.each([
    ["병원 진료"],
    ["3시 병원 예약"], // 시각 하나만으로는 몇 시부터 몇 시까지인지 모른다
    ["오후 2시 30분 치과"], // 한 시각이다(두 시각이 아니다)
    ["12/9~12/10 여행"], // 날짜 범위
    ["2026-12-09 병원"],
    ["2-3시간 외출"], // 길이지 시각이 아니다
    ["1~2일 뒤 복귀"],
    ["010-1234-5678 로 연락"],
    ["관리자 직접 반영 — 연차 사용"],
    [""],
  ])("「%s」 → 넘겨짚지 않는다(null)", (text) => {
    expect(timeRangeIn(text)).toBeNull();
  });

  it("null·undefined 도 null", () => {
    expect(timeRangeIn(null)).toBeNull();
    expect(timeRangeIn(undefined)).toBeNull();
  });
});

describe("안내에 적을 사용시간 — 읽는 순서", () => {
  it("① 신청서 칸에 적은 값이 먼저다 (사유에 다른 시각이 적혀 있어도)", () => {
    expect(halfDayTimeOf({ leaveType: "HALF", note: "병원 15시~16시 예약 (사용시간 14시~18시)" })).toBe("14시~18시");
  });

  it("② 칸이 비었으면 사유에 적힌 시각 범위", () => {
    expect(halfDayTimeOf({ leaveType: "HALF", note: "병원 18시~22시" })).toBe("18시~22시");
  });

  it("③ 옛 오전반차·오후반차는 그 말을 적는다", () => {
    expect(halfDayTimeOf({ leaveType: "HALF_AM", note: "병원" })).toBe("오전");
    expect(halfDayTimeOf({ leaveType: "HALF_PM", note: null })).toBe("오후");
    // 시간이 적혀 있으면 그쪽이 더 정확하다
    expect(halfDayTimeOf({ leaveType: "HALF_PM", note: "병원 (사용시간 18시~22시)" })).toBe("18시~22시");
  });

  it("④ 어디에도 없으면 null — 부르는 쪽이 '미기재' 로 적는다", () => {
    expect(halfDayTimeOf({ leaveType: "HALF", note: "병원" })).toBeNull();
    expect(halfDayTimeOf({ leaveType: "HALF", note: null })).toBeNull();
    expect(halfDayTimeOf({})).toBeNull();
    expect(HALF_TIME_MISSING).toBe("사용시간 미기재");
  });

  it("칸에 시각이 아닌 말을 적었어도 적은 그대로 낸다 — 고쳐 읽지 않는다", () => {
    expect(halfDayTimeOf({ leaveType: "HALF", note: "병원 (사용시간 수업 끝나고 바로)" })).toBe("수업 끝나고 바로");
  });

  it("길게 적으면 잘라 한 줄에 담는다", () => {
    const long = "14시부터 18시까지 병원 진료를 받고 돌아와서 저녁 수업부터 정상적으로 근무할 예정입니다";
    const out = halfDayTimeOf({ leaveType: "HALF", note: withHalfTimeNote("병원", long) })!;
    expect(out.length).toBe(HALF_TIME_MAX);
    expect(out.endsWith("…")).toBe(true);
    expect(long.startsWith(out.slice(0, -1))).toBe(true);
  });
});

describe("빠른 신청 명령(`/연차 반차 …`)과 맞물림 — 사유에 적은 시간이 안내까지 간다", () => {
  const timeOf = (text: string) => {
    const p = parseLeaveText(text)!;
    return halfDayTimeOf({ leaveType: p.leaveType, note: p.reason });
  };

  it("시각 범위의 이음표(~, -)를 지우지 않는다", () => {
    expect(parseLeaveText("반차 8/14 14시~18시 병원")!.reason).toBe("14시~18시 병원");
    expect(parseLeaveText("반차 8/14 병원 14:00-18:00")!.reason).toBe("병원 14:00-18:00");
    expect(parseLeaveText("반차 8/14 14~18시 병원")!.reason).toBe("14~18시 병원");
    expect(parseLeaveText("반차 8/14 14시 ~ 18시 병원")!.reason).toBe("14시 ~ 18시 병원");
  });

  it("그래서 사용시간이 읽힌다", () => {
    expect(timeOf("반차 8/14 14시~18시 병원")).toBe("14시~18시");
    expect(timeOf("반차 8/14 병원 14:00-18:00")).toBe("14:00-18:00");
    expect(timeOf("반차 8/14 14~18시 병원")).toBe("14~18시");
  });

  it("시간을 적지 않으면 null", () => {
    expect(timeOf("반차 8/14 병원")).toBeNull();
  });

  it("날짜 뒤에 남은 이음표와 글자 사이의 이음표는 예전처럼 지운다", () => {
    expect(parseLeaveText("8/14 - 개인사유")!.reason).toBe("개인사유");
    expect(parseLeaveText("8/14 ~ 가족여행")!.reason).toBe("가족여행");
    expect(parseLeaveText("8/14~8/16 가족여행")!.reason).toBe("가족여행");
    expect(parseLeaveText("8/14 가족-여행")!.reason).toBe("가족 여행");
    expect(parseLeaveText("8/14 병원 -")!.reason).toBe("병원");
  });
});
