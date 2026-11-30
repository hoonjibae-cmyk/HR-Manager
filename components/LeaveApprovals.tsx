"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ymd } from "@/lib/format";
import { LEAVE_TYPE_LABEL } from "@/lib/constants";
import { Pill } from "@/components/ui";

interface Req {
  id: number;
  startDate: string;
  endDate: string;
  days: number;
  leaveType: string;
  reason: string | null;
  workPlan: string | null;
  source: string;
  /** PRE_PENDING(중간결재 대기)이면 배지로 표시 — 지금 누구 손에 있는지 보여야 한다 */
  status: string;
  /** 잔여 초과 동의 신청이면 승인 뒤 잔여(음수) — 모르고 승인하지 않게 표시한다 */
  overdraftAfter?: number | null;
  /** 그 초과가 다음 연차기간 기준이면 그 기간 첫날(YYYY-MM-DD) — 「승인 시 N일」이 어느 기간의 잔여인지 */
  overdraftNextStart?: string | null;
  /**
   * **다음 연차기간의 연차를 쓰는 신청**이면 그 기간 첫날·발생 일수·승인 시 그 기간 잔여.
   * 초과 사용이 아니라 동의 없이 접수된 건이다 — 현재 잔여만 보고 초과로 읽지 않게 표시한다.
   */
  next?: { start: string; grant: number; after: number } | null;
  /** 휴가일 전에 발생하는 연차(1년 미만의 월 개근분)를 넣어 판정한 신청 */
  accrual?: { dates: string[]; accrued: number; after: number; at: string | null } | null;
  employee: { name: string; department: string | null };
}

