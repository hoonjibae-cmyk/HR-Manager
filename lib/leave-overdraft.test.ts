// 연차 초과 사용(잔여 마이너스) 신청 — 판정·안내·동의란.
// 동의 없이 초과 신청이 만들어지면 퇴직 시 초과분을 공제할 근거(§43 의 명시적 동의)가 없다.

import { describe, it, expect } from "vitest";
import {
  checkOverdraft,
  showConsentUpfront,
  affectsAnnualBalance,
  overdraftNoticeText,
  overdraftApprovalLine,
  OVERDRAFT_CONSENT_LABEL, buildConsentRecord, parseConsentRecord, consentRecordHtml,
  leavePoolFor,
  checkAgainstPool,
  nextPeriodNoticeText,
  nextPeriodLine,
  nextPeriodShortNote,
  legacyNextPeriodNote,
} from "./leave-overdraft";
import { recordHash } from "./vacation-hash";
import {
  leaveModalView,
  readLeaveModal,
  leaveModalHasConsent,
  approvalBlocks,
  preApprovalBlocks,
  decidedBlocks,
  recordBlocks,
} from "./slack";

describe("checkOverdraft — 이번 신청으로 잔여가 0 밑으로 가는가", () => {
  it("잔여 안이면 초과 아님", () => {
    const c = checkOverdraft({ leaveType: "ANNUAL", remaining: 3, pending: 0, days: 2 });
    expect(c.overdrawn).toBe(false);
    expect(c.after).toBe(1);
  });

  it("잔여를 딱 다 쓰는 것(0)은 초과가 아니다", () => {
    expect(checkOverdraft({ leaveType: "ANNUAL", remaining: 2, pending: 0, days: 2 }).overdrawn).toBe(false);
  });

  it("이번 신청으로 마이너스가 되면 초과", () => {
    const c = checkOverdraft({ leaveType: "ANNUAL", remaining: 1, pending: 0, days: 2 });
    expect(c.overdrawn).toBe(true);
    expect(c.after).toBe(-1);
  });

  it("이미 마이너스면 반차 하나도 초과", () => {
    const c = checkOverdraft({ leaveType: "HALF", remaining: -1, pending: 0, days: 0.5 });
    expect(c.overdrawn).toBe(true);
    expect(c.after).toBe(-1.5);
  });

  it("승인 대기 신청을 함께 뺀다 — 연달아 낸 두 건이 합쳐 넘는 경우", () => {
    // 잔여 1일, 이미 1일 신청이 대기 중 → 이번 1일은 승인되면 −1
    const c = checkOverdraft({ leaveType: "ANNUAL", remaining: 1, pending: 1, days: 1 });
    expect(c.overdrawn).toBe(true);
    expect(c.after).toBe(-1);
  });

  it("대휴·병가·경조사는 연차 잔여와 무관 — 초과로 보지 않는다", () => {
    for (const t of ["COMP", "SICK", "SPECIAL"]) {
      expect(affectsAnnualBalance(t)).toBe(false);
      expect(checkOverdraft({ leaveType: t, remaining: -3, pending: 0, days: 1 }).overdrawn).toBe(false);
    }
  });

  it("소수 잔차가 판정을 흔들지 않는다 (0.1+0.2 류)", () => {
    const c = checkOverdraft({ leaveType: "HALF", remaining: 0.1 + 0.2 + 0.2, pending: 0, days: 0.5 });
    expect(c.after).toBe(0);
    expect(c.overdrawn).toBe(false);
  });
});

describe("showConsentUpfront — 양식을 열 때부터 띄우나", () => {
  it("쓸 수 있는 잔여가 0 이하면 띄운다", () => {
    expect(showConsentUpfront(0, 0)).toBe(true);
    expect(showConsentUpfront(-2, 0)).toBe(true);
    expect(showConsentUpfront(1, 1)).toBe(true); // 대기분을 빼면 0
  });
  it("잔여가 남아 있으면 띄우지 않는다 — 제출 때 판정", () => {
    expect(showConsentUpfront(0.5, 0)).toBe(false);
    expect(showConsentUpfront(3, 1)).toBe(false);
  });
});

