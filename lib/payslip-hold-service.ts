/**
 * **명세서 발송 보류** — DB 어댑터 (v1.77.0). 판정은 `lib/payslip-send.ts` 의 순수 함수가 한다.
 *
 * 급여 계산이 예약 발송일(매달 7일)까지 끝나지 않는 달이 있다. 그대로 두면 계산이 덜 끝난 명세서가
 * 자동으로 나가 잠긴다(발송은 되돌릴 수 없다). 그래서 일부 직원 또는 그 달 전체를 붙잡아 둔다.
 *
 *  - **개인 보류**: 그 사람의 명세서는 해제하기 전까지 **어떤 경로로도** 나가지 않는다.
 *  - **그 달 전체 보류**: 예약 자동발송을 건너뛰고 «명세서 이메일 발송»(전체)도 막는다. 골라 보내는 것은 된다.
 *
 * 보류는 **명세서 메일만** 붙잡는다 — 급여 산정·공제 수정·세무 자료·이체 파일은 그대로 된다.
 *
 * ⚠ **예약 발송이 지나간 뒤에 푼 보류는 저절로 나가지 않는다.** 풀 때 그 사실을 갈라 알린다
 * (`autoSendOutlook`) — 조용히 두면 저절로 나갈 줄 알고 기다리다 명세서가 영영 안 나간다.
 */
import { prisma } from "./db";
import { planHoldChange, type HoldCandidate, type OutlookLabel } from "./payslip-send";
import { autoSendOutlook, autoSendOutlookText, formatKst, type AutoSendOutlook } from "./schedule-time";
import { listHolidays } from "./holiday-service";

export interface HoldInfo {
  reason: string | null;
  by: string | null;
  at: Date;
}

export interface PayslipHolds {
  /** 그 달 전체 보류 — 없으면 null */
  month: HoldInfo | null;
  /** 개인 보류 — employeeId → 보류 정보 */
  people: Map<number, HoldInfo>;
}

const infoOf = (h: { reason: string | null; createdBy: string | null; createdAt: Date }): HoldInfo => ({
  reason: h.reason,
  by: h.createdBy,
  at: h.createdAt,
});

/** 연·월이 쓸 수 있는 값인가 — 엉뚱한 값으로 보류 줄이 생기면 아무 달에도 듣지 않는 보류가 남는다 */
export function validHoldPeriod(year: unknown, month: unknown): { year: number; month: number } | null {
  const y = Number(year);
  const m = Number(month);
  if (!Number.isInteger(y) || !Number.isInteger(m)) return null;
  if (y < 2000 || y > 2100 || m < 1 || m > 12) return null;
  return { year: y, month: m };
}

/**
 * 그 달(귀속 연·월)의 보류를 읽는다.
 * 같은 사람의 줄이 둘이면(유니크를 걸지 않았다) **먼저 건 것**을 보인다 — 언제부터 붙잡혀 있었는지가 맞다.
 */
export async function payslipHoldsFor(year: number, month: number): Promise<PayslipHolds> {
  const rows = await prisma.payslipHold.findMany({
    where: { year, month },
    orderBy: { id: "asc" },
  });
  const out: PayslipHolds = { month: null, people: new Map() };
  for (const h of rows) {
    if (h.employeeId == null) out.month ??= infoOf(h);
    else if (!out.people.has(h.employeeId)) out.people.set(h.employeeId, infoOf(h));
  }
  return out;
}

/**
 * **발송 직전에 한 번 더 본다.**
 *
 * 한 달치 발송은 PDF 를 한 사람씩 만들어 보내느라 몇 분이 걸린다. 그 사이에 「이 사람은 보내면 안 되는데」
 * 하고 보류를 걸면, 아직 차례가 오지 않은 사람에게는 들어야 한다 — 목록을 읽을 때 한 번만 보면 못 막는다.
 * `bulk` 는 한꺼번에 보내는 발송(예약·전체)인가 — 그때만 그 달 전체 보류가 막는다.
 */
