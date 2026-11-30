// 유쌤에듀 연차(annual leave) 엔진 — 근로기준법 제60조 기준
//
// 규칙:
//  - 입사 1년 미만: 1개월 개근 시 1일씩 발생 (최대 11일). 발생일로부터 사용, 입사일 기준 1년 내 소멸.
//  - 1년(80% 이상 출근): 15일.
//  - 3년 이상: 매 2년마다 1일 가산, 최대 25일.  → 15 + floor((근속연수-1)/2), 상한 25.
//  - 회사 정책상 '입사일 기준(anniversary)'으로 산정 (근로계약서 제6조①).
//  - 발생 연차는 발생일로부터 1년간 사용, 미사용분은 소멸(수당 정산 대상).
//  - 소멸 대신 **이월**할 수 있다(근로자 동의) — `CARRYOVER` 줄을 다음 기간 첫날(기념일) 날짜로
//    적으면 그 날부터 1년짜리 lot 으로 살고, 같은 날 만료된 lot 의 '소멸' 이 그만큼 '이월' 로 바뀐다.
//  - **쓴 날 유효한 발생분이 모자라면 '미리 쓴 것(초과사용)' 이고, 그 뒤에 발생하는 연차가 발생 순서대로
//    갚는다.** 기념일 전날 잔여가 −0.5 면 새 15일은 14.5 로 시작한다. 갚을 발생분이 아직 없으면 마이너스
//    잔여로 남았다가 다음 발생분에서 먼저 빠진다. ⚠ '계산 시점의 마지막 lot' 에 얹지 않는다 — 그러면 해가
//    바뀔 때마다 초과분이 최신 발생분으로 옮겨 붙어 **해마다 다시 깎이고**, 그것을 메우던 지난 발생분은
//    '미사용 → 소멸' 로 뒤집힌다(2026-11 실제로 겪었다 — 14.5 여야 할 잔여가 13.5 로 나왔다).

import {
  addDays,
  addMonths,
  addYears,
  differenceInCalendarDays,
  isAfter,
  isBefore,
  isEqual,
} from "date-fns";

export interface LeaveTxn {
  date: Date;
  days: number; // +발생 / -사용 (여기서는 사용/조정만 입력)
  /** CARRYOVER = 지난 기간 미사용분을 다음 기간으로 이월(+). 날짜는 다음 기간 첫날(입사기념일) */
  type: "USE" | "ADJUST" | "PAYOUT" | "GRANT" | "EXPIRE" | "CARRYOVER";
  /** STATUTORY(본래 연차, 기본) | COMP(대체휴일 보상연차) */
  category?: string;
  note?: string;
}

function isComp(t: LeaveTxn): boolean {
  return (t.category ?? "STATUTORY") === "COMP";
}

export interface Lot {
  grantDate: Date;
  expiryDate: Date;
  days: number; // 발생일수
  /** CARRYOVER = 관리자가 지난 기간 미사용분을 이월한 lot (발생이 아니라 이월로 센다) */
  source: "MONTHLY" | "ANNUAL" | "ADJUST" | "CARRYOVER";
  serviceYear: number; // 0 = 1년 미만
  remaining: number; // FIFO 차감 후 잔여 — 마이너스가 되지 않는다(못 갚은 초과사용은 LeaveSummary.overdrawn)
  used: number;
  /**
   * `used` 가운데 **이 lot 이 생기기 전에 미리 쓴 몫**(초과사용)을 갚은 일수.
   * 12/24 에 쓴 1일을 12/26 발생분이 갚으면 그 lot 의 used 1 · advanceUsed 1 이다.
   */
  advanceUsed: number;
  expiredLost: number; // 소멸된 미사용분
  /** 만료 때 소멸하지 않고 다음 기간으로 이월된 일수 (같은 날짜의 CARRYOVER lot 으로 이어진다) */
  carriedOut: number;
}