describe("안내 문구", () => {
  it("제출 때 — 잔여·대기·이번 신청·신청 후를 모두 적는다", () => {
    const t = overdraftNoticeText({ remaining: 1, pending: 0.5, days: 2, after: -1.5 });
    expect(t).toContain("현재 잔여 *1일*");
    expect(t).toContain("승인 대기 0.5일");
    expect(t).toContain("이번 신청 2일");
    expect(t).toContain("*신청 후 -1.5일*");
  });
  it("원칙(발생분 안에서만 사용)과 두 가지 처리(이후 발생분으로 충당·퇴직월 급여 공제)를 적는다", () => {
    const t = overdraftNoticeText({ remaining: 0, pending: 0, days: 0, after: 0 }, { upfront: true });
    expect(t).toContain("이미 발생한 일수 안에서 사용하는 것이 원칙");
    expect(t).toContain("이후 발생하는 연차로 초과분이 먼저 채워집니다");
    expect(t).toContain("퇴직월 급여에서 공제");
    expect(t).toContain("1일 통상임금");
  });
  it("동의 문구는 슬랙 선택지 한도(75자) 안이다", () => {
    expect(OVERDRAFT_CONSENT_LABEL.length).toBeLessThanOrEqual(75);
  });
});

describe("휴가신청서 모달 — 동의란", () => {
  const base = { empName: "홍길동", remaining: 0, compRemaining: 0, serviceLabel: "1년", channel: "C1" };

  it("초과가 아니면 동의란이 없다 (기존 양식 그대로)", () => {
    const v: any = leaveModalView({ ...base, remaining: 5 });
    expect(leaveModalHasConsent(v)).toBe(false);
    expect(v.blocks.some((b: any) => b.block_id === "overdraft_notice")).toBe(false);
  });

  it("초과면 안내와 동의 체크란이 양식 맨 아래(제출 버튼 위)에 붙는다", () => {
    const v: any = leaveModalView({
      ...base,
      overdraft: { check: { remaining: 0, pending: 0, days: 0, after: 0 }, upfront: true },
    });
    expect(leaveModalHasConsent(v)).toBe(true);
    const ids = v.blocks.map((b: any) => b.block_id).filter(Boolean);
    expect(ids.slice(-2)).toEqual(["overdraft_notice", "consent"]);
    const consent = v.blocks.find((b: any) => b.block_id === "consent");
    // 필수로 두면 슬랙 기본 문구만 떠서 왜 막혔는지 모른다 — 서버가 검사한다
    expect(consent.optional).toBe(true);
    expect(consent.element.type).toBe("checkboxes");
    expect(consent.element.options[0].text.text).toBe(OVERDRAFT_CONSENT_LABEL);
  });

  it("다시 그릴 때 적어 둔 값을 그대로 살린다", () => {
    const v: any = leaveModalView({
      ...base,
      overdraft: { check: { remaining: 1, pending: 0, days: 2, after: -1 } },
      prefill: {
        kind: "ANNUAL",
        start: "2026-10-05",
        end: "2026-10-06",
        halftime: "",
        reason: "가족여행",
        workplan: "대강 김OO",
        consent: false,
      },
    });
    const el = (id: string) => v.blocks.find((b: any) => b.block_id === id).element;
    expect(el("kind").initial_option.value).toBe("ANNUAL");
    expect(el("start").initial_date).toBe("2026-10-05");
    expect(el("end").initial_date).toBe("2026-10-06");
    expect(el("reason").initial_value).toBe("가족여행");
    expect(el("workplan").initial_value).toBe("대강 김OO");
    expect(el("halftime").initial_value).toBeUndefined();
    expect(el("consent").initial_options).toBeUndefined(); // 동의는 미리 체크하지 않는다
  });

  it("제출값에서 동의 여부를 읽는다", () => {
    const checked = { state: { values: { consent: { v: { selected_options: [{ value: "agree" }] } } } } };
    const unchecked = { state: { values: { consent: { v: { selected_options: [] } } } } };
    expect(readLeaveModal(checked).consent).toBe(true);
    expect(readLeaveModal(unchecked).consent).toBe(false);
    expect(readLeaveModal({ state: { values: {} } }).consent).toBe(false);
  });
});

