/**
 * **명세서 발송 대상 가리기** — 순수 함수(DB·SMTP 무관).
 *
 * 발송은 되돌릴 수 없다. 직원 메일함에 들어간 명세서는 회수할 방법이 없고, 잘못 나가면
 * 남의 급여를 본 사람이 생긴다. 그래서 **누구에게 나가는가** 를 화면과 서버가 각자 판단하지
 * 않고 이 함수 하나로 가린다 — 따로 두면 확인창은 "3명" 이라 적고 실제로는 2명에게 나가거나,
 * 더 나쁘게는 화면에 안 뜬 사람에게 나간다.
 *
 * 가르는 갈래는 넷이다.
 *  - `targets`     — 실제로 나갈 사람
 *  - `noEmail`     — 메일 주소가 없어 못 나가는 사람 (**빠뜨리면 안 되므로 세어서 보여준다**)
 *  - `alreadySent` — 이미 발송(SENT)돼 잠긴 사람. 잠금 해제를 거쳐야 다시 나간다.
 *  - `held`        — **발송 보류**로 붙잡아 둔 사람. 보류를 해제해야 나간다(v1.77.0).
 *
 * **발송 보류** — 급여 계산이 예약 발송일(매달 7일)까지 끝나지 않는 달이 있다. 그대로 두면 계산이 덜 끝난
 * 명세서가 자동으로 나가 잠긴다. 그래서 일부 직원 또는 그 달 전체를 붙잡아 둔다.
 *  - **개인 보류**(`hold`)는 **어떤 경로로도** 나가지 않는다 — 예약 자동발송·전체 발송·선택 발송 모두.
 *    골랐다고 나가면 보류가 있으나 마나다. 해제가 따로 남는 한 걸음이어야 한다.
 *  - **그 달 전체 보류**(`monthHold`)는 **한꺼번에 보내는 발송**(예약 자동발송·«명세서 이메일 발송»·설정의
 *    «지금 발송»)을 막는다. 골라 보내는 것은 된다 — 계산이 끝난 사람부터 눈으로 확인하고 보낼 수 있어야 한다.
 */

/**
 * **명세서를 받을 주소** — 발송용 이메일(email)이 비어 있으면 업무용 구글메일(workEmail)로.
 * 발송(email.ts)·급여 화면의 확인창·체크칸 툴팁이 모두 이 함수를 쓴다 —
 * 따로 두면 화면은 "메일 없음" 이라는데 실제로는 업무용으로 나가는(또는 그 반대) 일이 생긴다.
 */
export function payslipEmailOf(e: {
  email?: string | null;
  workEmail?: string | null;
}): string | null {
  return e.email?.trim() || e.workEmail?.trim() || null;
}

export interface SendCandidate {
  /** PayrollRecord.id */
  id: number;
  name: string;
  email: string | null;
  /** PayrollRecord.status */
  status: string;
  /** 동일 수신주소에 근로·사업소득 명세서를 두 통으로 구분해 보낸다. */
  splitIncome?: boolean;
  nonCompete?:boolean;
  /** 발송 보류(개인) — 해제하기 전에는 어떤 경로로도 나가지 않는다 */
  hold?: boolean;
}

export interface SendPlan {
  targets: SendCandidate[];
  noEmail: SendCandidate[];
  alreadySent: SendCandidate[];
  /** 발송 보류로 빠지는 사람 — 개인 보류이거나, (한꺼번에 보내는 발송일 때) 그 달 전체 보류 */
  held: SendCandidate[];
  /** 그 달 전체 보류가 걸려 있는가 — 문안이 '왜 막혔는지' 를 갈라 적는 데 쓴다 */
  monthHold: boolean;
}

export interface SendPlanOptions {
  /** 그 달 전체 보류 — 고르지 않은(한꺼번에 보내는) 발송을 통째로 막는다 */
  monthHold?: boolean;
}

