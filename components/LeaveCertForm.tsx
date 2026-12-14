"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { openPdfTab, closePdfTab, deliverPdf } from "@/lib/open-pdf";
import { decodeHeaderJson } from "@/lib/header-json";
import {
  LEAVE_CERT_DEFAULT_PURPOSE,
  LEAVE_CERT_LABEL,
  LEAVE_CERT_TEXT_MAX,
  LEAVE_CERT_TIME_MAX,
  certDateLabel,
  certRowLine,
  certRows,
  certTotals,
  daysLabel,
  leaveCertInputError,
  leaveCertTitle,
  pickCertDays,
  totalsLabel,
  type LeaveCertDay,
  type LeaveCertPick,
  type LeaveCertRow,
} from "@/lib/leave-certificate";

interface Issued {
  id: number;
  issuedAt: string;
  serial: string;
  title: string;
  totalsLabel: string;
  submitTo: string | null;
  purpose: string;
  rows: LeaveCertRow[];
}
interface Data {
  employee: { id: number; name: string };
  today: string;
  days: LeaveCertDay[];
  issued: Issued[];
  /** 본인 슬랙 안내를 보낼 수 있는가 — SEND 가 아니면 못 보내는 까닭 */
  slack: "SEND" | "OFF" | "NOT_LINKED" | "NOT_CONFIGURED" | "NO_LINK";
  /** 법인 인감이 등록돼 있는가 */
  stamp: boolean;
}

const SLACK_OFF_REASON: Record<string, string> = {
  NOT_LINKED: "이 직원은 슬랙 연동이 없어 보낼 수 없습니다 — 발급된 PDF 를 직접 전달해 주세요.",
  NOT_CONFIGURED: "슬랙이 연결돼 있지 않아 보낼 수 없습니다 — 발급된 PDF 를 직접 전달해 주세요.",
  NO_LINK: "본인용 링크를 만들 수 없어(서버 설정 필요) 보낼 수 없습니다 — 발급된 PDF 를 직접 전달해 주세요.",
};

/** 처음 보여 주는 줄 수 — 나머지는 '이전 기록 더 보기' 로 편다 */
const FIRST_ROWS = 12;

const kstDate = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600000).toISOString().slice(0, 10);

/**
 * 휴가 사용 확인서(연차·반차 사용 증빙) 발급 폼 — 문서 발급 화면.
 *
 * 관리자가 고르는 것은 **어느 휴가일을 넣을지**와 제출처·용도·반차 사용시간뿐이다. 날짜·종류·일수는 서버가 휴가 기록에서
 * 다시 읽는다(화면은 열쇠만 보낸다). 고를 수 없는 날(승인 대기·취소 요청·앞날)은 **까닭과 함께** 흐리게 남긴다 —
 * 목록에서 사라지면 '왜 그 휴가가 없지' 를 알 수 없다.
 *
 * 미리보기를 따로 두지 않는다 — 인감이 찍힌 확인서가 발급 기록 없이 나오는 길이 된다. 대신 누르기 전에
 * 무엇이 적히는지 확인창에 그대로 늘어놓는다.
 */
