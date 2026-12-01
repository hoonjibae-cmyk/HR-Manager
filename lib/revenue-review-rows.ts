/** 화면과 서버가 함께 사용하는 매출 확인 기준. */
export interface RevenueSourceRow {
  studentId:number;
  sessions?:number|null;
  settledBilled?:number|null;
  examCredit?:number|null;
  expectedRevenue?:number|null;
  suggestedRevenue?:number|null;
  requiresManual?:boolean;
}
export interface RevenueEditRow {studentId:number;amount:number;note:string;reviewed:boolean}

/** 수업도 배정 매출도 없는 학생은 별도 수동 확인 없이 0원으로 제외한다.
 * 실제 청구·보정액 또는 사용자 입력이 있으면 차이를 검토해야 한다. 누락된 회차는 0회로 추정하지 않는다.
 */
export function isZeroSessionRevenue(source:RevenueSourceRow|undefined,amount:number) {
  return !!source && source.sessions===0 && source.settledBilled===0 && (source.examCredit ?? 0)===0
    && (source.expectedRevenue==null || source.expectedRevenue===0)
    && (source.suggestedRevenue==null || source.suggestedRevenue===0) && amount===0;
}

export const isRevenueRowReviewed=(source:RevenueSourceRow|undefined,row:RevenueEditRow)=>
  isZeroSessionRevenue(source,row.amount) || row.reviewed;

export const revenueRowNeedsNote=(source:RevenueSourceRow|undefined,row:RevenueEditRow)=>
  !isZeroSessionRevenue(source,row.amount) && (!!source?.requiresManual || row.amount!==source?.suggestedRevenue);

export function normalizeZeroSessionReviews<T extends RevenueEditRow>(source:{rows:RevenueSourceRow[]},rows:T[]):T[] {
  const byId=new Map(source.rows.map(s=>[s.studentId,s]));
  return rows.map(r=>isZeroSessionRevenue(byId.get(r.studentId),r.amount)?{...r,reviewed:true}:r);
}