/**
 * 발송 대상 계획.
 *
 * `selectedIds` 가 **없으면(`null`/`undefined`) 그 달 전체**, 있으면 **고른 것만** 본다.
 * ⚠ **빈 배열은 '전체' 가 아니라 '아무도 안 고름' 이다** — 명단 화면 필터(`[]` = 전체)와
 * 반대인데, 여기서 빈 배열을 전체로 읽으면 아무도 안 고르고 누른 실수가 **전 직원 발송**이 된다.
 *
 * 가리는 순서는 **발송됨 → 보류 → 메일 없음 → 대상**이다. 이미 나간 건은 붙잡을 것이 없고(발송됨이 먼저),
 * 보류 중인 사람은 풀기 전에는 메일 주소를 따질 일이 없다(보류가 메일 없음보다 먼저).
 */
export function planPayslipSend(
  rows: SendCandidate[],
  selectedIds?: number[] | null,
  opts: SendPlanOptions = {}
): SendPlan {
  const bulk = selectedIds == null;
  const pick = bulk ? rows : rows.filter((r) => selectedIds.includes(r.id));
  const monthHold = !!opts.monthHold;
  const plan: SendPlan = { targets: [], noEmail: [], alreadySent: [], held: [], monthHold };
  for (const r of pick) {
    if (r.status === "SENT") plan.alreadySent.push(r);
    // 개인 보류는 골라도 막히고, 그 달 전체 보류는 한꺼번에 보내는 발송만 막는다
    else if (r.hold || (monthHold && bulk)) plan.held.push(r);
    else if (!r.email || !r.email.trim()) plan.noEmail.push(r);
    else plan.targets.push(r);
  }
  return plan;
}

/** 확인창에 이름을 몇 명까지 늘어놓을지 — 넘치면 창이 화면 밖으로 나간다 */
const NAME_LIMIT = 15;

const nameList = (rows: SendCandidate[], withEmail = false): string => {
  const head = rows
    .slice(0, NAME_LIMIT)
    .map((r) => (withEmail ? `  · ${r.name} <${r.email}>` : `  · ${r.name}`))
    .join("\n");
  const rest = rows.length - NAME_LIMIT;
  return rest > 0 ? `${head}\n  … 외 ${rest}명` : head;
};

/**
 * 발송 확인창 문안.
 *
 * **받는 사람의 이름과 메일 주소를 그대로 늘어놓는다** — 선택 발송은 대개 정정본을 다시
 * 보내는 상황이라, 누구에게 가는지 눈으로 확인하고 눌러야 한다. 인원수만 적으면
 * 엉뚱한 행을 고른 것을 누를 때까지 모른다.
 *
 * 보낼 사람이 없으면 `null` 을 돌려준다 — 부르는 쪽이 확인창 대신 안내를 띄운다.
 */
export function sendConfirmText(
  plan: SendPlan,
  year: number,
  month: number,
  opts: { selective: boolean }
): string | null {
  if (!plan.targets.length) return null;

  const head = opts.selective
    ? `고른 ${plan.targets.length}명에게 ${year}년 ${month}월 급여명세서를 발송합니다.`
    : `${year}년 ${month}월 급여명세서를 ${plan.targets.length}명에게 발송합니다.`;

  const parts = [head];
  // 전체 보류 중에 골라 보내는 것 — 보류를 건 사람과 보내는 사람이 다를 수 있어 먼저 적는다
  if (plan.monthHold && opts.selective)
    parts.push("", "⏸ 이 달은 명세서 발송이 전체 보류 중입니다 — 고른 사람에게만 보냅니다.");
  parts.push("", "받는 사람", nameList(plan.targets, true));

  const split = plan.targets.filter(r => r.splitIncome);
  if (split.length)
    parts.push("", `명세서 분리 발송 ${split.length}명`, nameList(split),
      "  → 각자의 위 수신주소로 사업소득 메일과 그 밖의 명세서 메일을 두 통 나누어 보냅니다.");
  if(plan.targets.some(r=>r.nonCompete))parts.push('', '경업금지보상금은 별도 명세서로 첨부하며, 근로소득 명세서에서는 제외합니다.');

  if (plan.noEmail.length)
    parts.push(
      "",
      `⚠ 메일 주소가 없어 발송되지 않는 ${plan.noEmail.length}명`,
      nameList(plan.noEmail),
      "  → 직원 정보에 메일 주소를 넣은 뒤 다시 보내세요."
    );

  if (plan.held.length)
    parts.push(
      "",
      `⏸ 발송 보류 중이라 제외되는 ${plan.held.length}명`,
      nameList(plan.held),
      "  → 보내려면 보류를 해제한 뒤 다시 발송하세요."
    );

  if (plan.alreadySent.length)
    parts.push(
      "",
      `이미 발송돼 제외되는 ${plan.alreadySent.length}명`,
      nameList(plan.alreadySent),
      "  → 다시 보내려면 «🔓 발송 잠금 해제» 를 먼저 거쳐야 합니다."
    );

  parts.push(
    "",
    "발송된 기록은 자동으로 잠겨(발송완료) 재계산·공제 수정이 되지 않습니다.",
    "직원이 받은 메일은 되돌릴 수 없어 정정본을 다시 보내게 되므로, 보내기 전에 확인하는 편이 낫습니다."
  );

  return parts.join("\n");
}

