// 명세서 발송 대상 가리기.
//
// 여기서 틀리면 ① 안 고른 사람에게 명세서가 나가거나 ② 화면이 적은 인원과 실제 발송이
// 어긋난다. 둘 다 직원 메일함에 들어간 뒤라 되돌릴 수 없다.

import { describe, it, expect } from "vitest";
import {
  planPayslipSend,
  sendConfirmText,
  nothingToSendNotice,
  planHoldChange,
  holdNamesText,
  scheduledSendSlackText,
  scheduledHoldSkipSlackText,
  otherHoldsLine,
  releaseGuidanceText,
  holdOutlookNote,
  type SendCandidate,
  type HoldCandidate,
  payslipEmailOf,
} from "./payslip-send";

let seq = 1;
const c = (over: Partial<SendCandidate> = {}): SendCandidate => ({
  id: seq++,
  name: "김지연",
  email: "a@yoossam.edu",
  status: "DRAFT",
  ...over,
});

describe("대상 가리기", () => {
  it("고르지 않으면 그 달 전체를 본다", () => {
    const rows = [c({ id: 1 }), c({ id: 2 }), c({ id: 3 })];
    expect(planPayslipSend(rows).targets).toHaveLength(3);
    expect(planPayslipSend(rows, null).targets).toHaveLength(3);
  });

  it("고르면 그것만 본다", () => {
    const rows = [c({ id: 1, name: "가" }), c({ id: 2, name: "나" }), c({ id: 3, name: "다" })];
    const plan = planPayslipSend(rows, [2]);
    expect(plan.targets.map((r) => r.name)).toEqual(["나"]);
  });

  /*
   * ⚠ 명단 화면의 필터는 `[]` 가 '전체' 지만 여기서는 반대다. 빈 배열을 전체로 읽으면
   * 아무도 안 고르고 누른 실수가 **전 직원 발송**이 된다.
   */
  it("**빈 배열은 '전체' 가 아니라 '아무도 안 고름' 이다**", () => {
    const rows = [c({ id: 1 }), c({ id: 2 })];
    expect(planPayslipSend(rows, []).targets).toHaveLength(0);
    expect(planPayslipSend(rows, undefined).targets).toHaveLength(2);
  });

  it("발송된 기록은 잠겨 있어 빠진다", () => {
    const plan = planPayslipSend([c({ name: "보냄", status: "SENT" }), c({ name: "아직" })]);
    expect(plan.targets.map((r) => r.name)).toEqual(["아직"]);
    expect(plan.alreadySent.map((r) => r.name)).toEqual(["보냄"]);
  });

  // 조용히 빠지면 그 사람만 명세서를 못 받은 것을 아무도 모른다
  it("**메일 주소가 없는 사람은 따로 세어 낸다** (조용히 빼지 않는다)", () => {
    const plan = planPayslipSend([c({ name: "없음", email: null }), c({ name: "빈칸", email: "  " })]);
    expect(plan.targets).toHaveLength(0);
    expect(plan.noEmail.map((r) => r.name)).toEqual(["없음", "빈칸"]);
  });

  it("발송됨이 메일 없음보다 앞선다 — 잠긴 건은 주소가 없어도 '이미 발송'", () => {
    const plan = planPayslipSend([c({ status: "SENT", email: null })]);
    expect(plan.alreadySent).toHaveLength(1);
    expect(plan.noEmail).toHaveLength(0);
  });
});

