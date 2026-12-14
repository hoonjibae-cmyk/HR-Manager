// 휴가 사용 확인서 — 회사 인감이 찍혀 밖(보험사 등)으로 나가는 서류라 **기록에 있는 것만, 끝난 것만** 싣는다.
//
// 못박아 둘 것:
//  ① 고를 수 있는 날 = 승인·반영이 끝났고 오늘까지인 휴가일. 승인 대기·취소 요청·앞날의 휴가는 못 싣는다.
//  ② 서버는 화면이 보낸 날짜를 믿지 않는다 — 열쇠(key)만 받고 내용은 기록에서 다시 만든다.
//  ③ 사유는 문서에도 슬랙에도 싣지 않는다(화면에서 어느 휴가인지 알아보는 데만 쓴다).
//  ④ 연달은 종일 휴가는 한 줄로 묶고, 반차는 묶지 않는다(사용시간이 날마다 다르다).

import { describe, it, expect } from "vitest";
import { buildLeaveCalendar, type LeaveDay } from "./leave-calendar";
import { DOCUMENT_TYPE_LABEL } from "./constants";
import {
  certDaysOf,
  pickCertDays,
  certRows,
  certTotals,
  totalsLabel,
  leaveCertTitle,
  leaveCertStatement,
  certDateLabel,
  cleanCertText,
  leaveCertInputError,
  buildLeaveCertSnapshot,
  readLeaveCertSnapshot,
  leaveCertDmText,
  leaveCertDmBlocks,
  leaveCertLinkText,
  leaveCertSerial,
  leaveCertFilename,
  leaveCertSlackPlan,
  leaveCertSlackNotice,
  LEAVE_CERT_ACTION,
  LEAVE_CERT_DOC_TYPE,
  LEAVE_CERT_LABEL,
  LEAVE_CERT_MAX_ITEMS,
  LEAVE_CERT_MAX_ROWS,
  LEAVE_CERT_TEXT_MAX,
  LEAVE_CERT_TIME_MAX,
  LEAVE_CERT_DEFAULT_PURPOSE,
  type LeaveCertDay,
} from "./leave-certificate";

const TODAY = "2026-12-14"; // 월요일

const EMP = { id: 7, name: "가상직원", department: "교수부" };

/** 신청서 한 건 */
const req = (over: Record<string, any> = {}) => ({
  id: 1,
  employeeId: EMP.id,
  name: EMP.name,
  department: EMP.department,
  startDate: "2026-12-09",
  endDate: "2026-12-09",
  days: 1,
  leaveType: "ANNUAL",
  status: "APPROVED",
  reason: "개인사유",
  ...over,
});

/** 관리자 직접 반영 한 줄 */
const txn = (over: Record<string, any> = {}) => ({
  id: 1,
  employeeId: EMP.id,
  name: EMP.name,
  department: EMP.department,
  date: "2026-12-03",
  days: -1,
  category: "STATUTORY",
  note: "관리자 직접 반영 — 연차 사용",
  requestId: null,
  ...over,
});

const cal = (requests: any[] = [], txns: any[] = [], dayOffs: any[] = []) =>
  buildLeaveCalendar({ requests, txns, dayOffs, holidays: [] });

const days = (requests: any[] = [], txns: any[] = [], opts: Record<string, any> = {}) =>
  certDaysOf(cal(requests, txns), { today: TODAY, ...opts });

const pick = (all: LeaveCertDay[], keys: string[]) => {
  const r = pickCertDays(
    all,
    keys.map((key) => ({ key }))
  );
  if (!r.ok) throw new Error(r.error);
  return r.days;
};