/** 보낼 사람이 하나도 없을 때의 안내 — 왜 없는지까지 적는다 */
export function nothingToSendNotice(plan: SendPlan, opts: { selective: boolean }): string {
  // 그 달 전체 보류가 한꺼번에 보내는 발송을 막은 것 — 왜 막혔고 무엇을 하면 되는지를 적는다
  if (plan.monthHold && !opts.selective && plan.held.length)
    return (
      "이 달은 명세서 발송이 전체 보류 중입니다.\n\n" +
      "· 모두 보내려면 «전체 보류 해제» 를 누른 뒤 다시 발송하세요.\n" +
      "· 계산이 끝난 직원만 먼저 보내려면 표에서 체크한 뒤 «선택한 N명에게 발송» 을 누르세요."
    );
  const why: string[] = [];
  if (plan.alreadySent.length) why.push(`이미 발송됨 ${plan.alreadySent.length}명`);
  if (plan.held.length) why.push(`발송 보류 ${plan.held.length}명`);
  if (plan.noEmail.length) why.push(`메일 주소 없음 ${plan.noEmail.length}명`);
  if (!why.length)
    return opts.selective
      ? "발송할 직원을 먼저 고르세요."
      : "이 달에 발송할 급여 기록이 없습니다.";
  return (
    `보낼 수 있는 대상이 없습니다 — ${why.join(" · ")}.` +
    (plan.held.length ? "\n보류 중인 직원은 보류를 해제해야 보낼 수 있습니다." : "")
  );
}

/**
 * **보류를 걸고 푸는 대상 가리기** — 화면(버튼에 적는 인원·확인창)과 서버(실제로 바꾸는 줄)가 같은 함수를 쓴다.
 *
 *  - 보류(`HOLD`): 아직 안 보냈고 보류 중이 아닌 사람만. **발송된 사람은 보류하지 않는다** — 이미 나간 명세서는
 *    붙잡을 것이 없고, 보류로 표시되면 '안 나갔다' 로 읽힌다. 그 달 급여 기록이 아직 없는 사람(`status: null`)은
 *    걸 수 있다(기록이 없으면 예약 발송이 직전에 자동 산정해 보내므로, 미리 걸어 두는 것이 뜻이 있다).
 *  - 해제(`RELEASE`): 보류 중인 사람만. 상태와 무관하게 푼다(남은 보류 줄을 치울 길이 있어야 한다).
 */
export interface HoldCandidate {
  id: number;
  name: string;
  /** PayrollRecord.status — 그 달 기록이 없으면 null */
  status: string | null;
  hold: boolean;
}

export interface HoldChangePlan {
  /** 실제로 바뀌는 사람 */
  apply: HoldCandidate[];
  /** 이미 그 상태라 바꿀 것이 없는 사람(보류: 이미 보류 중 / 해제: 보류 중이 아님) */
  same: HoldCandidate[];
  /** 이미 발송돼 보류할 수 없는 사람(보류일 때만) */
  sent: HoldCandidate[];
}

export function planHoldChange(rows: HoldCandidate[], action: "HOLD" | "RELEASE"): HoldChangePlan {
  const plan: HoldChangePlan = { apply: [], same: [], sent: [] };
  for (const r of rows) {
    if (action === "RELEASE") (r.hold ? plan.apply : plan.same).push(r);
    else if (r.status === "SENT") plan.sent.push(r);
    else if (r.hold) plan.same.push(r);
    else plan.apply.push(r);
  }
  return plan;
}

