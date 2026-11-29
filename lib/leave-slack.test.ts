import { describe, it, expect } from "vitest";
import {
  leaveBalanceText,
  leaveUseLines,
  modalPeriod,
  leaveBlockNotice,
  ineligibleReason,
  RATIO_LEAVE_NOTICE,
  RATIO_LEAVE_NOTICE_INLINE,
} from "./leave-slack";
import { summarizeLeave, summarizeComp, type LeaveTxn } from "./leave";

const d = (s: string) => new Date(s + "T00:00:00Z");

describe("leaveBalanceText — 직원에게 보여줄 연차 현황", () => {
  const hire = d("2021-01-01");
  const asOf = d("2026-07-26");
  const txns: LeaveTxn[] = [
    { date: d("2025-05-02"), days: 3, type: "USE" }, // 지난 기간
    { date: d("2026-03-10"), days: 2, type: "USE" }, // 이번 기간
  ];

  const s = summarizeLeave(hire, asOf, txns);
  const text = leaveBalanceText("배지훈", s, summarizeComp(txns, asOf));

  it("이번 연차기간의 발생·사용·잔여를 앞세운다", () => {
    expect(text).toContain("*이번 연차기간* 2026.01.01 ~ 2026.12.31 · 6년차");
    expect(text).toContain("발생 17 · 사용 2 · *잔여 15일*");
  });

  it("사용기한과 다음 발생일을 안내한다", () => {
    expect(text).toContain("사용기한 2026.12.31");
    expect(text).toContain("다음 발생 2027.01.01 (17일)");
  });

  it("입사 후 누계(발생 90 · 소멸분)는 직원 화면에 노출하지 않는다", () => {
    expect(text).not.toContain("90");
    expect(text).not.toContain("누계");
    expect(text).not.toContain("소멸분");
  });

  it("대휴 잔여가 없으면 대휴 줄을 넣지 않는다", () => {
    expect(text).not.toContain("대휴보상연차");
  });

  it("대휴가 있으면 별도 줄로 표기", () => {
    const comp: LeaveTxn[] = [
      { date: d("2026-02-01"), days: 2, type: "GRANT", category: "COMP" },
    ];
    const t = leaveBalanceText(
      "배지훈",
      summarizeLeave(hire, asOf, comp),
      summarizeComp(comp, asOf)
    );
    expect(t).toContain("대휴보상연차: 발생 2 · 사용 0 · *잔여 2일*");
  });

  it("1년 미만 직원은 앞으로 발생할 일수를 함께 안내", () => {
    const t = leaveBalanceText(
      "신입",
      summarizeLeave(d("2026-03-01"), asOf, []),
      summarizeComp([], asOf)
    );
    expect(t).toContain("발생 4 · 사용 0 · *잔여 4일*");
    expect(t).toContain("앞으로 7일 더 발생 예정");
  });
});