describe("확인창 문안", () => {
  const opts = { selective: true };

  it("**받는 사람의 이름과 메일 주소를 그대로 적는다**", () => {
    const t = sendConfirmText(planPayslipSend([c({ name: "김지연", email: "kim@x.com" })]), 2026, 8, opts)!;
    expect(t).toContain("김지연");
    expect(t).toContain("kim@x.com");
    expect(t).toContain("고른 1명");
  });

  it("전체 발송이면 '고른' 이라고 적지 않는다", () => {
    const t = sendConfirmText(planPayslipSend([c()]), 2026, 8, { selective: false })!;
    expect(t).not.toContain("고른");
    expect(t).toContain("2026년 8월");
  });

  it("근로·사업소득 동시 지급 대상은 같은 주소로 두 통 발송함을 알린다", () => {
    const t = sendConfirmText(planPayslipSend([c({name:"분리 대상",splitIncome:true}),c({name:"일반 대상"})]),2026,11,opts)!;
    expect(t).toContain("고른 2명");
    expect(t).toContain("명세서 분리 발송 1명");
    expect(t).toContain("각자의 위 수신주소");
    expect(t).toContain("메일을 두 통");
  });

  it("메일 없는 사람 · 이미 보낸 사람을 함께 알린다", () => {
    const plan = planPayslipSend([c({ name: "정상" }), c({ name: "무메일", email: null }), c({ name: "기발송", status: "SENT" })]);
    const t = sendConfirmText(plan, 2026, 8, opts)!;
    expect(t).toContain("무메일");
    expect(t).toContain("기발송");
    expect(t).toContain("잠금 해제");
  });

  it("너무 많으면 줄여 적는다 (창이 화면 밖으로 나가지 않게)", () => {
    const rows = Array.from({ length: 20 }, (_, i) => c({ name: `사람${i}` }));
    const t = sendConfirmText(planPayslipSend(rows), 2026, 8, opts)!;
    expect(t).toContain("외 5명");
  });

  it("보낼 사람이 없으면 확인창을 띄우지 않는다", () => {
    expect(sendConfirmText(planPayslipSend([]), 2026, 8, opts)).toBeNull();
    expect(sendConfirmText(planPayslipSend([c({ status: "SENT" })]), 2026, 8, opts)).toBeNull();
  });
});

describe("보낼 것이 없을 때 안내", () => {
  it("왜 없는지 적는다", () => {
    const plan = planPayslipSend([c({ status: "SENT" }), c({ email: null })]);
    const n = nothingToSendNotice(plan, { selective: true });
    expect(n).toContain("이미 발송됨 1명");
    expect(n).toContain("메일 주소 없음 1명");
  });

  it("아무것도 안 골랐으면 고르라고 한다", () => {
    expect(nothingToSendNotice(planPayslipSend([], []), { selective: true })).toContain("고르세요");
  });

  it("그 달 기록 자체가 없으면 그렇게 적는다", () => {
    expect(nothingToSendNotice(planPayslipSend([]), { selective: false })).toContain("급여 기록이 없습니다");
  });
});

describe("payslipEmailOf — 명세서를 받을 주소", () => {
  it("발송용 이메일이 있으면 그쪽", () => {
    expect(payslipEmailOf({ email: "pay@a.com", workEmail: "work@gmail.com" })).toBe("pay@a.com");
  });
  it("발송용이 비어 있으면 업무용 구글메일로", () => {
    expect(payslipEmailOf({ email: null, workEmail: "work@gmail.com" })).toBe("work@gmail.com");
    expect(payslipEmailOf({ email: "  ", workEmail: "work@gmail.com" })).toBe("work@gmail.com");
  });
  it("둘 다 없으면 null — 발송 계획이 '메일 없음' 으로 가른다", () => {
    expect(payslipEmailOf({ email: null, workEmail: null })).toBeNull();
    expect(payslipEmailOf({ email: "", workEmail: "  " })).toBeNull();
  });
});

/*
 * 발송 보류(v1.77.0) — 급여 계산이 끝나지 않은 사람의 명세서가 예약 자동발송(매달 7일)으로 나가지 않게 붙잡아 둔다.
 *
 * 여기서 틀리면 ① 보류한 사람에게 계산이 덜 끝난 명세서가 나가거나(되돌릴 수 없다)
 * ② 보류하지 않은 사람까지 빠져 명세서를 못 받는다. 화면·수동 발송·예약 발송이 이 판정 하나를 쓴다.
 */
