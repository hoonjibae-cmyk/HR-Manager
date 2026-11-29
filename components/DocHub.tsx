"use client";

import { useState } from "react";
import DocButton from "@/components/DocButton";

interface Emp {
  id: number;
  name: string;
  department: string | null;
  position: string | null;
  /** 위탁계약(프리랜서) — 해촉증명서는 이쪽에만 발급된다 */
  contractor?: boolean;
  /** 3.3%(사업소득)로 진행하는 근로계약자 — 사업소득세 신청 확인서는 이쪽에만 발급된다(위탁계약자 제외) */
  bizConfirm?: boolean;
}

export default function DocHub({ employees }: { employees: Emp[] }) {
  const [empId, setEmpId] = useState<string>("");
  const selected = employees.find((e) => String(e.id) === empId);

  return (
    <div className="card p-5">
      <h2 className="font-bold text-slate-800 mb-4">문서 발급</h2>
      <div className="mb-4 max-w-xs">
        <label className="label">직원 선택</label>
        <select className="input" value={empId} onChange={(e) => setEmpId(e.target.value)}>
          <option value="">직원을 선택하세요</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name} · {e.department} {e.position}
            </option>
          ))}
        </select>
      </div>

      {selected ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <DocCard title="신규입사 패키지" desc="근로계약서 + 복무서약서 + 개인정보동의서 + 임금공제동의서">
            <DocButton endpoint="/api/documents/newhire" body={{ employeeId: selected.id }} label="발급" className="btn-primary w-full" />
          </DocCard>
          <DocCard title="재직증명서" desc="용도 입력 후 발급">
            <DocButton endpoint="/api/documents/cert" body={{ employeeId: selected.id, type: "CERT_EMPLOYMENT" }} label="발급" className="btn-outline w-full" promptPurpose />
          </DocCard>
          <DocCard title="경력증명서" desc="근무이력 증명">
            <DocButton endpoint="/api/documents/cert" body={{ employeeId: selected.id, type: "CERT_CAREER" }} label="발급" className="btn-outline w-full" promptPurpose />
          </DocCard>
          {/* 해촉증명서는 위탁계약(프리랜서) 전용 — 근로자에게 보이면 잘못 발급된다.
              서버도 같은 판정으로 다시 막는다(위탁이 아니거나 퇴사일이 없으면 거부). */}
          {selected.contractor && (
            <DocCard title="해촉증명서" desc="위탁계약 종료 증명 — 퇴사(해촉)일 입력 후 발급">
              <DocButton endpoint="/api/documents/cert" body={{ employeeId: selected.id, type: "CERT_RELEASE" }} label="발급" className="btn-outline w-full" promptPurpose />
            </DocCard>
          )}
          {/* 사업소득세(3.3%) 신청 확인서 — 3.3% 로 진행하는 근로계약자 전용(위탁계약 강사 제외).
              서버도 같은 판정(bizIncomeConfirmApplies)으로 다시 막는다 */}
          {selected.bizConfirm && (
            <DocCard title="3.3% 확인서 (계약 중 재확인)" desc="사업소득세(3.3%) 원천징수가 본인의 요청임을 계약 중간에 다시 확인">
              <DocButton
                endpoint="/api/documents/biz-income-confirm"
                body={{ employeeId: selected.id, variant: "RECONFIRM" }}
                label="발급"
                className="btn-outline w-full"
              />
            </DocCard>
          )}
          <DocCard title="계약서 (개별)" desc="직원 상세 → 계약 이력에서 발급">
            <a href={`/employees/${selected.id}`} className="btn-ghost w-full">직원 상세로 →</a>
          </DocCard>
        </div>
      ) : (
        <p className="text-sm text-slate-400 py-6 text-center">직원을 선택하면 발급 가능한 문서가 표시됩니다.</p>
      )}
    </div>
  );
}

function DocCard({ title, desc, children }: { title: string; desc: string; children: React.ReactNode }) {
  return (
    <div className="border border-slate-200 rounded-xl p-4 flex flex-col">
      <div className="font-semibold text-sm text-slate-800">{title}</div>
      <div className="text-xs text-slate-400 mt-1 mb-3 flex-1">{desc}</div>
      {children}
    </div>
  );
}