describe("승인 카드·중간결재 DM — 초과 신청 표시", () => {
  const args = {
    requestId: 7,
    name: "홍길동",
    dept: "교수부",
    start: new Date(Date.UTC(2026, 9, 5)),
    end: new Date(Date.UTC(2026, 9, 6)),
    days: 2,
    reason: "[연차] 가족여행",
    remaining: 1,
  };
  const has = (blocks: any[]) => JSON.stringify(blocks).includes("잔여 초과 신청");

  it("초과 동의 신청이면 버튼 위에 표시가 붙는다", () => {
    const a = approvalBlocks({ ...args, overdraftAfter: -1 });
    const p = preApprovalBlocks({ ...args, overdraftAfter: -1 });
    expect(has(a)).toBe(true);
    expect(has(p)).toBe(true);
    const idx = a.findIndex((b: any) => b.type === "actions");
    expect(JSON.stringify(a[idx - 1])).toContain("잔여 초과 신청");
    expect(overdraftApprovalLine(-1)).toContain("승인 시 잔여 -1일");
  });

  it("보통 신청에는 붙지 않는다", () => {
    expect(has(approvalBlocks(args))).toBe(false);
    expect(has(preApprovalBlocks(args))).toBe(false);
  });
});

describe("동의 기록 원문", () => {
  const base = {
    check: { remaining: 0.5, pending: 1, days: 1, after: -1.5 },
    channel: "SLACK_MODAL" as const,
    account: "U_TEST",
    employee: { id: 7, name: "가상직원", department: "교수부" },
    leave: { type: "ANNUAL", typeLabel: "연차", start: new Date("2026-10-05T00:00:00Z"), end: new Date("2026-10-05T00:00:00Z"), days: 1 },
    at: new Date("2026-09-28T05:07:09Z"),
  };

  it("신청 순간의 안내문·동의 문구·수치·경로·계정을 그대로 담는다", () => {
    const r = buildConsentRecord(base);
    expect(r.v).toBe(1);
    expect(r.label).toBe(OVERDRAFT_CONSENT_LABEL);
    expect(r.notice).toContain("퇴직월 급여에서 공제");
    expect(r.notice).toContain("신청 후 -1.5일");
    expect(r.notice).not.toContain("*"); // 슬랙 서식 기호 없이 평문
    expect(r.figures).toEqual({ remaining: 0.5, pending: 1, days: 1, after: -1.5 });
    expect(r.leave).toMatchObject({ start: "2026-10-05", end: "2026-10-05", days: 1 });
    expect(r.channel).toBe("SLACK_MODAL");
    expect(r.account).toBe("U_TEST");
    expect(r.agreedAt).toBe("2026-09-28T05:07:09.000Z");
  });

  it("저장한 JSON 을 되읽고, 모르는 형식은 null", () => {
    const r = buildConsentRecord(base);
    expect(parseConsentRecord(JSON.stringify(r))).toEqual(r);
    expect(parseConsentRecord(null)).toBeNull();
    expect(parseConsentRecord("{bad")).toBeNull();
    expect(parseConsentRecord(JSON.stringify({ v: 2 }))).toBeNull();
  });

  it("지문은 키 순서와 무관하고, 내용이 바뀌면 달라진다", () => {
    const r = buildConsentRecord(base);
    const shuffled = Object.fromEntries(Object.entries(r).reverse());
    expect(recordHash(shuffled)).toBe(recordHash(r));
    expect(recordHash({ ...r, figures: { ...r.figures, after: -1 } })).not.toBe(recordHash(r));
  });

  it("동의 기록 문서 — 원문·수치·경로·점검값을 싣고 KST 로 적는다", () => {
    const r = buildConsentRecord(base);
    const h = consentRecordHtml({ companyName: "가상학원", requestId: 11, status: "승인", record: r, hash: "abc123", printedAt: new Date("2026-09-28T06:00:00Z") });
    expect(h).toContain("연차 초과사용 급여공제 동의 기록");
    expect(h).toContain(OVERDRAFT_CONSENT_LABEL);
    expect(h).toContain("2026-09-28 14:07:09 (KST)");
    expect(h).toContain("슬랙 휴가신청서");
    expect(h).toContain("U_TEST");
    expect(h).toContain("-1.5일");
    expect(h).toContain("abc123");
  });

  it("원문 저장 전 신청은 남은 것만 적고 그 사실을 밝힌다", () => {
    const h = consentRecordHtml({
      companyName: "가상학원",
      requestId: 3,
      status: "승인",
      record: null,
      hash: null,
      legacy: { agreedAt: new Date("2026-09-20T01:00:00Z"), after: -1, employeeName: "가상직원", department: null, typeLabel: "연차", start: new Date("2026-09-22T00:00:00Z"), end: new Date("2026-09-22T00:00:00Z"), days: 1, source: "SLACK" },
      printedAt: new Date(),
    });
    expect(h).toContain("동의 원문을 저장하기 전에 접수");
    expect(h).toContain("-1일");
    expect(h).toContain("2026-09-20 10:00:00 (KST)");
  });

  it("이름에 섞인 태그는 글자로만 나간다", () => {
    const r = buildConsentRecord({ ...base, employee: { ...base.employee, name: "<b>x</b>" } });
    expect(consentRecordHtml({ companyName: "a", requestId: 1, status: "승인", record: r, hash: null, printedAt: new Date() })).not.toContain("<b>x</b>");
  });
});