export async function heldNow(year: number, month: number, employeeId: number, bulk: boolean): Promise<boolean> {
  const hit = await prisma.payslipHold.findFirst({
    where: {
      year,
      month,
      OR: bulk ? [{ employeeId }, { employeeId: null }] : [{ employeeId }],
    },
    select: { id: true },
  });
  return !!hit;
}

/** 방금 발송된 사람에게 남은 보류 줄을 치운다 — 이미 나간 명세서에 보류가 남아 있으면 '안 나갔다' 로 읽힌다 */
export async function clearHoldsOfSent(year: number, month: number, employeeIds: number[]): Promise<void> {
  if (!employeeIds.length) return;
  await prisma.payslipHold.deleteMany({ where: { year, month, employeeId: { in: employeeIds } } });
}

/** 이 달분 예약 발송이 남았는가 — 설정·공휴일 표를 읽어 순수 판단에 넘긴다 */
export async function autoSendOutlookFor(year: number, month: number, now: Date = new Date()): Promise<AutoSendOutlook> {
  const [sched, hols] = await Promise.all([
    prisma.emailSchedule.findFirst(),
    // 못 읽으면 빈 표로 — 주말만 피한 날짜로 답한다(예약 발송 자체와 같은 물러남)
    listHolidays().catch(() => [] as Array<{ date: string }>),
  ]);
  return autoSendOutlook(
    sched,
    hols.map((h) => h.date),
    now,
    year,
    month
  );
}

export interface HoldPersonView {
  employeeId: number;
  name: string;
  reason: string | null;
  by: string | null;
  at: string;
  /** 그 달 급여 시트에 올라 있는가 — 없으면 표에 행이 없어 배너에서만 풀 수 있다 */
  onSheet: boolean;
}

export interface HoldOverview {
  year: number;
  month: number;
  monthHold: { reason: string | null; by: string | null; at: string } | null;
  people: HoldPersonView[];
  outlook: OutlookLabel & { text: string };
}

/**
 * 급여 화면에 내려보내는 그 달의 보류 현황.
 * **이미 발송된 사람의 보류는 내보내지 않는다** — 나간 명세서를 '보류 중' 으로 적으면 안 나간 줄 안다.
 */
export async function holdOverview(year: number, month: number, now: Date = new Date()): Promise<HoldOverview> {
  const [holds, outlook] = await Promise.all([payslipHoldsFor(year, month), autoSendOutlookFor(year, month, now)]);
  const ids = [...holds.people.keys()];
  const [emps, recs] = ids.length
    ? await Promise.all([
        prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, empNo: true } }),
        prisma.payrollRecord.findMany({
          where: { year, month, employeeId: { in: ids } },
          select: { employeeId: true, status: true },
        }),
      ])
    : [[], []];
  const status = new Map(recs.map((r) => [r.employeeId, r.status]));
  const people: HoldPersonView[] = emps
    .filter((e) => status.get(e.id) !== "SENT")
    .sort((a, b) => a.empNo.localeCompare(b.empNo))
    .map((e) => {
      const h = holds.people.get(e.id)!;
      return {
        employeeId: e.id,
        name: e.name,
        reason: h.reason,
        by: h.by,
        at: formatKst(h.at),
        onSheet: status.has(e.id),
      };
    });
  return {
    year,
    month,
    monthHold: holds.month
      ? { reason: holds.month.reason, by: holds.month.by, at: formatKst(holds.month.at) }
      : null,
    people,
    outlook: { ...outlookLabel(outlook), text: autoSendOutlookText(outlook) },
  };
}

const cleanReason = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim().slice(0, 200);
  return t || null;
};

export interface HoldPeopleResult {
  /** 이번에 보류한 사람 */
  held: { employeeId: number; name: string }[];
  /** 이미 보류 중이던 사람 */
  already: string[];
  /** 이미 발송돼 보류하지 않은 사람 */
  sent: string[];
  /** 직원 카드를 못 찾은 id */
  unknown: number[];
}