describe("발송 보류 — 개인", () => {
  it("**보류한 사람은 대상에서 빠지고 따로 세어 낸다** (조용히 빼지 않는다)", () => {
    const plan = planPayslipSend([c({ name: "보류", hold: true }), c({ name: "정상" })]);
    expect(plan.targets.map((r) => r.name)).toEqual(["정상"]);
    expect(plan.held.map((r) => r.name)).toEqual(["보류"]);
  });

  // 골랐다고 나가면 보류가 있으나 마나다 — 해제해야 나간다
  it("**골라도 나가지 않는다** — 보류는 해제해야 풀린다", () => {
    const rows = [c({ id: 1, name: "보류", hold: true }), c({ id: 2, name: "정상" })];
    const plan = planPayslipSend(rows, [1, 2]);
    expect(plan.targets.map((r) => r.name)).toEqual(["정상"]);
    expect(plan.held.map((r) => r.name)).toEqual(["보류"]);
  });

  it("발송됨이 보류보다 앞선다 — 이미 나간 건은 '이미 발송'", () => {
    const plan = planPayslipSend([c({ status: "SENT", hold: true })]);
    expect(plan.alreadySent).toHaveLength(1);
    expect(plan.held).toHaveLength(0);
  });

  it("보류가 메일 없음보다 앞선다 — 풀기 전에는 메일 주소를 따질 일이 없다", () => {
    const plan = planPayslipSend([c({ email: null, hold: true })]);
    expect(plan.held).toHaveLength(1);
    expect(plan.noEmail).toHaveLength(0);
  });

  it("보류가 없으면 예전과 같다 (held 는 빈 배열)", () => {
    const plan = planPayslipSend([c({ name: "가" }), c({ name: "나", status: "SENT" }), c({ name: "다", email: null })]);
    expect(plan.targets.map((r) => r.name)).toEqual(["가"]);
    expect(plan.alreadySent.map((r) => r.name)).toEqual(["나"]);
    expect(plan.noEmail.map((r) => r.name)).toEqual(["다"]);
    expect(plan.held).toEqual([]);
    expect(plan.monthHold).toBe(false);
  });
});

describe("발송 보류 — 그 달 전체", () => {
  const rows = () => [c({ id: 1, name: "가" }), c({ id: 2, name: "나" }), c({ id: 3, name: "다", status: "SENT" })];

  // 예약 자동발송·«명세서 이메일 발송»(전체)·설정의 «지금 발송» 이 이 길이다
  it("**한꺼번에 보내는 발송은 아무에게도 나가지 않는다**", () => {
    const plan = planPayslipSend(rows(), null, { monthHold: true });
    expect(plan.targets).toHaveLength(0);
    expect(plan.held.map((r) => r.name)).toEqual(["가", "나"]);
    expect(plan.alreadySent.map((r) => r.name)).toEqual(["다"]);
    expect(plan.monthHold).toBe(true);
  });

  // 전체 보류 중에도 계산이 끝난 사람부터 골라 보낼 수 있어야 한다
  it("**골라 보내는 것은 된다** — 고른 사람은 눈으로 확인하고 누른 것이다", () => {
    const plan = planPayslipSend(rows(), [1], { monthHold: true });
    expect(plan.targets.map((r) => r.name)).toEqual(["가"]);
    expect(plan.held).toHaveLength(0);
    expect(plan.monthHold).toBe(true);
  });

  it("전체 보류 중에 골라도 **개인 보류는 그대로 막힌다**", () => {
    const list = [c({ id: 1, name: "가", hold: true }), c({ id: 2, name: "나" })];
    const plan = planPayslipSend(list, [1, 2], { monthHold: true });
    expect(plan.targets.map((r) => r.name)).toEqual(["나"]);
    expect(plan.held.map((r) => r.name)).toEqual(["가"]);
  });

  it("빈 배열은 여전히 '아무도 안 고름' 이다 (전체 보류와 무관)", () => {
    const plan = planPayslipSend(rows(), [], { monthHold: true });
    expect(plan.targets).toHaveLength(0);
    expect(plan.held).toHaveLength(0);
  });
});

