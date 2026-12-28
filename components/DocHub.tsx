"use client";

import { useState } from "react";
import DocButton from "@/components/DocButton";
import PersonnelForms from './PersonnelForms';
import LeaveCertForm from "./LeaveCertForm";
import { isFormerEmployee,terminationCertificateType,certificateBlockReason } from '@/lib/personnel-forms';

interface Emp {
  id: number;
  name: string;
  department: string | null;
  position: string | null;
  active:boolean;
  incomeType:string;
  resignDate:string|null;
  contractor:boolean;
  /** 3.3%(사업소득)로 진행하는 근로계약자 — 사업소득세 신청 확인서는 이쪽에만 발급된다(위탁계약자 제외) */
  bizConfirm?: boolean;
  /** 계약 종료 시 확인서를 낼 수 있는가 — 퇴사(예정)일이 정해진 3.3% 근로계약자(퇴사(예정)일 무렵의 계약 기준) */
  bizFinal?: boolean;
  /**
   * 재직증명서에 근로시간이 어떻게 적히는가(lib/work-schedule-text.ts 의 certHours — 서식과 같은 판정).
   * WORK = 「근로시간」 · SERVICE = 위탁계약이라 「업무 수행 일정」 · NONE = 근로시간표가 없어 줄이 빠진다
   */
  certHours?: "WORK" | "SERVICE" | "NONE";
}