describe("지난 기간 초과사용 — 발생·사용만으로는 잔여가 안 맞아 보일 때 그 까닭을 함께 적는다", () => {
  // 가상 직원: 입사 2025-11-26, 1년 미만 발생 11일에 11.5일을 써서 기념일 전날 −0.5.
  // 기념일에 15일이 생기면 잔여 14.5 — '발생 15 · 사용 0 · 잔여 14.5' 만 적으면 반나절이 사라진 것처럼 읽힌다.
  const hire = d("2025-11-26");
  const txns: LeaveTxn[] = [
    { date: d("2025-12-24"), days: -1, type: "USE" },
    { date: d("2026-04-22"), days: -3, type: "USE" },
    { date: d("2026-06-25"), days: -2.5, type: "USE" },
    { date: d("2026-07-29"), days: -3, type: "USE" },
    { date: d("2026-10-13"), days: -2, type: "USE" },
  ];

  it("새 기간 — 발생과 사용 사이에 「지난 기간 초과사용 −0.5」 가 들어가고 한 줄로 풀어 적는다", () => {
    const asOf = d("2026-11-27");
    const s = summarizeLeave(hire, asOf, txns);
    const t = leaveBalanceText("가상직원", s, summarizeComp(txns, asOf), undefined, txns);
    expect(t).toContain("발생 15 · 지난 기간 초과사용 −0.5 · 사용 0 · *잔여 14.5일*");
    expect(t).toContain("지난 연차기간에 발생분보다 0.5일을 더 사용해, 이번 기간 발생분에서 먼저 차감했습니다.");
    expect(modalPeriod(s)).toMatchObject({ granted: 15, used: 0, priorOverdraft: 0.5 });
  });

  it("아직 갚지 못한 초과사용(잔여 마이너스)도 무엇인지 적는다", () => {
    const asOf = d("2026-11-20");
    const t = leaveBalanceText("가상직원", summarizeLeave(hire, asOf, txns), summarizeComp(txns, asOf));
    expect(t).toContain("발생 11 · 사용 11.5 · *잔여 -0.5일*");
    expect(t).toContain("발생분보다 0.5일을 더 사용한 상태입니다 — 다음에 발생하는 연차에서 먼저 차감됩니다.");
  });

  it("초과사용이 없으면 예전 문구 그대로다", () => {
    const asOf = d("2026-07-26");
    const t = leaveBalanceText("가상직원", summarizeLeave(d("2021-01-01"), asOf, []), summarizeComp([], asOf));
    expect(t).toContain("발생 17 · 사용 0 · *잔여 17일*");
    expect(t).not.toContain("초과사용");
    expect(t).not.toContain("더 사용");
  });
});

describe("다음 연차기간 날짜로 미리 승인된 휴가 — 이번 기간 사용·잔여에 없으니 따로 적는다", () => {
  // 가상 직원: 2026-12-15 에 새 연차가 생긴다. 11월에 12/15~ 5일을 미리 승인받았다.
  const hire = d("2024-12-15");
  const asOf = d("2026-11-28");
  const txns: LeaveTxn[] = [
    { date: d("2026-03-02"), days: -15, type: "USE" }, // 이번 기간 15일을 다 썼다
    { date: d("2026-12-15"), days: -5, type: "USE" }, // 다음 기간 날짜 — 승인된 휴가
  ];

  it("잔여는 0 그대로이고, 5일이 어디서 빠지는지 한 줄로 알린다", () => {
    const s = summarizeLeave(hire, asOf, txns);
    const t = leaveBalanceText("가상직원", s, summarizeComp(txns, asOf), undefined, txns);
    expect(t).toContain("발생 15 · 사용 15 · *잔여 0일*");
    expect(t).toContain("다음 연차기간(2026.12.15~) 날짜로 승인된 연차 5일은 그날 새로 발생하는 연차에서 차감됩니다.");
    // 초과 사용이 아니다
    expect(t).not.toContain("더 사용한 상태");
  });

  it("그 기간이 시작되면 보통의 사용으로 보인다", () => {
    const at = d("2026-12-16");
    const t = leaveBalanceText("가상직원", summarizeLeave(hire, at, txns), summarizeComp(txns, at), undefined, txns);
    expect(t).toContain("발생 15 · 사용 5 · *잔여 10일*");
    expect(t).not.toContain("다음 연차기간(");
  });
});