describe("발송 보류 — 확인창·안내 문안", () => {
  it("보류로 빠지는 사람을 **이름까지** 적고 해제하라고 알린다", () => {
    const plan = planPayslipSend([c({ name: "정상" }), c({ name: "보류자", hold: true })]);
    const t = sendConfirmText(plan, 2026, 11, { selective: false })!;
    expect(t).toContain("발송 보류 중이라 제외되는 1명");
    expect(t).toContain("보류자");
    expect(t).toContain("보류를 해제");
    // 받는 사람 명단에는 없다
    expect(t).not.toContain("보류자 <");
  });

  it("전체 보류 중에 골라 보내면 그 사실을 먼저 적는다", () => {
    const plan = planPayslipSend([c({ id: 1, name: "가" }), c({ id: 2, name: "나" })], [1], { monthHold: true });
    const t = sendConfirmText(plan, 2026, 11, { selective: true })!;
    expect(t).toContain("전체 보류 중");
    expect(t).toContain("고른 1명");
  });

  it("전체 보류가 아니면 그 문구가 없다 (예전 확인창 그대로)", () => {
    const t = sendConfirmText(planPayslipSend([c({ id: 1 })], [1]), 2026, 11, { selective: true })!;
    expect(t).not.toContain("보류");
  });

  it("전체 보류 중에 전체 발송을 누르면 확인창 대신 **왜 막혔고 무엇을 하면 되는지**를 안내한다", () => {
    const plan = planPayslipSend([c({ name: "가" }), c({ name: "나" })], null, { monthHold: true });
    expect(sendConfirmText(plan, 2026, 11, { selective: false })).toBeNull();
    const n = nothingToSendNotice(plan, { selective: false });
    expect(n).toContain("전체 보류 중");
    expect(n).toContain("해제");
    expect(n).toContain("체크");
  });

  it("고른 사람이 모두 보류 중이면 그렇게 적는다", () => {
    const plan = planPayslipSend([c({ id: 1, hold: true }), c({ id: 2, hold: true })], [1, 2]);
    const n = nothingToSendNotice(plan, { selective: true });
    expect(n).toContain("발송 보류 2명");
    expect(n).toContain("해제");
  });

  it("보류가 없을 때의 안내는 예전 그대로", () => {
    const plan = planPayslipSend([c({ status: "SENT" }), c({ email: null })]);
    expect(nothingToSendNotice(plan, { selective: true })).toBe(
      "보낼 수 있는 대상이 없습니다 — 이미 발송됨 1명 · 메일 주소 없음 1명."
    );
  });
});

/*
 * 보류를 걸고 푸는 대상 — 화면(버튼에 적는 인원)과 서버(실제로 바꾸는 줄)가 같은 함수를 쓴다.
 */
describe("planHoldChange — 누구를 보류하고 누구를 푸는가", () => {
  let n = 1;
  const h = (over: Partial<HoldCandidate> = {}): HoldCandidate => ({
    id: n++,
    name: "가상직원",
    status: "DRAFT",
    hold: false,
    ...over,
  });

  it("보류: 아직 안 보낸 · 보류 중이 아닌 사람만", () => {
    const out = planHoldChange(
      [h({ name: "대상" }), h({ name: "이미", hold: true }), h({ name: "보냄", status: "SENT" })],
      "HOLD"
    );
    expect(out.apply.map((r) => r.name)).toEqual(["대상"]);
    expect(out.same.map((r) => r.name)).toEqual(["이미"]);
    expect(out.sent.map((r) => r.name)).toEqual(["보냄"]);
  });

  // 이미 나간 명세서는 붙잡을 것이 없다 — 보류로 표시되면 '안 나갔다' 로 읽힌다
  it("**발송된 사람은 보류하지 않는다**", () => {
    const out = planHoldChange([h({ status: "SENT" })], "HOLD");
    expect(out.apply).toHaveLength(0);
    expect(out.sent).toHaveLength(1);
  });

  // 급여를 아직 산정하지 않은 사람도 미리 걸 수 있다(기록이 없으면 예약 발송이 직전에 자동 산정해 보낸다)
  it("그 달 급여 기록이 아직 없는 사람(status=null)도 보류할 수 있다", () => {
    const out = planHoldChange([h({ status: null })], "HOLD");
    expect(out.apply).toHaveLength(1);
  });

  it("해제: 보류 중인 사람만 — 상태와 무관하게 푼다", () => {
    const out = planHoldChange(
      [h({ name: "보류", hold: true }), h({ name: "아님" }), h({ name: "보냄보류", hold: true, status: "SENT" })],
      "RELEASE"
    );
    expect(out.apply.map((r) => r.name)).toEqual(["보류", "보냄보류"]);
    expect(out.same.map((r) => r.name)).toEqual(["아님"]);
    expect(out.sent).toHaveLength(0);
  });
});

