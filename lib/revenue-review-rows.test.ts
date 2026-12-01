import {describe,it,expect} from 'vitest';
import {isZeroSessionRevenue,isRevenueRowReviewed,revenueRowNeedsNote,normalizeZeroSessionReviews} from './revenue-review-rows';
const source={studentId:1,sessions:0,settledBilled:0,examCredit:0,expectedRevenue:0,suggestedRevenue:0,requiresManual:true};
const row={studentId:1,amount:0,note:'',reviewed:false};
describe('수업 0회·매출 0원 자동 제외',()=>{
  it('청구 누락·수동 배분 표시가 있어도 0회·0원은 별도 확인과 비고를 요구하지 않는다',()=>{
    expect(isZeroSessionRevenue(source,0)).toBe(true);
    expect(isRevenueRowReviewed(source,row)).toBe(true);
    expect(revenueRowNeedsNote(source,row)).toBe(false);
  });
  it.each([
    {sessions:1},{sessions:null},{sessions:undefined},{settledBilled:380000},{settledBilled:null},
    {examCredit:5000},{expectedRevenue:100000},{suggestedRevenue:100000},
  ])('회차가 불명확하거나 실제 금액이 있는 경우 확인을 생략하지 않는다: %j',patch=>{
    expect(isZeroSessionRevenue({...source,...patch},0)).toBe(false);
    expect(isRevenueRowReviewed({...source,...patch},row)).toBe(false);
  });
  it('수업 0회 학생의 매출을 수동으로 올리면 다시 확인과 사유를 요구한다',()=>{
    const edit={...row,amount:100000};expect(isZeroSessionRevenue(source,edit.amount)).toBe(false);
    expect(isRevenueRowReviewed(source,edit)).toBe(false);expect(revenueRowNeedsNote(source,edit)).toBe(true);
  });
  it('기준 수강료가 없어도 수업 0회·청구 0원이 명확하면 자동 제외한다',()=>{
    expect(isZeroSessionRevenue({...source,expectedRevenue:null,suggestedRevenue:null},0)).toBe(true);
  });
  it('기존 금액·비고와 원본을 유지하면서 확인 상태만 정규화한다',()=>{
    const rows=[{...row,note:'기존 메모'},{...row,studentId:2,amount:10000}];
    const result=normalizeZeroSessionReviews({rows:[source,{...source,studentId:2}]},rows);
    expect(result[0]).toEqual({...rows[0],reviewed:true});expect(result[1]).toEqual(rows[1]);
    expect(rows[0].reviewed).toBe(false);expect(source.requiresManual).toBe(true);
  });
});
