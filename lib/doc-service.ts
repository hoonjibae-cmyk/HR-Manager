import { prisma } from "./db";
import { htmlToPdf, htmlPagesToPdf, docGroupsToPdf, type PdfOptions } from "./pdf";
import { newHirePackageGroups, contractGroups, confirmBusinessIncomeHtml } from "./documents";
import {
  payslipHtml,
  bizIncomeSlipHtml,
  rosterDetailHtml,
  overtimeDetailHtml,
  certEmploymentHtml,
  certCareerHtml,
  certReleaseHtml,
  wageCapOf,
  ratioNonTaxInsideOf,
  type DocPayroll,
} from "./documents-pay";
import { getCompany, empToDoc, contractToDoc } from "./repo";
import { docPolicyFor, documentBlockReason } from "./departments";
import { PROBATION_MONTHS } from "./probation";
import { bizPayerMissingMessage } from "./ratio-employee";
import { MAKEUP_CATEGORY_LABEL, isContractorContract } from "./constants";
import { incentiveRosterFor, rosterToStudents } from "./payroll-service";
import { employeesWithMonthTerms, displayContract, withContractTerms } from "./contracts";
import {
  BIZ_INCOME_CONFIRM_LABEL,
  BIZ_INCOME_CONFIRM_CONTRACTOR_MESSAGE,
  bizIncomeConfirmApplies,
  insuredWageApplies,
  type BizIncomeConfirmVariant,
} from "./insured-wage";
import { carryoverFor } from "./leave-payout-service";
import { writeFile, mkdir } from "fs/promises";
import { join } from "path";
import { existsSync } from "fs";

const STORAGE = join(process.cwd(), "storage");
const onServerless =
  !!process.env.VERCEL || !!process.env.AWS_LAMBDA_FUNCTION_NAME;

// PDF 디스크 저장 (best-effort). 서버리스(읽기전용 FS)에서는 생략 — PDF는
// 메모리 버퍼로 다운로드/이메일 첨부되므로 영구 저장이 필수는 아니다.
async function save(buf: Buffer, name: string): Promise<string | null> {
  if (onServerless) return null;
  try {
    if (!existsSync(STORAGE)) await mkdir(STORAGE, { recursive: true });
    const rel = `${Date.now()}_${name}`.replace(/[^\w.\-가-힣]/g, "_");
    await writeFile(join(STORAGE, rel), buf);
    return rel;
  } catch {
    return null;
  }
}

/**
 * 양자가 서명하는 서류(근로계약서·별지)의 조판.
 * 계약서 단독 발급과 신규입사 패키지가 **같은 모양**이어야 한다 — 어느 경로로 뽑았느냐에 따라
 * 간인이 있고 없고가 달라지면 같은 계약서로 안 보인다.
 */
function bilateralPdfOpts(company: { stampSeam?: boolean; stamp?: string | null; pageInitials?: boolean }): PdfOptions {
  return {
    seamStamp: company.stampSeam ? company.stamp ?? null : null,
    initials: company.pageInitials,
    paginate: true,
    // 근로계약서는 2장에 맞춰 놓은 서식이다. 조항이 하나 늘 때마다 서명란만 3장째로
    // 밀려 거의 빈 장이 붙으므로, 넘치면 글자·여백을 줄여 2장에 담는다(lib/pdf.ts).
    fitPages: 2,
  };
}

async function record(
  employeeId: number | null,
  type: string,
  title: string,
  filePath: string | null,
  meta: any = {}
) {
  await prisma.document.create({
    data: { employeeId, type, title, filePath, meta: JSON.stringify(meta) },
  });
}

/**
 * 신규입사 패키지 — 계약서 세트 + 서약서·동의서 일체.
 *
 * 어떤 서약서가 들어가는지는 **부서**가 정한다(복무서약서-II·프로필 홍보 동의서·건강서약서,
 * 보안서약서의 경업금지 조항). 그래서 부서가 비어 있거나 등록되지 않은 이름이면
 * **발급을 막는다** — 기본값을 지어내면 조교에게 강사용 서약서가 나가거나 그 반대가 된다.
 */