describe("holdNamesText — 이름 늘어놓기", () => {
  it("몇 명까지만 적고 나머지는 '외 N명'", () => {
    expect(holdNamesText(["가", "나", "다"])).toBe("가, 나, 다");
    expect(holdNamesText(["가", "나", "다", "라", "마", "바", "사"], 5)).toBe("가, 나, 다, 라, 마 외 2명");
    expect(holdNamesText([])).toBe("");
  });
});

describe("예약 자동발송 알림 — 보류를 조용히 지나치지 않는다", () => {
  it("보류가 없으면 예전 문안 그대로", () => {
    expect(
      scheduledSendSlackText({ year: 2026, month: 11, sent: 40, failed: 1, skippedSent: 2, failedNames: "가상직원(이메일 없음)", nextRunLabel: "2027-01-07 09:00" })
    ).toBe(
      "📧 *2026년 11월 급여명세서 자동발송 완료*\n" +
        "• 성공 40건 / 실패 1건 / 이미발송 제외 2건\n" +
        "• 실패: 가상직원(이메일 없음)\n" +
        "• 다음 예정: 2027-01-07 09:00 (KST)"
    );
  });

  it("**보류로 빠진 사람을 이름까지 적고, 저절로 나가지 않는다는 것을 알린다**", () => {
    const t = scheduledSendSlackText({ year: 2026, month: 11, sent: 38, failed: 0, heldNames: ["가상강사", "가상강사둘"] });
    expect(t).toContain("발송 보류로 제외 2명: 가상강사, 가상강사둘");
    expect(t).toContain("자동으로 다시 나가지 않습니다");
    expect(t).toContain("직접 발송");
  });

  it("전체 보류로 건너뛴 달 — 사유·건 사람과 '해제해도 저절로 나가지 않는다' 를 적는다", () => {
    const t = scheduledHoldSkipSlackText({
      year: 2026,
      month: 11,
      reason: "매출 확정 대기",
      by: "가상관리자",
      at: "2026-12-04 10:00",
      nextRunLabel: "2027-01-07 09:00",
    });
    expect(t).toContain("2026년 11월 급여명세서 자동발송을 건너뛰었습니다");
    expect(t).toContain("전체 발송 보류 중");
    expect(t).toContain("사유: 매출 확정 대기");
    expect(t).toContain("가상관리자 · 2026-12-04 10:00");
    expect(t).toContain("해제해도 자동으로 다시 나가지 않습니다");
    expect(t).toContain("다음 예정(다음 달분): 2027-01-07 09:00");
  });

  it("사유를 안 적었으면 그 줄이 없다", () => {
    const t = scheduledHoldSkipSlackText({ year: 2026, month: 11 });
    expect(t).not.toContain("사유:");
    expect(t).not.toContain("보류:");
  });
});

/*
 * 풀면 어떻게 되는가 — 예약 발송이 지나간 뒤에 푼 보류는 저절로 나가지 않는다.
 * 이 말을 빠뜨리면 저절로 나갈 줄 알고 기다리다 명세서가 영영 안 나간다.
 */