/**
 * '이번 연차기간' — 입사일 기준 1년 단위. 직원이 실제로 체감하는 단위는
 * 입사 후 누계가 아니라 지금 쓸 수 있는 이 기간의 발생/사용/잔여다.
 */
export interface LeavePeriod {
  start: Date; // 기간 시작 (입사기념일)
  end: Date; // 기간 마지막 날 = 사용기한 (다음 발생일 −1일)
  serviceYear: number; // 1 = 입사 1년차(1년 미만), 2 = 2년차 …
  label: string; // "6년차"
  granted: number; // 이 기간에 발생한 일수
  carriedOver: number; // 이전 기간에서 넘어와 아직 유효한 잔여 — 관리자 이월 처리분(CARRYOVER) 포함 (보통 0)
  /**
   * **지난 기간의 초과사용이 이 기간 몫을 깎은 일수** — 이 기간 발생분이 갚은 몫 + 아직 못 갚은 몫.
   * 발생 15 · 사용 0 인데 잔여가 14.5 인 까닭이 여기 있다: `발생 + 이월 − priorOverdraft − 사용 = 잔여`.
   * 화면·슬랙이 이 값을 함께 적는다(없으면 셈이 안 맞아 보인다).
   */
  priorOverdraft: number;
  used: number; // 이 기간에 사용한 일수 (승인된 미래 휴가 포함)
  remaining: number; // 지금 쓸 수 있는 잔여
  scheduled: number; // 이 기간에 앞으로 더 발생할 예정 일수 (1년 미만 월 개근분)
}

export interface LeaveSummary {
  asOf: Date;
  hireDate: Date;
  /** 법정 연차 발생 대상인가 (주 15시간 미만·계약상 미적용이면 false) */
  eligible: boolean;
  serviceYears: number; // 완성 근속연수
  serviceLabel: string;
  granted: number; // 발생 누계 (asOf까지)
  used: number; // 사용 누계
  expired: number; // 소멸 누계
  remaining: number; // 현재 사용가능 잔여
  /**
   * 발생분으로 **아직 갚지 못한 초과사용** — 잔여를 그만큼 마이너스로 끌어내리고, 다음에 발생하는
   * 연차에서 먼저 빠진다. 어느 lot 에도 얹지 않는다(lot 의 remaining 은 0 밑으로 내려가지 않는다).
   */
  overdrawn: number;
  /**
   * **이번 기간 뒤 날짜의 사용**(다음 연차기간 날짜로 미리 승인해 둔 휴가) — 아직 어느 발생분에도 배분하지
   * 않은 일수다. 그 기간이 시작되면 새 발생분에서 빠진다. 이번 기간의 사용·잔여에는 들어 있지 않으므로
   * 화면이 따로 적지 않으면 승인된 휴가가 어디에도 안 보인다.
   */
  deferredUsed: number;
  /**
   * **아직 오지 않은 휴가가 그 휴가일 전에 발생할 연차로 덮이는 일수**(1년 미만의 월 개근분).
   * 잔여 0.5일 · 12/23 에 1일 발생하는 직원의 12/24 휴가(1일)를 미리 승인해 두면 그 1일은 12/23 발생분이
   * 덮는다 — 이 값이 1 이고 지금 잔여는 0.5 그대로다. **초과사용이 아니다**(휴가일에는 그 연차가 이미 있다):
   * `overdrawn` 에 넣지 않고 사용·잔여에도 아직 세지 않는다. 그 발생일이 지나면 새 lot 에서 정상 차감되고 0 이 된다.
   * 그래서 잔여는 '지금 더 써도 초과가 되지 않는 일수' 로 남는다 — 발생일을 지나도 승인된 휴가 때문에 출렁이지 않는다.
   * 화면이 따로 적지 않으면 승인된 휴가가 어디에도 안 보인다(`deferredUsed` 와 같은 사정).
   * 판정(`leavePoolFor`)은 '승인된 휴가를 모두 뺀 값' 에서 시작하므로 `remaining − awaitingUsed` 를 넘긴다.
   */
  awaitingUsed: number;
  /** 이번 연차기간 기준 현황 — 화면·슬랙은 이쪽을 우선 표시한다 */
  period: LeavePeriod;
  lots: Lot[];
  nextGrantDate: Date | null;
  nextGrantDays: number | null;
}

