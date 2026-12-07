// 은행 대량이체 파일 (엑셀 다운로드)
//
// 세후 금액이 확정된 뒤 그 달 실지급액을 은행 '파일이체' 로 한 번에 올리기 위한 파일.
// 양식과 열 구성은 lib/bank-transfer.ts 참고 (은행이 그대로 읽으므로 구조를 바꾸지 않는다).

import { NextResponse } from "next/server";
import { isAuthed } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getCompany } from "@/lib/repo";
import { buildBankTransferWorkbook } from "@/lib/bank-transfer";
import { logActivity } from "@/lib/activity";
import { resignedSummary } from "@/lib/payroll-roster";
import { kstTodayYmd } from "@/lib/format";
import { bizPayerMissingMessage } from "@/lib/ratio-employee";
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
  // payer=biz — **별도 사업장(2관)이 보내는 돈**만 담은 파일: 사업소득(비율제 근로자의 근로소득 상한 초과분)과
  // 경업금지 보상금(v1.79.0 — 보상금의 지급처가 그 사업장이다). 출금 계좌가 다른 사업자라 이 회사 파일과 섞지 않는다
  // (lib/bank-transfer.ts · lib/ratio-employee.ts).
  const biz = searchParams.get("payer") === "biz";
  if (biz && !company.bizPayer)
    return NextResponse.json(
      {
        error:
          // 보상금만 있는 달에 '근로소득 상한을 넘은 비율급은…' 으로만 답하면 무엇 때문에 막혔는지 알 수 없다
          (records.some((r) => (r.nonCompeteP ?? 0) > 0)
            ? "경업금지 보상금은 별도 사업장(2관)이 지급합니다 — 그 사업장 정보가 있어야 이체 파일을 만들 수 있습니다. "
            : "") + bizPayerMissingMessage(company.bizPayerMissing),
      },
      { status: 400 }
    );
  const {
    buffer,
    rows,
    missingAccount,
    zeroAmount,
    bizExcluded,
    bizToSalaryAccount,
    nonCompeteSplit,
    nonCompeteExcluded,
    nonCompeteShort,
    total,
  } = buildBankTransferWorkbook({
    year,
    month,
    alias: biz ? company.bizPayer!.alias : company.transferAlias,
    // 보상금 줄은 별도 사업장 파일에 실리지만 받는 사람 통장에는 예전 그대로 이 회사 약칭(「유쌤_보상금」)으로 찍힌다
    nonCompeteAlias: company.transferAlias,
    records: records as any,
    payer: biz ? "BIZ" : "COMPANY",
  });
  if (rows.length === 0)
    return NextResponse.json(
      {
        error: biz
          ? missingAccount.length
            ? // 줄 돈은 있는데 받을 계좌가 없다 — '지급할 돈이 없다' 고 답하면 그 달 지급분을 놓친다
              `별도 사업장이 지급할 금액은 있지만 받을 계좌가 없습니다: ${missingAccount.join(", ")}. 직원 정보의 급여 계좌(사업소득은 사업소득용 계좌)를 확인하세요.`
            : `${year}년 ${month}월에는 별도 사업장이 지급할 금액(경업금지 보상금 · 근로소득 상한 초과분 사업소득)이 없습니다.`
          : nonCompeteExcluded.length || bizExcluded.length
            ? // 이 회사가 보낼 줄은 없지만 별도 사업장이 보낼 돈이 있다 — '줄이 없다' 로만 답하면 그 돈을 놓친다
              "이 회사 계좌에서 보낼 줄이 없습니다 — 이 달 지급분은 별도 사업장(경업금지 보상금·사업소득) 몫뿐입니다. '🏦 별도 사업장 이체 파일' 을 받으세요."
            : "이체할 줄이 없습니다. 직원 정보에 은행·계좌번호가 입력돼 있는지 확인하세요.",
      },
      { status: 400 }
    );

  // 산정한 뒤에 무급휴직 등록이 바뀐 사람 — 쉬는 동안의 급여가 그대로 실려 있을 수 있다(막지는 않고 알린다)
  const unpaidStale = await unpaidStaleNames(year, month, records);

  // 실제로 돈이 나가는 파일이라 언제 누구 앞으로 얼마를 뽑았는지는 남겨 둔다
  await logActivity({
    action: "PAYROLL_EXPORT",
    summary:
      `${year}.${month} ${biz ? `별도 사업장(${company.bizPayer!.name}) ` : ""}은행 이체 파일 내려받기 — ${rows.length}건 / ${total.toLocaleString()}원` +
      (missingAccount.length ? ` (계좌 없음 ${missingAccount.length}명 제외)` : "") +
      (bizToSalaryAccount.length ? ` (사업소득용 계좌가 없어 급여 계좌로 ${bizToSalaryAccount.length}명)` : "") +
      // 경업금지 보상금 — 별도 사업장 파일에는 그 줄(「약칭_보상금」)이 건수에 들어 있고, 이 회사 파일에서는 빠져 있다
      (nonCompeteSplit.length ? ` (경업금지 보상금 ${nonCompeteSplit.length}명 줄 포함)` : "") +
      (nonCompeteExcluded.length ? ` (경업금지 보상금 ${nonCompeteExcluded.length}명은 별도 사업장 파일)` : ""),
    meta:
      missingAccount.length || bizToSalaryAccount.length || nonCompeteShort.length
        ? {
            ...(missingAccount.length ? { missingAccount } : {}),
            // 근로소득과 사업소득을 다른 통장으로 가르려던 달에 어느 계좌로 나갔는지 되짚을 수 있게 남긴다
            ...(bizToSalaryAccount.length ? { bizToSalaryAccount } : {}),
            // 실지급액이 보상금보다 적어 보상금 줄이 줄어든 사람 — 통장에 찍힌 보상금이 명세서와 다른 까닭
            ...(nonCompeteShort.length ? { nonCompeteShort } : {}),
          }
        : undefined,
  }).catch(() => {});

  const filename = `${biz ? "이체_별도사업장" : "이체"}_${year}-${String(month).padStart(2, "0")}.xls`;
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.ms-excel",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
      // 화면이 경고를 띄울 수 있게 (헤더는 ASCII 만 가능해 base64 로 싣는다)
      "X-Export-Warnings": Buffer.from(
        JSON.stringify({
          missingAccount,
          zeroAmount,
          // 이 회사 파일에서 빠진 별도 사업장 몫 — 화면이 '별도 사업장 이체 파일' 을 따로 받으라고 알린다
          bizExcluded,
          // 이 회사 파일에서 빠진 경업금지 보상금 — 별도 사업장(2관)이 지급한다. 같은 파일을 따로 받아야 나간다
          nonCompeteExcluded,
          // 별도 사업장 파일에서 사업소득용 계좌가 없어 급여 계좌로 보내는 사람 — 통장을 가르려면 직원 정보에 넣어야 한다
          bizToSalaryAccount,
          // 실지급액이 경업금지 보상금보다 적어 보상금 줄이 그 금액에 못 미친 사람(「이름(보상금 X원 중 Y원)」)
          nonCompeteShort,
          // 무급휴직 등록이 급여에 반영되지 않은 사람 — 다시 산정하지 않으면 쉰 날의 급여까지 이체된다
          unpaidStale,
          count: rows.length,
          total,
          // 여기가 돈이 실제로 나가는 자리다 — 오늘 기준 이미 퇴직한 사람이 파일에
          // 들어 있으면 마지막으로 한 번 더 걸리게 한다(막지는 않는다. 마지막 급여와
          // 퇴직 정산은 정상적으로 이 파일에 실려야 한다).
          resigned: resignedSummary(
            records.map((r) => ({
              name: r.employee.name,
              resignDate: r.employee.resignDate?.toISOString() ?? null,
              gross: r.net,
            })),
            kstTodayYmd()
          ),
        }),
        "utf8"
      ).toString("base64"),
    },
  });
}