export async function genNewHirePackage(employeeId: number, contractId?: number) {
  const emp = await prisma.employee.findUnique({
    where: { id: employeeId },
    include: { contracts: { orderBy: { startDate: "desc" } } },
  });
  if (!emp) throw new Error("직원 없음");
  const blocked = await documentBlockReason(emp);
  if (blocked) throw new Error(blocked);
  const deptPolicy = await docPolicyFor(emp.department);
  const company = await getCompany();
  const ct = contractId
    ? emp.contracts.find((c) => c.id === contractId)
    : emp.contracts[0];
  const contract = ct
    ? contractToDoc(ct)
    : {
        stage: "SHORT_TERM_1",
        templateKey: emp.payScheme,
        startDate: emp.hireDate,
        endDate: null,
        isProbation: true,
        probationMonths: PROBATION_MONTHS, // 계약이 아직 없는 신규 입사자 — 현행 기본값
        baseWage: emp.baseWage,
        positionAllow: emp.positionAllow,
        mealAllow: emp.mealAllow,
        carAllow: emp.carAllow,
        ratioPercent: emp.ratioPercent,
        ratioMinGuarantee: emp.ratioMinGuarantee,
        ratioEmployee: emp.ratioEmployee,
        ratioWageCap: emp.ratioWageCap,
        incThreshold: emp.incThreshold,
        incPerStudent: emp.incPerStudent,
        incRevenuePercent: emp.incRevenuePercent,
        isContractor: emp.isContractor,
      };
  // 묶음마다 따로 렌더해 합친다 — 쪽번호·이니셜란·간인은 **한 건의 서류 안에서만** 뜻이 있다.
  // 서로 다른 서류를 한 파일로 묶었다고 통째로 이어 번호를 매기면 안 된다.
  //  · 근로계약서(+별지) — 양자가 서명하는 한 건이라 계약서 단독 발급과 똑같이 조판한다
  //  · 확인서·서약서·동의서 — 을이 혼자 내는 서류라 갑의 서명란이 없다 → 이니셜란·쪽번호 없음
  const pdf = await docGroupsToPdf(
    newHirePackageGroups({
      employee: empToDoc(emp),
      contract,
      company,
      deptPolicy,
      bilateralOpts: bilateralPdfOpts(company),
    })
  );
  const path = await save(pdf, `신규입사패키지_${emp.name}.pdf`);
  await record(emp.id, "NEWHIRE_PKG", `신규입사 패키지 - ${emp.name}`, path);
  return { pdf, filename: `신규입사패키지_${emp.name}.pdf` };
}

/** 계약서 단독 (재계약 포함) */
export async function genContract(contractId: number) {
  const ct = await prisma.contract.findUnique({
    where: { id: contractId },
    include: { employee: true },
  });
  if (!ct) throw new Error("계약 없음");
  const company = await getCompany();
  // 인센티브 계약은 별지 「인센티브 산정 계약서」가 함께 붙는다 — 본문+별지가 한 건의 계약이라
  // 장 경계에 간인을 찍고 쪽번호를 단다. 함께 나가는 확인서(퇴직유보금·개인사업자 지위)는
  // 을이 혼자 내는 별개 서류라 다른 묶음으로 빠지고, 거기엔 이니셜란·쪽번호가 붙지 않는다.
  const pdf = await docGroupsToPdf(
    contractGroups({
      employee: empToDoc(ct.employee),
      contract: contractToDoc(ct),
      company,
      bilateralOpts: bilateralPdfOpts(company),
    })
  );
  const path = await save(pdf, `근로계약서_${ct.employee.name}.pdf`);
  await record(ct.employeeId, "CONTRACT", `계약서 - ${ct.employee.name}`, path, {
    contractId,
  });
  return { pdf, filename: `근로계약서_${ct.employee.name}.pdf` };
}