/** asOf 가 속한 연차기간 [시작, 끝(exclusive)) — 입사일 기준 */
export function currentLeavePeriod(
  hireDate: Date,
  asOf: Date
): { start: Date; endExclusive: Date; serviceYear: number } {
  const firstYearEnd = addYears(hireDate, 1);
  if (isBefore(asOf, firstYearEnd)) {
    return { start: hireDate, endExclusive: firstYearEnd, serviceYear: 1 };
  }
  const years = completedServiceYears(hireDate, asOf);
  return {
    start: addYears(hireDate, years),
    endExclusive: addYears(hireDate, years + 1),
    serviceYear: years + 1,
  };
}

/** 근속연수(>=1)에 대한 연차 발생일수 */
export function annualLeaveDays(serviceYears: number): number {
  if (serviceYears < 1) return 0;
  return Math.min(15 + Math.floor((serviceYears - 1) / 2), 25);
}

/** 완성 근속연수 (몇 번째 입사기념일을 지났는지) */
export function completedServiceYears(hireDate: Date, asOf: Date): number {
  let y = 0;
  while (!isBefore(asOf, addYears(hireDate, y + 1))) y++;
  return y;
}

function serviceLabel(hireDate: Date, asOf: Date): string {
  const total = differenceInCalendarDays(asOf, hireDate);
  if (total < 0) return "입사 전";
  const years = Math.floor(total / 365);
  const months = Math.floor((total % 365) / 30);
  if (years <= 0 && months <= 0) return "입사 " + total + "일";
  if (years <= 0) return `${months}개월`;
  return `${years}년 ${months}개월`;
}

/**
 * 연차·주휴 적용 최소 소정근로시간 (근로기준법 제18조 제3항).
 * 4주 평균 1주 소정근로시간이 15시간 미만인 초단시간근로자에게는
 * 제55조(주휴)와 제60조(연차)가 적용되지 않는다.
 */
export const MIN_WEEKLY_HOURS_FOR_LEAVE = 15;

/**
 * 이 직원에게 법정 연차가 발생하는가.
 * override 가 true/false 면 그대로 따르고(계약상 별도 정함), null/undefined 면
 * 주 소정근로시간으로 판단한다.
 */
export function isLeaveEligible(
  weeklyContractual: number,
  override?: boolean | null
): boolean {
  if (override === true || override === false) return override;
  return weeklyContractual >= MIN_WEEKLY_HOURS_FOR_LEAVE;
}

/**
 * 입사일과 기준일로부터 법정 연차 발생 lot 목록 생성.
 * (실제 출근율 80%/개근은 true 가정 — 미출근 반영은 별도 조정으로 처리)
 */
export function generateGrants(hireDate: Date, asOf: Date): Lot[] {
  const lots: Lot[] = [];
  if (isBefore(asOf, hireDate)) return lots;

  // 1) 입사 1년 미만: 매월 개근 1일 (최대 11일)
  const firstYearEnd = addYears(hireDate, 1);
  for (let m = 1; m <= 11; m++) {
    const g = addMonths(hireDate, m);
    if (isAfter(g, asOf)) break;
    if (!isBefore(g, firstYearEnd)) break; // 1년 시점부터는 연차로 전환
    lots.push({
      grantDate: g,
      expiryDate: firstYearEnd, // 입사일 기준 1년 내 사용
      days: 1,
      source: "MONTHLY",
      serviceYear: 0,
      remaining: 1,
      used: 0,
      advanceUsed: 0,
      expiredLost: 0,
      carriedOut: 0,
    });
  }

  // 2) 각 입사기념일마다 연차 발생 (1년차=15일, 이후 가산)
  const years = completedServiceYears(hireDate, asOf);
  for (let y = 1; y <= years; y++) {
    const g = addYears(hireDate, y);
    const days = annualLeaveDays(y);
    lots.push({
      grantDate: g,
      expiryDate: addYears(g, 1),
      days,
      source: "ANNUAL",
      serviceYear: y,
      remaining: days,
      used: 0,
      advanceUsed: 0,
      expiredLost: 0,
      carriedOut: 0,
    });
  }

  lots.sort((a, b) => a.grantDate.getTime() - b.grantDate.getTime());
  return lots;
}

