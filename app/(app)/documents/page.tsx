import { prisma } from "@/lib/db";
import { PageHeader, Pill } from "@/components/ui";
import DocHub from "@/components/DocHub";
import { DOCUMENT_TYPE_LABEL } from "@/lib/constants";
import { bizIncomeConfirmApplies, bizIncomeFinalBlock } from "@/lib/insured-wage";
import { ymd,kstTodayYmd } from "@/lib/format";
import { personnelFormContract,personnelContractSelect } from '@/lib/personnel-form-contract';
import { certHours } from "@/lib/work-schedule-text";

export const dynamic = "force-dynamic";

export default async function DocumentsPage({searchParams}:{searchParams:{employeeId?:string;doc?:string}}) {
  const today=kstTodayYmd();
  const [employees, docs] = await Promise.all([
    prisma.employee.findMany({orderBy:[{active:'desc'},{empNo:'asc'}],select:{id:true,name:true,department:true,position:true,active:true,hireDate:true,resignDate:true,incomeType:true,payScheme:true,isContractor:true,ratioEmployee:true,schedule:true,contracts:{where:{status:{not:'DRAFT'}},select:{...personnelContractSelect,incomeType:true}}}}),
    prisma.document.findMany({
      orderBy: { createdAt: "desc" },
      take: 30,
      include: { employee:{select:{name:true}} },
    }),
  ]);

  return (
    <div>
      <PageHeader
        title="문서 발급"
        desc="사직서·계약해지 요청서·휴직신청서·복직신청서 양식을 출력하고 각종 증명서와 휴가 사용 확인서를 PDF로 발급합니다."
      />

      <div className="mb-6">
        <DocHub
          today={today}
          initialEmployeeId={searchParams.employeeId}
          initialDoc={searchParams.doc}
          employees={employees.map((e) => {
            // 퇴사(예정)일 무렵의 계약(퇴직자는 마지막 계약, 퇴사 예정자는 지금 계약) — 계약 종료 시 확인서의 판정 기준.
            // 서버(genBizIncomeConfirm)·직원 상세와 같은 기준일이다(bizIncomeFinalAsOf).
            const ctx = personnelFormContract(e, today);
            const atDeparture = e.contracts.find((c) => c.id === ctx.contractId);
            return {
              id: e.id,
              name: e.name,
              department: e.department,
              position: e.position,
              active: e.active,
              incomeType: e.incomeType,
              resignDate: e.resignDate?.toISOString() ?? null,
              contractor: ctx.contractor,
              bizConfirm: bizIncomeConfirmApplies(e),
              // 재직증명서에 근로시간이 어떻게 적히는가 — 서식과 같은 판정(근로시간 / 위탁 = 업무 수행 일정 / 근로시간표 없음)
              certHours: certHours(e).kind,
              // 계약 종료 시 3.3% 확인서 — 퇴사(예정)일이 정해진 3.3% 근로계약자만(v1.76.0)
              bizFinal:
                !bizIncomeFinalBlock(e) &&
                bizIncomeConfirmApplies({ ...ctx.terms, incomeType: atDeparture?.incomeType ?? e.incomeType }),
            };
          })}
        />
      </div>

      <div className="card overflow-x-auto">
        <div className="px-5 py-3 border-b border-slate-100 font-bold text-slate-800">최근 발급 이력</div>
        {docs.length === 0 ? (
          <p className="text-sm text-slate-400 py-8 text-center">발급 이력이 없습니다.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="th">문서</th>
                <th className="th">종류</th>
                <th className="th">대상</th>
                <th className="th">발급일시</th>
              </tr>
            </thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id}>
                  <td className="td font-medium">{d.title}</td>
                  <td className="td"><Pill>{DOCUMENT_TYPE_LABEL[d.type] ?? d.type}</Pill></td>
                  <td className="td">{d.employee?.name ?? "-"}</td>
                  <td className="td tnum text-slate-400">{ymd(d.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