/** 이름을 한 줄로 — 몇 명까지만 적고 나머지는 '외 N명' (배너·알림·작업 이력이 함께 쓴다) */
export function holdNamesText(names: string[], limit = 10): string {
  if (names.length <= limit) return names.join(", ");
  return `${names.slice(0, limit).join(", ")} 외 ${names.length - limit}명`;
}

/**
 * 예약 자동발송 결과를 운영진 채널에 알리는 글.
 *
 * **보류로 빠진 사람을 이름까지 적는다** — 예약 발송은 아무도 보고 있지 않을 때 돈다. 여기서 안 적으면
 * 보류해 둔 사람의 명세서가 안 나갔다는 사실이 그대로 묻히고, 그 사람들은 명세서를 영영 못 받는다.
 * 보류가 없으면 예전 문안 그대로다.
 */
export function scheduledSendSlackText(a: {
  year: number;
  month: number;
  sent: number;
  failed: number;
  skippedSent?: number;
  /** `이름(사유)` 꼴로 이미 만든 실패 목록 */
  failedNames?: string;
  heldNames?: string[];
  nextRunLabel?: string | null;
  /** 이번 대상 월이 아닌 달에 남아 있는 보류 — `otherHoldsLine` 으로 만든 줄 */
  otherHolds?: string;
}): string {
  const held = a.heldNames ?? [];
  return (
    `📧 *${a.year}년 ${a.month}월 급여명세서 자동발송 완료*\n` +
    `• 성공 ${a.sent}건 / 실패 ${a.failed}건` +
    (a.skippedSent ? ` / 이미발송 제외 ${a.skippedSent}건` : "") +
    (a.failedNames ? `\n• 실패: ${a.failedNames}` : "") +
    (held.length
      ? `\n• ⏸ 발송 보류로 제외 ${held.length}명: ${holdNamesText(held)}` +
        `\n   → 자동으로 다시 나가지 않습니다. 계산이 끝나면 급여 화면에서 보류를 해제하고 직접 발송하세요.`
      : "") +
    (a.otherHolds ?? "") +
    (a.nextRunLabel ? `\n• 다음 예정: ${a.nextRunLabel} (KST)` : "")
  );
}

/**
 * **다른 달에 남아 있는 보류**를 한 줄로 — 예약 발송 알림 끝에 붙인다.
 *
 * 보류는 잊기 쉽다. 이번 달 발송은 정상으로 나가고 급여 화면은 이번 달을 보고 있으니, 지난달에 붙잡아 둔
 * 명세서는 아무도 다시 열지 않는다. 한 달에 한 번, 발송 결과를 보는 그 자리에서 짚어 준다.
 * 없으면 빈 문자열(예전 문안 그대로).
 */
export function otherHoldsLine(
  list: { year: number; month: number; monthHold: boolean; names: string[] }[]
): string {
  if (!list.length) return "";
  const items = list.map((h) => {
    const what = [h.monthHold ? "전체 보류" : "", h.names.length ? `${h.names.length}명(${holdNamesText(h.names, 5)})` : ""]
      .filter(Boolean)
      .join(" · ");
    return `${h.year}년 ${h.month}월분 ${what}`;
  });
  return (
    `\n• ⏸ 다른 달에 남아 있는 발송 보류 — ${items.join(" / ")}` +
    `\n   → 해제하기 전에는 명세서가 나가지 않습니다. 급여 화면에서 그 달을 열어 확인하세요.`
  );
}