/**
 * 수동 조정(ADJUST +)·이월(CARRYOVER) 을 lot 으로 추가.
 *
 * **발생일이 asOf 뒤인 것은 아직 생기지 않은 것**이라 넣지 않는다 — 대휴(`summarizeComp`)와 같은
 * 규칙이다. 이월은 다음 기간 첫날(기념일) 날짜로 적히므로, 지난 기간 마지막 날 기준으로 재는
 * 잔여(연차수당 상세)에 끼어들지 않고 그 날이 오면 새 기간의 몫으로 산다.
 */
function adjustLots(txns: LeaveTxn[], asOf: Date): Lot[] {
  return txns
    .filter((t) => (t.type === "ADJUST" || t.type === "CARRYOVER") && t.days > 0 && !isAfter(t.date, asOf))
    .map((t) => ({
      grantDate: t.date,
      expiryDate: addYears(t.date, 1),
      days: t.days,
      source: t.type === "CARRYOVER" ? ("CARRYOVER" as const) : ("ADJUST" as const),
      serviceYear: -1,
      remaining: t.days,
      used: 0,
      advanceUsed: 0,
      expiredLost: 0,
      carriedOut: 0,
    }));
}

/**
 * FIFO 로 사용/소멸 반영하여 연차 현황 요약.
 * txns: 사용(USE, days<0 또는 양수 일수) 및 조정(ADJUST).
 *       USE 의 days 는 '사용일수(양수)'로 입력받는다.
 */