describe("발급 대상이 되는 휴가일", () => {
  it("승인된 연차는 고를 수 있다", () => {
    const [d] = days([req()]);
    expect(d).toMatchObject({
      key: "req-1-2026-12-09",
      date: "2026-12-09",
      kindLabel: "연차",
      days: 1,
      annual: true,
      half: false,
      selectable: true,
      blocked: null,
      source: "REQUEST",
    });
  });

  it("반차는 0.5일이고 신청서에 적은 사용시간을 함께 읽는다", () => {
    const [d] = days([req({ leaveType: "HALF", days: 0.5, reason: "병원 (사용시간 14시~18시)" })]);
    expect(d).toMatchObject({ kindLabel: "반차", days: 0.5, half: true, annual: true, time: "14시~18시" });
  });

  it("관리자 직접 반영분도 고를 수 있다 (반차는 메모의 시각 범위를 읽는다)", () => {
    const [half, full] = days([], [txn({ id: 2, date: "2026-12-04", days: -0.5, note: "반차 14:00~18:00" }), txn()]);
    expect(half).toMatchObject({ key: "txn-2", kindLabel: "반차", days: 0.5, time: "14:00~18:00", source: "RECORDED", selectable: true });
    expect(full).toMatchObject({ key: "txn-1", kindLabel: "연차", days: 1, time: null, selectable: true });
  });

  it("여러 날짜리 신청은 근무일마다 한 줄씩 펼친다 (주말은 빠진다)", () => {
    // 2026-12-10(목) ~ 12-15(화) — 오늘(12-14 월) 이후는 아직 고를 수 없다
    const list = days([req({ startDate: "2026-12-10", endDate: "2026-12-15", days: 4 })], [], {
      requestDays: { 1: 4 },
    });
    expect(list.map((d) => d.date)).toEqual(["2026-12-15", "2026-12-14", "2026-12-11", "2026-12-10"]);
    expect(list.map((d) => d.selectable)).toEqual([false, true, true, true]);
    expect(list[0].blocked).toContain("아직 지나지 않은");
  });

  it("**승인 대기·취소 요청 중인 휴가는 고를 수 없다** — 아직 확정된 사용이 아니다", () => {
    const [pending] = days([req({ status: "PENDING" })]);
    expect(pending.selectable).toBe(false);
    expect(pending.blocked).toContain("승인 대기");
    const [pre] = days([req({ status: "PRE_PENDING" })]);
    expect(pre.selectable).toBe(false);
    const [cancel] = days([req({ status: "CANCEL_PENDING" })]);
    expect(cancel.selectable).toBe(false);
    expect(cancel.blocked).toContain("취소 요청");
  });

  it("반려·취소된 신청은 아예 나오지 않는다", () => {
    expect(days([req({ status: "REJECTED" }), req({ id: 2, status: "CANCELED" })])).toEqual([]);
  });

  it("**오늘은 되고 내일은 안 된다** — '사용하였음' 을 확인하는 서류다", () => {
    const [tomorrow, today] = days([
      req({ id: 1, startDate: TODAY, endDate: TODAY }),
      req({ id: 2, startDate: "2026-12-15", endDate: "2026-12-15" }),
    ]);
    expect(today).toMatchObject({ date: TODAY, selectable: true });
    expect(tomorrow).toMatchObject({ date: "2026-12-15", selectable: false });
  });

  it("평일 휴무는 휴가가 아니라 나오지 않는다", () => {
    const list = certDaysOf(
      cal([], [], [{ id: 5, employeeId: EMP.id, name: EMP.name, department: EMP.department, date: "2026-12-09", title: "(휴무)가상직원" }]),
      { today: TODAY }
    );
    expect(list).toEqual([]);
  });

  it("대휴·병가·경조사는 종류를 갈라 적고 연차유급휴가로 세지 않는다", () => {
    const list = days(
      [
        req({ id: 1, leaveType: "COMP", startDate: "2026-12-01", endDate: "2026-12-01" }),
        req({ id: 2, leaveType: "SICK", startDate: "2026-12-02", endDate: "2026-12-02" }),
        req({ id: 3, leaveType: "SPECIAL", startDate: "2026-12-03", endDate: "2026-12-03" }),
      ],
      [txn({ id: 9, date: "2026-12-04", category: "COMP", note: "대휴 사용" })]
    );
    const by = Object.fromEntries(list.map((d) => [d.date, d]));
    expect(by["2026-12-01"]).toMatchObject({ kindLabel: "대체휴가", annual: false });
    expect(by["2026-12-02"]).toMatchObject({ kindLabel: "병가", annual: false });
    expect(by["2026-12-03"]).toMatchObject({ kindLabel: "경조휴가", annual: false });
    expect(by["2026-12-04"]).toMatchObject({ kindLabel: "대체휴가", annual: false });
  });

  it("옛 오전반차·오후반차는 반차로 적고 시간에 그 말을 쓴다", () => {
    const [d] = days([req({ leaveType: "HALF_PM", days: 0.5, reason: "병원" })]);
    expect(d).toMatchObject({ kindLabel: "반차", days: 0.5, time: "오후" });
  });

  it("**사용시간 칸에 시각이 아닌 말을 적었으면 싣지 않는다** — 밖으로 나가는 서류다", () => {
    const [d] = days([req({ leaveType: "HALF", days: 0.5, reason: "병원 (사용시간 수업 끝나고 바로)" })]);
    expect(d.time).toBeNull();
  });

  it("사용시간 칸에 숫자만 적은 범위(14~18)는 시각으로 읽는다", () => {
    const [d] = days([req({ leaveType: "HALF", days: 0.5, reason: "병원 (사용시간 14~18)" })]);
    expect(d.time).toBe("14시~18시");
  });

  it("종일 휴가에는 사용시간을 붙이지 않는다", () => {
    const [d] = days([req({ reason: "여행 (사용시간 14시~18시)" })]);
    expect(d.time).toBeNull();
  });

  it("**물결표 변형(～ 〜 ∼)은 ~ 로 맞춘다** — 문서 글꼴에 없는 글자라 그대로 두면 PDF 에서 빈칸이 된다", () => {
    const [a] = days([req({ leaveType: "HALF", days: 0.5, reason: "병원 (사용시간 14시～18시)" })]);
    expect(a.time).toBe("14시~18시");
    const [b] = days([], [txn({ days: -0.5, note: "반차 14:00〜18:00" })]);
    expect(b.time).toBe("14:00~18:00");
    const [c] = days([], [txn({ days: -0.5, note: "반차 14시∼18시" })]);
    expect(c.time).toBe("14시~18시");
  });

  it("**신청 일수와 달력의 근무일 수가 다르면 그 신청은 고를 수 없다** — 차감된 일수와 다른 날짜를 확인해 줄 수 없다", () => {
    // 신청은 3일로 차감됐는데(12/9~12/11) 달력에는 2일만 펼쳐진 경우 — 공휴일 표가 그 뒤에 바뀌었다
    const list = certDaysOf(
      buildLeaveCalendar({
        requests: [req({ startDate: "2026-12-09", endDate: "2026-12-11", days: 3 })],
        txns: [],
        holidays: ["2026-12-10"],
      }),
      { today: TODAY, requestDays: { 1: 3 } }
    );
    expect(list).toHaveLength(2);
    expect(list.every((d) => !d.selectable)).toBe(true);
    expect(list[0].blocked).toContain("신청 일수(3일)");
    expect(list[0].blocked).toContain("2일");
  });

  it("하루에 1일을 넘게 적힌 기록은 날짜별로 확인할 수 없어 고를 수 없다", () => {
    const [d] = days([], [txn({ days: -1.5 })]);
    expect(d.selectable).toBe(false);
    expect(d.blocked).toContain("1.5일");
  });

  it("화면에서 알아보라고 사유·메모를 함께 준다 (문서에는 싣지 않는다)", () => {
    const [d] = days([req({ reason: "교통사고 통원치료" })]);
    expect(d.memo).toBe("교통사고 통원치료");
  });

  it("최근 날짜가 위로 온다", () => {
    const list = days([req({ id: 1, startDate: "2026-11-02", endDate: "2026-11-02" }), req({ id: 2 })]);
    expect(list.map((d) => d.date)).toEqual(["2026-12-09", "2026-11-02"]);
  });
});

