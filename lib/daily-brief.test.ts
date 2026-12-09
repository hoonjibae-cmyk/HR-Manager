// 운영진 일일 안내 — 오늘 휴가 · 오늘 보강.
//
// 못박아 둘 것 둘:
//  ① **낼 것이 없으면 null** — 매일 "오늘은 없습니다" 가 오면 있는 날의 알림까지 묻힌다.
//  ② 두 갈래를 **한 통에 담지 않는다** — 함수가 아예 따로다.

import { describe, it, expect } from "vitest";
import {
  leaveBriefText,
  makeupBriefText,
  isBriefable,
  dayLabel,
  hhmm,
  DEFAULT_DAILY_CHANNEL,
  DEFAULT_DAILY_TIMING,
  skipReasonOf,
  skipNotice,
  isSchoolBreakTitle,
  SCHOOL_BREAK_KEYWORD,
  type BriefSession,
} from "./daily-brief";
import { buildLeaveCalendar, type LeaveDay } from "./leave-calendar";

const TODAY = "2026-08-12"; // 수요일
const t = (hm: string) => new Date(`${TODAY}T${hm}:00Z`); // KST 벽시계를 UTC 필드에 담는다

const day = (over: Partial<LeaveDay> = {}): LeaveDay =>
  ({
    key: "k1",
    date: TODAY,
    employeeId: 1,
    name: "김서준",
    department: "교수부",
    days: 1,
    pool: "ANNUAL",
    leaveType: "ANNUAL",
    status: "APPROVED",
    requestId: null,
    note: null,
    span: null,
    ...over,
  }) as LeaveDay;

const sess = (over: Partial<BriefSession> = {}): BriefSession => ({
  id: 1,
  name: "이지우",
  department: "교수부",
  category: "IMMEDIATE",
  status: "PLANNED",
  planStart: t("14:00"),
  planEnd: t("16:00"),
  targetClass: "은가람중3",
  headcount: 8,
  ...over,
});

const CAT = { IMMEDIATE: "직전보강", MANDATORY: "내신의무보강", ABSENCE: "결시보강", WEEKEND: "주말근무" };

describe("기본값", () => {
  it("운영진 채널과 14:00 KST", () => {
    expect(DEFAULT_DAILY_CHANNEL).toBe("C0AP5EWJR71");
    expect(DEFAULT_DAILY_TIMING).toMatchObject({ enabled: true, hour: 14, minute: 0 });
  });

  it("날짜·시각 표기", () => {
    expect(dayLabel(TODAY)).toBe("8월 12일 (수)");
    expect(hhmm(t("09:05"))).toBe("09:05");
    expect(hhmm(t("22:00"))).toBe("22:00");
  });
});