/** 급여명세서 */
export async function genPayslip(payrollId: number) {
  const pr = await prisma.payrollRecord.findUnique({
    where: { id: payrollId },
    include: { employee: true },
  });
  if (!pr) throw new Error("급여기록 없음");
  // 산정 내역서의 기준인원·배분율은 **그 달 계약**에서 — 카드는 오늘의 거울이라
  // 지난달 명세서를 다시 뽑으면 새 조건이 찍히고, 산정과 별지가 어긋난다.
  const [monthEmp] = await employeesWithMonthTerms([pr.employee], pr.year, pr.month);
  const company = await getCompany();
  // 그 달에 미사용 연차를 수당 대신 이월 처리했으면 명세서에 적는다 — 원장이 진실이라 되돌리면
  // (이월 줄 삭제) 다시 뽑는 명세서에서 사라진다. 못 읽어도 명세서 발급은 막지 않는다.
  const leaveCarryover = await carryoverFor(pr.employeeId, pr.employee.hireDate, pr.year, pr.month).catch(
    () => null
  );
  const payroll: DocPayroll = { ...(pr as any), parkingFee: (monthEmp as any).parkingFee ?? 0, leaveCarryover };
  const employee = empToDoc(monthEmp);
  // 비율제 근로자의 근로소득 상한 초과분 — 별도 사업장이 지급하는 사업소득이라 그 사업장 이름으로 된
  // 「사업소득 지급명세서」를 함께 낸다. 지급처 정보가 없으면 만들지 않는다 — 이 회사 이름으로 사업소득을
  // 적어 내면 한 사업장이 근로·사업소득을 함께 처리한 문서가 된다(세무대리인이 갈라 달라고 한 그것).
  const bizSlip = (pr.bizIncomeP ?? 0) > 0;
  if (bizSlip && !company.bizPayer) throw new Error(bizPayerMissingMessage(company.bizPayerMissing));
  const pages = [payslipHtml({ employee, payroll, company, bizPayer: company.bizPayer })];
  if (bizSlip && company.bizPayer)
    pages.push(bizIncomeSlipHtml({ employee, payroll, payer: company.bizPayer, company }));

  // 월급+인센티브·완전비율제: 그 달 학생 명단이 있으면 산정 내역서를 뒤에 붙인다.
  //  · 명단에 매출 열이 있으면 「사업소득/인센티브 산정 내역서」(매출 × 배분율)
  //  · 없으면 「인센티브 산정 내역서」(가중 인원 − 기준 인원)
  // 명단이 없는 달은 **첨부 없이 명세서만** 나간다 — 자동산정을 안 쓰고 금액을 직접 넣는
  // 달에는 붙일 근거가 없다. 그런 달에 내역서를 붙이려면 관리시트를 올리면 된다.
  if (monthEmp.payScheme === "INCENTIVE" || monthEmp.payScheme === "RATIO") {
    const roster = await incentiveRosterFor(pr.employeeId, pr.year, pr.month);
    if (roster?.length) {
      const isRatio = monthEmp.payScheme === "RATIO";
      const ratioWorker = isRatio && (monthEmp as any).ratioEmployee === true;
      const detail = rosterDetailHtml({
        employee,
        company,
        year: pr.year,
        month: pr.month,
        students: rosterToStudents(roster),
        // 위탁 비율제는 사업소득, 비율제 근로계약은 비율급(임금) 산정 내역이다
        kind: isRatio ? (ratioWorker ? "WAGE" : "BUSINESS") : "INCENTIVE",
        // 그 달 실제로 가른 기준(급여 기록)을 우선한다 — 보상금까지 합쳐 상한을 잰 달은 명단만으로 다시 못 짓는다
        wageCap: ratioWorker ? wageCapOf(pr)?.cap ?? (monthEmp as any).ratioWageCap ?? null : null,
        bizIncome: ratioWorker ? pr.bizIncomeP ?? 0 : null,
        wageCapWithNonCompete: ratioWorker ? wageCapOf(pr)?.withNonCompete ?? false : false,
        // 식대·차량유지비(비과세)가 비율급 안에 든 달 — 명세서의 '비율급' 줄이 그만큼 적은 이유를 내역서가 밝힌다
        nonTaxInside: ratioWorker ? ratioNonTaxInsideOf(pr) : null,
        // 배분율은 계약이 진실이다 — 명단에 적힌 율은 대조용으로만 넘긴다
        percent: isRatio ? monthEmp.ratioPercent : monthEmp.incRevenuePercent,
        sheetPercent: roster.find((r) => r.sharePercent != null)?.sharePercent ?? null,
        threshold: monthEmp.incThreshold ?? 0,
        perStudent: monthEmp.incPerStudent ?? 0,
        // 완전비율제는 기본급이 곧 사업소득이라 '월급여' 로 겹쳐 적지 않는다
        monthlyPay: isRatio ? null : pr.baseP,
        retention: pr.retentionD,
      });
      if (detail) pages.push(detail);
    }
  }
  // 보강 오버타임이 잡힌 달이면 '보강 오버타임 산정 내역서' 를 첨부
  try {
    const bd = pr.breakdown ? JSON.parse(pr.breakdown) : null;
    if (bd?.overtime?.lines?.length) {
      pages.push(
        overtimeDetailHtml({
          employee,
          company,
          year: pr.year,
          month: pr.month,
          hourlyWage: pr.hourlyWage,
          lines: bd.overtime.lines,
          excluded: bd.overtime.excluded ?? [],
          categoryLabel: MAKEUP_CATEGORY_LABEL,
        })
      );
    }
  } catch {}

  const pdf = pages.length > 1 ? await htmlPagesToPdf(pages) : await htmlToPdf(pages[0]);
  const path = await save(pdf, `급여명세서_${pr.employee.name}_${pr.year}-${pr.month}.pdf`);
  await record(pr.employeeId, "PAYSLIP", `급여명세서 ${pr.year}.${pr.month} - ${pr.employee.name}`, path, {
    payrollId,
  });
  await prisma.payrollRecord.update({ where: { id: payrollId }, data: { pdfPath: path } });
  return { pdf, filename: `급여명세서_${pr.employee.name}_${pr.year}-${pr.month}.pdf` };
}