describe("releaseGuidanceText — 보류를 풀면 어떻게 되는가", () => {
  it("예약 발송이 남았으면 거기에 포함된다고 적는다", () => {
    const t = releaseGuidanceText({ state: "UPCOMING", at: "2026-12-07 09:00" });
    expect(t).toContain("예약 자동발송(2026-12-07 09:00 KST)에 포함됩니다");
  });
  it("**지났으면 자동으로 나가지 않으니 직접 발송하라고 적는다**", () => {
    const t = releaseGuidanceText({ state: "PASSED", at: "2026-12-07 09:00" });
    expect(t).toContain("이미 지났습니다");
    expect(t).toContain("자동으로 나가지 않으니 직접 발송");
  });
  it("자동발송이 꺼져 있으면 직접 발송하라고 적는다 (정보가 없을 때도 같은 쪽으로)", () => {
    expect(releaseGuidanceText({ state: "OFF", at: null })).toContain("직접 발송");
    expect(releaseGuidanceText(null)).toContain("직접 발송");
  });
  it("곧 실행이면 거기에 포함된다", () => {
    expect(releaseGuidanceText({ state: "DUE", at: null })).toContain("포함됩니다");
  });
  // 개인 보류만 풀어도 전체 보류가 남아 있으면 예약 발송은 건너뛴다 — '포함된다' 고 적으면 거짓이다
  it("**전체 보류가 남아 있으면 예약 발송에 포함된다고 적지 않는다**", () => {
    const t = releaseGuidanceText({ state: "UPCOMING", at: "2026-12-07 09:00" }, { monthStillHeld: true });
    expect(t).not.toContain("포함됩니다");
    expect(t).toContain("아직 전체 보류 중");
  });
});

describe("holdOutlookNote — 걸 때 적는 예약 발송 안내", () => {
  it("남았으면 시각과 '그 전에 풀면 함께 나간다' 를 적는다", () => {
    const t = holdOutlookNote({ state: "UPCOMING", at: "2026-12-07 09:00" });
    expect(t).toContain("2026-12-07 09:00");
    expect(t).toContain("그 전에 해제하면 함께 나가고");
  });
  it("지났으면 직접 누르는 발송을 막는다고 적는다", () => {
    expect(holdOutlookNote({ state: "PASSED", at: "2026-12-07 09:00" })).toContain("직접 누르는 발송을 막습니다");
  });
  it("꺼져 있으면 그렇게 적는다", () => {
    expect(holdOutlookNote({ state: "OFF", at: null })).toContain("꺼져");
  });
});

// 지난달에 붙잡아 둔 명세서는 아무도 다시 열지 않는다 — 한 달에 한 번, 발송 결과를 보는 자리에서 짚는다
describe("otherHoldsLine — 다른 달에 남아 있는 보류", () => {
  it("없으면 빈 문자열 (예전 문안 그대로)", () => {
    expect(otherHoldsLine([])).toBe("");
    expect(scheduledSendSlackText({ year: 2026, month: 12, sent: 3, failed: 0, otherHolds: otherHoldsLine([]) })).toBe(
      "📧 *2026년 12월 급여명세서 자동발송 완료*\n• 성공 3건 / 실패 0건"
    );
  });
  it("달마다 전체 보류·인원을 적고 해제해야 나간다고 알린다", () => {
    const line = otherHoldsLine([
      { year: 2026, month: 11, monthHold: false, names: ["가상강사", "가상강사둘"] },
      { year: 2026, month: 10, monthHold: true, names: [] },
    ]);
    expect(line).toContain("2026년 11월분 2명(가상강사, 가상강사둘)");
    expect(line).toContain("2026년 10월분 전체 보류");
    expect(line).toContain("해제하기 전에는 명세서가 나가지 않습니다");
    const t = scheduledSendSlackText({ year: 2026, month: 12, sent: 3, failed: 0, otherHolds: line, nextRunLabel: "2027-02-05 09:00" });
    // 다음 예정 줄보다 앞에 온다
    expect(t.indexOf("다른 달에 남아 있는 발송 보류")).toBeLessThan(t.indexOf("다음 예정"));
  });
  it("건너뛴 달의 알림에도 붙는다", () => {
    const line = otherHoldsLine([{ year: 2026, month: 10, monthHold: false, names: ["가상강사"] }]);
    expect(scheduledHoldSkipSlackText({ year: 2026, month: 11, otherHolds: line })).toContain("2026년 10월분 1명(가상강사)");
  });
});