export function summarizeLeave(
  hireDate: Date,
  asOf: Date,
  txns: LeaveTxn[],
  opts: {
    /**
     * 법정 연차 발생 대상 여부. false 면 자동 발생분을 만들지 않는다
     * (주 15시간 미만 초단시간근로자·계약상 연차 미적용).
     * 관리자가 수동으로 부여한 분(ADJUST +)은 그대로 살린다.
     */
    eligible?: boolean;
  } = {}
): LeaveSummary {
  const eligible = opts.eligible !== false;
  // 대휴(COMP)는 별도 풀(summarizeComp)로 집계 — 본래 연차 계산에서 제외
  const statTxns = txns.filter((t) => !isComp(t));
  const lots = [
    ...(eligible ? generateGrants(hireDate, asOf) : []),
    ...adjustLots(statTxns, asOf),
  ].sort((a, b) => a.grantDate.getTime() - b.grantDate.getTime());

  // 사용 이벤트(날짜순)
  const uses = statTxns
    .filter((t) => t.type === "USE" || t.type === "PAYOUT")
    .map((t) => ({ date: t.date, days: Math.abs(t.days) }))
    .sort((a, b) => a.date.getTime() - b.date.getTime());

  // 이번 연차기간 — lot/사용을 기간별로 나눠 집계하기 위해 먼저 구한다
  const period = currentLeavePeriod(hireDate, asOf);
  const inPeriod = (d: Date) =>
    !isBefore(d, period.start) && isBefore(d, period.endExclusive);
  const usedInThisPeriod: number[] = lots.map(() => 0); // lots 와 같은 인덱스

  // 발생분으로 아직 갚지 못한 초과사용 — lot 에 얹지 않고 따로 센다
  let overdraft = 0;
  let overdraftInPeriod = 0;
  // 지난 기간의 초과사용이 이번 기간 몫을 깎은 일수 (이번 기간 발생분이 갚은 몫 + 아직 못 갚은 몫)
  let priorOverdraft = 0;
  // 이번 기간 뒤 날짜의 사용 — 지금은 세지 않고 일수만 모아 둔다
  let deferredUsed = 0;
  // **앞으로 발생할 월 개근분**(1년 미만) — 아직 오지 않은 휴가는 그 휴가일까지 발생할 몫을 쓸 수 있다.
  // 그날에는 그 연차가 이미 생겨 있으므로 미리 당겨 쓰는 것(초과사용)이 아니다. 다만 먼저 생기는 발생분은
  // 그 전에 진 빚(이미 초과사용인 몫)부터 갚으므로, 빚이 생길 때마다 앞쪽 용량을 그만큼 깎아 둔다.
  const upcoming =
    eligible && period.serviceYear === 1
      ? generateGrants(hireDate, addDays(period.endExclusive, -1))
          .filter((l) => l.source === "MONTHLY" && isAfter(l.grantDate, asOf))
          .map((l) => ({ date: l.grantDate, left: l.days }))
      : [];
  let awaitingUsed = 0;

  for (const use of uses) {
    // **asOf 가 속한 기간 뒤의 사용은 아직 생기지 않은 발생분의 몫이다.** 다음 기간 날짜로 미리
    // 승인해 둔 휴가(10월에 승인한 11/5 연차)를 지금 세면 이번 기간 발생분이 그것을 떠안아
    // 이번 기간 잔여가 그만큼 줄어 보이고, 기간 만료 정산(연차수당 상세)이 그 잔여를 읽으므로
    // 미사용 일수가 조용히 사라졌다. 그 기간이 시작되면(asOf 가 넘어가면) 새 lot 에서 정상 차감된다.
    // 지난 기간 날짜의 사용이 지난 lot 에서 빠지는 것(lib/leave.test.ts)과 대칭이다.
    if (!isBefore(use.date, period.endExclusive)) {
      deferredUsed += use.days;
      continue;
    }
    const inP = inPeriod(use.date);
    let need = use.days;

    // ⓪ **아직 오지 않은 휴가** — 그 휴가일까지 발생할 월 개근분이 **먼저** 덮는다(초과사용이 아니다).
    //    지금은 사용·잔여에 세지 않고 일수만 모아 둔다. 그 발생일이 지나면 ① 이 lot 에서 뺀다.
    //    지금 가진 연차보다 먼저 쓰는 이유: 그래야 잔여가 '지금 더 써도 초과가 되지 않는 일수' 로 남는다
    //    (12/23 발생 · 12/24 휴가면 지금의 0.5일은 그 전에 써도 된다 — 판정 `leavePoolFor` 와 같은 답).
    //    지금 것부터 빼면 승인 순간 잔여가 0 이 됐다가 발생일에 0.5 로 돌아온다(총합은 같고 표시만 출렁인다).
    if (isAfter(use.date, asOf)) {
      for (const u of upcoming) {
        if (need <= 0) break;
        if (u.left <= 0 || isAfter(u.date, use.date)) continue;
        const take = Math.min(u.left, need);
        u.left -= take;
        awaitingUsed += take;
        need -= take;
      }
    }

    // ① 쓴 날 유효한 lot 에서 — 오래된 것부터(FIFO)
    for (let i = 0; i < lots.length && need > 0; i++) {
      const lot = lots[i];
      if (lot.remaining <= 0) continue;
      if (isAfter(lot.grantDate, use.date)) continue; // 아직 발생 전
      if (!isAfter(lot.expiryDate, use.date)) continue; // 이미 소멸
      const take = Math.min(lot.remaining, need);
      lot.remaining -= take;
      lot.used += take;
      if (inP) usedInThisPeriod[i] += take;
      need -= take;
    }

    // ② 모자란 만큼은 **미리 쓴 것(초과사용)** — 그 뒤에 발생하는 lot 이 발생 순서대로 갚는다.
    //    ⚠ '마지막 lot' 에 얹지 않는다. 마지막 lot 은 계산 시점마다 달라져서, 기념일에 새 발생분이
    //    생기면 초과분이 통째로 그쪽으로 옮겨 붙고(해마다 다시 깎인다) 그동안 그것을 메우던 지난
    //    발생분은 '미사용 → 소멸' 로 뒤집혔다. 발생 순서대로 갚으면 한 번 정해진 배분이 시간이 흘러도
    //    그대로다(테스트로 못박음) — 기념일 전날 잔여 −0.5 가 새 15일을 14.5 로 만들 뿐이다.
    for (let i = 0; i < lots.length && need > 0; i++) {
      const lot = lots[i];
      if (lot.remaining <= 0) continue;
      if (!isAfter(lot.grantDate, use.date)) continue; // 쓴 날 뒤에 발생한 것만
      const take = Math.min(lot.remaining, need);
      lot.remaining -= take;
      lot.used += take;
      lot.advanceUsed += take;
      if (inP) usedInThisPeriod[i] += take;
      else if (inPeriod(lot.grantDate)) priorOverdraft += take; // 지난 기간의 초과분을 이번 기간 발생분이 갚았다
      need -= take;
    }

    // ③ 갚을 발생분이 아직 없다 — 마이너스 잔여로 남기고, 다음 발생분이 생기면 ② 가 거기서 먼저 뺀다.
    //    (입사 직후 선사용·미적용 직원의 사용 등. 여기서 버리면 사용 내역이 통째로 사라진다)
    if (need > 0) {
      overdraft += need;
      if (inP) overdraftInPeriod += need;
      else priorOverdraft += need;
      // 이 빚은 앞으로 생기는 발생분이 먼저 갚는다 — 그만큼은 뒤의 휴가가 쓸 수 없다.
      // (미래 휴가의 빚끼리는 합친다 — 사이에 낀 발생분이 앞의 빚을 갚는 것까지 상계하지는 않는다.
      //  그 발생일이 지나면 ② 가 실제로 갚아 수치가 내려간다. 보수적인 쪽이다.)
      let owe = need;
      for (const u of upcoming) {
        if (owe <= 0) break;
        const pay = Math.min(u.left, owe);
        u.left -= pay;
        owe -= pay;
      }
    }
  }

  // 소멸 처리 (asOf 기준 만료된 lot 의 잔여)
  for (const lot of lots) {
    if (!isAfter(lot.expiryDate, asOf) && lot.remaining > 0) {
      lot.expiredLost = lot.remaining;
      lot.remaining = 0;
    }
  }
  // 이월 lot 이 있으면 **같은 날 만료된 lot 의 '소멸' 을 그만큼 '이월' 로 옮긴다** — 없어진 일수가
  // 아니라 다음 기간으로 넘어간 일수다. 화면이 '소멸 5' 로 적으면 이월해 준 사람이 놀란다.
  for (const c of lots) {
    if (c.source !== "CARRYOVER") continue;
    let left = c.days;
    for (const lot of lots) {
      if (left <= 0) break;
      if (lot.source === "CARRYOVER" || lot.expiredLost <= 0) continue;
      if (lot.expiryDate.getTime() !== c.grantDate.getTime()) continue;
      const move = Math.min(lot.expiredLost, left);
      lot.expiredLost -= move;
      lot.carriedOut += move;
      left -= move;
    }
  }

  // 이월분은 새로 발생한 것이 아니라 지난 lot 에서 넘어온 것이라 발생 누계에 넣지 않는다
  const granted = lots.filter((l) => l.source !== "CARRYOVER").reduce((s, l) => s + l.days, 0);
  const used = lots.reduce((s, l) => s + l.used, 0) + overdraft;
  const expired = lots.reduce((s, l) => s + l.expiredLost, 0);
  const remaining =
    lots
      .filter((l) => isAfter(l.expiryDate, asOf))
      .reduce((s, l) => s + l.remaining, 0) - overdraft;

  // 이번 연차기간 집계
  let periodGranted = 0;
  let periodCarried = 0;
  let periodUsed = overdraftInPeriod;
  lots.forEach((l, i) => {
    periodUsed += usedInThisPeriod[i];
    if (l.source === "CARRYOVER" && inPeriod(l.grantDate)) {
      // 관리자가 이월한 지난 기간 미사용분 — 이 기간 첫날에 적히지만 발생이 아니라 이월이다
      periodCarried += l.days;
    } else if (inPeriod(l.grantDate)) periodGranted += l.days;
    else if (isAfter(l.expiryDate, period.start)) {
      // 이전 기간 발생분이 아직 살아서 넘어온 경우 (기간 시작 시점의 잔여)
      periodCarried += l.remaining + usedInThisPeriod[i] + l.expiredLost + l.carriedOut;
    }
  });
  // 1년 미만은 매월 개근분이 앞으로 더 발생한다 (최대 11일)
  const monthlyGranted = lots
    .filter((l) => l.source === "MONTHLY")
    .reduce((s, l) => s + l.days, 0);
  const scheduled =
    eligible && period.serviceYear === 1 ? Math.max(0, 11 - monthlyGranted) : 0;

  // 다음 발생 예정
  const years = completedServiceYears(hireDate, asOf);
  let nextGrantDate: Date | null = null;
  let nextGrantDays: number | null = null;
  const firstYearEnd = addYears(hireDate, 1);
  if (!eligible) {
    // 발생 대상이 아니면 예정도 없다
  } else if (isBefore(asOf, firstYearEnd)) {
    // 1년 미만: 다음 달 개근 1일
    for (let m = 1; m <= 11; m++) {
      const g = addMonths(hireDate, m);
      if (isAfter(g, asOf) && isBefore(g, firstYearEnd)) {
        nextGrantDate = g;
        nextGrantDays = 1;
        break;
      }
    }
    if (!nextGrantDate) {
      nextGrantDate = firstYearEnd;
      nextGrantDays = annualLeaveDays(1);
    }
  } else {
    nextGrantDate = addYears(hireDate, years + 1);
    nextGrantDays = annualLeaveDays(years + 1);
  }

  return {
    asOf,
    hireDate,
    eligible,
    serviceYears: years,
    serviceLabel: serviceLabel(hireDate, asOf),
    granted,
    used,
    expired,
    remaining,
    overdrawn: overdraft,
    deferredUsed,
    awaitingUsed,
    period: {
      start: period.start,
      end: addDays(period.endExclusive, -1),
      serviceYear: period.serviceYear,
      label: `${period.serviceYear}년차`,
      granted: periodGranted,
      carriedOver: periodCarried,
      priorOverdraft,
      used: periodUsed,
      remaining,
      scheduled,
    },
    lots,
    nextGrantDate,
    nextGrantDays,
  };
}