describe("고른 것 검증 — 서버는 열쇠만 받고 내용은 기록에서 다시 만든다", () => {
  const all = days(
    [
      req({ id: 1, leaveType: "HALF", days: 0.5, reason: "병원 (사용시간 14시~18시)" }),
      req({ id: 2, startDate: "2026-12-10", endDate: "2026-12-11", days: 2 }),
      req({ id: 3, startDate: "2026-12-16", endDate: "2026-12-16" }),
      req({ id: 4, startDate: "2026-12-07", endDate: "2026-12-07", status: "PENDING" }),
    ],
    [txn()]
  );

  it("고른 날만, 날짜 순으로 돌려준다", () => {
    const r = pickCertDays(all, [{ key: "req-2-2026-12-11" }, { key: "req-1-2026-12-09" }]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.days.map((d) => d.date)).toEqual(["2026-12-09", "2026-12-11"]);
  });

  it("아무것도 안 고르면 막는다", () => {
    const r = pickCertDays(all, []);
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error).toContain("하나 이상");
  });

  it("**기록에 없는 열쇠는 막는다** — 화면이 지어낸 날짜를 확인해 주지 않는다", () => {
    const r = pickCertDays(all, [{ key: "req-99-2026-12-09" }]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("찾지 못했습니다");
  });

  it("고를 수 없는 날(앞날·승인 대기)은 까닭과 함께 막는다", () => {
    const future = pickCertDays(all, [{ key: "req-3-2026-12-16" }]);
    expect(future.ok).toBe(false);
    if (!future.ok) {
      expect(future.error).toContain("2026-12-16");
      expect(future.error).toContain("아직 지나지 않은");
    }
    const pending = pickCertDays(all, [{ key: "req-4-2026-12-07" }]);
    expect(pending.ok).toBe(false);
    if (!pending.ok) expect(pending.error).toContain("승인 대기");
  });

  it("같은 날을 두 번 고르면 한 번만 싣는다", () => {
    const r = pickCertDays(all, [{ key: "txn-1" }, { key: "txn-1" }]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.days).toHaveLength(1);
  });

  it("**같은 날짜에 1일을 넘게 고르면 막는다** — 중복 기록을 그대로 확인해 주지 않는다", () => {
    const dup = days([req({ id: 1 })], [txn({ id: 5, date: "2026-12-09" })]);
    const r = pickCertDays(dup, [{ key: "req-1-2026-12-09" }, { key: "txn-5" }]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toContain("2026-12-09에 2일이 선택되었습니다");
      expect(r.error).toContain("중복");
    }
  });

  it("같은 날의 반차 두 번(오전·오후)은 1일이라 된다", () => {
    const two = days(
      [req({ id: 1, leaveType: "HALF", days: 0.5 })],
      [txn({ id: 5, date: "2026-12-09", days: -0.5 })]
    );
    expect(pickCertDays(two, [{ key: "req-1-2026-12-09" }, { key: "txn-5" }]).ok).toBe(true);
  });

  it("한 장에 실을 수 있는 날짜 수를 넘기면 막는다", () => {
    const many = Array.from({ length: LEAVE_CERT_MAX_ITEMS + 1 }, (_, i) => ({ key: `txn-${i}` }));
    const r = pickCertDays(all, many);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(String(LEAVE_CERT_MAX_ITEMS));
  });

  it("**한 장에 담기는 줄 수를 넘기면 막는다** — 인감이 찍히는 서명란이 사용 내역과 다른 장으로 떨어지면 안 된다", () => {
    // 반차는 묶이지 않으므로 한 건이 한 줄이다
    const halves = (n: number) =>
      days(
        Array.from({ length: n }, (_, i) => {
          const date = `2026-11-${String(i + 1).padStart(2, "0")}`;
          return req({ id: i + 1, leaveType: "HALF", days: 0.5, startDate: date, endDate: date });
        })
      );
    const over = halves(LEAVE_CERT_MAX_ROWS + 1);
    const r = pickCertDays(over, over.map((d) => ({ key: d.key })));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toContain(`${LEAVE_CERT_MAX_ROWS}줄`);
      expect(r.error).toContain(`${LEAVE_CERT_MAX_ROWS + 1}줄`);
      expect(r.error).toContain("나눠");
    }
    const fits = halves(LEAVE_CERT_MAX_ROWS);
    expect(pickCertDays(fits, fits.map((d) => ({ key: d.key }))).ok).toBe(true);
  });

  it("연달은 종일 휴가는 한 줄로 세므로 날 수가 많아도 줄 수 안이면 된다 (4주 평일 20일 = 4줄)", () => {
    const month = days([req({ id: 1, startDate: "2026-11-02", endDate: "2026-11-27", days: 20 })]);
    expect(month).toHaveLength(20);
    const r = pickCertDays(month, month.map((d) => ({ key: d.key })));
    expect(r.ok).toBe(true);
    if (r.ok) expect(certRows(r.days)).toHaveLength(4);
  });

  describe("반차 사용시간을 관리자가 고쳐 적을 수 있다", () => {
    it("적은 값이 기록의 값을 대신한다", () => {
      const r = pickCertDays(all, [{ key: "req-1-2026-12-09", time: " 14:00 ~  18:00 " }]);
      expect(r.ok && r.days[0].time).toBe("14:00 ~ 18:00");
    });

    it("적은 값의 물결표 변형도 ~ 로 맞춘다", () => {
      const r = pickCertDays(all, [{ key: "req-1-2026-12-09", time: "14시 ～ 18시" }]);
      expect(r.ok && r.days[0].time).toBe("14시 ~ 18시");
    });

    it("비우면 사용시간 없이 나간다", () => {
      const r = pickCertDays(all, [{ key: "req-1-2026-12-09", time: "" }]);
      expect(r.ok && r.days[0].time).toBeNull();
    });

    it("안 보내면 기록의 값 그대로", () => {
      const r = pickCertDays(all, [{ key: "req-1-2026-12-09" }]);
      expect(r.ok && r.days[0].time).toBe("14시~18시");
    });

    it("종일 휴가에 보낸 시간은 버린다", () => {
      const r = pickCertDays(all, [{ key: "txn-1", time: "14시~18시" }]);
      expect(r.ok && r.days[0].time).toBeNull();
    });

    it("너무 길면 막는다", () => {
      const r = pickCertDays(all, [{ key: "req-1-2026-12-09", time: "가".repeat(LEAVE_CERT_TIME_MAX + 1) }]);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain("사용시간");
    });
  });
});

