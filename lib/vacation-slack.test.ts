// 방학 근무·연차 — 슬랙 화면. 미리 고르지 않고, 확인 항목은 미체크로 시작하는지 못박는다.
import { describe, it, expect } from "vitest";
import {
  allChecked,
  choiceModalView,
  effectiveChoiceValues,
  groupApprovalBlocks,
  inquiryAnswerDm,
  inquiryModalView,
  inquiryResultView,
  missingChoiceErrors,
  noticeDmBlocks,
  noticeView,
  selectableDatesInView,
  waitingView,
  readChoiceValues,
  readSignValues,
  receiptDmBlocks,
  signModalView,
  signViewHasOverdraft,
} from "./vacation-slack";
import { approvalNotesFor, CHECK_ITEMS, dateInfo, NEXT_BUTTON_LABEL, SIGN_SUBMIT_LABEL, type DateInfo } from "./vacation";
import { signDocToken, verifyDocToken, DOC_TOKEN_TTL_SEC } from "./vacation-token";

const head = {
  noticeId: 1,
  title: "겨울방학 근무·연차 안내",
  version: 1,
  classOffStart: "2026-12-28",
  classOffEnd: "2027-01-03",
  dates: ["2026-12-28", "2026-12-29", "2027-01-01"],
  deadline: "2026-12-20",
  contactName: "담당",
  extraNote: "",
};
const infos: DateInfo[] = [
  { ...dateInfo("2026-12-28", baseCtx()) },
  { ...dateInfo("2026-12-29", baseCtx()) },
  { ...dateInfo("2027-01-01", { ...baseCtx(), holidays: new Map([["2027-01-01", "신정"]]) }) },
];
function baseCtx() {
  return {
    employee: { id: 1, hireDate: new Date("2024-01-01T00:00:00Z"), resignDate: null },
    schedule: (["mon", "tue", "wed", "thu", "fri"] as const).map((day) => ({ day, work: true, start: "14:00", end: "22:00", breakH: 0.5 })),
    holidays: new Map<string, string>(),
    dayOffs: new Set<string>(),
    existing: [],
    unconfirmed: new Set<string>(),
    conditionReady: true,
    periodLastDay: null,
  };
}
const balance = { remaining: 5, pending: 0, scheduled: 0, ineligibleNote: null };

