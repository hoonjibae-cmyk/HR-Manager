import {describe,it,expect} from 'vitest';
import {nonCompeteHistory,splitNonCompeteStatement} from './non-compete-statement';
describe('경업금지보상금 분리와 누적',()=>{
  it('근로소득·보상금·사업소득을 합하면 원본 지급·공제·차인지급액과 일치한다',()=>{
    const r={incomeType:'EMPLOYEE',gross:16835955,totalDeduct:409330,net:16426625,nonCompeteP:1150830,bizIncomeP:11495230,bizTaxD:344850,bizLocalTaxD:34480};
    const p=splitNonCompeteStatement(r);expect(p.main).toEqual({gross:4189895,totalDeduct:30000,net:4159895});
    expect(p.nonCompete.net).toBe(1150830);expect(p.business?.gross).toBe(11495230);
    for(const key of ['gross','totalDeduct','net'] as const)expect(p.main[key]+p.nonCompete[key]+p.business![key]).toBe(r[key]);
  });
  it('위탁은 기존 세액을 금액 비율로 배분하고 총액을 보존한다',()=>{
    const p=splitNonCompeteStatement({incomeType:'FREELANCE',gross:6000000,totalDeduct:198000,net:5802000,nonCompeteP:450000,incomeTaxD:180000,localTaxD:18000});
    expect(p.nonCompete).toEqual({gross:450000,tax:13500,local:1350,totalDeduct:14850,net:435150});
    expect(p.main.net+p.nonCompete.net).toBe(5802000);
  });
  it('최초 산정월부터 누적하며 해당 월·미래 월을 중복 포함하지 않는다',()=>{
    const h=nonCompeteHistory(2026,11,300000,[{year:2025,month:12,nonCompeteP:100000},{year:2026,month:1,nonCompeteP:200000},
      {year:2026,month:11,nonCompeteP:999999},{year:2026,month:12,nonCompeteP:999999}]);
    expect(h).toEqual({firstMonth:'2025-12',throughMonth:'2026-11',priorAmount:300000,currentAmount:300000,cumulative:600000,months:3});
  });
  it('이전 내역이 없으면 해당 월만 누적한다',()=>{expect(nonCompeteHistory(2026,11,300000,[])).toMatchObject({priorAmount:0,cumulative:300000,months:1,firstMonth:'2026-11'});});
  it('이전 환급·정정 금액과 실제 0원을 구분한다',()=>{expect(nonCompeteHistory(2026,11,300000,[{year:2026,month:9,nonCompeteP:0},{year:2026,month:10,nonCompeteP:-100000}])).toMatchObject({priorAmount:-100000,cumulative:200000,months:2});});
  it('본 지급분보다 큰 보상금은 잘못 분리하지 않고 차단한다',()=>{expect(()=>splitNonCompeteStatement({incomeType:'EMPLOYEE',gross:100,totalDeduct:0,net:100,nonCompeteP:200})).toThrow('산정 기록');});
});