describe("다음 연차기간 날짜의 신청 — 그 기간에 새로 발생하는 연차로 판정한다 (초과 사용이 아니다)", () => {
  // 2026-11 실제로 겪은 것(날짜만 옮긴 가상 직원): 연차가 12/15 에 새로 발생하는 직원이 11/27 에
  // 12/15~12/21(5일)을 신청했는데, 이번 기간 잔여(0일)로 판정해 「초과사용 급여공제 동의」를 받았다
  // (신청 시점 잔여 0 − 이번 신청 5 → 승인 시 −5). 휴가가 시작되는 날에는 새 연차 15일이 이미 생겨
  // 있으므로 '앞으로 발생할 연차를 미리 당겨 쓰는 것' 이 아니다 — 그 전에 퇴사하면 휴가 자체가 없다.
  const d = (s: string) => new Date(`${s}T00:00:00Z`);
  const hire = d("2024-12-15"); // 이번 기간 2025-12-15 ~ 2026-12-14(2년차) · 다음 기간 2026-12-15 ~ (15일 발생)
  const now = new Date("2026-11-27T09:51:21Z");
  const base = { hireDate: hire, now, eligible: true, remaining: 0, futureUses: [], pendings: [] };

  it("**시작일이 다음 기념일 이후면 다음 기간의 몫** — 발생 예정 15일에서 5일, 초과가 아니다", () => {
    const pool = leavePoolFor({ ...base, start: d("2026-12-15") });
    expect(pool).toMatchObject({
      scope: "NEXT",
      remaining: 15,
      pending: 0,
      next: { start: "2026-12-15", end: "2027-12-14", grant: 15, debt: 0, used: 0 },
    });
    const c = checkAgainstPool({ leaveType: "ANNUAL", days: 5, pool });
    expect(c.overdrawn).toBe(false);
    expect(c.after).toBe(10);
    expect(c.next?.start).toBe("2026-12-15");
  });

  it("기념일 전날까지는 이번 기간의 몫 — 잔여 0 이면 예전처럼 초과(동의 필요)", () => {
    const pool = leavePoolFor({ ...base, start: d("2026-12-14") });
    expect(pool).toEqual({ scope: "CURRENT", remaining: 0, pending: 0 });
    expect(checkAgainstPool({ leaveType: "ANNUAL", days: 1, pool })).toMatchObject({ overdrawn: true, after: -1 });
  });

  it("이번 기간이 마이너스로 끝나면 그만큼은 새 발생분에서 먼저 빠진다 (15 − 2 = 13)", () => {
    const pool = leavePoolFor({ ...base, remaining: -2, start: d("2026-12-15") });
    expect(pool.next).toMatchObject({ grant: 15, debt: 2 });
    expect(pool.remaining).toBe(13);
  });

  it("이번 기간 날짜의 승인 대기도 넘어갈 초과사용에 넣어 본다 (잔여 1 − 대기 3 → 2일이 넘어간다)", () => {
    const pool = leavePoolFor({
      ...base,
      remaining: 1,
      start: d("2026-12-15"),
      pendings: [{ start: d("2026-12-01"), days: 3 }],
    });
    expect(pool.next?.debt).toBe(2);
    expect(pool.remaining).toBe(13);
    expect(pool.pending).toBe(0); // 다음 기간을 겨냥한 대기는 없다
  });

  it("1년 미만은 기념일 전에 더 생길 월 개근분을 먼저 셈한다 — 지금 −1 이어도 2일이 더 생기면 넘어갈 초과는 없다", () => {
    const y1 = d("2025-12-15"); // 1년차 — 다음 기간에 15일
    const pool = leavePoolFor({ ...base, hireDate: y1, remaining: -1, scheduled: 2, start: d("2026-12-16") });
    expect(pool.next).toMatchObject({ start: "2026-12-15", grant: 15, debt: 0 });
    expect(pool.remaining).toBe(15);
  });

  it("그 기간 날짜로 이미 승인된 사용·승인 대기를 뺀다 — 넘으면 그 기간 기준의 초과(동의 필요)", () => {
    const pool = leavePoolFor({
      ...base,
      start: d("2027-01-11"),
      futureUses: [
        { date: d("2026-12-15"), days: 5 },
        { date: d("2026-12-28"), days: 3 },
        { date: d("2026-06-01"), days: 4 }, // 이번 기간의 사용 — 다음 기간 셈에 들지 않는다
      ],
      pendings: [
        { start: d("2027-02-01"), days: 3 },
        { start: d("2026-12-10"), days: 1 }, // 이번 기간 날짜의 대기 — 다음 기간 대기가 아니다
      ],
    });
    expect(pool.next).toMatchObject({ grant: 15, used: 8, debt: 1 }); // 잔여 0 − 이번 기간 대기 1 → 1일이 넘어간다
    expect(pool.remaining).toBe(6);
    expect(pool.pending).toBe(3);
    const c = checkAgainstPool({ leaveType: "ANNUAL", days: 4, pool });
    expect(c).toMatchObject({ overdrawn: true, after: -1 });
  });

  it("이번 기간 날짜의 신청은 다음 기간을 겨냥한 승인 대기에 영향받지 않는다", () => {
    const pool = leavePoolFor({
      ...base,
      remaining: 3,
      start: d("2026-12-01"),
      pendings: [{ start: d("2026-12-15"), days: 5 }],
    });
    expect(pool).toEqual({ scope: "CURRENT", remaining: 3, pending: 0 });
    expect(checkAgainstPool({ leaveType: "ANNUAL", days: 1, pool }).overdrawn).toBe(false);
  });

  it("근속에 따라 발생 일수가 달라진다 — 6년을 채우는 기념일에는 17일", () => {
    const pool = leavePoolFor({
      ...base,
      hireDate: d("2021-01-01"),
      now: new Date("2026-12-20T03:00:00Z"),
      start: d("2027-01-04"),
    });
    expect(pool.next).toMatchObject({ start: "2027-01-01", end: "2027-12-31", grant: 17 });
  });

  it("두 기간 뒤 날짜도 그 날짜가 속한 기간으로 본다 (넘어갈 초과사용은 셈하지 않는다)", () => {
    const pool = leavePoolFor({ ...base, remaining: -3, start: d("2028-01-10") });
    expect(pool.next).toMatchObject({ start: "2027-12-15", end: "2028-12-14", grant: 16, debt: 0 });
  });

  it("연차 미적용 직원은 기간이 없다 — 언제나 지금 잔여(관리자 부여분)로 본다", () => {
    const pool = leavePoolFor({ ...base, eligible: false, remaining: 2, start: d("2027-03-02") });
    expect(pool).toEqual({ scope: "CURRENT", remaining: 2, pending: 0 });
  });

  it("대휴·병가는 연차 잔여와 무관 — 다음 기간이어도 초과로 보지 않는다", () => {
    const pool = leavePoolFor({ ...base, start: d("2026-12-15"), futureUses: [{ date: d("2026-12-16"), days: 15 }] });
    expect(checkAgainstPool({ leaveType: "SICK", days: 3, pool }).overdrawn).toBe(false);
  });

  describe("알림 — 동의 대신 알리기만 한다", () => {
    const pool = leavePoolFor({ ...base, start: d("2026-12-15") });
    const c = checkAgainstPool({ leaveType: "ANNUAL", days: 5, pool });

    it("신청자 안내 — 어느 기간의 연차인지, 며칠 중 며칠인지, 초과 사용이 아님을 적는다", () => {
      const t = nextPeriodNoticeText(c)!;
      expect(t).toContain("다음 연차기간");
      expect(t).toContain("2026-12-15 ~ 2027-12-14");
      expect(t).toContain("새로 발생하는 연차 15일");
      expect(t).toContain("이번 신청 5일");
      expect(t).toContain("10일");
      expect(t).toContain("초과 사용이 아닙니다");
      // 동의·공제 이야기는 하지 않는다
      expect(t).not.toContain("동의");
      expect(t).not.toContain("공제");
    });

    it("승인 카드용 한 줄 — 현재 잔여와 무관하다는 것까지", () => {
      const line = nextPeriodLine(c)!;
      expect(line).toContain("다음 연차기간");
      expect(line).toContain("2026-12-15");
      expect(line).toContain("15일");
      expect(line).toContain("10일");
      expect(line).toContain("현재 잔여와 무관");
    });

    it("이미 접수된 신청을 다시 비출 때는 넘게 됐어도 줄을 지우지 않는다 — 다음 기간의 신청이라는 것은 알려야 한다", () => {
      const over = checkAgainstPool({ leaveType: "ANNUAL", days: 16, pool });
      expect(nextPeriodLine(over)).toBeNull(); // 접수 때는 동의 절차를 탄다
      const line = nextPeriodLine(over, { existing: true })!;
      expect(line).toContain("다음 연차기간 연차");
      expect(line).toContain("-1일");
      expect(line).toContain("확인이 필요합니다");
      expect(nextPeriodShortNote(over)).toBe("다음 연차기간(2026-12-15~) 발생분에서 차감 · 그 기간 잔여 -1일 예정");
    });

    it("이번 기간의 신청·초과 신청에는 알림이 없다", () => {
      const cur = checkAgainstPool({ leaveType: "ANNUAL", days: 1, pool: leavePoolFor({ ...base, remaining: 3, start: d("2026-12-01") }) });
      expect(nextPeriodNoticeText(cur)).toBeNull();
      expect(nextPeriodLine(cur)).toBeNull();
      const over = checkAgainstPool({ leaveType: "ANNUAL", days: 16, pool });
      expect(over.overdrawn).toBe(true);
      expect(nextPeriodNoticeText(over)).toBeNull();
    });

    it("넘어갈 초과사용·이미 승인된 사용이 있으면 셈을 풀어 적는다", () => {
      const p2 = leavePoolFor({ ...base, remaining: -2, start: d("2026-12-15"), futureUses: [{ date: d("2026-12-22"), days: 3 }] });
      const t = nextPeriodNoticeText(checkAgainstPool({ leaveType: "ANNUAL", days: 5, pool: p2 }))!;
      expect(t).toContain("이번 기간 초과사용 2일");
      expect(t).toContain("이미 승인된 3일");
      expect(t).toContain("5일"); // 15 − 2 − 3 − 5 = 5
    });
  });

  describe("그 기간 발생분까지 넘는 신청 — 그때는 동의를 받는다", () => {
    const pool = leavePoolFor({ ...base, start: d("2026-12-15"), futureUses: [{ date: d("2026-12-15"), days: 13 }] });
    const c = checkAgainstPool({ leaveType: "ANNUAL", days: 4, pool });

    it("안내문이 다음 연차기간 기준임을 밝힌다", () => {
      expect(c).toMatchObject({ overdrawn: true, remaining: 2, after: -2 });
      const t = overdraftNoticeText(c);
      expect(t).toContain("다음 연차기간(2026-12-15 ~ 2027-12-14)");
      expect(t).toContain("*2일*");
      expect(t).toContain("신청 후 -2일");
      expect(t).toContain("퇴직월 급여에서 공제");
    });

    it("승인 카드 표시도 어느 기간의 초과인지 적는다", () => {
      expect(overdraftApprovalLine(c.after, c.next)).toContain("다음 연차기간(2026-12-15~)");
      // 이번 기간의 초과 신청은 예전 문구 그대로다
      expect(overdraftApprovalLine(-1)).toBe("⚠️ *잔여 초과 신청* — 승인 시 잔여 -1일 · 신청자가 퇴직 시 초과분 급여 공제에 동의함");
    });

    it("동의 기록에 판정 기준(다음 기간·발생 예정·이미 승인)을 함께 새긴다", () => {
      const rec = buildConsentRecord({
        check: c,
        channel: "SLACK_MODAL",
        account: "UVT1",
        employee: { id: 1, name: "가상직원", department: "교수부" },
        leave: { type: "ANNUAL", typeLabel: "연차", start: d("2026-12-15"), end: d("2026-12-18"), days: 4 },
        at: now,
      });
      expect(rec.figures).toMatchObject({ remaining: 2, days: 4, after: -2, next: { start: "2026-12-15", grant: 15, used: 13 } });
      expect(rec.notice).toContain("다음 연차기간");
      expect(parseConsentRecord(JSON.stringify(rec))?.figures.next?.grant).toBe(15);
      const html = consentRecordHtml({ companyName: "가상학원", requestId: 9, status: "승인 대기", record: rec, hash: null, printedAt: now });
      expect(html).toContain("다음 연차기간 2026-12-15 ~ 2027-12-14");
    });
  });

  describe("양식을 열 때 띄우는 안내 — 다음 기간 날짜는 동의가 필요 없다고 알린다", () => {
    it("다음 기간 시작일을 넘기면 한 줄이 붙는다", () => {
      const t = overdraftNoticeText({ remaining: 0, pending: 0, days: 0, after: 0 }, { upfront: true, nextPeriodFrom: "2026-12-15" });
      expect(t).toContain("2026-12-15 이후");
      expect(t).toContain("동의 없이");
    });

    it("안 넘기면 예전 문구 그대로다", () => {
      const a = overdraftNoticeText({ remaining: 0, pending: 0, days: 0, after: 0 }, { upfront: true });
      expect(a).not.toContain("이후 날짜");
      expect(a).toContain("현재 잔여 연차 *0일*");
    });
  });

  describe("그 전 기준으로 받아 둔 동의 기록 — 지우지 않고 무엇인지 적는다", () => {
    const args = { hireDate: hire, consentAt: now, start: d("2026-12-15"), days: 5, eligible: true, hasNextFigures: false };

    it("신청 시점의 다음 기간 날짜였고 그 기간 발생분 안이면 알림을 단다", () => {
      const t = legacyNextPeriodNote(args)!;
      expect(t).toContain("다음 연차기간(2026-12-15 ~ 2027-12-14)");
      expect(t).toContain("15일");
      expect(t).toContain("초과 사용이 아닙니다");
    });

    it("이번 기간 날짜의 신청·새 기준으로 받은 기록·발생분을 넘는 신청에는 달지 않는다", () => {
      expect(legacyNextPeriodNote({ ...args, start: d("2026-12-14") })).toBeNull();
      expect(legacyNextPeriodNote({ ...args, hasNextFigures: true })).toBeNull();
      expect(legacyNextPeriodNote({ ...args, days: 16 })).toBeNull();
      expect(legacyNextPeriodNote({ ...args, eligible: false })).toBeNull();
    });
  });
});