describe("선택 모달", () => {
  const view = choiceModalView({
    assignmentId: 7,
    versionId: 3,
    head,
    employeeName: "가상직원",
    condition: { place: "본원", hours: "근무표", breakTime: "30분", duties: "검수", environment: "난방" },
    infos,
    choices: {},
    balance,
    ownStatus: {},
  });
  const radios = view.blocks.filter((b: any) => b.element?.type === "radio_buttons");

  it("고를 수 있는 날짜마다 두 선택지 — 어느 쪽도 미리 선택하지 않는다", () => {
    expect(radios).toHaveLength(2);
    for (const r of radios) {
      expect(r.element.options.map((o: any) => o.value)).toEqual(["WORK", "LEAVE"]);
      expect(r.element.initial_option).toBeUndefined();
      expect(r.dispatch_action).toBe(true); // 고르는 즉시 임시저장
    }
  });

  it("공휴일은 선택지 없이 사유만 보인다", () => {
    expect(JSON.stringify(view.blocks)).toContain("선택 대상 아님: 공휴일(신정)");
  });

  it("본인이 이미 고른 값만 되살린다", () => {
    const v = choiceModalView({ assignmentId: 7, versionId: 3, head, employeeName: "x", condition: null, infos, choices: { "2026-12-29": "LEAVE" }, balance, ownStatus: {} });
    const r = v.blocks.find((b: any) => b.block_id === "d_2026-12-29");
    expect(r.element.initial_option.value).toBe("LEAVE");
    expect(v.blocks.find((b: any) => b.block_id === "d_2026-12-28").element.initial_option).toBeUndefined();
  });

  it("문의 버튼이 있고, 사유 입력칸이 없다", () => {
    expect(JSON.stringify(view.blocks)).toContain("vac_inquiry_open");
    expect(view.blocks.some((b: any) => b.element?.type === "plain_text_input")).toBe(false);
  });

  // 실제로 겪은 것(2026-12): 연차를 고른 직원 둘이 날짜 선택 **바로 아래** 있던 「안내 내용 확인 요청」 버튼을
  // '신청 확인' 으로 알고 눌러 문의만 남겼다 — 선택은 임시저장으로만 남고 신청은 접수되지 않았다.
  describe("고른 뒤에 누를 것이 헷갈리지 않는다", () => {
    const buttonsOf = (b: any): any[] => [...(b.elements ?? []), ...(b.accessory ? [b.accessory] : [])].filter((e: any) => e?.type === "button");
    const idx = (pred: (b: any) => boolean) => view.blocks.findIndex(pred);
    const firstRadio = idx((b: any) => b.element?.type === "radio_buttons");
    const lastRadio = view.blocks.length - 1 - [...view.blocks].reverse().findIndex((b: any) => b.element?.type === "radio_buttons");
    const inquiryAt = idx((b: any) => buttonsOf(b).some((e) => e.action_id === "vac_inquiry_open"));

    it("문의 버튼은 날짜 선택보다 **앞**에 있다 — 고른 다음에 눈이 가는 자리에 두지 않는다", () => {
      expect(inquiryAt).toBeGreaterThanOrEqual(0);
      expect(inquiryAt).toBeLessThan(firstRadio);
    });

    // 고른 다음에 눈이 가는 자리의 버튼은 **다음 단계로 가는 버튼 하나**여야 한다. 슬랙 창의 제출 버튼(「다음」)은
    // 기기마다 놓이는 자리가 달라(본문 밖 — 창 아래나 화면 위) 고른 자리에서는 안 보일 수 있다.
    it("날짜 선택 뒤의 버튼은 「다음 단계」 하나뿐이다 — 문의처럼 다른 일을 하는 버튼을 두지 않는다", () => {
      const after = view.blocks.slice(lastRadio + 1).flatMap(buttonsOf);
      expect(after).toHaveLength(1);
      expect(after[0].action_id).toBe("vac_next");
      expect(after[0].text.text).toBe(NEXT_BUTTON_LABEL);
      expect(after[0].style).toBe("primary");
      expect(after[0].value).toBe("7"); // 배정 id
      // 창의 제출 버튼도 그대로 있다(입력칸이 있는 창이라 슬랙이 요구한다) — 둘은 같은 일을 한다
      expect(view.submit.text).toBe("다음");
    });

    it("그 버튼을 누르라고 **버튼에 적힌 글자 그대로** 적는다 — 안내와 버튼의 말이 다르면 못 찾는다", () => {
      const after = view.blocks.slice(lastRadio + 1);
      const at = after.findIndex((b: any) => buttonsOf(b).length > 0);
      const before = JSON.stringify(after.slice(0, at));
      expect(before).toContain(`「${NEXT_BUTTON_LABEL}」`);
      // 창의 위치(맨 아래·오른쪽 위)를 단정해 적지 않는다 — 휴대폰과 PC 가 다르다
      expect(JSON.stringify(view.blocks)).not.toContain("맨 아래의 「다음」");
    });

    it("다음 단계로 못 간 까닭(`nextNote`)은 그 버튼 **바로 위**에 적는다 — 창 맨 위에 적으면 안 보인다", () => {
      const v = choiceModalView({ assignmentId: 7, versionId: 3, head, employeeName: "x", condition: null, infos, choices: {}, balance, ownStatus: {}, nextNote: "아직 고르지 않은 날짜가 있습니다: 12/29 (화)" });
      const at = v.blocks.findIndex((b: any) => buttonsOf(b).some((e) => e.action_id === "vac_next"));
      expect(JSON.stringify(v.blocks[at - 1])).toContain("아직 고르지 않은 날짜가 있습니다: 12/29 (화)");
      // 없으면 그 줄이 없다
      const at0 = view.blocks.findIndex((b: any) => buttonsOf(b).some((e) => e.action_id === "vac_next"));
      expect(JSON.stringify(view.blocks[at0 - 1])).not.toContain("⚠️");
    });

    it("문의 버튼의 이름이 '문의' 다 — 「확인 요청」처럼 신청 확인으로 읽히는 말을 쓰지 않는다", () => {
      const btn = buttonsOf(view.blocks[inquiryAt]).find((e) => e.action_id === "vac_inquiry_open");
      expect(btn.text.text).toContain("문의");
      expect(JSON.stringify(view.blocks)).not.toContain("확인 요청");
      // 그 자리에서 '문의는 신청이 아니다' 를 함께 적는다
      expect(JSON.stringify(view.blocks[inquiryAt])).toMatch(/신청이 아닙니다|접수되지 않습니다/);
    });

    it("날짜 선택 바로 뒤에 무엇을 눌러야 하는지 적는다 — 고르기만 해서는 접수되지 않는다", () => {
      const after = JSON.stringify(view.blocks.slice(lastRadio + 1));
      expect(after).toContain("접수되지 않습니다");
      expect(after).toContain(`「${SIGN_SUBMIT_LABEL}」`); // 연차를 고른 사람은 한 단계가 더 있다
      expect(after).toContain("정상근무만"); // 정상근무만 고른 사람은 이 버튼으로 끝난다 — 두 선택지를 같은 무게로
    });

    it("「바로 임시저장됩니다」처럼 다 된 것으로 읽히는 말을 앞세우지 않는다", () => {
      expect(JSON.stringify(view.blocks)).not.toContain("바로 임시저장됩니다");
    });

    it("보관된 공고(제출할 수 없음)에는 다음 단계 버튼도, 누르라는 말도 없다", () => {
      const v = choiceModalView({ assignmentId: 7, versionId: 3, head, employeeName: "x", condition: null, infos, choices: {}, balance, ownStatus: {}, archived: true });
      expect(v.submit).toBeUndefined();
      expect(JSON.stringify(v.blocks)).not.toContain("vac_next");
      expect(JSON.stringify(v.blocks)).not.toContain(NEXT_BUTTON_LABEL);
      expect(JSON.stringify(v.blocks)).not.toContain("「다음」");
    });
  });

  // 본문 버튼으로 온 요청(block_actions)은 손대지 않은 칸의 값을 싣지 않을 수 있다 — 다시 열어 되살린 선택을
  // 그대로 두고 버튼만 누른 사람이 '아직 고르지 않았다' 로 막히면 안 된다. 화면에 그려 둔 값을 바닥에 깐다.
  describe("화면에 보이는 선택 = 그려 둔 값 위에 방금 고른 값", () => {
    const reopened = choiceModalView({ assignmentId: 7, versionId: 3, head, employeeName: "x", condition: null, infos, choices: { "2026-12-28": "WORK", "2026-12-29": "LEAVE" }, balance, ownStatus: {} });
    it("손대지 않은 칸은 그려 둔 값(되살린 선택)으로 읽는다", () => {
      expect(effectiveChoiceValues({ blocks: reopened.blocks, state: { values: {} } })).toEqual({ "2026-12-28": "WORK", "2026-12-29": "LEAVE" });
      expect(effectiveChoiceValues({ blocks: reopened.blocks })).toEqual({ "2026-12-28": "WORK", "2026-12-29": "LEAVE" });
    });
    it("방금 고른 값이 그려 둔 값을 이긴다", () => {
      const state = { values: { "d_2026-12-29": { vac_pick: { selected_option: { value: "WORK" } } } } };
      expect(effectiveChoiceValues({ blocks: reopened.blocks, state })).toEqual({ "2026-12-28": "WORK", "2026-12-29": "WORK" });
    });
    it("그려 둔 값도 고른 값도 없는 칸은 비어 있다 — 지어내지 않는다", () => {
      const state = { values: { "d_2026-12-28": { vac_pick: { selected_option: { value: "LEAVE" } } } } };
      expect(effectiveChoiceValues({ blocks: view.blocks, state })).toEqual({ "2026-12-28": "LEAVE" });
      expect(effectiveChoiceValues({ blocks: view.blocks, state: { values: {} } })).toEqual({});
    });
    it("선택 칸이 아닌 블록·모르는 값은 읽지 않는다", () => {
      const blocks = [
        { type: "input", block_id: "d_2026-12-28", element: { type: "radio_buttons", action_id: "vac_pick", initial_option: { value: "MAYBE" } } },
        { type: "input", block_id: "signed_name", element: { type: "plain_text_input", action_id: "v", initial_value: "LEAVE" } },
        { type: "section", block_id: "d_2026-12-30", text: { type: "mrkdwn", text: "선택 대상 아님" } },
      ];
      expect(effectiveChoiceValues({ blocks, state: { values: {} } })).toEqual({});
    });
  });

  it("선택값·미선택 오류를 읽는다", () => {
    const vals = readChoiceValues({ state: { values: { "d_2026-12-28": { vac_pick: { selected_option: { value: "WORK" } } }, "d_2026-12-29": { vac_pick: { selected_option: null } } } } });
    expect(vals).toEqual({ "2026-12-28": "WORK" });
    expect(Object.keys(missingChoiceErrors(["2026-12-29"]))).toEqual(["d_2026-12-29"]);
  });
});

