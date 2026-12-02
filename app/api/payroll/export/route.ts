// 세무사무소 제출용 급여자료 (엑셀 다운로드)
//
// 급여 일괄 산정·수동 조정이 끝난 뒤 그 달 기록을 그대로 시트로 내린다.
// 표 구성과 열 관계는 lib/payroll-export.ts 참고 (세무사가 이 표로 원천세를 신고한다).

import { NextResponse } from "next/server";
import { isAuthed } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getCompany } from "@/lib/repo";
import { buildPayrollExportWorkbook } from "@/lib/payroll-export";
import { logActivity } from "@/lib/activity";
import { unpaidStaleNames } from "@/lib/unpaid-leave-service";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!(await isAuthed())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { searchParams } = new URL(req.url);
  const year = Number(searchParams.get("year"));
  const month = Number(searchParams.get("month"));
  if (!year || !month)
    return NextResponse.json({ error: "year/month 가 필요합니다" }, { status: 400 });

  const records = await prisma.payrollRecord.findMany({
    where: { year, month },
    include: { employee: true },
    orderBy: { employee: { empNo: "asc" } },
  });
  if (records.length === 0)
    return NextResponse.json(
      { error: `${year}년 ${month}월 급여 기록이 없습니다. 급여 일괄 산정을 먼저 실행하세요.` },
      { status: 400 }
    );

  const company = await getCompany();
  const { buffer, rows, bizRows, nonCompeteRows, mismatches, missingId, nonCompeteTaxed } = buildPayrollExportWorkbook({
    year,
    month,
    payday: company.payday ?? 7,
    companyName: company.name,
    records: records as any,
    bizPayerName: company.bizPayer?.name ?? null,
  });
  // 비율제 근로자의 상한 초과분이 있는데 별도 사업장 정보가 비어 있으면 화면이 알린다
  // (시트는 내준다 — 세무사가 먼저 숫자를 봐야 하는 경우가 있다. 다만 지급처 이름이 비어 있다고 적힌다)
  const bizPayerMissing = (bizRows.length || nonCompeteRows.length) && !company.bizPayer ? company.bizPayerMissing : [];
  // 산정한 뒤에 무급휴직 등록이 바뀐 사람 — 시트의 금액이 지금 등록과 다르다(다시 산정해야 맞는다)
  const unpaidStale = await unpaidStaleNames(year, month, records);

  // 되돌리기 어려운 작업은 아니지만, 세무사에게 무엇을 언제 넘겼는지는 남겨 둔다
  await logActivity({
    action: "PAYROLL_EXPORT",
    summary:
      `${year}.${month} 세무사무소 제출자료 내려받기 — ${rows.length}명` +
      (bizRows.length ? ` (별도 사업장 사업소득 ${bizRows.length}명 별도 시트)` : "") +
      // 경업금지 보상금을 급여 열에서 빼 따로 적은 달 — 세무사무소에 어떤 모양으로 넘겼는지 남긴다
      (nonCompeteRows.length ? ` (경업금지보상금 ${nonCompeteRows.length}명 2관 별도 시트)` : "") +
      (nonCompeteTaxed.length ? ` (보상금 과세 산정 ${nonCompeteTaxed.length}명 세무 처리 확인)` : ""),
    meta:
      mismatches.length || nonCompeteTaxed.length
        ? { ...(mismatches.length ? { mismatches } : {}), ...(nonCompeteTaxed.length ? { nonCompeteTaxed } : {}) }
        : undefined,
  }).catch(() => {});

  const filename = `급여자료_${company.name}_${year}-${String(month).padStart(2, "0")}.xlsx`;
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
      // 화면이 경고를 띄울 수 있게 (헤더는 ASCII 만 가능해 base64 로 싣는다)
      "X-Export-Warnings": Buffer.from(
        JSON.stringify({
          mismatches,
          missingId,
          bizPayerMissing,
          unpaidStale,
          // 4대보험 근로계약인데 보상금을 과세로 산정해 「복리후생비_비과세」 열로 가르지 못한 사람.
          // 지금 설정(켜짐/꺼짐)을 함께 보내 화면이 할 일을 갈라 적는다(켜고 다시 산정 / 다시 산정만)
          nonCompeteTaxed,
          nonCompeteNonTaxOn: company.nonCompeteNonTax,
        }),
        "utf8"
      ).toString("base64"),
    },
  });
}
