"use client";

import { useCallback, useEffect, useState } from "react";

interface Target {
  employeeId: number;
  name: string;
  scope: "ACADEMY" | "OWN";
  key: string;
  received: boolean;
  count: number | null;
  found: boolean | null;
  basis: string;
  fetchedAt: string | null;
  fetchedBy: string;
  students: Array<{ studentId: number; name: string; className?: string; school?: string }> | null;
}
interface Status {
  year: number;
  month: number;
  asOf: string;
  ready: boolean;
  targets: Target[];
}

const kst = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" }) : "";

/**
 * 학생카드 15일자 인원 — 인원 산정 방식이 "매월 15일 현재 인원" 인 인센티브 계약이 그 달에 있을 때만 보인다.
 * 받아 둔 인원과 명단을 보여 주고, 사람이 눌러 다시 받을 수 있다(바뀌면 그 사람 급여를 다시 산정한다).
 */
export default function HeadcountButton({
  year,
  month,
  disabled,
  reloadKey,
  onChanged,
}: {
  year: number;
  month: number;
  disabled?: boolean;
  /** 급여 목록을 다시 읽을 때마다 바뀌는 값 — 상태도 함께 다시 읽는다 */
  reloadKey?: unknown;
  onChanged: () => void | Promise<void>;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [shown, setShown] = useState<string | null>(null);

  const read = useCallback(async () => {
    const res = await fetch(`/api/payroll/headcount?year=${year}&month=${month}`).catch(() => null);
    const j: Status | null = res?.ok ? await res.json().catch(() => null) : null;
    // 늦게 온 다른 달의 응답으로 덮지 않는다
    if (!j || (j.year === year && j.month === month)) setStatus(j);
  }, [year, month]);

  // 달을 바꾸면 비우고 닫는다 — 다른 달의 인원이 잠깐이라도 남아 보이지 않게
  useEffect(() => {
    setStatus(null);
    setNote(null);
    setOpen(false);
    setShown(null);
  }, [year, month]);
  // 급여 목록을 다시 읽을 때는 **비우지 않고** 새로 읽기만 한다 — 비우면 열려 있던 창이 닫힌다
  useEffect(() => {
    read();
  }, [read, reloadKey]);

  if (!status || status.targets.length === 0) return null;
  const missing = status.targets.filter((t) => !t.received).length;
  const day = Number(status.asOf.slice(8, 10));

  async function fetchAgain() {
    if (
      !confirm(
        `학생카드에서 ${month}월 ${day}일자 인원을 다시 받아 옵니다.\n` +
          `인원이 달라지면 이미 산정해 둔(발송 전) 급여를 그 직원만 다시 산정합니다.`
      )
    )
      return;
    setBusy(true);
    setNote(null);
    const res = await fetch("/api/payroll/headcount", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ year, month }),
    }).catch(() => null);
    const j = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) {
      setNote({ ok: false, text: j.error || "학생카드에서 인원을 받지 못했습니다." });
      return;
    }
    setNote({
      ok: true,
      text: j.message + (j.recalculated ? ` · 급여 ${j.recalculated}명 다시 산정` : ""),
    });
    await read();
    await onChanged();
  }

  return (
    <>
      <button
        className="btn-outline"
        onClick={() => setOpen(true)}
        disabled={disabled}
        title={`인센티브를 ${month}월 ${day}일 현재 인원으로 산정하는 계약의 학생 수 — 학생카드에서 받아 온 값입니다`}
      >
        👥 학생카드 {day}일자 인원
        {missing > 0 && (
          <span className="ml-1 rounded-full bg-amber-100 px-1.5 text-[10px] font-bold text-amber-700">미수신 {missing}</span>
        )}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => !busy && setOpen(false)}
        >
          <div className="card w-full max-w-2xl p-5 bg-white max-h-[85vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-slate-800 mb-1 break-keep">
              👥 학생카드 {day}일자 인원 — {year}년 {month}월
            </h3>
            <p className="text-xs text-slate-500 mb-3 break-keep">
              인원 산정 방식이 「매월 {day}일 현재 인원」인 인센티브 계약은 이 숫자로 그 달 인센티브를 산정합니다. {day}일이 지나면
              자동으로 받아 오고, 받아 둔 값은 «다시 받아 오기» 를 누를 때만 바뀝니다. 누구를 세는지는 학생카드의 기준을 따릅니다.
            </p>

            {!status.ready && (
              <p className="mb-3 rounded bg-slate-50 px-3 py-2 text-sm text-slate-600 break-keep">
                {month}월 {day}일이 지난 뒤({month}월 {day + 1}일부터) 받아 올 수 있습니다. 당일의 인원은 그날 입·퇴원 처리가 끝나기 전이라
                아직 움직입니다.
              </p>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-500 border-b">
                    <th className="py-1.5 pr-3 whitespace-nowrap">직원</th>
                    <th className="py-1.5 pr-3 whitespace-nowrap">대상</th>
                    <th className="py-1.5 pr-3 whitespace-nowrap text-right">인원</th>
                    <th className="py-1.5 whitespace-nowrap">받은 때</th>
                  </tr>
                </thead>
                <tbody>
                  {status.targets.map((t) => (
                    <tr key={t.employeeId} className="border-b last:border-0 align-top">
                      <td className="py-2 pr-3 whitespace-nowrap font-medium">{t.name}</td>
                      <td className="py-2 pr-3 whitespace-nowrap">{t.scope === "ACADEMY" ? "학원 전체 재원생" : "담당 원생"}</td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap">
                        {t.received ? (
                          <b>{t.count?.toLocaleString("ko-KR")}명</b>
                        ) : (
                          <span className="text-amber-700">미수신</span>
                        )}
                      </td>
                      <td className="py-2 text-xs text-slate-500">
                        {t.received ? (
                          <>
                            <span className="whitespace-nowrap">
                              {kst(t.fetchedAt)} · {t.fetchedBy}
                            </span>
                            {t.found === false && (
                              <span className="block text-red-600 break-keep">
                                학생카드에 이 이름의 담임이 없습니다 — 성명이 학생카드의 담임 이름과 같은지 확인하세요.
                              </span>
                            )}
                            {t.basis && <span className="block break-keep">{t.basis}</span>}
                            {t.students && t.students.length > 0 && (
                              <button
                                type="button"
                                className="text-indigo-700 hover:underline"
                                onClick={() => setShown(shown === t.key ? null : t.key)}
                              >
                                {shown === t.key ? "명단 접기" : `명단 ${t.students.length}명 보기`}
                              </button>
                            )}
                            {shown === t.key && t.students && (
                              <span className="mt-1 block max-h-48 overflow-auto rounded bg-slate-50 p-2 text-slate-700">
                                {t.students.map((s) => (
                                  <span key={s.studentId} className="block whitespace-nowrap">
                                    {s.name}
                                    {s.className ? ` · ${s.className}` : ""}
                                    {s.school ? ` · ${s.school}` : ""}
                                  </span>
                                ))}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="break-keep">직접 넣은 학생 수로 산정됩니다</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {note && (
              <p className={`mt-3 rounded px-3 py-2 text-sm break-keep ${note.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
                {note.text}
              </p>
            )}

            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button className="btn-outline" onClick={() => setOpen(false)} disabled={busy}>
                닫기
              </button>
              <button className="btn-primary" onClick={fetchAgain} disabled={busy || !status.ready}>
                {busy ? "받아 오는 중…" : missing === status.targets.length ? "학생카드에서 받아 오기" : "다시 받아 오기"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
