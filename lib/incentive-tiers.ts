/**
 * 구간별 인센티브(구간표) — 순수 함수. DB·화면과 무관하다.
 *
 * 인원 기준 인센티브는 갈래가 둘이다.
 *   · 초과 인원 × 기준금액 — `(학생수 − 기준 인원) × 기준금액` (예전부터 있던 방식. lib/payroll.ts)
 *   · **구간표** — 학생 수가 드는 구간의 금액을 그대로 지급한다 (이 파일).
 *       40명 이상 45명 미만 → 300,000원 / 45명 이상 → 500,000원
 *
 * 구간표가 있는 계약은 구간표로만 산정한다(기준 인원·기준금액은 쓰지 않는다 — 둘을 함께 두면
 * 어느 쪽으로 계산했는지 계약서만 보고 알 수 없다. 저장할 때 서버가 정리한다).
 *
 * **구간은 '이상 ~ 다음 구간 미만'** 이다. 줄마다 「몇 명 이상이면 얼마」를 적고, 다음 줄의
 * 인원이 곧 이 구간의 끝이다. 첫 구간에 못 미치면 인센티브가 없다(0원). 마지막 구간은 끝이 없다.
 * '초과' 로 정한 계약(40명 초과)은 그다음 인원(41명 이상)으로 적는다.
 *
 * 금액은 **그 구간의 월 인센티브 총액**이다(1명당 금액이 아니다). 퇴직유보금(1/12)은 다른
 * 인센티브와 똑같이 이 금액에서 떼어 별도 통장으로 간다(lib/payroll.ts 의 retentionD).
 */

export interface IncentiveTier {
  /** 이 인원 **이상**이면 이 구간 (환산 인원이면 0.5 같은 소수도 된다) */
  from: number;
  /** 그 구간의 월 인센티브액(원) */
  amount: number;
}

/**
 * 구간표에 둘 수 있는 줄 수. 별지 「인센티브 산정 계약서」는 한 장짜리 서식이라 표가 길면 서명란이 다음 장으로 밀린다 —
 * 구간표를 1~3단으로 싣는 조판(lib/documents.ts)으로 **15구간까지 한 장**에 든다(실측). 예외는 교수부장(학원 전체)
 * 계약에 매출 배분 조항까지 있는 경우 하나로, 그때는 9구간까지 한 장이다(10구간부터 두 장).
 */
export const MAX_INCENTIVE_TIERS = 15;

/** 인원 비교의 허용 오차 — 0.125 단위 환산 인원을 더한 값이 39.999999 로 남는 일을 막는다 */
const EPS = 1e-9;

const isBlank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";

function toNumber(v: unknown): number {
  if (typeof v === "number") return v;
  const s = String(v ?? "").replace(/[,\s원명]/g, "");
  return s === "" ? NaN : Number(s);
}

/** 저장값(JSON 문자열·배열)이나 폼의 줄 목록 → 줄 배열. 모양이 다르면 빈 배열 */
function rowsOf(raw: unknown): Array<{ from: unknown; amount: unknown }> {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(v)) return [];
  return v
    .filter((r) => r && typeof r === "object")
    .map((r: any) => ({ from: r.from, amount: r.amount }));
}

/**
 * 입력 검사 — **화면과 서버가 같은 함수를 쓴다**. 문제가 없으면 null.
 * 두 칸이 모두 빈 줄은 없는 줄로 본다(폼의 빈 마지막 줄). 한 칸만 빈 줄은 막는다 —
 * 금액 없는 구간을 0원으로 넘겨짚으면 인센티브가 조용히 빠진다.
 */
