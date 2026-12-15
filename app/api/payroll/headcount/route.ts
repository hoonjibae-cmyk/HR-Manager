import { NextResponse } from "next/server";
import { currentHrUser } from "@/lib/auth";
import {
  headcountStatus,
  recalcAfterHeadcount,
  syncStudentHeadcounts,
} from "@/lib/student-headcount-service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const period = (y: unknown, m: unknown) => {
  const year = Number(y);
  const month = Number(m);
  return Number.isInteger(year) && year >= 2000 && year <= 2100 && Number.isInteger(month) && month >= 1 && month <= 12
    ? { year, month }
    : null;
};

/** 그 달 15일자 인원의 대상과 받아 둔 값 — 급여 화면이 읽는다 */
export async function GET(req: Request) {
  if (!(await currentHrUser())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { searchParams } = new URL(req.url);
  const p = period(searchParams.get("year"), searchParams.get("month"));
  if (!p) return NextResponse.json({ error: "year/month 필요" }, { status: 400 });
  return NextResponse.json(await headcountStatus(p.year, p.month));
}

/**
 * 학생카드에서 15일자 인원을 **다시 받는다**(사람이 누른 때만 — 이미 받은 값도 새로 받는다).
 * 숫자가 새로 들어왔거나 바뀐 직원 가운데 이미 산정해 둔(발송 전) 급여가 있으면 그 사람만 다시 산정한다.
 */
export async function POST(req: Request) {
  const user = await currentHrUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const p = period(body?.year, body?.month);
  if (!p) return NextResponse.json({ error: "year/month 필요" }, { status: 400 });
  const result = await syncStudentHeadcounts(p.year, p.month, { force: true, actor: "ADMIN", actorName: user.name });
  if (result.status === "FAILED") return NextResponse.json({ error: result.message, status: result.status }, { status: 502 });
  if (result.status === "NOT_READY" || result.status === "NO_TARGETS")
    return NextResponse.json({ error: result.message, status: result.status }, { status: 409 });
  const recalculated = await recalcAfterHeadcount(p.year, p.month, result.changedEmployeeIds);
  return NextResponse.json({
    ok: true,
    status: result.status,
    message: result.message,
    saved: result.saved,
    recalculated,
  });
}