describe("문서에 적을 줄", () => {
  it("연달은 종일 휴가는 한 줄로 묶는다", () => {
    const all = days([req({ startDate: "2026-12-08", endDate: "2026-12-11", days: 4 })], [], { requestDays: { 1: 4 } });
    const rows = certRows(pick(all, all.map((d) => d.key)));
    expect(rows).toEqual([{ from: "2026-12-08", to: "2026-12-11", kindLabel: "연차", days: 4, time: null }]);
  });

  it("**주말을 사이에 두면 묶지 않는다** — '금~월 2일' 은 읽는 사람이 헷갈린다", () => {
    // 2026-12-11(금) ~ 12-14(월)
    const all = days([req({ startDate: "2026-12-11", endDate: "2026-12-14", days: 2 })], [], { requestDays: { 1: 2 } });
    const rows = certRows(pick(all, all.map((d) => d.key)));
    expect(rows.map((r) => [r.from, r.to, r.days])).toEqual([
      ["2026-12-11", "2026-12-11", 1],
      ["2026-12-14", "2026-12-14", 1],
    ]);
  });

  it("가운데 날을 빼고 고르면 두 줄로 갈린다", () => {
    const all = days([req({ startDate: "2026-12-08", endDate: "2026-12-10", days: 3 })], [], { requestDays: { 1: 3 } });
    const rows = certRows(pick(all, ["req-1-2026-12-08", "req-1-2026-12-10"]));
    expect(rows.map((r) => r.from)).toEqual(["2026-12-08", "2026-12-10"]);
  });

  it("반차는 묶지 않고 사용시간을 줄마다 적는다", () => {
    const all = days([
      req({ id: 1, leaveType: "HALF", days: 0.5, startDate: "2026-12-08", endDate: "2026-12-08", reason: "병원 (사용시간 14시~18시)" }),
      req({ id: 2, leaveType: "HALF", days: 0.5, startDate: "2026-12-09", endDate: "2026-12-09", reason: "병원" }),
    ]);
    const rows = certRows(pick(all, all.map((d) => d.key)));
    expect(rows).toEqual([
      { from: "2026-12-08", to: "2026-12-08", kindLabel: "반차", days: 0.5, time: "14시~18시" },
      { from: "2026-12-09", to: "2026-12-09", kindLabel: "반차", days: 0.5, time: null },
    ]);
  });

  it("종류가 다르면 묶지 않는다", () => {
    const all = days([
      req({ id: 1, startDate: "2026-12-08", endDate: "2026-12-08" }),
      req({ id: 2, leaveType: "SICK", startDate: "2026-12-09", endDate: "2026-12-09" }),
    ]);
    expect(certRows(pick(all, all.map((d) => d.key)))).toHaveLength(2);
  });

  it("신청서와 직접 반영이 섞여도 연달은 연차면 한 줄이다", () => {
    const all = days([req({ id: 1, startDate: "2026-12-08", endDate: "2026-12-08" })], [txn({ id: 3, date: "2026-12-09" })]);
    const rows = certRows(pick(all, all.map((d) => d.key)));
    expect(rows).toEqual([{ from: "2026-12-08", to: "2026-12-09", kindLabel: "연차", days: 2, time: null }]);
  });

  it("날짜 표기 — 하루 · 같은 해의 기간 · 해를 넘는 기간", () => {
    expect(certDateLabel("2026-12-09", "2026-12-09")).toBe("2026년 12월 9일 (수)");
    expect(certDateLabel("2026-12-10", "2026-12-11")).toBe("2026년 12월 10일 (목) ~ 12월 11일 (금)");
    expect(certDateLabel("2026-12-31", "2027-01-01")).toBe("2026년 12월 31일 (목) ~ 2027년 1월 1일 (금)");
  });
});