describe("서명 모달", () => {
  const v = signModalView({
    assignmentId: 7,
    versionId: 3,
    choices: { "2026-12-28": "WORK", "2026-12-29": "LEAVE" },
    preview: {
      companyName: "가상학원",
      employeeName: "가상직원",
      department: "교수부",
      head,
      condition: null,
      rows: [
        { label: "12/28 (월)", hours: null, choice: "WORK", days: 0 },
        { label: "12/29 (화)", hours: null, choice: "LEAVE", days: 1 },
      ],
      balance: { remaining: 5, pending: 0, adding: 1, releasing: 0, after: 4, shortage: 0, accruing: 0, accrualDates: [], overdrafts: [] },
      basis: "입사일 기준",
      supersedesDocNo: null,
    },
  });
  it("확인 항목 셋이 미체크로 시작하고 성명 직접 입력칸이 있다", () => {
    const checks = v.blocks.find((b: any) => b.block_id === "checks");
    expect(checks.element.options).toHaveLength(3);
    expect(checks.element.initial_options).toBeUndefined();
    expect(v.blocks.find((b: any) => b.block_id === "signed_name")).toBeTruthy();
  });
  it("확인 항목 문구는 슬랙 선택지 한도(75자) 안", () => {
    for (const c of CHECK_ITEMS) expect(c.label.length).toBeLessThanOrEqual(75);
  });
  it("맨 위에 '아직 제출 전' 이라고 적는다 — 미리보기를 접수증으로 읽지 않게", () => {
    const first = JSON.stringify(v.blocks[0]);
    expect(first).toContain("아직 제출되지 않았습니다");
    expect(first).toContain(`「${SIGN_SUBMIT_LABEL}」`);
    expect(v.submit.text).toBe(SIGN_SUBMIT_LABEL);
  });
  // 성명을 적고 나면 눈은 창의 맨 끝에 있다 — 거기서 무엇을 누를지, 그 버튼이 어디 있는지 한 번 더 적는다.
  // 제출 버튼은 슬랙이 본문 밖에 그리므로(PC 는 창 아래, 휴대폰은 화면 위일 수 있다) 한쪽만 적지 않는다.
  it("맨 끝(성명 입력칸 뒤)에 무엇을 눌러야 접수되는지 적는다 — 버튼 자리는 한쪽만 단정하지 않는다", () => {
    const nameAt = v.blocks.findIndex((b: any) => b.block_id === "signed_name");
    const tail = JSON.stringify(v.blocks.slice(nameAt + 1));
    expect(v.blocks.length).toBeGreaterThan(nameAt + 1);
    expect(tail).toContain(`「${SIGN_SUBMIT_LABEL}」`);
    expect(tail).toContain("접수");
    expect(tail).toContain("휴대폰");
    expect(tail).toContain("PC");
    // 본문에는 제출 버튼을 따로 두지 않는다(서명값은 창의 제출로만 받는다)
    expect(v.blocks.some((b: any) => b.type === "actions")).toBe(false);
  });
  it("서명 화면이 보여 준 잔여를 함께 싣는다 (제출 때 재검증)", () => {
    const meta = JSON.parse(v.private_metadata);
    expect(meta.s).toEqual([5, 0, 1, 0, 4, 0]);
    expect(meta.c["2026-12-29"]).toBe("LEAVE");
  });
  it("모두 체크해야 통과", () => {
    expect(allChecked(["c1", "c2"])).toBe(false);
    expect(allChecked(["c1", "c2", "c3"])).toBe(true);
    expect(readSignValues({ state: { values: { checks: { v: { selected_options: [{ value: "c1" }] } }, signed_name: { v: { value: " 가상직원 " } } } } })).toEqual({ checks: ["c1"], signedName: "가상직원", overdraftConsent: false });
  });
  it("초과가 없으면 급여공제 동의란이 없다 — 예전 화면 그대로", () => {
    expect(v.blocks.find((b: any) => b.block_id === "overdraft")).toBeUndefined();
    expect(signViewHasOverdraft(v)).toBe(false);
    expect(JSON.stringify(v.blocks)).not.toContain("퇴직월 급여");
  });
});

