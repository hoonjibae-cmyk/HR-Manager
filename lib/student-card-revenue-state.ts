import { incentiveEligibility, revenueContractHash } from './student-card-incentive';

export function revenueReviewReady(receipt: any, review: any, contractHash?: string) {
  return !!receipt && !!review && review.status === 'CONFIRMED'
    && review.requestId === receipt.requestId && review.sourceHash === receipt.sourceHash
    && (!contractHash || review.contractHash === contractHash);
}

/** 확정 명단이 도착한 매출 계약만 보호한다. 기존 수동 엑셀 명단은 그대로 사용할 수 있다. */
export async function pendingStudentCardRevenue(db: any, year: number, month: number, employeeIds: number[], forCalculation=false) {
  if (!employeeIds.length) return new Set<number>();
  const receipts = await db.studentCardIncentiveReview.findMany({ where: { year,month,employeeId: { in: employeeIds } } });
  if (!receipts.length) return new Set<number>();
  const [reviews, employees] = await Promise.all([
    db.studentCardRevenueReview.findMany({ where: { year,month,employeeId: { in: receipts.map((r: any) => r.employeeId) } } }),
    db.employee.findMany({ where: { id: { in: receipts.map((r: any) => r.employeeId) } }, include: { contracts: { where: { status: { not: 'DRAFT' } } } } }),
  ]);
  return new Set<number>(receipts.filter((r: any) => {
    const check = incentiveEligibility(employees.find((e: any) => e.id === r.employeeId),year,month);
    const review=reviews.find((v: any) => v.employeeId === r.employeeId);
    return check.kind === 'REVENUE' && (!revenueReviewReady(r,review,revenueContractHash(check.contract)) || (!forCalculation && !review?.calculatedAt));
  }).map((r: any) => r.employeeId));
}
