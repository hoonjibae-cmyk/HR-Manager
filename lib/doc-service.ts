import { prisma } from "./db";
import { htmlToPdf, htmlPagesToPdf, htmlDocumentsToPdfs, mergePdfs, docGroupsToPdf, type PdfOptions } from "./pdf";
import { buildPayslipDocumentGroups,payslipAttachmentPlan,payslipRecordHash,payslipSourceHash } from './payslip-documents';
import {nonCompeteHistory} from './non-compete-statement';
import { newHirePackageGroups, contractGroups, confirmBusinessIncomeHtml, contractDocTitle } from "./documents";
import {
  certEmploymentHtml,
  certCareerHtml,
  certReleaseHtml,
  certRetirementHtml,
  type DocPayroll,
} from "./documents-pay";
import { getCompany, empToDoc, contractToDoc } from "./repo";
import { docPolicyFor, documentBlockReason } from "./departments";
import { PROBATION_MONTHS } from "./probation";
import { certificateBlockReason,PERSONNEL_FORM_LABEL,type CertificateType,type PersonnelFormInput } from './personnel-forms';
import { personnelFormHtml } from './documents-personnel';
import { kstTodayYmd } from './format';
import { personnelFormContract,personnelContractSelect } from './personnel-form-contract';
import { incentiveRosterFor, rosterToStudents } from "./payroll-service";
import { employeesWithMonthTerms, displayContract, withContractTerms } from "./contracts";
import {
  BIZ_INCOME_CONFIRM_LABEL,
  BIZ_INCOME_CONFIRM_DOC_TYPE,
  BIZ_INCOME_CONFIRM_CONTRACTOR_MESSAGE,
  bizIncomeConfirmApplies,
  bizIncomeFinalAsOf,
  bizIncomeFinalBlock,
  insuredWageApplies,
  insuredMonthlyApplies,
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
  const employee = empToDoc(ct.employee);
  const contract = contractToDoc(ct);
  // 인센티브 계약은 별지 「인센티브 산정 계약서」가 함께 붙는다 — 본문+별지가 한 건의 계약이라
  // 장 경계에 간인을 찍고 쪽번호를 단다. 함께 나가는 확인서(퇴직유보금·개인사업자 지위)는
  // 을이 혼자 내는 별개 서류라 다른 묶음으로 빠지고, 거기엔 이니셜란·쪽번호가 붙지 않는다.
  const pdf = await docGroupsToPdf(
    contractGroups({
      employee,
      contract,
      company,
      bilateralOpts: bilateralPdfOpts(company),
    })
  );
  // 파일 이름은 실제로 나가는 서식으로 — 근로계약서 / 강의위탁계약서 / 위탁용역업무계약서(v1.76.0)
  const filename = `${contractDocTitle(contract, employee)}_${ct.employee.name}.pdf`;
  const path = await save(pdf, filename);
  await record(ct.employeeId, "CONTRACT", `계약서 - ${ct.employee.name}`, path, {
    contractId,
  });
  return { pdf, filename };
}

async function payslipContent(payrollId: number) {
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
  const roster=monthEmp.payScheme==='INCENTIVE' || monthEmp.payScheme==='RATIO'
    ? await incentiveRosterFor(pr.employeeId,pr.year,pr.month):[];
  const students=rosterToStudents(roster || []);
  const prior=(pr.nonCompeteP || 0)>0?await prisma.payrollRecord.findMany({where:{employeeId:pr.employeeId,
    OR:[{year:{lt:pr.year}},{year:pr.year,month:{lt:pr.month}}]},select:{year:true,month:true,nonCompeteP:true}}):[];
  const compensationHistory=(pr.nonCompeteP || 0)>0?nonCompeteHistory(pr.year,pr.month,pr.nonCompeteP || 0,prior):undefined;
  const groups=buildPayslipDocumentGroups({employee,payroll:{...payroll,classRevenue:pr.classRevenue},company,terms:monthEmp,students,compensationHistory});
  const recordHash=payslipRecordHash(pr as any);
  const sourceHash=payslipSourceHash({recordHash,employee,company,students,
    terms:{payScheme:monthEmp.payScheme,ratioPercent:monthEmp.ratioPercent,incRevenuePercent:monthEmp.incRevenuePercent,
      incThreshold:monthEmp.incThreshold,incPerStudent:monthEmp.incPerStudent},leaveCarryover,
      ...(compensationHistory?{formatVersion:'non-compete-sga-20261202',compensationHistory}:{})});
  return {pr,groups,recordHash,sourceHash};
}