describe("합계 · 제목 · 확인 문구", () => {
  const mixed = () =>
    days(
      [
        req({ id: 1, leaveType: "HALF", days: 0.5, startDate: "2026-12-08", endDate: "2026-12-08" }),
        req({ id: 2, startDate: "2026-12-09", endDate: "2026-12-10", days: 2 }),
        req({ id: 3, leaveType: "SICK", startDate: "2026-12-11", endDate: "2026-12-11" }),
        req({ id: 4, leaveType: "COMP", startDate: "2026-12-07", endDate: "2026-12-07" }),
      ],
      [],
      { requestDays: { 2: 2 } }
    );

  it("연차·반차만이면 연차유급휴가로 합친다", () => {
    const all = mixed();
    const p = pick(all, ["req-1-2026-12-08", "req-2-2026-12-09", "req-2-2026-12-10"]);
    expect(certTotals(p)).toEqual({ annual: 2.5, groups: [{ label: "연차유급휴가", days: 2.5 }], total: 2.5, allAnnual: true });
    expect(totalsLabel(certTotals(p))).toBe("연차유급휴가 2.5일");
    expect(leaveCertTitle(p)).toBe("연차휴가 사용 확인서");
    expect(leaveCertStatement(p)).toBe("위 사람은 위와 같이 연차유급휴가 2.5일을 사용하였음을 확인합니다.");
  });

  it("다른 휴가가 섞이면 종류별로 갈라 적고 제목이 「휴가 사용 확인서」가 된다", () => {
    const all = mixed();
    const p = pick(all, all.map((d) => d.key));
    const t = certTotals(p);
    expect(t.allAnnual).toBe(false);
    expect(t.annual).toBe(2.5);
    expect(totalsLabel(t)).toBe("연차유급휴가 2.5일 · 대체휴가 1일 · 병가 1일");
    expect(leaveCertTitle(p)).toBe("휴가 사용 확인서");
    expect(leaveCertStatement(p)).toBe("위 사람은 위와 같이 휴가를 사용하였음을 확인합니다.");
  });

  it("연차가 하나도 없으면 연차유급휴가 줄이 없다", () => {
    const all = mixed();
    const p = pick(all, ["req-3-2026-12-11"]);
    expect(totalsLabel(certTotals(p))).toBe("병가 1일");
    expect(leaveCertTitle(p)).toBe("휴가 사용 확인서");
  });
});