/**
 * 직원들의 그 달 명세서를 보류한다.
 * 누구를 실제로 거는지는 화면과 **같은 함수**(`planHoldChange`)가 가린다 — 이미 발송된 사람은 걸지 않는다.
 */
export async function holdPeople(args: {
  year: number;
  month: number;
  employeeIds: number[];
  reason?: unknown;
  by?: string | null;
}): Promise<HoldPeopleResult> {
  const { year, month } = args;
  const ids = [...new Set(args.employeeIds)];
  const [emps, recs, holds] = await Promise.all([
    prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
    prisma.payrollRecord.findMany({
      where: { year, month, employeeId: { in: ids } },
      select: { employeeId: true, status: true },
    }),
    payslipHoldsFor(year, month),
  ]);
  const status = new Map(recs.map((r) => [r.employeeId, r.status]));
  const rows: HoldCandidate[] = emps.map((e) => ({
    id: e.id,
    name: e.name,
    status: status.get(e.id) ?? null,
    hold: holds.people.has(e.id),
  }));
  const plan = planHoldChange(rows, "HOLD");
  const reason = cleanReason(args.reason);
  if (plan.apply.length)
    await prisma.payslipHold.createMany({
      data: plan.apply.map((r) => ({ year, month, employeeId: r.id, reason, createdBy: args.by ?? null })),
    });
  const known = new Set(emps.map((e) => e.id));
  return {
    held: plan.apply.map((r) => ({ employeeId: r.id, name: r.name })),
    already: plan.same.map((r) => r.name),
    sent: plan.sent.map((r) => r.name),
    unknown: ids.filter((id) => !known.has(id)),
  };
}

/** 그 달 전체를 보류한다. 이미 걸려 있으면 그대로 두고 `already` 로 알린다(사유를 새로 적었으면 고친다). */
export async function holdMonth(args: {
  year: number;
  month: number;
  reason?: unknown;
  by?: string | null;
}): Promise<{ already: boolean }> {
  const { year, month } = args;
  const reason = cleanReason(args.reason);
  const cur = await prisma.payslipHold.findFirst({ where: { year, month, employeeId: null }, orderBy: { id: "asc" } });
  if (cur) {
    if (reason && reason !== cur.reason) await prisma.payslipHold.update({ where: { id: cur.id }, data: { reason } });
    return { already: true };
  }
  await prisma.payslipHold.create({ data: { year, month, employeeId: null, reason, createdBy: args.by ?? null } });
  return { already: false };
}

/**
 * 보류를 푼다.
 *  - `MONTH`       그 달 전체 보류만 푼다(개인 보류는 그대로 남는다)
 *  - `PEOPLE`      지목한 사람의 보류
 *  - `ALL_PEOPLE`  그 달의 개인 보류 전부(전체 보류는 그대로 남는다)
 *
 * 돌려주는 `names` 는 실제로 풀린 사람이다(전체 보류면 빈 배열, `month: true`).
 */
export async function releaseHolds(args: {
  year: number;
  month: number;
  scope: "MONTH" | "PEOPLE" | "ALL_PEOPLE";
  employeeIds?: number[];
}): Promise<{ month: boolean; names: string[]; employeeIds: number[] }> {
  const { year, month, scope } = args;
  if (scope === "MONTH") {
    const out = await prisma.payslipHold.deleteMany({ where: { year, month, employeeId: null } });
    return { month: out.count > 0, names: [], employeeIds: [] };
  }
  const holds = await payslipHoldsFor(year, month);
  const want = scope === "ALL_PEOPLE" ? [...holds.people.keys()] : [...new Set(args.employeeIds ?? [])];
  const ids = want.filter((id) => holds.people.has(id));
  if (!ids.length) return { month: false, names: [], employeeIds: [] };
  await prisma.payslipHold.deleteMany({ where: { year, month, employeeId: { in: ids } } });
  const emps = await prisma.employee.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, empNo: true },
    orderBy: { empNo: "asc" },
  });
  return { month: false, names: emps.map((e) => e.name), employeeIds: emps.map((e) => e.id) };
}