describe("오늘 휴가", () => {
  it("**아무도 없으면 null** — 보내지 않는다", () => {
    expect(leaveBriefText([], TODAY)).toBeNull();
  });

  it("다른 날 휴가만 있으면 null (오늘 것만 본다)", () => {
    expect(leaveBriefText([day({ date: "2026-08-13" })], TODAY)).toBeNull();
  });

  it("이름·부서·종류를 한 줄씩", () => {
    const s = leaveBriefText([day()], TODAY)!;
    expect(s).toContain("오늘 휴가");
    expect(s).toContain("8월 12일 (수)");
    expect(s).toContain("• 김서준 (교수부) — 연차");
  });

  it("반차는 '반차' 로 적는다 (0.5일)", () => {
    expect(leaveBriefText([day({ days: 0.5, leaveType: "HALF" })], TODAY)!).toContain("— 반차");
  });

  it("대휴·병가·휴무도 함께 낸다 — 그날 자리에 없는 건 같다", () => {
    const s = leaveBriefText(
      [
        day({ key: "a", name: "가", pool: "COMP" }),
        day({ key: "b", name: "나", pool: "UNPAID_POOL" }),
        day({ key: "c", name: "다", pool: "DAYOFF" }),
      ],
      TODAY
    )!;
    expect(s).toContain("대휴");
    expect(s).toContain("병가·경조");
    expect(s).toContain("휴무");
  });

  it("**승인 대기는 아래에 따로 모은다** — 승인분과 섞이면 그냥 쉬는 사람으로 읽힌다", () => {
    const s = leaveBriefText(
      [day({ key: "a", name: "승인자" }), day({ key: "b", name: "대기자", status: "PENDING" })],
      TODAY
    )!;
    expect(s).toContain("아직 결재되지 않은 건 1건");
    const iApproved = s.indexOf("승인자");
    const iPending = s.indexOf("대기자");
    expect(iApproved).toBeLessThan(iPending);
    expect(s).toContain("승인 대기");
  });

  it("취소 요청도 결재 대기로 본다", () => {
    expect(leaveBriefText([day({ status: "CANCEL_PENDING" })], TODAY)!).toContain(
      "아직 결재되지 않은 건"
    );
  });

  it("인원 수를 머리줄에 적는다", () => {
    const s = leaveBriefText([day({ key: "a" }), day({ key: "b", name: "박도윤" })], TODAY)!;
    expect(s).toContain("2명");
  });

  it("여러 날짜리는 며칠째인지 적는다 — span.index 는 첫날이 1 이라 그대로 적는다", () => {
    const s = leaveBriefText([day({ span: { index: 2, total: 3 } })], TODAY)!;
    expect(s).toContain("3일 중 2일째");
  });

  // 달력 모듈이 만든 span 을 **그대로** 먹여 두 모듈의 약속(첫날 = 1)을 함께 묶는다.
  // 손으로 만든 span 으로만 검사하면 받는 쪽이 1 을 더해도 통과한다 —
  // 실제로 그렇게 이틀짜리 둘째 날이 「2일 중 3일째」 로 슬랙에 나갔다.
  it("이틀짜리 휴가는 첫날 '2일 중 1일째', 둘째 날 '2일 중 2일째' — 총 일수를 넘지 않는다", () => {
    // 2026-08-11(화) ~ 08-12(수)
    const cal = buildLeaveCalendar({
      requests: [
        {
          id: 9,
          employeeId: 1,
          name: "김서준",
          department: "교수부",
          startDate: "2026-08-11",
          endDate: TODAY,
          days: 2,
          leaveType: "ANNUAL",
          status: "APPROVED",
          reason: null,
        },
      ],
      txns: [],
    });
    expect(leaveBriefText(cal, "2026-08-11")!).toContain("2일 중 1일째");
    const last = leaveBriefText(cal, TODAY)!;
    expect(last).toContain("2일 중 2일째");
    expect(last).not.toContain("3일째");
  });

  it("부서가 없으면 괄호를 붙이지 않는다", () => {
    expect(leaveBriefText([day({ department: null })], TODAY)!).toContain("• 김서준 — 연차");
  });

  it("이름 순으로 세운다", () => {
    const s = leaveBriefText([day({ key: "a", name: "하윤" }), day({ key: "b", name: "가온" })], TODAY)!;
    expect(s.indexOf("가온")).toBeLessThan(s.indexOf("하윤"));
  });
});