describe("제출처·용도 — 관리자가 적는 글", () => {
  it("앞뒤 공백과 줄바꿈을 다듬는다", () => {
    expect(cleanCertText("  가상손해보험 \n 보상팀  ")).toBe("가상손해보험 보상팀");
    expect(cleanCertText(null)).toBe("");
    expect(cleanCertText(123 as any)).toBe("");
  });

  it("**전각 글자는 반각으로 접는다** — 문서 글꼴에 전각 구간이 통째로 없어 그대로 두면 PDF 에서 빈칸이 된다", () => {
    expect(cleanCertText("（주）가상보험　보상팀 ＆ 심사")).toBe("(주)가상보험 보상팀 & 심사");
    expect(cleanCertText("ＡＢＣ１２３")).toBe("ABC123");
    // 한글·보통 글자는 건드리지 않는다
    expect(cleanCertText("㈜가상손해보험 · 보상1팀 (서울)")).toBe("㈜가상손해보험 · 보상1팀 (서울)");
  });

  it("고른 것이 없거나 글이 너무 길면 알려 준다 (화면·서버 같은 함수)", () => {
    expect(leaveCertInputError({ count: 0, submitTo: "", purpose: "" })).toContain("하나 이상");
    expect(leaveCertInputError({ count: 1, submitTo: "가".repeat(LEAVE_CERT_TEXT_MAX + 1), purpose: "" })).toContain("제출처");
    expect(leaveCertInputError({ count: 1, submitTo: "", purpose: "가".repeat(LEAVE_CERT_TEXT_MAX + 1) })).toContain("용도");
    expect(leaveCertInputError({ count: LEAVE_CERT_MAX_ITEMS + 1, submitTo: "", purpose: "" })).toContain(String(LEAVE_CERT_MAX_ITEMS));
    expect(leaveCertInputError({ count: 2, submitTo: "가상손해보험", purpose: "보험금 청구용" })).toBeNull();
  });

  it("제출처는 비워도 된다", () => {
    expect(leaveCertInputError({ count: 1, submitTo: "", purpose: "" })).toBeNull();
  });
});