export default function DocHub({ employees,today,initialEmployeeId='',initialDoc='' }: { employees: Emp[];today:string;initialEmployeeId?:string;initialDoc?:string }) {
  const [empId, setEmpId] = useState<string>(employees.some(e=>String(e.id)===initialEmployeeId)?initialEmployeeId:'');
  // 휴가 사용 확인서 폼 — 카드의 버튼으로 펴고 접는다. 직원별 연차 내역에서 넘어오면(`?doc=leave-cert`) 펴진 채로 연다
  const [certOpen, setCertOpen] = useState(initialDoc === 'leave-cert');
  const [scope,setScope]=useState('all');
  const selected = employees.find((e) => String(e.id) === empId);
  const former=selected?isFormerEmployee(selected,today):false;
  const termination=selected?terminationCertificateType(selected,today):null;
  const block=selected && termination?certificateBlockReason(selected,termination,today):null;

  return (
    <div className="card p-5">
      <h2 className="font-bold text-slate-800 mb-4">인사서류·증명서 발급</h2>
      <div className="mb-4 flex flex-wrap gap-3">
        <label className="label" htmlFor="doc-employee-scope">직원 구분<select id="doc-employee-scope" className="input mt-1" value={scope} onChange={e=>{setScope(e.target.value);setEmpId('');}}><option value="all">전체</option><option value="current">재직</option><option value="former">퇴직</option></select></label>
        <label className="label min-w-0 flex-1" htmlFor="doc-employee">직원 선택<select id="doc-employee" className="input mt-1" value={empId} onChange={(e) => setEmpId(e.target.value)}>
          <option value="">직원을 선택하세요</option>
          {employees.filter(e=>scope==='all' || isFormerEmployee(e,today)===(scope==='former')).map((e) => (
            <option key={e.id} value={e.id}>
              {e.name} · {e.department} {e.position} · {isFormerEmployee(e,today)?'퇴직':'재직'}{e.incomeType==='FREELANCE'?' · 3.3%':''}
            </option>
          ))}
        </select></label>
      </div>
      <PersonnelForms key={selected?.id ?? 'blank'} employee={selected} today={today}/>

      {selected ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-5">
          {!former && <DocCard title="신규입사 패키지" desc="근로계약서 + 복무서약서 + 개인정보동의서 + 임금공제동의서">
            <DocButton endpoint="/api/documents/newhire" body={{ employeeId: selected.id }} label="발급" className="btn-primary w-full" />
          </DocCard>}
          <DocCard
            title="재직증명서"
            desc={
              selected.certHours === "NONE" ? (
                <>
                  용도 입력 후 발급
                  {/* 조용히 빠지지 않게 — 근로시간표가 없으면 증명서에 근로시간 줄이 없다 */}
                  <span className="block mt-1 text-amber-700 break-keep">
                    근로시간표가 없어 근로시간 줄이 빠집니다 — 직원 정보에 근로시간표를 넣으면 적힙니다
                  </span>
                </>
              ) : selected.certHours === "SERVICE" ? (
                "용도 입력 후 발급 · 위탁계약이라 근로시간 대신 「업무 수행 일정」으로 적힙니다"
              ) : (
                "용도 입력 후 발급 · 계약서의 근로시간이 함께 적힙니다"
              )
            }
          >
            <DocButton endpoint="/api/documents/cert" body={{ employeeId: selected.id, type: "CERT_EMPLOYMENT" }} label="발급" className="btn-outline w-full" promptPurpose />
          </DocCard>
          <DocCard title="경력증명서" desc="근무이력 증명">
            <DocButton endpoint="/api/documents/cert" body={{ employeeId: selected.id, type: "CERT_CAREER" }} label="발급" className="btn-outline w-full" promptPurpose />
          </DocCard>
          {termination && (
            <DocCard title={termination==='CERT_RELEASE'?'해촉증명서':'퇴직증명서'} desc={block || (termination==='CERT_RELEASE'?'3.3% 사업소득 계약 종료 증명':'근로소득 계약 퇴직 증명')}>
              <DocButton endpoint="/api/documents/cert" body={{ employeeId: selected.id, type: termination }} label="발급" disabled={!!block} className="btn-outline w-full" promptPurpose />
            </DocCard>
          )}
          {/* 사업소득세(3.3%) 신청 확인서 — 3.3% 로 진행하는 근로계약자 전용(위탁계약 강사 제외).
              서버도 같은 판정(bizIncomeConfirmApplies)으로 다시 막는다 */}
          {selected.bizConfirm && !former && (
            <DocCard title="3.3% 확인서 (계약 중 재확인)" desc="사업소득세(3.3%) 원천징수가 본인의 요청임을 계약 중간에 다시 확인">
              <DocButton
                endpoint="/api/documents/biz-income-confirm"
                body={{ employeeId: selected.id, variant: "RECONFIRM" }}
                label="발급"
                className="btn-outline w-full"
              />
            </DocCard>
          )}
          {/* 계약 종료 시 — 퇴사(예정)일이 정해진 직원만(퇴직자 포함). 계약 중 재확인과 같은 문구에 퇴직일을 적는다 */}
          {selected.bizFinal && (
            <DocCard title="3.3% 확인서 (계약 종료 시)" desc="퇴직 시점에 계약 중 재확인과 같은 문구로 다시 확인 (퇴사(예정)일 기재)">
              <DocButton
                endpoint="/api/documents/biz-income-confirm"
                body={{ employeeId: selected.id, variant: "FINAL" }}
                label="발급"
                className="btn-outline w-full"
              />
            </DocCard>
          )}
          {/* 휴가 사용 확인서(연차·반차 사용 증빙) — 고를 것이 많아 카드가 아니라 아래에 폼을 편다. 퇴직자에게도 낸다(보험 청구는 뒤늦게 온다) */}
          <DocCard title="휴가 사용 확인서" desc="연차·반차 사용 증빙 (보험사 제출 등) — 제출처 기재 · 법인 인감 · 본인 슬랙 전달">
            <button type="button" className="btn-outline w-full" aria-expanded={certOpen} onClick={() => setCertOpen((o) => !o)}>
              {certOpen ? "닫기" : "작성"}
            </button>
          </DocCard>
          <DocCard title="계약서 (개별)" desc="직원 상세 → 계약 이력에서 발급">
            <a href={`/employees/${selected.id}`} className="btn-ghost w-full">직원 상세로 →</a>
          </DocCard>
        </div>
      ) : (
        <p className="text-sm text-slate-400 py-6 text-center">직원을 선택하면 해당 직원의 증명서와 계약서 발급 메뉴가 표시됩니다.</p>
      )}
      {selected && certOpen && <LeaveCertForm key={`leave-cert-${selected.id}`} employeeId={selected.id} employeeName={selected.name} />}
    </div>
  );
}

function DocCard({ title, desc, children }: { title: string; desc: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="border border-slate-200 rounded-xl p-4 flex flex-col">
      <div className="font-semibold text-sm text-slate-800">{title}</div>
      <div className="text-xs text-slate-400 mt-1 mb-3 flex-1">{desc}</div>
      {children}
    </div>
  );
}