describe("서명 모달 — 휴가일 기준 판정과 초과사용 동의", () => {
  const preview = (balance: any) => ({
    companyName: "가상학원",
    employeeName: "가상직원",
    department: "교육운영팀",
    head,
    condition: null,
    rows: [{ label: "12/24 (목)", hours: null, choice: "LEAVE", days: 1 }],
    balance,
    basis: "입사일 기준",
    supersedesDocNo: null,
  });

  it("휴가일 전에 발생하는 연차를 넣었으면 그 근거를 수치 줄에 적고, 경고·동의란은 없다", () => {
    // 잔여 0.5일 · 12/23 에 1일 발생 · 12/24 연차 1일 → 예상 잔여 0.5일
    const view = signModalView({
      assignmentId: 7,
      versionId: 3,
      choices: { "2026-12-24": "LEAVE" },
      preview: preview({ remaining: 0.5, pending: 0, adding: 1, releasing: 0, after: 0.5, shortage: 0, accruing: 1, accrualDates: ["2026-12-23"], overdrafts: [] }),
    });
    const t = JSON.stringify(view.blocks);
    expect(t).toContain("휴가일 전 발생 예정 1일(2026-12-23)");
    expect(t).toContain("모두 승인 시 예상 잔여 *0.5일*");
    expect(t).not.toContain("초과한 신청");
    expect(signViewHasOverdraft(view)).toBe(false);
    expect(JSON.parse(view.private_metadata).s).toEqual([0.5, 0, 1, 0, 0.5, 0]);
  });

  it("휴가일 기준으로도 넘으면 막지 않고 안내와 동의란을 띄운다 — 미리 체크해 두지 않는다", () => {
    const row = { date: "2026-12-28", days: 1, available: 0.5, after: -0.5, overdrawn: true, accrued: 1, accrualDates: ["2026-12-23"] };
    const view = signModalView({
      assignmentId: 7,
      versionId: 3,
      choices: { "2026-12-24": "LEAVE", "2026-12-28": "LEAVE" },
      preview: preview({ remaining: 0.5, pending: 0, adding: 2, releasing: 0, after: -0.5, shortage: 0.5, accruing: 1, accrualDates: ["2026-12-23"], overdrafts: [row] }),
    });
    const t = JSON.stringify(view.blocks);
    expect(t).toContain("사용할 수 있는 연차를 초과한 신청이 있습니다");
    expect(t).toContain("퇴직월 급여에서 공제");
    expect(t).toContain("정상근무를 선택한 날짜에는 이 동의가 필요하지 않습니다");
    const box = view.blocks.find((b: any) => b.block_id === "overdraft");
    expect(box.optional).toBe(true); // 필수로 두면 슬랙 기본 문구만 떠서 왜 막혔는지 모른다 — 서버가 검사한다
    expect(box.element.options).toHaveLength(1);
    expect(box.element.options[0].text.text.length).toBeLessThanOrEqual(75);
    expect(box.element.initial_options).toBeUndefined();
    expect(signViewHasOverdraft(view)).toBe(true);
    // 동의란은 확인 항목·성명 입력보다 앞에 온다(무엇에 서명하는지 먼저 읽는다)
    const idx = (id: string) => view.blocks.findIndex((b: any) => b.block_id === id);
    expect(idx("overdraft")).toBeLessThan(idx("checks"));
  });

  it("동의 체크를 읽는다", () => {
    const values = (agree: boolean) => ({
      state: { values: { checks: { v: { selected_options: [] } }, signed_name: { v: { value: "" } }, overdraft: { v: { selected_options: agree ? [{ value: "agree" }] : [] } } } },
    });
    expect(readSignValues(values(true)).overdraftConsent).toBe(true);
    expect(readSignValues(values(false)).overdraftConsent).toBe(false);
  });

  it("결재 카드 — 휴가일 전에 발생하는 연차를 넣었다는 것과 초과 신청(동의 받음)을 줄로 적는다", () => {
    const row = { date: "2026-12-28", days: 1, available: 0.5, after: -0.5, overdrawn: true, accrued: 1, accrualDates: ["2026-12-23"] };
    const notes = approvalNotesFor({ accruing: 1, accrualDates: ["2026-12-23"], overdrafts: [row] });
    expect(notes[0]).toContain("2026-12-23 발생 예정 1일");
    // 넘는 날짜가 있으면 '초과 사용이 아니다' 를 나란히 적지 않는다 — 바로 아래 줄과 어긋나 보인다
    expect(notes[0]).not.toContain("초과 사용이 아닙니다");
    expect(approvalNotesFor({ accruing: 1, accrualDates: ["2026-12-23"], overdrafts: [] })[0]).toContain("초과 사용이 아닙니다");
    expect(notes[1]).toContain("잔여 초과 신청 포함");
    expect(notes[1]).toContain("신청자가 퇴직 시 초과분 급여 공제에 동의함");
    const blocks = groupApprovalBlocks({ submissionId: 5, name: "가상직원", dept: "교육운영팀", docNo: "VW-1-1-1", dates: ["2026-12-24", "2026-12-28"], remaining: 0.5, after: -0.5, notes });
    expect(JSON.stringify(blocks)).toContain("잔여 초과 신청 포함");
    // 줄이 없으면 카드는 예전 그대로다
    expect(approvalNotesFor({ accruing: 0, accrualDates: [], overdrafts: [] })).toEqual([]);
    const plain = groupApprovalBlocks({ submissionId: 5, name: "가상직원", dept: "교육운영팀", docNo: "VW-1-1-1", dates: ["2026-12-24"], remaining: 5, after: 4 });
    expect(plain).toHaveLength(4);
  });
});