export default function LeaveCertForm({ employeeId, employeeName }: { employeeId: number; employeeName: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [times, setTimes] = useState<Record<string, string>>({});
  const [submitTo, setSubmitTo] = useState("");
  const [purpose, setPurpose] = useState(LEAVE_CERT_DEFAULT_PURPOSE);
  const [notify, setNotify] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const res = await fetch(`/api/documents/leave-cert?employeeId=${employeeId}`, { cache: "no-store" });
      if (!res.ok) {
        setLoadError((await res.text()) || "휴가 기록을 불러오지 못했습니다.");
        return;
      }
      setData(await res.json());
    } catch {
      setLoadError("휴가 기록을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
    }
  }, [employeeId]);

  useEffect(() => {
    load();
  }, [load]);

  const byKey = useMemo(() => new Map((data?.days ?? []).map((d) => [d.key, d])), [data]);

  /** 서버에 보내는 것 — 열쇠, 그리고 반차면 사용시간(칸에 적힌 그대로. 비우면 사용시간 없이 나간다) */
  const picks: LeaveCertPick[] = useMemo(
    () =>
      picked.map((key) => {
        const d = byKey.get(key);
        return d?.half ? { key, time: times[key] ?? d.time ?? "" } : { key };
      }),
    [picked, times, byKey]
  );
  // 서버와 같은 함수로 미리 본다 — 화면이 통과시킨 것을 서버가 거절하지 않게
  const checked = useMemo(() => (data && picks.length ? pickCertDays(data.days, picks) : null), [data, picks]);
  const inputError = picks.length ? leaveCertInputError({ count: picks.length, submitTo, purpose }) : null;
  const problem = checked && !checked.ok ? checked.error : inputError;
  const ready = !!checked && checked.ok && !problem;
  const rows = checked?.ok ? certRows(checked.days) : [];
  const total = checked?.ok ? totalsLabel(certTotals(checked.days)) : "";

  const canNotify = data?.slack === "SEND";
  const selectable = (data?.days ?? []).filter((d) => d.selectable);
  const visible = showAll ? data?.days ?? [] : (data?.days ?? []).slice(0, FIRST_ROWS);
  const hidden = (data?.days.length ?? 0) - visible.length;
  /** 여러 날짜리 신청 — 그 신청의 첫 줄에 '모두 선택' 을 둔다 */
  const firstOfRequest = useMemo(() => {
    const seen = new Set<number>();
    const first = new Set<string>();
    for (const d of data?.days ?? []) {
      if (d.requestId == null || seen.has(d.requestId)) continue;
      seen.add(d.requestId);
      first.add(d.key);
    }
    return first;
  }, [data]);
  const sameRequest = (d: LeaveCertDay) =>
    d.requestId == null ? [] : selectable.filter((x) => x.requestId === d.requestId).map((x) => x.key);

  const toggle = (key: string, on: boolean) => {
    setNotice("");
    setError("");
    setPicked((p) => (on ? (p.includes(key) ? p : [...p, key]) : p.filter((k) => k !== key)));
  };

  async function issue() {
    if (!data || !checked?.ok || problem) return;
    const send = canNotify && notify;
    // 확인은 **탭을 열기 전에** 받는다 — confirm 은 동기라 클릭의 흐름이 유지되고, 취소했을 때 빈 탭이 남지 않는다
    const lines = [
      `${leaveCertTitle(checked.days)}를 발급합니다.`,
      "",
      `대상: ${data.employee.name}`,
      ...rows.map((r) => `· ${certRowLine(r)}`),
      `합계: ${total}`,
      ...(submitTo.trim() ? [`제출처: ${submitTo.trim()}`] : []),
      `용도: ${purpose.trim() || LEAVE_CERT_DEFAULT_PURPOSE}`,
      "",
      data.stamp ? "법인 인감이 찍혀 발급됩니다." : "등록된 법인 인감이 없어 (직인) 글자로 발급됩니다.",
      send ? "발급하면 본인 슬랙 DM 으로 안내가 갑니다." : "본인 슬랙으로는 보내지 않습니다.",
      "",
      "계속할까요?",
    ];
    if (!window.confirm(lines.join("\n"))) return;

    const win = openPdfTab(LEAVE_CERT_LABEL); // ← fetch 보다 먼저
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/documents/leave-cert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId, items: picks, submitTo, purpose, notifySlack: send }),
      });
      if (!res.ok) {
        closePdfTab(win);
        setError((await res.text()) || "확인서를 발급하지 못했습니다.");
        return;
      }
      let info: { serial?: string; message?: string | null } = {};
      try {
        const raw = res.headers.get("X-Doc-Notice");
        if (raw) info = decodeHeaderJson(raw);
      } catch {
        /* 안내를 못 읽어도 발급은 됐다 */
      }
      await deliverPdf(win, res, LEAVE_CERT_LABEL);
      setNotice(
        [`발급했습니다${info.serial ? ` (발급번호 ${info.serial})` : ""}.`, info.message].filter(Boolean).join(" ")
      );
      setPicked([]);
      setTimes({});
      load();
    } catch (e: any) {
      closePdfTab(win);
      setError("확인서를 발급하지 못했습니다: " + (e?.message ?? "네트워크 오류"));
    } finally {
      setBusy(false);
    }
  }

  async function reopen(doc: Issued) {
    const win = openPdfTab(doc.title); // ← fetch 보다 먼저
    try {
      const res = await fetch(`/api/documents/leave-cert?id=${doc.id}`, { cache: "no-store" });
      if (!res.ok) {
        closePdfTab(win);
        setError((await res.text()) || "확인서를 열지 못했습니다.");
        return;
      }
      await deliverPdf(win, res, doc.title);
    } catch {
      closePdfTab(win);
      setError("확인서를 열지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
    }
  }

  return (
    <section className="border border-slate-200 rounded-xl p-4 mt-5" aria-label={LEAVE_CERT_LABEL}>
      <h3 className="font-semibold text-slate-800 break-keep">{LEAVE_CERT_LABEL} — 연차·반차 사용 증빙</h3>
      <p className="text-xs text-slate-500 mt-1 break-keep">
        보험사 등에 내는 확인서입니다. <b>휴가 기록에 있는 사용일</b>만 넣을 수 있고(승인 대기·취소 요청 중·아직 지나지 않은
        날짜 제외), 사유는 문서에 적히지 않습니다.
      </p>

      {loadError && (
        <p role="alert" className="text-sm text-red-600 mt-3">
          {loadError}{" "}
          <button type="button" className="underline" onClick={load}>
            다시 불러오기
          </button>
        </p>
      )}
      {!data && !loadError && <p className="text-sm text-slate-400 mt-4">{employeeName}님의 휴가 기록을 불러오는 중…</p>}

      {data && (
        <>
          <div className="mt-4">
            <div className="label">확인서에 넣을 휴가 사용일</div>
            {data.days.length === 0 ? (
              <p className="text-sm text-slate-400 py-4 break-keep">
                휴가 사용 기록이 없습니다. 기록에 없는 휴가는 연차 관리의 <b>+ 연차 반영</b>으로 먼저 남긴 뒤 발급할 수 있습니다.
              </p>
            ) : (
              <ul className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                {visible.map((d) => {
                  const on = picked.includes(d.key);
                  const group = firstOfRequest.has(d.key) ? sameRequest(d) : [];
                  return (
                    <li
                      key={d.key}
                      className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 ${d.selectable ? "" : "bg-slate-50"}`}
                    >
                      <label
                        className={`flex items-center gap-2 text-sm whitespace-nowrap ${d.selectable ? "text-slate-800" : "text-slate-400"}`}
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={!d.selectable || busy}
                          onChange={(e) => toggle(d.key, e.target.checked)}
                        />
                        <span className="tnum font-medium">{certDateLabel(d.date, d.date)}</span>
                        <span>
                          {d.kindLabel} {daysLabel(d.days)}
                        </span>
                      </label>
                      {d.half && d.selectable && (
                        <label className="flex items-center gap-1.5 text-xs text-slate-500 whitespace-nowrap">
                          사용시간
                          <input
                            className="input !py-1 !w-36"
                            value={times[d.key] ?? d.time ?? ""}
                            maxLength={LEAVE_CERT_TIME_MAX}
                            placeholder="예: 14시~18시"
                            aria-label={`${d.date} 반차 사용시간`}
                            disabled={busy}
                            onChange={(e) => {
                              const v = e.target.value;
                              setTimes((t) => ({ ...t, [d.key]: v }));
                            }}
                          />
                        </label>
                      )}
                      {/* 좁은 화면에서는 한 줄을 통째로 쓴다 — 옆에 끼우면 한두 글자만 남는다.
                          직접 반영·가져오기의 메모는 스스로 어디서 왔는지 적고 있어 이름표를 또 붙이지 않는다 */}
                      <span
                        className="text-xs text-slate-400 min-w-0 truncate basis-full pl-6 sm:basis-0 sm:flex-1 sm:pl-0"
                        title={d.memo ?? undefined}
                      >
                        {d.source === "REQUEST" ? `신청서${d.memo ? ` · ${d.memo}` : ""}` : d.memo ?? "관리자 반영"}
                      </span>
                      {group.length > 1 && !group.every((k) => picked.includes(k)) && (
                        <button
                          type="button"
                          className="text-xs text-brand-700 hover:underline whitespace-nowrap"
                          disabled={busy}
                          onClick={() => {
                            setNotice("");
                            setError("");
                            setPicked((p) => [...p, ...group.filter((k) => !p.includes(k))]);
                          }}
                        >
                          이 신청의 {group.length}일 모두 선택
                        </button>
                      )}
                      {!d.selectable && d.blocked && (
                        <span className="basis-full text-xs text-amber-700 break-keep pl-6">{d.blocked}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {hidden > 0 && (
              <button type="button" className="text-xs text-brand-700 hover:underline mt-2" onClick={() => setShowAll(true)}>
                이전 기록 더 보기 ({hidden}건)
              </button>
            )}
            <p className="text-xs text-slate-400 mt-2 break-keep">
              줄마다 적힌 사유·메모는 어느 휴가인지 알아보라고 이 화면에만 보입니다. 반차의 사용시간은 비우면 문서에 「반차 0.5일」만
              적힙니다.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-3 mt-4">
            <label className="label" htmlFor={`cert-submit-${employeeId}`}>
              제출처 (선택)
              <input
                id={`cert-submit-${employeeId}`}
                className="input mt-1"
                value={submitTo}
                maxLength={LEAVE_CERT_TEXT_MAX}
                placeholder="예: ○○손해보험 보상팀"
                disabled={busy}
                onChange={(e) => setSubmitTo(e.target.value)}
              />
              <span className="block font-normal text-slate-400 mt-1 break-keep">비우면 문서에 제출처 줄이 생기지 않습니다.</span>
            </label>
            <label className="label" htmlFor={`cert-purpose-${employeeId}`}>
              용도
              <input
                id={`cert-purpose-${employeeId}`}
                className="input mt-1"
                value={purpose}
                maxLength={LEAVE_CERT_TEXT_MAX}
                placeholder={LEAVE_CERT_DEFAULT_PURPOSE}
                disabled={busy}
                onChange={(e) => setPurpose(e.target.value)}
              />
              <span className="block font-normal text-slate-400 mt-1 break-keep">
                비우면 「{LEAVE_CERT_DEFAULT_PURPOSE}」으로 적힙니다. 예: 보험금 청구용
              </span>
            </label>
          </div>

          <div className="mt-4 space-y-1.5">
            <label className={`flex items-start gap-2 text-sm ${canNotify ? "text-slate-700" : "text-slate-400"}`}>
              <input
                type="checkbox"
                className="mt-0.5"
                checked={canNotify && notify}
                disabled={!canNotify || busy}
                onChange={(e) => setNotify(e.target.checked)}
              />
              <span className="break-keep">
                발급하면 본인 슬랙 DM 으로 보내기
                <span className="block text-xs text-slate-400">
                  {canNotify
                    ? "본인에게 안내와 버튼이 가고, 버튼을 누르면 15분짜리 본인 전용 링크로 PDF 를 받습니다(PDF 파일은 슬랙에 올라가지 않습니다)."
                    : SLACK_OFF_REASON[data.slack] ?? "지금은 보낼 수 없습니다."}
                </span>
              </span>
            </label>
            <p className={`text-xs break-keep ${data.stamp ? "text-slate-500" : "text-amber-700"}`}>
              {data.stamp
                ? "법인 인감이 등록돼 있어 대표이사 이름 옆에 자동으로 찍힙니다."
                : "등록된 법인 인감이 없습니다 — (직인) 글자로 발급됩니다. 설정 → 법인 인감(직인)에서 등록하면 자동으로 찍힙니다."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 mt-4">
            <button type="button" className="btn-primary" disabled={!ready || busy} onClick={issue}>
              {busy ? "발급 중…" : "확인서 발급"}
            </button>
            <p className="text-xs text-slate-500 break-keep">
              {ready ? (
                <>
                  <b>{total}</b> · {rows.length}줄 — 누르면 적힐 내용을 한 번 더 보여 줍니다.
                </>
              ) : picks.length === 0 ? (
                "넣을 휴가 사용일을 골라 주세요."
              ) : (
                ""
              )}
            </p>
          </div>
          {problem && (
            <p role="alert" className="text-sm text-red-600 mt-2 break-keep">
              {problem}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-600 mt-2 break-keep">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="text-sm text-emerald-700 mt-2 break-keep">
              {notice}
            </p>
          )}

          {data.issued.length > 0 && (
            <div className="mt-5 pt-4 border-t border-slate-100">
              <div className="label">최근 발급한 확인서</div>
              <ul className="space-y-1.5">
                {data.issued.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600">
                    <span className="tnum whitespace-nowrap">{kstDate(i.issuedAt)}</span>
                    <span className="tnum whitespace-nowrap text-slate-400">{i.serial}</span>
                    <span className="break-keep">
                      {i.totalsLabel}
                      {i.submitTo ? ` · 제출처 ${i.submitTo}` : ""}
                    </span>
                    <button type="button" className="text-brand-700 hover:underline whitespace-nowrap" onClick={() => reopen(i)}>
                      다시 열기
                    </button>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-slate-400 mt-2 break-keep">
                다시 열면 발급한 그때의 내용·발급번호 그대로 나옵니다. 본인은 슬랙 DM 의 버튼으로 언제든 다시 받을 수 있습니다.
              </p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