/** 화면 다운로드용: 발급 문서를 한 PDF로 묶는다. */
export async function genPayslip(payrollId:number) {
  const {pr,groups}=await payslipContent(payrollId);
  const pages=groups.flatMap(g=>g.documents.map(d=>d.html));
  const pdf = pages.length > 1 ? await htmlPagesToPdf(pages) : await htmlToPdf(pages[0]);
  const path = await save(pdf, `급여명세서_${pr.employee.name}_${pr.year}-${pr.month}.pdf`);
  await record(pr.employeeId, "PAYSLIP", `급여명세서 ${pr.year}.${pr.month} - ${pr.employee.name}`, path, {
    payrollId,
  });
  await prisma.payrollRecord.update({ where: { id: payrollId }, data: { pdfPath: path } });
  return { pdf, filename: `급여명세서_${pr.employee.name}_${pr.year}-${pr.month}.pdf` };
}

/** 이메일용: 근로·사업소득을 분리하고 각 산정 내역서를 별도 파일로 첨부한다. */
export async function genPayslipEmails(payrollId:number) {
  const {pr,groups,recordHash,sourceHash}=await payslipContent(payrollId);
  const plans=groups.map(payslipAttachmentPlan);
  const renderBodies=plans.flatMap(plan=>plan.map(a=>a.bodies));
  const pdfs=await htmlDocumentsToPdfs(renderBodies);
  let index=0;
  const output=groups.map((g,i)=>({...g,documents:undefined,attachments:plans[i].map(a=>({
    filename:`${a.label}_${pr.employee.name}_${pr.year}-${pr.month}.pdf`,content:pdfs[index++]}))}));
  // 발송용 파일을 나누어도 기존 문서 발급 이력과 로컬 보관본은 유지한다.
  const path=await save(await mergePdfs(pdfs),`급여명세서_${pr.employee.name}_${pr.year}-${pr.month}.pdf`);
  await record(pr.employeeId,'PAYSLIP',`급여명세서 ${pr.year}.${pr.month} - ${pr.employee.name}`,path,{payrollId,mailKinds:groups.map(g=>g.kind)});
  await prisma.payrollRecord.update({where:{id:payrollId},data:{pdfPath:path}});
  return {groups:output,recordHash,sourceHash};
}

/** 증명서 (재직/경력/퇴직/해촉) */
export async function genCertificate(
  employeeId: number,
  type: CertificateType,
  opts: { purpose?: string; reason?: string } = {}
) {
  const emp = await prisma.employee.findUnique({ where: { id: employeeId } });
  if (!emp) throw new Error("직원 없음");

  const blocked=certificateBlockReason(emp,type);
  if(blocked)throw new Error(blocked);

  const company = await getCompany();
  const serial = `${kstTodayYmd().slice(0,4)}-${String(emp.id).padStart(4, "0")}`;
  const issueDate=new Date(`${kstTodayYmd()}T00:00:00Z`);
  const html =
    type === "CERT_EMPLOYMENT"
      ? certEmploymentHtml({ employee: empToDoc(emp), company, purpose: opts.purpose, serial,issueDate })
      : type === "CERT_CAREER"
        ? certCareerHtml({ employee: empToDoc(emp), company, purpose: opts.purpose, serial,issueDate })
        : type==='CERT_RETIREMENT'?certRetirementHtml({employee:empToDoc(emp),company,purpose:opts.purpose,serial,issueDate}):certReleaseHtml({
            employee: empToDoc(emp),
            company,
            purpose: opts.purpose,
            reason: opts.reason,
            serial,
            issueDate,
          });
  const pdf = await htmlToPdf(html);
  const label =
    type === "CERT_EMPLOYMENT" ? "재직증명서" : type === "CERT_CAREER" ? "경력증명서" : type==='CERT_RETIREMENT'?'퇴직증명서':"해촉증명서";
  const path = await save(pdf, `${label}_${emp.name}.pdf`);
  await record(emp.id, type, `${label} - ${emp.name}`, path, opts);
  return { pdf, filename: `${label}_${emp.name}.pdf` };
}