describe("발급 기록(스냅샷) — 슬랙에서 다시 받을 때 같은 문서가 나와야 한다", () => {
  const all = days([
    req({ id: 1, leaveType: "HALF", days: 0.5, reason: "교통사고 통원치료 (사용시간 14시~18시)" }),
    req({ id: 2, startDate: "2026-12-10", endDate: "2026-12-11", days: 2 }),
  ]);
  const picked = pick(all, all.map((d) => d.key));
  const snap = buildLeaveCertSnapshot({
    employee: {
      name: "가상직원",
      birth: "1990-01-01",
      department: "교수부",
      position: "선임강사",
      hireDate: "2025-01-02",
      resignDate: null,
    },
    picked,
    submitTo: " 가상손해보험 ",
    purpose: "",
    serial: leaveCertSerial(TODAY, 12),
    issueDate: TODAY,
  });

  it("문서에 찍을 것을 모두 담는다", () => {
    expect(snap).toMatchObject({
      v: 1,
      title: "연차휴가 사용 확인서",
      serial: "2026-L00012",
      issueDate: TODAY,
      submitTo: "가상손해보험",
      purpose: LEAVE_CERT_DEFAULT_PURPOSE,
      employee: { name: "가상직원", birth: "1990-01-01", department: "교수부", position: "선임강사" },
      totalsLabel: "연차유급휴가 2.5일",
      statement: "위 사람은 위와 같이 연차유급휴가 2.5일을 사용하였음을 확인합니다.",
      hasHalf: true,
    });
    expect(snap.rows).toEqual([
      { from: "2026-12-09", to: "2026-12-09", kindLabel: "반차", days: 0.5, time: "14시~18시" },
      { from: "2026-12-10", to: "2026-12-11", kindLabel: "연차", days: 2, time: null },
    ]);
  });

  it("**사유는 기록에도 남기지 않는다**", () => {
    expect(JSON.stringify(snap)).not.toContain("교통사고");
    expect(JSON.stringify(snap)).not.toContain("통원치료");
  });

  it("무엇을 골랐는지는 열쇠로 남긴다 (나중에 어느 기록이었는지 되짚는다)", () => {
    expect(snap.items.map((i) => i.key)).toEqual(["req-1-2026-12-09", "req-2-2026-12-10", "req-2-2026-12-11"]);
  });

  it("제출처를 비우면 null", () => {
    const s = buildLeaveCertSnapshot({
      employee: snap.employee,
      picked,
      submitTo: "",
      purpose: "보험금 청구용",
      serial: "2026-L00001",
      issueDate: TODAY,
    });
    expect(s.submitTo).toBeNull();
    expect(s.purpose).toBe("보험금 청구용");
  });

  it("저장한 것을 그대로 되읽는다", () => {
    expect(readLeaveCertSnapshot(JSON.stringify(snap))).toEqual(snap);
    expect(readLeaveCertSnapshot({ ...snap, slack: { sent: true } })).toMatchObject({ serial: "2026-L00012" });
  });

  it("모양이 다르면 null — 다른 문서의 기록으로 확인서를 만들지 않는다", () => {
    expect(readLeaveCertSnapshot(null)).toBeNull();
    expect(readLeaveCertSnapshot("{}")).toBeNull();
    expect(readLeaveCertSnapshot("깨진 글")).toBeNull();
    expect(readLeaveCertSnapshot(JSON.stringify({ ...snap, v: 2 }))).toBeNull();
    expect(readLeaveCertSnapshot(JSON.stringify({ ...snap, rows: [] }))).toBeNull();
    expect(readLeaveCertSnapshot(JSON.stringify({ ...snap, rows: [{ from: "x" }] }))).toBeNull();
  });

  it("발급번호는 그 발급 기록의 번호로 만든다", () => {
    expect(leaveCertSerial("2026-12-14", 7)).toBe("2026-L00007");
    expect(leaveCertSerial("2027-01-02", 123456)).toBe("2027-L123456");
    expect(LEAVE_CERT_DOC_TYPE).toBe("CERT_LEAVE_USE");
  });

  it("발급 이력 화면의 이름표가 같은 종류 값으로 등록돼 있다", () => {
    expect(DOCUMENT_TYPE_LABEL[LEAVE_CERT_DOC_TYPE]).toBe(LEAVE_CERT_LABEL);
  });

  describe("본인 슬랙 DM", () => {
    it("무엇이 발급됐는지와 받는 버튼을 보낸다", () => {
      const text = leaveCertDmText(snap);
      expect(text).toContain("연차휴가 사용 확인서");
      expect(text).toContain("2026년 12월 9일 (수) 반차 0.5일 (14시~18시)");
      expect(text).toContain("2026년 12월 10일 (목) ~ 12월 11일 (금) 연차 2일");
      expect(text).toContain("2026-L00012");
      const blocks = leaveCertDmBlocks(snap, 12);
      const button = blocks.flatMap((b: any) => b.elements ?? []).find((e: any) => e.type === "button");
      expect(button).toMatchObject({ action_id: LEAVE_CERT_ACTION, value: "12" });
    });

    it("**제출처·용도는 슬랙에 싣지 않는다** — 문서에만 적는다(어디에 내는지는 본인 사정이다)", () => {
      const all2 = JSON.stringify([leaveCertDmText(snap), leaveCertDmBlocks(snap, 12), leaveCertLinkText(snap, "https://hr.example.test/x")]);
      expect(all2).not.toContain("가상손해보험");
      expect(all2).not.toContain("1990-01-01");
    });

    it("줄이 많으면 접는다", () => {
      const many = days(
        Array.from({ length: 9 }, (_, i) =>
          req({ id: i + 1, leaveType: "HALF", days: 0.5, startDate: `2026-11-${String(i + 2).padStart(2, "0")}`, endDate: `2026-11-${String(i + 2).padStart(2, "0")}` })
        )
      );
      const s = buildLeaveCertSnapshot({ employee: snap.employee, picked: pick(many, many.filter((d) => d.selectable).map((d) => d.key)), submitTo: "", purpose: "", serial: "2026-L00002", issueDate: TODAY });
      const text = leaveCertDmText(s);
      expect(text).toContain("외 ");
      expect(text.split("\n").filter((l) => l.startsWith("• ")).length).toBeLessThanOrEqual(7);
    });

    it("링크 안내에는 만료를 적는다", () => {
      const t = leaveCertLinkText(snap, "https://hr.example.test/api/documents/leave-cert/file?t=abc");
      expect(t).toContain("<https://hr.example.test/api/documents/leave-cert/file?t=abc|PDF 열기>");
      expect(t).toContain("15분");
    });
  });

  describe("본인 슬랙 전달 — 보낼 수 있는가", () => {
    const ready = { notify: true, slackUserId: "U0VIRTUAL", configured: true, linkReady: true };

    it("다 갖춰지면 보낸다", () => {
      expect(leaveCertSlackPlan(ready)).toBe("SEND");
    });

    it("관리자가 보내지 않기로 하면 보내지 않는다", () => {
      expect(leaveCertSlackPlan({ ...ready, notify: false })).toBe("OFF");
    });

    it("직원에게 슬랙 연동이 없으면 보낼 곳이 없다", () => {
      expect(leaveCertSlackPlan({ ...ready, slackUserId: null })).toBe("NOT_LINKED");
      expect(leaveCertSlackPlan({ ...ready, slackUserId: "  " })).toBe("NOT_LINKED");
    });

    it("앱에 슬랙이 연결돼 있지 않으면 보내지 않는다", () => {
      expect(leaveCertSlackPlan({ ...ready, configured: false })).toBe("NOT_CONFIGURED");
    });

    it("**본인용 링크를 만들 수 없으면 보내지 않는다** — 눌러도 열리지 않는 버튼을 보내지 않는다", () => {
      expect(leaveCertSlackPlan({ ...ready, linkReady: false })).toBe("NO_LINK");
    });

    it("보내지 않기로 한 것이 먼저다 — 연동이 없어도 '보내지 않음' 이다", () => {
      expect(leaveCertSlackPlan({ notify: false, slackUserId: null, configured: false, linkReady: false })).toBe("OFF");
    });

    it("결과 안내 — 보냈으면 무엇이 갔는지 적는다", () => {
      const t = leaveCertSlackNotice({ status: "SENT" }, "가상직원");
      expect(t).toContain("가상직원");
      expect(t).toContain("슬랙 DM");
    });

    it("**못 보냈으면 까닭과 함께 PDF 를 직접 전달하라고 적는다** — 조용히 안 가면 본인은 기다리기만 한다", () => {
      for (const status of ["NOT_LINKED", "NOT_CONFIGURED", "NO_LINK"] as const) {
        const t = leaveCertSlackNotice({ status }, "가상직원");
        expect(t).toContain("직접 전달");
      }
      const failed = leaveCertSlackNotice({ status: "FAILED", hint: "앱이 그 대화방에 없습니다." }, "가상직원");
      expect(failed).toContain("앱이 그 대화방에 없습니다.");
      expect(failed).toContain("직접 전달");
      expect(failed).toContain("발급되었습니다");
    });

    it("보내지 않기로 한 것은 안내하지 않는다", () => {
      expect(leaveCertSlackNotice({ status: "OFF" }, "가상직원")).toBeNull();
    });
  });

  it("파일 이름 — 제목의 공백을 빼고 이름을 붙인다", () => {
    expect(leaveCertFilename(snap)).toBe("연차휴가사용확인서_가상직원.pdf");
    expect(leaveCertFilename({ ...snap, title: "휴가 사용 확인서" })).toBe("휴가사용확인서_가상직원.pdf");
  });
});