describe("DM·결재 카드", () => {
  it("확인 요청 DM 은 중립 — 연차를 권하지 않는다", () => {
    const { blocks } = noticeDmBlocks({ kind: "REMIND", head, assignmentId: 7 });
    const t = JSON.stringify(blocks);
    expect(t).toContain("정상근무 또는 연차 신청 중 원하는 쪽");
    expect(t).not.toMatch(/연차를 (사용|쓰)시/);
  });
  it("변경 안내는 이전 서명이 새 조건에 적용되지 않는다고 적는다", () => {
    const { blocks } = noticeDmBlocks({ kind: "CHANGED", head, assignmentId: 7, changes: ["대상 날짜 제외: 2026-12-29"], needsReconfirm: true });
    const t = JSON.stringify(blocks);
    expect(t).toContain("이전 서명은 새 조건에 적용되지 않습니다");
    expect(t).toContain("자동으로 취소되지 않습니다");
  });
  it("묶음 결재 카드 — 버튼이 제출 id 를 싣는다", () => {
    const b = groupApprovalBlocks({ submissionId: 12, name: "가상직원", dept: "교수부", docNo: "VW-1-1-1", dates: ["2026-12-29"], remaining: 5, after: 4 });
    const actions = b.find((x: any) => x.type === "actions");
    expect(actions.elements.map((e: any) => [e.action_id, e.value])).toEqual([["vac_approve", "12"], ["vac_reject", "12"]]);
    const pre = groupApprovalBlocks({ submissionId: 12, name: "x", dept: "x", docNo: "x", dates: [], remaining: 0, after: 0, pre: true });
    expect(pre.find((x: any) => x.type === "actions").elements[0].action_id).toBe("vac_pre_approve");
  });
  it("영수 DM 에 문서 받기·다시 보기 버튼", () => {
    const { blocks } = receiptDmBlocks({ kind: "WORK_ONLY", docNo: "d", title: "t", submissionId: 3, assignmentId: 7, summary: "s" });
    expect(JSON.stringify(blocks)).toContain("vac_doc");
    expect(JSON.stringify(blocks)).toContain("확인 내역 받기");
  });
});