describe("다음 연차기간의 연차를 쓰는 신청 — 슬랙 카드·양식", () => {
  const d = (s: string) => new Date(`${s}T00:00:00Z`);
  const pool = leavePoolFor({
    start: d("2026-12-15"),
    hireDate: d("2024-12-15"),
    now: new Date("2026-11-27T09:51:21Z"),
    eligible: true,
    remaining: 0,
    futureUses: [],
    pendings: [],
  });
  const c = checkAgainstPool({ leaveType: "ANNUAL", days: 5, pool });
  const card = {
    requestId: 7,
    name: "가상직원",
    dept: "교수부",
    start: d("2026-12-15"),
    end: d("2026-12-21"),
    days: 5,
    reason: "[연차] 개인사유",
    remaining: 0,
  };
  const texts = (blocks: any[]) => JSON.stringify(blocks);

  it("승인 카드 — 「현재 잔여연차 0일」 옆에 다음 기간 연차라는 줄이 붙고 초과 표시는 없다", () => {
    const t = texts(approvalBlocks({ ...card, nextLine: nextPeriodLine(c) }));
    expect(t).toContain("다음 연차기간 연차");
    expect(t).toContain("현재 잔여와 무관");
    expect(t).not.toContain("잔여 초과 신청");
    // 줄은 승인·반려 버튼 **위**에 있다
    const blocks: any[] = approvalBlocks({ ...card, nextLine: nextPeriodLine(c) });
    const at = blocks.findIndex((b) => JSON.stringify(b).includes("다음 연차기간 연차"));
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(blocks.findIndex((b) => b.type === "actions"));
  });

  it("중간결재 DM 도 같은 줄을 싣는다", () => {
    expect(texts(preApprovalBlocks({ ...card, nextLine: nextPeriodLine(c) }))).toContain("다음 연차기간 연차");
  });

  it("보통 신청의 카드는 예전 그대로다", () => {
    expect(texts(approvalBlocks(card))).toBe(texts(approvalBlocks({ ...card, nextLine: null, overdraftNext: null })));
    expect(texts(approvalBlocks(card))).not.toContain("다음 연차기간");
  });

  it("다음 기간 기준의 초과 신청이면 초과 표시가 어느 기간의 잔여인지 적는다", () => {
    const t = texts(approvalBlocks({ ...card, overdraftAfter: -2, overdraftNext: { start: "2026-12-15" } }));
    expect(t).toContain("다음 연차기간(2026-12-15~) 기준");
    expect(t).toContain("-2일");
  });

  it("승인 결과·기록 채널 — 「반영 후 잔여」가 그대로인 까닭을 함께 적는다", () => {
    const note = nextPeriodShortNote(c)!;
    expect(note).toBe("다음 연차기간(2026-12-15~) 발생분에서 차감 · 그 기간 잔여 10일 예정");
    const decided = texts(decidedBlocks({ name: "가상직원", range: "2026.12.15 ~ 2026.12.21", days: 5, approved: true, by: "U1", remaining: 0, note }));
    expect(decided).toContain("반영 후 잔여연차 0일 · 다음 연차기간(2026-12-15~) 발생분에서 차감");
    const rec = texts(recordBlocks({ name: "가상직원", dept: "교수부", range: "2026.12.15 ~ 2026.12.21", days: 5, typeLabel: "연차", reason: "", by: "U1", deducted: true, remaining: 0, note }));
    expect(rec).toContain("잔여 연차 0일 · 다음 연차기간(2026-12-15~) 발생분에서 차감");
    // 보통 승인은 예전 그대로
    expect(texts(decidedBlocks({ name: "가상직원", range: "r", days: 1, approved: true, by: "U1", remaining: 3 }))).toContain("반영 후 잔여연차 3일\"");
  });

  it("양식을 열 때 — 잔여 0 이라 동의란이 떠도, 다음 기간 날짜는 동의 없이 내면 된다고 알린다", () => {
    const v: any = leaveModalView({
      empName: "가상직원",
      remaining: 0,
      compRemaining: 0,
      serviceLabel: "1년 11개월",
      overdraft: { check: { remaining: 0, pending: 0, days: 0, after: 0 }, upfront: true, nextPeriodFrom: "2026-12-15" },
    });
    const notice = v.blocks.find((b: any) => b.block_id === "overdraft_notice").text.text;
    expect(notice).toContain("2026-12-15 이후 날짜");
    expect(notice).toContain("동의 없이");
    // 동의란은 필수가 아니다 — 서버가 날짜를 보고 판정한다
    expect(v.blocks.find((b: any) => b.block_id === "consent").optional).toBe(true);
  });
});