// 반차는 '오늘 없다' 가 아니라 **'몇 시부터 몇 시까지 없다'** 다 — 종류만 적으면 그 사람이 지금 자리에
// 있는지를 안내만 보고는 알 수 없다(2026-12 요청 — 「반차는 여기 알림에 시간도 표기되게」).
describe("오늘 휴가 — 반차 사용시간", () => {
  const half = (over: Partial<LeaveDay> = {}) =>
    day({ name: "가상직원", days: 0.5, leaveType: "HALF", ...over });

  it("신청서의 「반차일 경우 사용시간」 칸에 적은 시간을 함께 적는다", () => {
    const s = leaveBriefText([half({ note: "병원 (사용시간 14시~18시)" })], TODAY)!;
    expect(s).toContain("• 가상직원 (교수부) — 반차 · 14시~18시");
    // 사유 자체는 채널에 올리지 않는다 — 꺼내는 것은 시간뿐이다
    expect(s).not.toContain("병원");
    expect(s).not.toContain("(사용시간");
  });

  it("사유에 적은 시각 범위도 읽는다 (칸이 없는 빠른 신청 명령 · 관리자 직접 반영)", () => {
    expect(leaveBriefText([half({ note: "병원 18시~22시" })], TODAY)!).toContain("— 반차 · 18시~22시");
    expect(
      leaveBriefText([half({ status: "RECORDED", note: "반차 14:00~18:00" })], TODAY)!
    ).toContain("— 반차 · 14:00~18:00");
  });

  it("**시간을 적지 않았으면 그 사실을 적는다** — 조용히 '반차' 만 나가면 빠진 것인지 알 수 없다", () => {
    expect(leaveBriefText([half({ note: "병원" })], TODAY)!).toContain("— 반차 · 사용시간 미기재");
    expect(leaveBriefText([half({ note: null })], TODAY)!).toContain("— 반차 · 사용시간 미기재");
    // 관리자 직접 반영의 기본 메모에는 시간이 없다
    expect(
      leaveBriefText([half({ status: "RECORDED", note: "관리자 직접 반영 — 연차 사용" })], TODAY)!
    ).toContain("— 반차 · 사용시간 미기재");
  });

  it("옛 오전반차·오후반차는 그 말을 적는다", () => {
    expect(leaveBriefText([half({ leaveType: "HALF_AM", note: "병원" })], TODAY)!).toContain("— 반차 · 오전");
    expect(leaveBriefText([half({ leaveType: "HALF_PM", note: "병원" })], TODAY)!).toContain("— 반차 · 오후");
  });

  it("**종일 휴가에는 시간을 붙이지 않는다** — 칸에 뭔가 적혀 있어도 하루 전체다", () => {
    const s = leaveBriefText([day({ name: "가상직원", note: "여행 (사용시간 14시~18시)" })], TODAY)!;
    expect(s).toContain("• 가상직원 (교수부) — 연차");
    expect(s).not.toContain("14시~18시");
    expect(s).not.toContain("미기재");
  });

  it("결재 대기 반차는 시간 뒤에 상태를 적는다", () => {
    const s = leaveBriefText([half({ status: "PENDING", note: "은행 (사용시간 18시~22시)" })], TODAY)!;
    expect(s).toContain("• 가상직원 (교수부) — 반차 · 18시~22시 · 승인 대기");
  });

  it("직원이 적은 글자가 슬랙 명령으로 읽히지 않게 한다 (<!channel> 로 채널 전체를 부르지 못한다)", () => {
    const s = leaveBriefText([half({ note: "병원 (사용시간 <!channel> 14시 & 그 뒤)" })], TODAY)!;
    expect(s).not.toContain("<!channel>");
    expect(s).toContain("&lt;!channel&gt; 14시 &amp; 그 뒤");
  });

  // 달력 모듈이 만든 값을 **그대로** 먹여 두 모듈을 함께 묶는다 — 달력이 사유를 note 로 넘겨주지
  // 않게 바뀌면 안내에서 시간이 조용히 사라진다(손으로 만든 LeaveDay 로는 잡히지 않는다).
  it("신청서(사유에 붙은 사용시간) → 달력 → 안내까지 이어진다", () => {
    const cal = buildLeaveCalendar({
      requests: [
        {
          id: 21,
          employeeId: 7,
          name: "가상직원",
          department: "교수부",
          startDate: TODAY,
          endDate: TODAY,
          days: 0.5,
          leaveType: "HALF",
          status: "APPROVED",
          reason: "병원 (사용시간 18시~22시)",
        },
        {
          id: 22,
          employeeId: 8,
          name: "가상조교",
          department: "조교팀",
          startDate: TODAY,
          endDate: TODAY,
          days: 0.5,
          leaveType: "HALF",
          status: "PENDING",
          reason: "개인사유",
        },
      ],
      // 관리자 직접 반영 반차 — 메모에 적은 시간
      txns: [
        {
          id: 31,
          employeeId: 9,
          name: "가상강사",
          department: "교수부",
          date: TODAY,
          days: -0.5,
          category: "STATUTORY",
          note: "반차 14시~18시",
          requestId: null,
        },
      ],
    });
    const s = leaveBriefText(cal, TODAY)!;
    expect(s).toContain("• 가상직원 (교수부) — 반차 · 18시~22시");
    expect(s).toContain("• 가상강사 (교수부) — 반차 · 14시~18시");
    expect(s).toContain("• 가상조교 (조교팀) — 반차 · 사용시간 미기재 · 승인 대기");
  });
});

describe("오늘 보강", () => {
  it("**없으면 null**", () => {
    expect(makeupBriefText([], TODAY, CAT)).toBeNull();
  });

  it("시각·이름·종류·대상반을 한 줄씩", () => {
    const s = makeupBriefText([sess()], TODAY, CAT)!;
    expect(s).toContain("오늘 보강·주말근무");
    expect(s).toContain("• 14:00~16:00 · 이지우 (교수부) · 직전보강 · 은가람중3 · 8명");
  });

  it("**취소·미실시는 빼고, 다 빠지면 null**", () => {
    expect(isBriefable({ status: "CANCELED" })).toBe(false);
    expect(isBriefable({ status: "NOSHOW" })).toBe(false);
    expect(isBriefable({ status: "PLANNED" })).toBe(true);
    expect(isBriefable({ status: "CONFIRMED" })).toBe(true);
    expect(
      makeupBriefText([sess({ status: "NOSHOW" }), sess({ id: 2, status: "CANCELED" })], TODAY, CAT)
    ).toBeNull();
  });

  it("실근무를 확정한 건도 낸다 (그날 있는 일인 건 같다)", () => {
    expect(makeupBriefText([sess({ status: "CONFIRMED" })], TODAY, CAT)).not.toBeNull();
  });

  it("시각 순으로 세운다 — 운영진은 시간 축으로 본다", () => {
    const s = makeupBriefText(
      [
        sess({ id: 1, name: "늦은사람", planStart: t("20:00"), planEnd: t("22:00") }),
        sess({ id: 2, name: "이른사람", planStart: t("10:00"), planEnd: t("12:00") }),
      ],
      TODAY,
      CAT
    )!;
    expect(s.indexOf("이른사람")).toBeLessThan(s.indexOf("늦은사람"));
  });

  it("주말근무도 함께 낸다 (대상반·인원은 비어 있다)", () => {
    const s = makeupBriefText(
      [sess({ category: "WEEKEND", targetClass: null, headcount: null })],
      TODAY,
      CAT
    )!;
    expect(s).toContain("주말근무");
    expect(s).not.toContain("· null");
  });

  it("건수를 머리줄에 적고, 뺀 건은 세지 않는다", () => {
    const s = makeupBriefText([sess(), sess({ id: 2, status: "NOSHOW" })], TODAY, CAT)!;
    expect(s).toContain("1건");
  });

  it("모르는 카테고리는 코드를 그대로 적는다 (빈칸으로 흘리지 않는다)", () => {
    expect(makeupBriefText([sess({ category: "NEWKIND" })], TODAY, CAT)!).toContain("NEWKIND");
  });
});