describe("문서 받기 토큰", () => {
  const secret = "x".repeat(40);
  it("서명·만료를 본다", () => {
    const now = Date.now();
    const t = signDocToken({ sid: 5, u: "U1" }, secret, now);
    expect(verifyDocToken(t, secret, now)).toEqual({ sid: 5, u: "U1" });
    expect(verifyDocToken(t, "y".repeat(40), now)).toBeNull();
    expect(verifyDocToken(t, secret, now + (DOC_TOKEN_TTL_SEC + 5) * 1000)).toBeNull();
    const [body, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ sid: 6, u: "U1", exp: 9e9 })).toString("base64url");
    expect(verifyDocToken(`${forged}.${sig}`, secret, now)).toBeNull();
    expect(verifyDocToken(`${body}.`, secret, now)).toBeNull();
  });
});

describe("3초 응답 — 처리 중 화면", () => {
  it("모달에 그려진 선택 칸만으로 고를 날짜를 읽는다 (DB 없이 미선택 검사)", () => {
    const v = choiceModalView({ assignmentId: 7, versionId: 3, head, employeeName: "x", condition: null, infos, choices: {}, balance, ownStatus: {} });
    // 공휴일(1/1)은 선택 칸이 아니라 안내 줄이다
    expect(selectableDatesInView(v)).toEqual(["2026-12-28", "2026-12-29"]);
    expect(selectableDatesInView({})).toEqual([]);
  });

  it("처리 중 화면은 external_id 를 달고, 제출 버튼이 없다", () => {
    const w = waitingView("연차 신청서 확인·서명", "준비 중", "vac-1-x");
    expect(w.external_id).toBe("vac-1-x");
    expect(w.submit).toBeUndefined();
    expect(w.title.text.length).toBeLessThanOrEqual(24);
  });

  it("안내 화면 — 쌓인 화면 위에서는 닫기 문구를 '뒤로' 로", () => {
    const n = noticeView("연차 잔여 부족", "본문", { close: "뒤로" });
    expect(n.close.text).toBe("뒤로");
    expect(n.external_id).toBeUndefined();
  });
});