export function tiersError(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "string") {
    try {
      JSON.parse(raw);
    } catch {
      return "구간표를 읽을 수 없습니다.";
    }
  }
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!Array.isArray(parsed)) return "구간표를 읽을 수 없습니다.";
  const rows = rowsOf(parsed).filter((r) => !(isBlank(r.from) && isBlank(r.amount)));
  if (rows.length > MAX_INCENTIVE_TIERS) return `구간은 ${MAX_INCENTIVE_TIERS}줄까지 넣을 수 있습니다.`;
  const seen = new Set<number>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const n = i + 1;
    if (isBlank(r.from)) return `구간표 ${n}번째 줄의 인원(이상)을 입력해 주세요.`;
    if (isBlank(r.amount)) return `구간표 ${n}번째 줄의 금액을 입력해 주세요.`;
    const from = toNumber(r.from);
    const amount = toNumber(r.amount);
    if (!Number.isFinite(from) || from < 0) return `구간표 ${n}번째 줄의 인원은 0 이상의 숫자로 입력해 주세요.`;
    if (Math.abs(from * 1000 - Math.round(from * 1000)) > 1e-6)
      return `구간표 ${n}번째 줄의 인원은 소수 셋째 자리까지만 입력해 주세요.`;
    if (from > 100000) return `구간표 ${n}번째 줄의 인원이 너무 큽니다.`;
    if (!Number.isFinite(amount) || amount < 0 || !Number.isInteger(amount))
      return `구간표 ${n}번째 줄의 금액은 0원 이상의 정수(원)로 입력해 주세요.`;
    if (amount > 1_000_000_000) return `구간표 ${n}번째 줄의 금액이 너무 큽니다.`;
    if (seen.has(from)) return `구간표에 같은 인원(${from}명 이상)이 두 번 있습니다.`;
    seen.add(from);
  }
  return null;
}

/**
 * 저장·계산에 쓰는 모양으로 정리한다 — 빈 줄을 버리고 인원 오름차순으로 세운다.
 * 줄이 없거나 **검사에 걸리면 null**(구간표 없음)이다. 반쯤 읽힌 표로 계산하지 않는다 —
 * 일부 구간만 살아남은 표는 틀린 금액을 낸다.
 */
export function normalizeTiers(raw: unknown): IncentiveTier[] | null {
  if (tiersError(raw)) return null;
  const rows = rowsOf(raw)
    .filter((r) => !(isBlank(r.from) && isBlank(r.amount)))
    .map((r) => ({ from: toNumber(r.from), amount: toNumber(r.amount) }))
    .sort((a, b) => a.from - b.from);
  return rows.length ? rows : null;
}

/** 구간표가 있는 계약인가 */
export const hasTiers = (raw: unknown): boolean => normalizeTiers(raw) !== null;

/** 그 인원이 드는 구간의 순번(0부터). 첫 구간에 못 미치면 -1 */
export function tierIndexFor(tiers: IncentiveTier[], count: number): number {
  if (!Number.isFinite(count)) return -1;
  let idx = -1;
  for (let i = 0; i < tiers.length; i++) {
    if (count + EPS >= tiers[i].from) idx = i;
    else break;
  }
  return idx;
}

/** 구간표로 낸 인센티브(원). 첫 구간에 못 미치면 0 */
export function tieredIncentive(tiers: IncentiveTier[], count: number): number {
  const i = tierIndexFor(tiers, count);
  return i < 0 ? 0 : tiers[i].amount;
}

/** 인원 표기 — 정수는 그대로, 환산 인원은 소수를 있는 만큼만(40.5 · 38.125) */
export function countLabel(n: number): string {
  if (!Number.isFinite(n)) return "0";
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000);
}

/** 구간의 이름 — 「40명 이상 45명 미만」, 마지막 구간은 「45명 이상」 */
export function tierRangeLabel(tiers: IncentiveTier[], i: number): string {
  const t = tiers[i];
  if (!t) return "";
  const next = tiers[i + 1];
  return next
    ? `${countLabel(t.from)}명 이상 ${countLabel(next.from)}명 미만`
    : `${countLabel(t.from)}명 이상`;
}

/** 첫 구간에 못 미칠 때의 이름 — 「40명 미만」 */
export function belowFirstLabel(tiers: IncentiveTier[]): string {
  return tiers.length ? `${countLabel(tiers[0].from)}명 미만` : "";
}

/**
 * 산정 결과 — 급여 엔진·명세서·화면이 같은 값을 쓴다.
 * `label` 은 그 인원이 든 구간의 이름이고, 못 미치면 「40명 미만」이다.
 */
export function settleTier(tiers: IncentiveTier[], count: number): { index: number; label: string; amount: number } {
  const index = tierIndexFor(tiers, count);
  return index < 0
    ? { index, label: belowFirstLabel(tiers), amount: 0 }
    : { index, label: tierRangeLabel(tiers, index), amount: tiers[index].amount };
}

/** 한 줄 요약 — 계약 카드·목록에 적는다 (「40명 이상 300,000원 · 45명 이상 500,000원」) */
export function tiersSummaryText(tiers: IncentiveTier[]): string {
  return tiers.map((t) => `${countLabel(t.from)}명 이상 ${t.amount.toLocaleString("ko-KR")}원`).join(" · ");
}