export async function genPersonnelForm(input:PersonnelFormInput) {
  const emp=input.employeeId?await prisma.employee.findUnique({where:{id:input.employeeId},include:{contracts:{where:{status:{not:'DRAFT'}},select:personnelContractSelect}}}):null;
  if(input.employeeId && !emp)throw new Error('직원을 찾지 못했습니다.');
  const context=emp?personnelFormContract(emp):null;
  if(input.kind==='CONTRACT_TERMINATION' && context && !context.contractor)throw new Error('선택한 직원은 근로계약자입니다. 사직서 양식을 선택해 주세요.');
  const converted=input.kind==='RESIGNATION' && context?.contractor;
  const resolved:PersonnelFormInput=converted?{...input,kind:'CONTRACT_TERMINATION',reason:[...input.resignationReasons.filter(r=>r!=='기타'),input.reason].filter(Boolean).join(' · ')}:input;
  const company=await getCompany(),label=PERSONNEL_FORM_LABEL[resolved.kind];
  const pdf=await htmlToPdf(personnelFormHtml({input:resolved,employee:emp?empToDoc({...emp,...context?.terms}):null,company,contractPeriod:context?.period}));
  const filename=`${label}_${emp?.name || '빈양식'}.pdf`;
  const path=await save(pdf,filename);
  await record(emp?.id ?? null,`FORM_${resolved.kind}`,`${label} - ${emp?.name || '빈 양식'}`,path,{...resolved,sourceContractId:context?.contractId ?? null});
  return {pdf,filename};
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
  // 계약 종료 시 확인서(v1.76.0) — 퇴사(예정)일이 정해진 직원에게만. 화면도 그때만 버튼을 연다(같은 함수).
  if (variant === "FINAL") {
    const blocked = bizIncomeFinalBlock(emp);
    if (blocked) throw new Error(blocked);
  }
  // 어느 계약으로 보는가 — 계약 종료 시는 퇴사(예정)일과 오늘 중 이른 날의 계약(퇴직자는 마지막 계약), 그 밖은 오늘
  const asOf = variant === "FINAL" && emp.resignDate ? bizIncomeFinalAsOf(emp.resignDate, new Date()) : new Date();
  const shown = displayContract(emp.contracts, asOf).contract;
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
  // 4대보험 기준 월 급여 총액 — 교수부의 3.3% 월급제·인센티브 근로계약에만 실린다(v1.78.0 — 같은 규칙)
  const insuredMonthlyWage = insuredMonthlyApplies(cur.department, cur) ? shown?.insuredMonthlyWage ?? null : null;
  const html = confirmBusinessIncomeHtml({
    employee: empToDoc(cur),
    company,
    variant,
    // 작성일자 — KST 오늘(앱의 날짜 규칙: KST 벽시계를 UTC 필드에 담는다)
    date: new Date(Date.now() + 9 * 3600_000),
    insuredHourlyWage,
    hourlyWage: shown?.baseWage ?? cur.baseWage,
    // 계약서 제4조와 같은 두 금액 — 그 계약의 월 급여 총액과 직책수당
    insuredMonthlyWage,
    monthlyWage: shown?.baseWage ?? cur.baseWage,
    positionAllow: shown?.positionAllow ?? cur.positionAllow,
  });
  // 한 장짜리 서류다 — 회사 주소·이름이 길어 넘치면 서명란만 다음 장으로 밀리므로 한 장에 맞춰 줄인다
  // (대개는 첫 판에서 끝난다 — lib/pdf.ts 의 fitPages).
  const pdf = await htmlToPdf(html, { fitPages: 1 });
  const label = BIZ_INCOME_CONFIRM_LABEL[variant];
  const path = await save(pdf, `${label}_${emp.name}.pdf`);
  await record(emp.id, BIZ_INCOME_CONFIRM_DOC_TYPE[variant], `${label} - ${emp.name}`, path, {
    variant,
    contractId: shown?.id ?? null,
    insuredHourlyWage,
    ...(insuredMonthlyWage ? { insuredMonthlyWage } : {}),
    ...(variant === "FINAL" ? { resignDate: emp.resignDate } : {}),
  });
  return { pdf, filename: `${label}_${emp.name}.pdf` };
}

export function pdfResponse(pdf: Buffer, filename: string): Response {
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control":"private, no-store",
      "X-Content-Type-Options":"nosniff",
    },
  });
}