describe("문의 — 신청으로 오해하지 않게", () => {
  const q = inquiryModalView(7);
  it("제목·입력칸·버튼이 모두 '문의' 다", () => {
    expect(q.title.text).toContain("문의");
    expect(q.title.text.length).toBeLessThanOrEqual(24);
    expect(q.submit.text).toContain("문의");
    const input = q.blocks.find((b: any) => b.type === "input");
    expect(input.label.text).toContain("문의");
    expect(JSON.stringify(q)).not.toContain("확인 요청");
  });
  it("맨 위에 '여기에 적어도 신청은 접수되지 않는다' 를 적고, 돌아가는 길을 알려 준다", () => {
    const first = JSON.stringify(q.blocks[0]);
    expect(first).toContain("접수되지 않습니다");
    expect(first).toContain(`「${NEXT_BUTTON_LABEL}」`); // 선택 화면의 버튼에 적힌 글자 그대로
    expect(q.close.text).toBe("뒤로"); // 선택 화면 위에 쌓인 창이다
  });
  it("보낸 뒤 — 아직 제출하지 않은 사람에게는 그 사실과 할 일을 적는다", () => {
    const r = inquiryResultView({ submitted: false });
    const t = JSON.stringify(r.blocks);
    expect(t).toContain("전달했습니다");
    expect(t).toContain("아직 제출되지 않았습니다");
    expect(t).toContain(`「${NEXT_BUTTON_LABEL}」`);
    expect(t).toContain(`「${SIGN_SUBMIT_LABEL}」`);
    expect(r.close.text).toBe("뒤로");
    expect(r.title.text.length).toBeLessThanOrEqual(24);
  });
  it("보낸 뒤 — 이미 제출한 사람에게는 '제출되지 않았다' 고 적지 않는다(사실이 아니다)", () => {
    const t = JSON.stringify(inquiryResultView({ submitted: true }).blocks);
    expect(t).toContain("전달했습니다");
    expect(t).not.toContain("아직 제출되지 않았습니다");
    expect(t).toContain("그대로"); // 제출한 내용은 그대로다
  });
});