/** 증명서 (재직/경력/해촉) */
export async function genCertificate(
  employeeId: number,
  type: "CERT_EMPLOYMENT" | "CERT_CAREER" | "CERT_RELEASE",
  opts: { purpose?: string; reason?: string } = {}
) {
  const emp = await prisma.employee.findUnique({ where: { id: employeeId } });
  if (!emp) throw new Error("직원 없음");

  // 해촉증명서는 **위탁계약(프리랜서) 전용**이다 — '해촉' 은 위촉 관계를 끝냈다는 말이라
  // 근로자에게 발급하면 사실과 다른 문서가 되고, 반대로 회사가 근로자를 위탁으로 취급했다는
  // 기록이 되어 근로자성 다툼의 빌미가 된다(은행 이체 표시를 위탁 여부로 가르는 것과 같은 이유).
  // 계약이 끝난 사실의 증명이므로 해촉일(퇴사일)도 있어야 한다.
  if (type === "CERT_RELEASE") {
    if (!isContractorContract(emp))
      throw new Error(
        `${emp.name}님은 위탁계약(프리랜서)이 아닙니다 — 해촉증명서는 위탁계약 종료에만 발급합니다. ` +
          `근로자는 재직증명서(퇴직 표기) 또는 경력증명서를 발급하세요.`
      );
    if (!emp.resignDate)
      throw new Error(
        `${emp.name}님의 퇴사(해촉)일이 입력되어 있지 않습니다 — 계약이 끝난 사실을 증명하는 문서라 ` +
          `직원 정보에 퇴사일을 먼저 넣어야 합니다.`
      );
  }

  const company = await getCompany();
  const serial = `${new Date().getFullYear()}-${String(emp.id).padStart(4, "0")}`;
  const html =
    type === "CERT_EMPLOYMENT"
      ? certEmploymentHtml({ employee: empToDoc(emp), company, purpose: opts.purpose, serial })
      : type === "CERT_CAREER"
        ? certCareerHtml({ employee: empToDoc(emp), company, purpose: opts.purpose, serial })
        : certReleaseHtml({
            employee: empToDoc(emp),
            company,
            purpose: opts.purpose,
            reason: opts.reason,
            serial,
          });
  const pdf = await htmlToPdf(html);
  const label =
    type === "CERT_EMPLOYMENT" ? "재직증명서" : type === "CERT_CAREER" ? "경력증명서" : "해촉증명서";
  const path = await save(pdf, `${label}_${emp.name}.pdf`);
  await record(emp.id, type, `${label} - ${emp.name}`, path, opts);
  return { pdf, filename: `${label}_${emp.name}.pdf` };
}