/**
 * 「 · 지난 기간 초과사용 −0.5」 — 발생과 사용 사이에 끼워 넣는 조각(없으면 빈 문자열).
 *
 * 지난 기간에 발생분보다 더 쓴 만큼은 이번 기간 발생분에서 먼저 빠지므로, 발생·사용만 적으면
 * **잔여와 셈이 안 맞아 보인다**(발생 15 · 사용 0 인데 잔여 14.5). 화면·슬랙·신청서가 같은 말을 쓰도록
 * 한곳에서 만든다. 없을 때는 아무것도 붙지 않아 예전 문구와 한 글자도 다르지 않다.
 */
export function priorOverdraftPart(p: { priorOverdraft?: number | null }): string {
  const n = p.priorOverdraft ?? 0;
  return n > 0 ? ` · 지난 기간 초과사용 −${n}` : "";
}

/**
 * 「승인된 휴가 1일은 휴가일 전에 발생하는 연차에서 차감 예정」 — 승인됐지만 아직 사용·잔여에 세지 않은 일수
 * (`awaitingUsed`). **승인하고도 잔여가 그대로인 까닭**이라, 승인 뒤 잔여를 적는 자리마다 함께 적는다
 * (문구가 자리마다 갈리지 않게 한곳에서 만든다). 없으면 빈 문자열 — 예전 문구 그대로다.
 */
