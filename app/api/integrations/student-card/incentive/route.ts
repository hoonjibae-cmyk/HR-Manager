import { NextResponse } from "next/server";
import { directoryRequestAuthorized } from "@/lib/directory-api-auth";
import { reportMonth, studentCardIncentivePayload } from "@/lib/student-card-incentive";
import { studentCardEligibility, importStudentCardIncentive } from "@/lib/student-card-incentive-service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const authorized = (req: Request) => directoryRequestAuthorized("student-card", req.headers.get("x-api-key") || "");
export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const p = new URL(req.url).searchParams;
  const month = reportMonth.safeParse(p.get("month"));
  const teachers = [...new Set(p.getAll("teacher").map(t => t.trim()).filter(Boolean))];
  if (!month.success || !teachers.length || teachers.length > 100 || teachers.some(t => t.length > 100))
    return NextResponse.json({ error: "조회월과 선생님을 확인해 주세요." }, { status: 400 });
  try { return NextResponse.json({ ok: true, teachers: await studentCardEligibility(month.data, teachers) }); }
  catch { return NextResponse.json({ error: "HR 계약을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요." }, { status: 503 }); }
}
export async function POST(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const raw = await req.text();
  if (Buffer.byteLength(raw) > 1_500_000) return NextResponse.json({ error: "명단이 너무 큽니다." }, { status: 413 });
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return NextResponse.json({ error: "JSON 자료가 필요합니다." }, { status: 400 }); }
  const parsed = studentCardIncentivePayload.safeParse(json);
  if (!parsed.success) return NextResponse.json({ error: "확인 자료의 형식·해시를 확인해 주세요." }, { status: 400 });
  try { return NextResponse.json(await importStudentCardIncentive(parsed.data)); }
  catch (err: any) {
    const status = typeof err.status === "number" ? err.status : 503;
    return NextResponse.json({ error: status < 500 ? err.message : "HR 자료 반영·산정 중 오류가 발생했습니다. 같은 확인 건으로 다시 전송해 주세요." }, { status });
  }
}