describe("사용 내역 — 잔여 숫자만으로는 확인이 안 돼 함께 보여준다", () => {
  const hire = d("2021-01-01");
  const asOf = d("2026-07-26");
  const txns: LeaveTxn[] = [
    { date: d("2025-05-02"), days: -3, type: "USE" }, // 지난 기간 → 안 나온다
    { date: d("2026-07-29"), days: -1, type: "USE" }, // 이번 기간 (미래 승인분)
    { date: d("2026-03-10"), days: -2, type: "USE" },
    { date: d("2026-04-01"), days: -1, type: "USE", category: "COMP" },
    { date: d("2026-02-01"), days: 2, type: "GRANT", category: "COMP" },
  ];
  const s = summarizeLeave(hire, asOf, txns);
  const t = leaveBalanceText("배지훈", s, summarizeComp(txns, asOf), undefined, txns);

  it("이번 연차기간 사용분만 날짜순으로 늘어놓는다", () => {
    const body = t.slice(t.indexOf("*사용 내역*"));
    expect(body.split("\n").filter((l) => l.startsWith("•"))).toEqual([
      "• 2026.03.10 (화) 연차 2일",
      "• 2026.04.01 (수) 대휴 1일",
      "• 2026.07.29 (수) 연차 1일",
    ]);
    expect(t).not.toContain("2025.05.02");
  });

  it("내역을 넘기지 않으면 종전처럼 잔여만 보여준다", () => {
    const only = leaveBalanceText("배지훈", s, summarizeComp(txns, asOf));
    expect(only).not.toContain("*사용 내역*");
  });

  it("사용이 없으면 없다고 알려준다", () => {
    const none = leaveBalanceText(
      "배지훈",
      summarizeLeave(hire, asOf, []),
      summarizeComp([], asOf),
      undefined,
      []
    );
    expect(none).toContain("이번 기간에 사용한 연차가 없습니다");
  });

  it("12건이 넘으면 최근 것을 남기고 오래된 쪽을 접는다", () => {
    const many: LeaveTxn[] = Array.from({ length: 15 }, (_, i) => ({
      date: d(`2026-03-${String(i + 1).padStart(2, "0")}`),
      days: -1,
      type: "USE" as const,
    }));
    const lines = leaveUseLines(many, d("2026-01-01"), d("2026-12-31"));
    expect(lines).toHaveLength(13);
    expect(lines[0]).toBe("• …이전 3건 생략");
    expect(lines[1]).toBe("• 2026.03.04 (수) 연차 1일"); // 1~3일은 접히고 4일부터
    expect(lines[12]).toBe("• 2026.03.15 (일) 연차 1일");
  });

  it("연차기간이 해를 넘겨도 어느 해인지 알 수 있게 연도를 쓴다", () => {
    // 입사일 기준 기간이라 2025.11 ~ 2026.11 처럼 두 해에 걸치는 게 보통이다
    const lines = leaveUseLines(
      [
        { date: d("2025-12-24"), days: -1, type: "USE" },
        { date: d("2026-02-11"), days: -1, type: "USE" },
      ],
      d("2025-11-02"),
      d("2026-11-01")
    );
    expect(lines).toEqual(["• 2025.12.24 (수) 연차 1일", "• 2026.02.11 (수) 연차 1일"]);
  });

  it("연차 미적용 직원도 관리자 부여분을 쓴 내역을 볼 수 있다", () => {
    const used: LeaveTxn[] = [
      { date: d("2026-05-01"), days: 3, type: "ADJUST" },
      { date: d("2026-06-15"), days: -1, type: "USE" },
    ];
    const off = summarizeLeave(d("2024-03-01"), asOf, used, { eligible: false });
    const t2 = leaveBalanceText(
      "서지안",
      off,
      summarizeComp(used, asOf),
      { eligible: false, weeklyHours: 13.5, forcedOff: false },
      used
    );
    expect(t2).toContain("• 2026.06.15 (월) 연차 1일");
  });
});

describe("modalPeriod — 모달 헤더용 요약", () => {
  it("이월분은 발생에 합산해 보여준다", () => {
    const txns: LeaveTxn[] = [{ date: d("2025-07-01"), days: 3, type: "ADJUST" }];
    const p = modalPeriod(summarizeLeave(d("2021-01-01"), d("2026-03-01"), txns));
    expect(p).toEqual({ start: "2026.01.01", end: "2026.12.31", granted: 20, used: 0, priorOverdraft: 0 });
  });
});