export function awaitingNote(s: { awaitingUsed?: number | null }): string {
  const n = s.awaitingUsed ?? 0;
  return n > 0 ? `승인된 휴가 ${n}일은 휴가일 전에 발생하는 연차에서 차감 예정` : "";
}

/** 대체휴일 보상연차(대휴) 요약 — 운영자 수동 부여(GRANT/ADJUST±), 사용(USE) */
export interface CompSummary {
  granted: number;
  used: number;
  remaining: number;
}

export function summarizeComp(txns: LeaveTxn[], asOf?: Date): CompSummary {
  let granted = 0;
  let used = 0;
  for (const t of txns) {
    if (!isComp(t)) continue;
    if (asOf && isAfter(t.date, asOf)) continue;
    if (t.type === "USE" || t.type === "PAYOUT") used += Math.abs(t.days);
    else granted += t.days; // GRANT/ADJUST — 음수 조정 허용
  }
  return { granted, used, remaining: granted - used };
}

/** 기간 내 사용일수 (본래 연차 / 대휴 구분) */
export function usedInPeriod(
  txns: LeaveTxn[],
  from: Date,
  to: Date
): { statutory: number; comp: number } {
  let statutory = 0;
  let comp = 0;
  for (const t of txns) {
    if (t.type !== "USE" && t.type !== "PAYOUT") continue;
    if (isBefore(t.date, from) || isAfter(t.date, to)) continue;
    if (isComp(t)) comp += Math.abs(t.days);
    else statutory += Math.abs(t.days);
  }
  return { statutory, comp };
}