/** 그 달 전체 보류로 예약 자동발송을 건너뛰었을 때의 알림 */
export function scheduledHoldSkipSlackText(a: {
  year: number;
  month: number;
  reason?: string | null;
  by?: string | null;
  /** 보류를 건 시각 (KST 표기) */
  at?: string | null;
  nextRunLabel?: string | null;
  otherHolds?: string;
}): string {
  const who = [a.by, a.at].filter(Boolean).join(" · ");
  return (
    `⏸ *${a.year}년 ${a.month}월 급여명세서 자동발송을 건너뛰었습니다* — 이 달 전체 발송 보류 중` +
    (a.reason ? `\n• 사유: ${a.reason}` : "") +
    (who ? `\n• 보류: ${who}` : "") +
    `\n• 급여 산정·발송을 하지 않았습니다. *보류를 해제해도 자동으로 다시 나가지 않습니다* — ` +
    `계산이 끝나면 급여 화면에서 전체 보류를 해제하고 «명세서 이메일 발송» 을 직접 누르세요.` +
    (a.otherHolds ?? "") +
    (a.nextRunLabel ? `\n• 다음 예정(다음 달분): ${a.nextRunLabel} (KST)` : "")
  );
}

/** 이 달분 예약 자동발송이 남았는가 — `autoSendOutlook`(lib/schedule-time.ts)의 답을 화면까지 나른 모양 */
export interface OutlookLabel {
  /** OFF | UPCOMING | DUE | PASSED */
  state: string;
  /** 예약 시각(KST 표기) — UPCOMING 이면 나갈 시각, PASSED 면 지나간 시각. 모르면 null */
  at: string | null;
}

/**
 * 보류를 **풀면 어떻게 되는가** — 해제 확인창(화면)과 해제 응답(서버)이 같은 문장을 쓴다.
 *
 * ⚠ **예약 발송이 지나간 뒤에 푼 보류는 저절로 나가지 않는다.** 그 사실을 풀 때 말해 주지 않으면
 * 저절로 나갈 줄 알고 기다리다 그 사람의 명세서가 영영 안 나간다(근로기준법 §48 교부).
 */
export function releaseGuidanceText(o: OutlookLabel | null | undefined, opts: { monthStillHeld?: boolean } = {}): string {
  // 개인 보류만 푸는데 그 달 전체 보류가 남아 있으면 예약 발송은 어차피 건너뛴다
  if (opts.monthStillHeld)
    return "이 달은 아직 전체 보류 중이라 예약 자동발송과 전체 발송으로는 나가지 않습니다. 보낼 직원만 체크해 «선택한 N명에게 발송» 을 누르거나, 전체 보류를 해제하세요.";
  switch (o?.state) {
    case "UPCOMING":
      return `예약 자동발송(${o.at ?? "-"} KST)에 포함됩니다. 그 전에 보내려면 직접 발송하세요.`;
    case "DUE":
      return "예약 자동발송이 곧 실행됩니다(다음 정시 점검 때) — 거기에 포함됩니다.";
    case "PASSED":
      return (
        (o.at ? `이 달분 예약 자동발송(${o.at} KST)은 이미 지났습니다` : "이 달분 예약 자동발송은 이미 지났습니다") +
        " — 자동으로 나가지 않으니 직접 발송해야 합니다."
      );
    default:
      return "자동발송이 꺼져 있어 자동으로 나가지 않습니다 — 직접 발송해야 합니다.";
  }
}

/**
 * 보류를 **걸 때** 적는 예약 발송 안내 — 지금 걸면 무엇이 막히는지.
 * 지나간 달에 거는 보류는 자동발송과는 무관하고 직접 누르는 발송만 막는다(그렇게 적는다).
 */
export function holdOutlookNote(o: OutlookLabel | null | undefined): string {
  switch (o?.state) {
    case "UPCOMING":
      return `이 달분 예약 자동발송 예정: ${o.at ?? "-"} (KST). 그 전에 해제하면 함께 나가고, 그 뒤에 해제하면 직접 발송해야 합니다.`;
    case "DUE":
      return "이 달분 예약 자동발송이 곧 실행됩니다(다음 정시 점검 때) — 지금 보류하면 그 발송에서 빠집니다.";
    case "PASSED":
      return (
        (o.at ? `이 달분 예약 자동발송(${o.at} KST)은 이미 지났습니다` : "이 달분 예약 자동발송은 이미 지났습니다") +
        " — 보류는 직접 누르는 발송을 막습니다. 해제한 뒤에는 직접 발송해야 합니다."
      );
    default:
      return "자동발송이 꺼져 있습니다 — 보류는 직접 누르는 발송을 막습니다. 해제한 뒤에는 직접 발송해야 합니다.";
  }
}