describe("연차 미적용 직원이 슬랙에서 보는 안내", () => {
  const hire = d("2024-03-01");
  const asOf = d("2026-07-27");
  const off = summarizeLeave(hire, asOf, [], { eligible: false });
  const noComp = summarizeComp([], asOf);

  const byHours = { eligible: false, weeklyHours: 13.5, forcedOff: false };
  const byContract = { eligible: false, weeklyHours: 40, forcedOff: true };

  it("주 15시간 미만이면 실제 시간과 법 근거를 함께 알려준다", () => {
    const t = leaveBalanceText("서지안", off, noComp, byHours);
    expect(t).toContain("1주 소정근로시간이 13.5시간(15시간 미만)");
    expect(t).toContain("근로기준법 제18조 제3항");
    expect(t).toContain("관리자에게 문의");
    // 없는 연차를 있는 것처럼 말하지 않는다
    expect(t).not.toContain("잔여 0일");
    expect(t).not.toContain("사용기한");
  });

  it("계약상 미적용이면 근로시간을 근거로 대지 않는다", () => {
    const t = leaveBalanceText("홍길동", off, noComp, byContract);
    expect(t).toContain("계약상 연차휴가가 적용되지 않는 근무형태");
    expect(t).not.toContain("15시간");
  });

  it("관리자가 부여한 잔여가 있으면 그 일수와 신청 방법을 알려준다", () => {
    const granted = summarizeLeave(hire, asOf, [{ date: d("2026-05-01"), days: 3, type: "ADJUST" }], {
      eligible: false,
    });
    const t = leaveBalanceText("서지안", granted, noComp, byHours);
    expect(t).toContain("관리자가 따로 부여한 연차 잔여 *3일*");
    expect(t).toContain("`/연차 신청`");
  });

  it("적용 대상이면 종전 문구 그대로", () => {
    const on = summarizeLeave(hire, asOf, []);
    const t = leaveBalanceText("김지연", on, noComp, { eligible: true, weeklyHours: 32.5, forcedOff: false });
    expect(t).toContain("*이번 연차기간*");
    expect(t).not.toContain("근로기준법 제18조");
  });
});

describe("leaveBlockNotice — 신청을 막을지 판단", () => {
  const hire = d("2024-03-01");
  const asOf = d("2026-07-27");
  const e = { eligible: false, weeklyHours: 9, forcedOff: false };

  it("적용 대상은 막지 않는다", () => {
    const on = summarizeLeave(hire, asOf, []);
    expect(leaveBlockNotice(on, summarizeComp([], asOf), { ...e, eligible: true })).toBeNull();
  });

  it("미적용이고 쓸 잔여도 없으면 사유와 함께 막는다", () => {
    const off = summarizeLeave(hire, asOf, [], { eligible: false });
    const msg = leaveBlockNotice(off, summarizeComp([], asOf), e);
    expect(msg).toContain("1주 소정근로시간이 9.0시간");
    expect(msg).toContain("신청할 수 있는 연차·대휴가 없습니다");
  });

  it("관리자 부여분이나 대휴가 남아 있으면 신청을 막지 않는다", () => {
    const granted = summarizeLeave(hire, asOf, [{ date: d("2026-05-01"), days: 2, type: "ADJUST" }], {
      eligible: false,
    });
    expect(leaveBlockNotice(granted, summarizeComp([], asOf), e)).toBeNull();

    const off = summarizeLeave(hire, asOf, [], { eligible: false });
    const withComp = summarizeComp(
      [{ date: d("2026-06-01"), days: 1, type: "GRANT", category: "COMP" }],
      asOf
    );
    expect(leaveBlockNotice(off, withComp, e)).toBeNull();
  });
});

describe("위탁(완전비율제) 안내 문구", () => {
  it("네 경로가 같은 문구를 쓰고, 사유와 다음 행동을 함께 알려준다", () => {
    expect(RATIO_LEAVE_NOTICE).toContain("근로기준법상 연차휴가 적용 대상이 아닙니다");
    expect(RATIO_LEAVE_NOTICE).toContain("관리자에게 문의");
    // 모달 오류칸용은 줄바꿈 없이 한 줄
    expect(RATIO_LEAVE_NOTICE_INLINE).not.toContain("\n");
    expect(RATIO_LEAVE_NOTICE_INLINE).toContain("근로기준법상 연차휴가 적용 대상이 아닙니다");
  });

  it("초단시간 미적용과는 사유를 다르게 말한다", () => {
    // 위탁은 애초에 근로기준법 밖, 초단시간은 근로자인데 §18③ 으로 연차만 없음
    expect(RATIO_LEAVE_NOTICE).not.toContain("제18조");
    expect(ineligibleReason({ eligible: false, weeklyHours: 13.5, forcedOff: false })).toContain(
      "제18조 제3항"
    );
  });
});