// 문의를 신청으로 알고 끝낸 사람에게는 답변이 돌아오는 DM 이 바로잡을 자리다
describe("문의 답변 DM — 아직 제출하지 않은 사람에게는 그 사실과 다시 여는 버튼을 함께 보낸다", () => {
  const buttons = (m: { blocks: any[] }) => m.blocks.flatMap((b: any) => b.elements ?? []).filter((e: any) => e?.type === "button");
  it("제출 전 — 답변 아래에 '아직 제출되지 않았다' 와 다시 여는 버튼", () => {
    const m = inquiryAnswerDm({ question: "12/24 연차로\n신청합니다.", answer: "공고 창에서 제출해 주세요.", assignmentId: 7, pending: true });
    const t = JSON.stringify(m.blocks);
    expect(m.text).toContain("> 12/24 연차로\n> 신청합니다."); // 문의 원문을 인용으로
    expect(m.text).toContain("공고 창에서 제출해 주세요.");
    expect(t).toContain("아직 제출되지 않았습니다");
    expect(t).toContain(`「${NEXT_BUTTON_LABEL}」`);
    expect(t).toContain(`「${SIGN_SUBMIT_LABEL}」`);
    expect(buttons(m).map((e: any) => [e.action_id, e.value])).toEqual([["vac_open", "7"]]);
  });
  it("이미 제출했거나 응답할 것이 없는 사람 — 답변만 보낸다(사실이 아닌 말을 붙이지 않는다)", () => {
    const m = inquiryAnswerDm({ question: "근무 장소가 어디인가요?", answer: "본원입니다.", assignmentId: 7, pending: false });
    expect(JSON.stringify(m.blocks)).not.toContain("제출되지 않았습니다");
    expect(buttons(m)).toEqual([]);
    expect(m.blocks).toHaveLength(1);
  });
  it("배정을 모르면 버튼을 만들지 않는다", () => {
    expect(buttons(inquiryAnswerDm({ question: "q", answer: "a", assignmentId: null, pending: true }))).toEqual([]);
  });
});

describe("확인 요청 DM — 임시저장만 한 사람에게는 '제출되지 않았다' 를 알린다", () => {
  const lead = (x: { text: string; blocks: any[] }) => x.blocks[0].text.text as string;
  it("고르기만 하고 제출하지 않은 사람", () => {
    const m = noticeDmBlocks({ kind: "REMIND", head, assignmentId: 7, hasDraft: true });
    expect(lead(m)).toContain("임시저장");
    expect(lead(m)).toContain("제출되지 않았습니다");
    expect(lead(m)).toContain(`「${NEXT_BUTTON_LABEL}」`);
    expect(lead(m)).toContain(`「${SIGN_SUBMIT_LABEL}」`);
    expect(lead(m)).toContain("문의"); // 문의만 남긴 것으로는 접수되지 않는다
    // 어느 쪽을 골랐는지 말하지 않고, 어느 쪽을 권하지도 않는다
    expect(lead(m)).not.toMatch(/연차를 (쓰|사용|신청)하(세요|시기)/);
  });
  it("아직 고르지 않은 사람에게는 예전 문구 그대로", () => {
    const m = noticeDmBlocks({ kind: "REMIND", head, assignmentId: 7 });
    expect(lead(m)).toContain("아직 선택하지 않은 날짜가 있습니다");
    expect(lead(m)).not.toContain("임시저장");
  });
  it("처음 안내·변경 안내는 임시저장 여부와 무관하다", () => {
    expect(lead(noticeDmBlocks({ kind: "NEW", head, assignmentId: 7, hasDraft: true }))).toContain("안내*가 도착했습니다");
  });
});
