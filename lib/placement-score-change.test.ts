import {describe,it,expect} from 'vitest';
import {samePlacementScores} from './placement-score-change';
const report={sourceScan:{id:'scan-1',uploadedAt:'2026-11-28'},examDate:null,student:{name:'학생',school:'기존학교'},score:{raw:94,max:100},areas:[{area:'독해_상',earned:3,possible:6},{area:'문법_중',earned:12,possible:15}]};
describe('실제 점수 변경 판단',()=>{
 it('김태이 사례처럼 시험일만 추가되거나 학교·이름·요일·시험명이 바뀌어도 같은 점수로 판단한다',()=>{
  expect(samePlacementScores(report,{...report,examDate:'2026-12-03',student:{name:'변경 이름',school:'변경학교'},schedule:'화목',examTitle:'수정 시험',sourceScan:{id:'scan-1',uploadedAt:'2026-12-01'}})).toBe(true);
 });
 it('영역의 표시 순서·구분자·추정 플래그만 달라져도 알림을 추가하지 않는다',()=>{
  const changed={...report,areas:[...report.areas].reverse().map(a=>({...a,area:a.area.replace('_','-'),estimated:true}))};expect(samePlacementScores(report,changed)).toBe(true);expect(report.areas[0].area).toBe('독해_상');
 });
 it('총점 변경 또는 총점이 같은 영역 간 점수 이동은 정정으로 판단한다',()=>{
  expect(samePlacementScores(report,{...report,score:{raw:95,max:100}})).toBe(false);
  expect(samePlacementScores(report,{...report,areas:[{area:'독해_상',earned:4,possible:6},{area:'문법_중',earned:11,possible:15}]})).toBe(false);
 });
 it('점수가 같아도 다른 답안지는 재시험으로 남기며 알 수 없는 답안지를 같다고 추정하지 않는다',()=>{
  expect(samePlacementScores(report,{...report,sourceScan:{id:'scan-2'}})).toBe(false);expect(samePlacementScores({...report,sourceScan:null},{...report,sourceScan:null})).toBe(false);
 });
});