describe("두 갈래는 서로를 모른다", () => {
  it("휴가가 있어도 보강 안내는 비면 null", () => {
    expect(leaveBriefText([day()], TODAY)).not.toBeNull();
    expect(makeupBriefText([], TODAY, CAT)).toBeNull();
  });

  it("보강이 있어도 휴가 안내는 비면 null", () => {
    expect(makeupBriefText([sess()], TODAY, CAT)).not.toBeNull();
    expect(leaveBriefText([], TODAY)).toBeNull();
  });
});


// 학원이 안 도는 날 알림이 오면 '안 봐도 되는 알림' 이 되어 평일 알림까지 무뎌진다.
describe("보내지 않는 날 — 토·일·공휴일·학원방학", () => {
  const MON = "2026-08-10";
  const SAT = "2026-08-15";
  const SUN = "2026-08-16";

  it("평일이고 아무것도 안 걸리면 보낸다 (null)", () => {
    expect(skipReasonOf(MON)).toBeNull();
  });

  it("토요일·일요일은 막는다", () => {
    expect(skipReasonOf(SAT)).toBe("WEEKEND");
    expect(skipReasonOf(SUN)).toBe("WEEKEND");
  });

  it("공휴일은 막는다", () => {
    expect(skipReasonOf(MON, { holidays: [MON] })).toBe("HOLIDAY");
  });

  it("학원방학은 막는다", () => {
    expect(skipReasonOf(MON, { breakDates: [MON] })).toBe("SCHOOL_BREAK");
  });

  it("다른 날 공휴일·방학은 오늘을 막지 않는다", () => {
    expect(skipReasonOf(MON, { holidays: ["2026-08-11"], breakDates: ["2026-08-12"] })).toBeNull();
  });

  // 모르는 것을 방학으로 단정해 거르면 멀쩡한 평일 알림이 통째로 사라진다
  it("**학사일정을 못 읽으면(빈 배열) 막지 않는다**", () => {
    expect(skipReasonOf(MON, { holidays: [], breakDates: [] })).toBeNull();
    expect(skipReasonOf(MON, {})).toBeNull();
  });

  it("주말이 공휴일이기도 하면 주말로 적는다 (둘 다 막는 건 같다)", () => {
    expect(skipReasonOf(SAT, { holidays: [SAT] })).toBe("WEEKEND");
  });

  it("건너뛴 이유를 사람 말로 적는다", () => {
    expect(skipNotice(SAT, "WEEKEND")).toContain("8월 15일 (토)");
    expect(skipNotice(SAT, "WEEKEND")).toContain("주말");
    expect(skipNotice(MON, "SCHOOL_BREAK")).toContain("학원방학");
  });
});

describe("학사일정 제목에서 학원방학 가려내기", () => {
  it("키워드가 들어 있으면 잡는다 — 표기가 사람 손에 달려 있다", () => {
    expect(SCHOOL_BREAK_KEYWORD).toBe("학원방학");
    for (const t of ["학원방학", "7월 학원방학", "학원방학 시작", "[학원방학] 8/1~8/10", "학원 방학"])
      expect(isSchoolBreakTitle(t)).toBe(true);
  });

  it("다른 일정은 잡지 않는다", () => {
    for (const t of ["여름 특강", "개학", "중간고사", "학부모 상담주간", "방학특강 접수", null, undefined, ""])
      expect(isSchoolBreakTitle(t as any)).toBe(false);
  });
});