/** 두 날짜 사이 연차 사용일수 계산 (주말/공휴일 제외, 반차 0.5 지원) */
/**
 * 시작일부터 N 업무일(주말·공휴일 제외)을 늘어놓는다.
 * 방학처럼 여러 날을 한 번에 반영할 때, 하루씩 따로 기록하려고 쓴다.
 * 시작일이 주말·공휴일이면 그날은 빼고 다음 근무일부터 채운다.
 */
export function businessDaysFrom(
  start: Date,
  count: number,
  opts: { holidays?: Date[] } = {}
): Date[] {
  const key = (d: Date) => d.toISOString().slice(0, 10);
  const holidaySet = new Set((opts.holidays ?? []).map(key));
  const out: Date[] = [];
  if (count <= 0) return out;
  const cur = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate())
  );
  // 연휴가 길어도 멈추도록 넉넉한 상한을 둔다 (1년치를 넘겨 찾지 않는다)
  for (let scanned = 0; out.length < count && scanned < 400; scanned++) {
    const dow = cur.getUTCDay();
    if (dow !== 0 && dow !== 6 && !holidaySet.has(key(cur))) out.push(new Date(cur));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

export function countLeaveDays(
  start: Date,
  end: Date,
  opts: { half?: boolean; holidays?: Date[] } = {}
): number {
  if (opts.half) return 0.5;
  const holidaySet = new Set(
    (opts.holidays ?? []).map((d) => d.toISOString().slice(0, 10))
  );
  let days = 0;
  let cur = new Date(start);
  while (!isAfter(cur, end)) {
    const dow = cur.getDay();
    const key = cur.toISOString().slice(0, 10);
    if (dow !== 0 && dow !== 6 && !holidaySet.has(key)) days++;
    cur.setDate(cur.getDate() + 1);
  }
  return days;
}

export { isEqual };