/**
 * 사업소득세(3.3%) 신청 확인서 — 단독 발급(직원 상세·문서 발급 화면).
 *  · `RECONFIRM`(기본) — **계약 중 재확인**. 이미 3.3% 로 진행 중인 직원에게 다시 받는다.
 *  · `INITIAL` — 신규입사 패키지에 든 것과 같은 입사 시 양식(그 한 장만 다시 뽑을 때).
 *
 * **3.3%(사업소득)로 진행하는 근로계약자에게만 발급한다**(`bizIncomeConfirmApplies`) — 4대보험 직원에게 나가면
 * 사실과 다른 확인서가 되고, 위탁계약 강사에게 나가면 그 사람이 4대보험 대상(근로자)이었다고 적는 셈이 된다.
 * 세무구분·위탁 여부·시급·4대보험 기준 시급은 **직원 화면의 보수 카드와 같은 계약**(지배 계약, 입사 전이면 가장 먼저
 * 시작할 계약 — `displayContract`)에서 읽는다. 카드는 '오늘' 의 거울이라 입사 전에는 계약을 따라가지 않는다.
 */
export async function genBizIncomeConfirm(employeeId: number, variant: BizIncomeConfirmVariant = "RECONFIRM") {
  const emp = await prisma.employee.findUnique({
    where: { id: employeeId },
    include: {
      contracts: { where: { status: { not: "DRAFT" } }, orderBy: [{ startDate: "asc" }, { id: "asc" }] },
    },
  });
  if (!emp) throw new Error("직원 없음");
  const shown = displayContract(emp.contracts, new Date()).contract;
  // 그 계약의 조건을 덮어씌운 사본 — 계약이 없으면 카드 그대로
  const cur = shown ? withContractTerms(emp, [shown] as any, shown.startDate) : emp;
  if (cur.incomeType !== "FREELANCE")
    throw new Error(
      `${emp.name}님은 사업소득(3.3%) 계약이 아닙니다 — 이 확인서는 사업소득세(3.3%)를 원천징수하는 계약자에게만 발급합니다.`
    );
  // 위탁계약 강사는 받지 않는다(v1.67.1) — 화면도 버튼을 내지 않지만 주소만 불러도 나가지 않게 다시 막는다.
  // 화면과 **같은 함수**다(bizIncomeConfirmApplies).
  if (!bizIncomeConfirmApplies(cur)) throw new Error(BIZ_INCOME_CONFIRM_CONTRACTOR_MESSAGE);
  const company = await getCompany();
  // 4대보험 기준 시급 — 조교팀의 3.3% 시급제 근로계약에만 실린다(확인서가 같은 판정으로 다시 거른다).
  // 기록(meta)에는 **실제로 문서에 실린 값**을 남긴다 — 일반 직원의 계약에 남아 있던 값을 적으면 문서와 어긋난다.
  const insuredHourlyWage = insuredWageApplies(cur.department, cur) ? shown?.insuredHourlyWage ?? null : null;
  const html = confirmBusinessIncomeHtml({
    employee: empToDoc(cur),
    company,
    variant,
    // 작성일자 — KST 오늘(앱의 날짜 규칙: KST 벽시계를 UTC 필드에 담는다)
    date: new Date(Date.now() + 9 * 3600_000),
    insuredHourlyWage,
    hourlyWage: shown?.baseWage ?? cur.baseWage,
  });
  // 한 장짜리 서류다 — 회사 주소·이름이 길어 넘치면 서명란만 다음 장으로 밀리므로 한 장에 맞춰 줄인다
  // (대개는 첫 판에서 끝난다 — lib/pdf.ts 의 fitPages).
  const pdf = await htmlToPdf(html, { fitPages: 1 });
  const label = BIZ_INCOME_CONFIRM_LABEL[variant];
  const path = await save(pdf, `${label}_${emp.name}.pdf`);
  await record(
    emp.id,
    variant === "RECONFIRM" ? "CONFIRM_BIZ_INCOME_RE" : "CONFIRM_BIZ_INCOME",
    `${label} - ${emp.name}`,
    path,
    { variant, contractId: shown?.id ?? null, insuredHourlyWage }
  );
  return { pdf, filename: `${label}_${emp.name}.pdf` };
}

export function pdfResponse(pdf: Buffer, filename: string): Response {
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(filename)}`,
    },
  });
}