/** `autoSendOutlook` 의 답을 화면·문안이 쓰는 모양으로(시각은 KST 표기) */
export function outlookLabel(o: AutoSendOutlook): OutlookLabel {
  return { state: o.state, at: o.at ? formatKst(o.at) : null };
}

export interface OpenHoldMonth {
  year: number;
  month: number;
  /** 그 달 전체 보류가 걸려 있는가 */
  monthHold: boolean;
  /** 개인 보류 중인 사람(이미 발송된 사람 제외) */
  names: string[];
  /** 이 달분 예약 자동발송이 남았는가 — 지났으면 풀어도 저절로 나가지 않는다 */
  outlook: OutlookLabel;
}

/**
 * **걸려 있는 보류 전부** — 대시보드가 띄운다.
 *
 * 보류는 잊기 쉽다. 예약 발송은 나머지 사람에게 정상으로 나가고, 급여 화면은 마지막으로 본 달을 열기 때문에
 * 다음 달 작업을 시작하면 지난달의 보류 줄은 눈에 안 띈다. 그대로 두면 그 사람들은 명세서를 영영 못 받는다
 * (근로기준법 §48 교부). 그래서 풀릴 때까지 첫 화면에 남긴다. 최근 달이 위에 온다.
 */
export async function openHoldsSummary(now: Date = new Date()): Promise<OpenHoldMonth[]> {
  const rows = await prisma.payslipHold.findMany({ orderBy: [{ year: "desc" }, { month: "desc" }, { id: "asc" }] });
  if (!rows.length) return [];
  const ids = [...new Set(rows.map((r) => r.employeeId).filter((v): v is number => v != null))];
  const [emps, sent, sched, hols] = await Promise.all([
    ids.length
      ? prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, empNo: true } })
      : Promise.resolve([] as { id: number; name: string; empNo: string }[]),
    ids.length
      ? prisma.payrollRecord.findMany({
          where: { employeeId: { in: ids }, status: "SENT" },
          select: { employeeId: true, year: true, month: true },
        })
      : Promise.resolve([] as { employeeId: number; year: number; month: number }[]),
    prisma.emailSchedule.findFirst(),
    listHolidays().catch(() => [] as Array<{ date: string }>),
  ]);
  const emp = new Map(emps.map((e) => [e.id, e]));
  const sentKey = new Set(sent.map((r) => `${r.year}-${r.month}-${r.employeeId}`));
  const holidays = hols.map((h) => h.date);

  const byMonth = new Map<string, { year: number; month: number; monthHold: boolean; people: Set<number> }>();
  for (const r of rows) {
    const key = `${r.year}-${r.month}`;
    const g = byMonth.get(key) ?? { year: r.year, month: r.month, monthHold: false, people: new Set<number>() };
    if (r.employeeId == null) g.monthHold = true;
    // 이미 나간 사람의 보류는 세지 않는다 — 붙잡을 것이 없다
    else if (emp.has(r.employeeId) && !sentKey.has(`${r.year}-${r.month}-${r.employeeId}`)) g.people.add(r.employeeId);
    byMonth.set(key, g);
  }
  return [...byMonth.values()]
    .filter((g) => g.monthHold || g.people.size > 0)
    .map((g) => ({
      year: g.year,
      month: g.month,
      monthHold: g.monthHold,
      names: [...g.people]
        .map((id) => emp.get(id)!)
        .sort((a, b) => a.empNo.localeCompare(b.empNo))
        .map((e) => e.name),
      outlook: outlookLabel(autoSendOutlook(sched, holidays, now, g.year, g.month)),
    }));
}