export default function LeaveApprovals({ requests }: { requests: Req[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<number | null>(null);

  async function decide(id: number, action: "approve" | "reject") {
    if (action === "reject" && !confirm("이 연차 신청을 반려하시겠습니까?")) return;
    setBusy(id);
    const res = await fetch(`/api/leave/requests/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    setBusy(null);
    if (res.ok) router.refresh();
    else alert("처리 실패: " + (await res.json().catch(() => ({}))).error);
  }

  /** 잘못 만든 신청 정리 — 승인 전 신청만 지울 수 있다 */
  async function remove(id: number) {
    if (!confirm("이 신청을 목록에서 지웁니다. 되돌릴 수 없습니다. 계속할까요?")) return;
    setBusy(id);
    const res = await fetch(`/api/leave/requests/${id}`, { method: "DELETE" });
    setBusy(null);
    if (res.ok) router.refresh();
    else alert("삭제 실패: " + (await res.json().catch(() => ({}))).error);
  }

  if (requests.length === 0)
    return <p className="text-sm text-slate-400 py-6 text-center">승인 대기 중인 연차 신청이 없습니다.</p>;

  return (
    <table className="w-full text-sm">
      <thead className="bg-slate-50">
        <tr>
          <th className="th">직원</th>
          <th className="th">기간</th>
          <th className="th">일수</th>
          <th className="th">종류</th>
          <th className="th">사유</th>
          <th className="th">업무조치사항</th>
          <th className="th">경로</th>
          <th className="th text-right">처리</th>
        </tr>
      </thead>
      <tbody>
        {requests.map((r) => (
          <tr key={r.id}>
            <td className="td font-semibold whitespace-nowrap">
              {r.employee.name}
              {r.status === "PRE_PENDING" && (
                <span
                  className="ml-1.5 text-[11px] font-normal text-amber-600"
                  title="부서 중간결재자의 확인을 기다리는 중입니다. 여기서 승인하면 중간결재를 건너뛰고 바로 반영됩니다."
                >
                  중간결재 대기
                </span>
              )}
            </td>
            <td className="td tnum whitespace-nowrap">
              {ymd(r.startDate)}
              {r.days > 1 ? ` ~ ${ymd(r.endDate)}` : ""}
            </td>
            <td className="td tnum">
              {r.days}일
              {r.overdraftAfter != null && (
                <a
                  href={`/api/leave/requests/${r.id}/overdraft-consent`}
                  target="_blank"
                  rel="noopener"
                  className="block text-[11px] font-normal text-red-600 hover:underline"
                  title="잔여 연차를 넘는 신청입니다. 신청자가 퇴직 시 초과분을 퇴직월 급여에서 공제하는 데 동의했습니다. 눌러서 동의 기록 보기"
                >
                  {r.overdraftNextStart ? `다음 연차기간(${r.overdraftNextStart}~) ` : ""}잔여 초과 · 승인 시{" "}
                  {r.overdraftAfter}일 ↗
                </a>
              )}
              {r.next && (
                <span
                  className={`block text-[11px] font-normal whitespace-nowrap ${
                    r.next.after < 0 ? "text-red-600" : "text-sky-700"
                  }`}
                  title={
                    `휴가 시작일이 다음 연차기간에 들어, ${r.next.start} 에 새로 발생하는 연차 ${r.next.grant}일에서 차감됩니다. ` +
                    (r.next.after < 0
                      ? "접수 뒤 그 기간의 사용이 늘어 발생분을 넘게 됐습니다 — 승인 전에 확인하세요."
                      : "현재 잔여와 무관하고 초과 사용이 아닙니다.")
                  }
                >
                  다음 연차기간({r.next.start}~) 연차 · 승인 시 그 기간 잔여 {r.next.after}일
                  {r.next.after < 0 && " — 발생분 초과, 확인 필요"}
                </span>
              )}
              {r.accrual && (
                <span
                  className={`block text-[11px] font-normal whitespace-nowrap ${
                    r.accrual.after < 0 ? "text-red-600" : "text-sky-700"
                  }`}
                  title={
                    `휴가일 전에 발생하는 연차(${r.accrual.dates.join("·")} ${r.accrual.accrued}일)를 넣어 판정했습니다. ` +
                    (r.accrual.after < 0
                      ? "그래도 넘습니다 — 승인 전에 확인하세요."
                      : "휴가일에는 이미 발생해 있는 연차라, 현재 잔여보다 많아도 초과 사용이 아닙니다.") +
                    (r.accrual.at ? ` (뒤에 이미 잡혀 있는 ${r.accrual.at} 휴가까지 본 수치)` : "")
                  }
                >
                  {r.accrual.dates.join("·")} 발생 {r.accrual.accrued}일 반영 · 승인 시 {r.accrual.after}일
                  {r.accrual.after < 0 && " — 확인 필요"}
                </span>
              )}
            </td>
            <td className="td whitespace-nowrap">{LEAVE_TYPE_LABEL[r.leaveType] ?? r.leaveType}</td>
            {/* 사유·업무조치는 글이 길어질 수 있어 최소 폭을 준다 — 좁은 화면에서 한 글자씩 세로로 꺾이지 않게 */}
            <td className="td text-slate-500 min-w-[8rem] break-keep">{r.reason ?? "-"}</td>
            <td className="td text-slate-500 whitespace-pre-line min-w-[8rem] break-keep">{r.workPlan || "-"}</td>
            <td className="td"><Pill kind={r.source === "SLACK" ? "INCENTIVE" : "DRAFT"}>{r.source}</Pill></td>
            <td className="td text-right">
              <div className="flex gap-1 justify-end">
                <button className="btn-primary py-1 px-2.5 text-xs" onClick={() => decide(r.id, "approve")} disabled={busy === r.id}>승인</button>
                <button className="btn-ghost py-1 px-2.5 text-xs" onClick={() => decide(r.id, "reject")} disabled={busy === r.id}>반려</button>
                <button className="btn-ghost py-1 px-2.5 text-xs text-red-600" onClick={() => remove(r.id)} disabled={busy === r.id} title="잘못 만든 신청 정리">삭제</button>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
