"use client";

import { useCallback, useEffect, useState } from "react";
import { DEFAULT_BIZ_PAYER_SERVICE } from "@/lib/ratio-employee";
import { NON_COMPETE_DEDUCTION_SETTING_NOTE } from "@/lib/non-compete";
import { NON_COMPETE_ACCOUNT_LABEL } from "@/lib/non-compete-statement";
import { nonCompeteDepositMemo } from "@/lib/bank-account";

export default function SettingsClient() {
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    fetch("/api/settings").then((r) => r.json()).then(setData);
  }, []);

  async function save(section: string, payload: any) {
    setMsg("");
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ section, data: payload }),
    });
    if (res.ok) {
      setMsg(`${section} 저장 완료`);
      setTimeout(() => setMsg(""), 2500);
    } else setMsg("저장 실패");
  }

  async function testEmail() {
    const to = prompt("테스트 메일을 받을 주소를 입력하세요");
    if (!to) return;
    const res = await fetch("/api/email/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to }),
    });
    const j = await res.json().catch(() => ({}));
    alert(res.ok ? "테스트 메일 발송 성공" : `실패: ${j.error || "SMTP 설정 확인"}`);
  }

  async function postLauncher(kind: "leave" | "makeup" = "leave") {
    const what = kind === "makeup" ? "보강계획 사전신청" : "휴가신청";
    const fallback = kind === "makeup" ? "SLACK_MAKEUP_CHANNEL" : "승인 채널";
    const channel = prompt(
      `${what} 버튼을 게시할 슬랙 채널 ID를 입력하세요.\n(비워두면 ${fallback} 에 게시 · 봇을 먼저 채널에 초대해야 합니다)`,
      ""
    );
    if (channel === null) return;
    const res = await fetch("/api/slack/launcher", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel: channel.trim(), kind }),
    });
    const j = await res.json().catch(() => ({}));
    alert(
      res.ok
        ? `게시 완료 (채널 ${j.channel})${j.pinned ? " · 상단 고정됨" : ""}`
        : `실패: ${j.error || ""}`
    );
  }

  async function checkSchema() {
    const res = await fetch("/api/health/schema");
    const j = await res.json().catch(() => ({}));
    const lines = (j.results ?? []).map(
      (r: any) => `${r.ok ? "✅" : "❌"} ${r.label}${r.error ? ` — ${r.error}` : ""}`
    );
    alert(
      (j.ok ? "DB 스키마가 코드와 일치합니다.\n\n" : "DB 스키마가 코드보다 오래되었습니다.\n\n") +
        lines.join("\n") +
        (j.hint ? `\n\n${j.hint}` : "")
    );
  }

  async function testGcal() {
    const res = await fetch("/api/gcal/test", { method: "POST" });
    const j = await res.json().catch(() => ({}));
    const lines = (j.steps ?? []).map(
      (st: any) => `${st.ok ? "✅" : "❌"} ${st.name}${st.detail ? ` — ${st.detail}` : ""}`
    );
    alert(
      (j.ok
        ? `구글 캘린더 연결 성공\n캘린더: ${j.calendarName ?? ""}\n\n`
        : "구글 캘린더 연결 실패\n\n") +
        lines.join("\n") +
        (j.hint ? `\n\n${j.hint}` : "")
    );
  }


  async function copyManifest() {
    const res = await fetch("/api/slack/manifest");
    if (!res.ok) return alert("매니페스트를 불러오지 못했습니다.");
    const yaml = await res.text();
    try {
      await navigator.clipboard.writeText(yaml);
      alert(
        "슬랙 앱 매니페스트를 복사했습니다. (이 배포 주소가 이미 채워져 있습니다)\n\n" +
          "api.slack.com/apps → 앱 선택 → App Manifest → YAML 에 전체를 붙여넣고 저장하세요."
      );
    } catch {
      window.open("/api/slack/manifest", "_blank");
    }
  }

  if (!data) return <div className="text-slate-400">불러오는 중…</div>;

  return (
    <div className="space-y-6">
      {msg && <div className="pill bg-emerald-50 text-emerald-700">{msg}</div>}

      <CompanyCard company={data.company} onSave={(d: any) => save("company", d)} />
      <DepartmentCard />
      <RatesCard rates={data.rates} onSave={(d: any) => save("rates", d)} />
      <ScheduleCard
        schedule={data.schedule}
        status={data.scheduleStatus}
        onSave={async (d: any) => {
          await save("schedule", d);
          const fresh = await fetch("/api/settings").then((r) => r.json());
          setData(fresh);
        }}
      />
      <EmailLogCard logs={data.emailLogs ?? []} />
      <IntegrationCard
        integrations={data.integrations}
        onTestEmail={testEmail}
        onPostLauncher={postLauncher}
        onCopyManifest={copyManifest}
        onTestGcal={testGcal}
        onCheckSchema={checkSchema}
      />
    </div>
  );
}

function CompanyCard({ company, onSave }: any) {
  const [f, setF] = useState({
    name: company?.name ?? "", ceo: company?.ceo ?? "", bizNo: company?.bizNo ?? "",
    phone: company?.phone ?? "", address: company?.address ?? "", payday: company?.payday ?? 7,
    transferAlias: company?.transferAlias ?? "",
    // 별도 사업장(사업소득 지급처) — 비율제 근로자의 근로소득 상한 초과분을 지급하는 사업자
    bizPayerName: company?.bizPayerName ?? "",
    bizPayerBizNo: company?.bizPayerBizNo ?? "",
    bizPayerCeo: company?.bizPayerCeo ?? "",
    bizPayerPhone: company?.bizPayerPhone ?? "",
    bizPayerAddress: company?.bizPayerAddress ?? "",
    bizPayerAlias: company?.bizPayerAlias ?? "",
    bizPayerService: company?.bizPayerService ?? "",
    // 기존 자동 공제 산정 기준 설정. 판관비 분류와 표시 문구는 별도로 관리한다.
    nonCompeteNonTax: company?.nonCompeteNonTax === true,
  });
  const set = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
  // 필수 넷 중 일부만 찼으면 명세서·이체 파일을 만들 수 없다 — 빠진 것을 바로 보여 준다
  const bizFilled = [f.bizPayerName, f.bizPayerBizNo, f.bizPayerCeo, f.bizPayerAddress].map((v) => !!String(v).trim());
  const bizPartial = bizFilled.some(Boolean) && !bizFilled.every(Boolean);
  return (
    <div className="card p-5">
      <h2 className="font-bold text-slate-800 mb-4">회사 정보</h2>
      <div className="grid md:grid-cols-3 gap-4">
        <F l="회사명"><input className="input" value={f.name} onChange={(e) => set("name", e.target.value)} /></F>
        <F l="대표자"><input className="input" value={f.ceo} onChange={(e) => set("ceo", e.target.value)} /></F>
        <F l="사업자등록번호"><input className="input" value={f.bizNo} onChange={(e) => set("bizNo", e.target.value)} /></F>
        <F l="전화번호"><input className="input" value={f.phone} onChange={(e) => set("phone", e.target.value)} /></F>
        <F l="급여 지급일(익월 n일)"><input type="number" className="input" value={f.payday} onChange={(e) => set("payday", e.target.value)} /></F>
        <F l="이체 통장표시 약칭">
          <input className="input" placeholder="유쌤" value={f.transferAlias} onChange={(e) => set("transferAlias", e.target.value)} />
          <p className="text-[11px] text-slate-400 mt-1">
            은행 이체 파일에서 직원 통장에 <b>{(f.transferAlias || "유쌤")}_7월급여</b> 로 찍힙니다. 경업금지
            보상금은 <b>별도 사업장 이체 파일</b>에 실리고, 직원 통장에는{" "}
            <b>{nonCompeteDepositMemo(f.transferAlias || "유쌤")}</b> 으로 찍힙니다.
          </p>
        </F>
        <F l="회사주소" full><input className="input" value={f.address} onChange={(e) => set("address", e.target.value)} /></F>
      </div>

      <div className="mt-5 border-t border-slate-100 pt-4">
        <h3 className="font-semibold text-slate-700 text-sm">별도 사업장 (사업소득 지급처)</h3>
        <p className="text-xs text-slate-500 mt-1 mb-3 leading-relaxed break-keep">
          <b>비율제 근로계약</b>에 근로소득 상한을 둔 직원의, 상한을 넘은 비율급을 <b>사업소득(3.3%)</b>으로 지급하는
          사업자입니다. 이 사업장 명의로 「용역위탁계약서」(근로계약서와 함께)·「사업소득 지급명세서」·세무 자료 별도
          시트·별도 이체 파일이 나갑니다. <b>경업금지 보상금</b>도 이 사업장(2관)이 지급합니다 — 세무 자료의
          「경업금지보상금」 시트와 <b>별도 사업장 이체 파일</b>의 보상금 줄이 이 사업장 몫입니다. 그런 직원이 없으면
          비워 두세요.
        </p>
        <div className="grid md:grid-cols-3 gap-4">
          <F l="상호"><input className="input" value={f.bizPayerName} onChange={(e) => set("bizPayerName", e.target.value)} /></F>
          <F l="대표자"><input className="input" value={f.bizPayerCeo} onChange={(e) => set("bizPayerCeo", e.target.value)} /></F>
          <F l="사업자등록번호"><input className="input" placeholder="000-00-00000" value={f.bizPayerBizNo} onChange={(e) => set("bizPayerBizNo", e.target.value)} /></F>
          <F l="전화번호 (선택)"><input className="input" value={f.bizPayerPhone} onChange={(e) => set("bizPayerPhone", e.target.value)} /></F>
          <F l="이체 통장표시 약칭 (선택)">
            <input className="input" placeholder={f.bizPayerName || "비우면 상호"} value={f.bizPayerAlias} onChange={(e) => set("bizPayerAlias", e.target.value)} />
            <p className="text-[11px] text-slate-400 mt-1">
              별도 사업장 이체 파일에서 <b>{(f.bizPayerAlias || f.bizPayerName || "상호")}_7월사업소득</b> 으로 찍힙니다.
              같은 파일의 경업금지 보상금 줄은 위의 이 회사 약칭(
              <b>{nonCompeteDepositMemo(f.transferAlias || "유쌤")}</b>)으로 찍힙니다.
            </p>
          </F>
          <F l="주소" full><input className="input" value={f.bizPayerAddress} onChange={(e) => set("bizPayerAddress", e.target.value)} /></F>
          <F l="용역위탁계약서의 위탁 용역 (선택)" full>
            <input
              className="input"
              placeholder={DEFAULT_BIZ_PAYER_SERVICE}
              value={f.bizPayerService}
              onChange={(e) => set("bizPayerService", e.target.value)}
            />
            <p className="text-[11px] text-slate-500 mt-1 leading-relaxed break-keep">
              이 사업장을 위해 <b>실제로 하는 일</b>을 적으세요(비우면 위 회색 문구). 계약서 제2조에 그대로 들어갑니다.
              이 회사 근로계약과 같은 강의를 금액으로만 나눈 것이면 이 구조는 실질과세·근로자성 판단에서 하나로
              합쳐질 수 있습니다 — 업무·지휘감독·장소가 실제로 달라야 버팁니다.
            </p>
          </F>
        </div>
        {bizPartial && (
          <p className="text-xs text-amber-700 mt-2">
            상호·사업자등록번호·대표자·주소를 모두 넣어야 용역위탁계약서·사업소득 지급명세서·별도 이체 파일(경업금지
            보상금 포함)을 만들 수 있습니다.
          </p>
        )}
      </div>
      <div className="mt-5 border-t border-slate-100 pt-4">
        <h3 className="font-semibold text-slate-700 text-sm">경업금지 보상금 — 회계 분류 및 공제 설정</h3>
        <p className="text-sm text-slate-700 mt-2">회계 분류: <b>{NON_COMPETE_ACCOUNT_LABEL}</b></p>
        <label className="flex items-start gap-2 mt-2 cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5 w-4 h-4"
            checked={!!f.nonCompeteNonTax}
            onChange={(e) => set("nonCompeteNonTax", e.target.checked)}
          />
          <span className="text-sm text-slate-700 break-keep">
            <b>경업금지 보상금을 자동 공제 산정 기준에서 제외</b>
            <span className="block text-xs text-slate-500 mt-0.5 leading-relaxed">
              켜면 근로계약(월급제·월급+인센티브·비율제 근로계약)의 공제 <b>자동 계산</b>이 경업금지 보상금을
              4대보험·근로소득세 산정 기준에서 뺍니다. 위탁계약(3.3%)에는 적용되지 않습니다.
              보상금 명세서는 별도 파일로 발급하며, 세무사무소 제출자료는 2관의 「경업금지보상금」 시트에 구분합니다.
            </span>
          </span>
        </label>
        <ul className="text-xs text-slate-500 mt-2 ml-6 list-disc space-y-0.5 leading-relaxed break-keep">
          <li>
            세무사 지정값을 직접 넣는 <b>수동 공제</b> 직원은 공제 금액이 바뀌지 않습니다.
          </li>
          <li>
            이미 산정한 달은 <b>급여 일괄 산정</b>을 다시 눌러야 반영되고, 명세서를 발송한 달은 바뀌지 않습니다.
          </li>
          <li>이 설정을 바꿔도 지급액·통상시급·퇴직급여 산정기준과 판관비 분류는 유지됩니다.</li>
        </ul>
        <p className="text-xs text-slate-500 mt-2 ml-6 leading-relaxed break-keep">{NON_COMPETE_DEDUCTION_SETTING_NOTE}</p>
      </div>
      <div className="flex justify-end mt-4"><button className="btn-primary" onClick={() => onSave(f)}>저장</button></div>
    </div>
  );
}

function RatesCard({ rates, onSave }: any) {
  const [f, setF] = useState({
    nationalPension: pct(rates?.nationalPension ?? 0.045), employment: pct(rates?.employment ?? 0.009),
    health: pct(rates?.health ?? 0.03545), longTermCare: pct(rates?.longTermCare ?? 0.1295),
    localIncomeTaxRate: pct(rates?.localIncomeTaxRate ?? 0.1), businessIncomeTax: pct(rates?.businessIncomeTax ?? 0.03),
    pensionBaseMin: rates?.pensionBaseMin ?? 390000, pensionBaseMax: rates?.pensionBaseMax ?? 6170000,
  });
  const set = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
  return (
    <div className="card p-5">
      <h2 className="font-bold text-slate-800 mb-1">4대보험 · 세율 (근로자 부담분)</h2>
      <p className="text-xs text-slate-400 mb-4">% 단위로 입력하세요. 예: 국민연금 4.5</p>
      <div className="grid md:grid-cols-4 gap-4">
        <F l="국민연금 (%)"><input className="input" value={f.nationalPension} onChange={(e) => set("nationalPension", e.target.value)} /></F>
        <F l="건강보험 (%)"><input className="input" value={f.health} onChange={(e) => set("health", e.target.value)} /></F>
        <F l="장기요양 (건강보험료의 %)"><input className="input" value={f.longTermCare} onChange={(e) => set("longTermCare", e.target.value)} /></F>
        <F l="고용보험 (%)"><input className="input" value={f.employment} onChange={(e) => set("employment", e.target.value)} /></F>
        <F l="지방소득세 (소득세의 %)"><input className="input" value={f.localIncomeTaxRate} onChange={(e) => set("localIncomeTaxRate", e.target.value)} /></F>
        <F l="사업소득 원천징수 (%)"><input className="input" value={f.businessIncomeTax} onChange={(e) => set("businessIncomeTax", e.target.value)} /></F>
        <F l="연금 기준소득 하한"><input type="number" className="input" value={f.pensionBaseMin} onChange={(e) => set("pensionBaseMin", e.target.value)} /></F>
        <F l="연금 기준소득 상한"><input type="number" className="input" value={f.pensionBaseMax} onChange={(e) => set("pensionBaseMax", e.target.value)} /></F>
      </div>
      <div className="flex justify-end mt-4">
        <button className="btn-primary" onClick={() => onSave({
          nationalPension: unpct(f.nationalPension), employment: unpct(f.employment), health: unpct(f.health),
          longTermCare: unpct(f.longTermCare), localIncomeTaxRate: unpct(f.localIncomeTaxRate),
          businessIncomeTax: unpct(f.businessIncomeTax), pensionBaseMin: f.pensionBaseMin, pensionBaseMax: f.pensionBaseMax,
        })}>저장</button>
      </div>
    </div>
  );
}

function ScheduleCard({ schedule, status, onSave }: any) {
  const [f, setF] = useState({
    enabled: schedule?.enabled ?? false, frequency: schedule?.frequency ?? "MONTHLY",
    dayOfMonth: schedule?.dayOfMonth ?? 7, dayOfWeek: schedule?.dayOfWeek ?? 1,
    hour: schedule?.hour ?? 9, minute: schedule?.minute ?? 0, targetMonthOffset: schedule?.targetMonthOffset ?? -1,
  });
  const [preview, setPreview] = useState<any>(null);
  const [busy, setBusy] = useState("");
  const set = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
  const dow = ["일", "월", "화", "수", "목", "금", "토"];
  const serverless = status?.serverless;

  const loadPreview = async () => {
    const r = await fetch("/api/email/preview").then((x) => x.json()).catch(() => null);
    setPreview(r);
    return r;
  };
  useEffect(() => {
    loadPreview();
  }, []);

  async function run(mode: "dry" | "force") {
    // 눌렀을 때의 상태로 다시 읽는다 — 그 사이에 급여 화면에서 보류를 걸었을 수 있다
    const pv = (await loadPreview()) ?? preview;
    if (!pv?.year) return alert("발송 대상을 확인할 수 없습니다.");
    if (mode === "force") {
      // 이 달 전체 발송 보류 — 한꺼번에 보내는 발송은 서버가 막는다. 여기서 먼저 알린다
      if (pv.monthHold)
        return alert(
          `${pv.year}년 ${pv.month}월분은 명세서 발송이 전체 보류 중입니다.\n` +
            (pv.monthHold.reason ? `사유: ${pv.monthHold.reason}\n` : "") +
            `\n급여 화면에서 «전체 보류 해제» 를 누른 뒤 발송하세요.`
        );
      if (
        !confirm(
          `${pv.year}년 ${pv.month}월분 명세서를 ${pv.targetCount}명에게 지금 발송합니다.\n` +
            (pv.heldNames?.length
              ? `⏸ 발송 보류 중인 ${pv.heldNames.length}명은 빠집니다: ${pv.heldNames.join(", ")}\n`
              : "") +
            `발송된 기록은 잠기며(발송완료) 이후 수정·재계산할 수 없습니다. 진행할까요?`
        )
      )
        return;
    }
    setBusy(mode);
    const res = await fetch("/api/email/schedule-run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // 미리보기와 동일한 대상 월을 명시적으로 전달
      body: JSON.stringify({ force: true, dryRun: mode === "dry", year: pv.year, month: pv.month }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy("");
    if (!res.ok) return alert("실행 실패: " + (j.error || ""));
    if (mode === "dry")
      alert(
        `모의 실행 결과\n대상: ${j.year}년 ${j.month}월분\n급여기록 ${j.total ?? 0}건 (미발송 ${j.pending ?? 0}건)` +
          (j.monthHold
            ? `\n⏸ 이 달은 전체 발송 보류 중 — 실제 예약 발송은 건너뜁니다.`
            : j.held
              ? `\n⏸ 발송 보류 ${j.held}건은 빠집니다 (실제 대상 ${(j.pending ?? 0) - j.held}건)`
              : "") +
          `\n\n실제 발송은 하지 않았습니다.`
      );
    // 전체 보류로 서버가 막은 경우 — '발송 완료' 라고 적으면 나간 줄 안다
    else if (j.skippedByHold) alert(`발송하지 않았습니다.\n\n${j.reason ?? "이 달은 명세서 발송이 전체 보류 중입니다."}`);
    else
      alert(
        `발송 완료\n${j.year}년 ${j.month}월분 · 성공 ${j.sent ?? 0}건 / 실패 ${j.failed ?? 0}건` +
          (j.skippedSent ? `\n(이미 발송되어 제외 ${j.skippedSent}건)` : "") +
          (j.heldNames?.length ? `\n⏸ 발송 보류로 제외 ${j.heldNames.length}명: ${j.heldNames.join(", ")}` : "")
      );
    await loadPreview();
  }

  return (
    <div className="card p-5">
      <h2 className="font-bold text-slate-800 mb-1">급여명세서 자동발송 예약</h2>
      <p className="text-xs text-slate-400 mb-4">
        지정한 날짜·요일에 급여명세서 PDF를 직원 이메일로 자동 발송합니다. 이미 발송된 기록은 제외되어 중복 발송되지 않습니다.
      </p>

      {/* 예약 상태 */}
      <div className="grid sm:grid-cols-3 gap-3 mb-4">
        <StatBox k="상태" v={f.enabled ? "사용 중" : "중지"} ok={f.enabled} />
        <StatBox k="다음 발송 예정" v={status?.nextRunLabel ?? (f.enabled ? "저장 후 계산" : "-")} />
        <StatBox k="마지막 예약 실행" v={status?.lastRunLabel ?? "기록 없음"} />
      </div>

      <div className="flex items-center gap-2 mb-4">
        <input type="checkbox" checked={f.enabled} onChange={(e) => set("enabled", e.target.checked)} className="w-4 h-4" />
        <span className="text-sm font-medium">자동발송 사용</span>
      </div>
      <div className="grid md:grid-cols-4 gap-4">
        <F l="주기">
          <select className="input" value={f.frequency} onChange={(e) => set("frequency", e.target.value)}>
            <option value="MONTHLY">매월</option>
            <option value="WEEKLY">매주</option>
          </select>
        </F>
        {f.frequency === "MONTHLY" ? (
          <F l="매월 n일 (쉬는 날이면 앞당김)"><input type="number" min={1} max={31} className="input" value={f.dayOfMonth} onChange={(e) => set("dayOfMonth", e.target.value)} /></F>
        ) : (
          <F l="요일">
            <select className="input" value={f.dayOfWeek} onChange={(e) => set("dayOfWeek", e.target.value)}>
              {dow.map((d, i) => <option key={i} value={i}>{d}요일</option>)}
            </select>
          </F>
        )}
        <F l="발송 시각 (KST, 정시)">
          <select className="input" value={f.hour} onChange={(e) => set("hour", e.target.value)}>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, "0")}:00
              </option>
            ))}
          </select>
        </F>
        <F l="발송 대상 월">
          <select className="input" value={f.targetMonthOffset} onChange={(e) => set("targetMonthOffset", e.target.value)}>
            <option value={0}>당월분</option>
            <option value={-1}>전월분</option>
          </select>
        </F>
      </div>

      <div className="mt-3 text-[11px] text-slate-500 bg-slate-50 rounded-lg p-3 space-y-1">
        <div>
          · 지급일이 <b>익월 7일</b>이라면 <b>매월 7일 · 전월분</b>으로 설정하세요. (7월 급여 → 8월 7일 발송)
        </div>
        <div>· 위에 지정한 <b>시각(KST 정시)</b> 에 발송됩니다. 서버가 매시 정각에 점검합니다.</div>
        <div>
          · 발송일이 <b>토·일·공휴일</b>이면 <b>그 전 마지막 평일</b>에 나갑니다 (7일이 토요일이면
          6일 금요일). 늦추지 않는 이유는 지급일을 미루면 지연 지급이 되기 때문입니다.
          <b>지정일이 말일을 넘으면</b> 먼저 말일로 맞춘 뒤 같은 규칙을 적용합니다.
          아래 <b>다음 예정</b>이 실제로 나갈 날짜입니다.
        </div>
        <div>
          · <b>공휴일 표가 채워져 있어야</b> 공휴일을 피합니다(설정 → 공휴일). 표가 비면 주말만
          피하고 공휴일에는 그대로 나갑니다.
        </div>
        <div>· 급여 기록이 아직 없으면 발송 직전에 자동으로 급여를 산정합니다. 이메일 주소가 없는 직원은 제외되고 실패로 기록됩니다.</div>
        <div>
          · <b>급여 계산이 발송일까지 끝나지 않을 것 같으면</b> 급여 화면에서 <b>⏸ 발송 보류</b>를 걸어 두세요 —
          일부 직원만, 또는 그 달 전체를 붙잡아 둘 수 있습니다. 보류한 명세서는 자동발송에서 빠지고,
          <b> 발송일이 지난 뒤에 해제하면 자동으로 나가지 않으니</b> 직접 발송해야 합니다.
        </div>
      </div>

      {/* 발송 대상 미리보기 */}
      {preview && (
        <div className="mt-3 border border-brand-100 bg-brand-50/40 rounded-lg p-3 text-xs">
          <div className="font-semibold text-brand-800 mb-1">
            발송 대상 미리보기 — {preview.year}년 {preview.month}월분
          </div>
          <div className="text-slate-600">
            발송 대상 <b>{preview.targetCount}명</b> · 이미 발송 {preview.alreadySentCount}건 · 급여기록 {preview.total}건
            {preview.totalNet > 0 && <> · 실지급 합계 {Number(preview.totalNet).toLocaleString()}원</>}
          </div>
          {/* 발송 보류 — 급여 화면에서 건 것. 조용히 빠지면 왜 대상이 줄었는지 알 수 없다 */}
          {preview.monthHold ? (
            <div className="text-amber-700 mt-1 break-keep">
              ⏸ <b>이 달분은 전체 발송 보류 중</b>입니다 — 예약 자동발송을 건너뜁니다
              {preview.monthHold.reason && <> (사유: {preview.monthHold.reason})</>}. 급여 화면에서 해제합니다.
            </div>
          ) : (
            preview.heldNames?.length > 0 && (
              <div className="text-amber-700 mt-1 break-keep">
                ⏸ 발송 보류 {preview.heldNames.length}명(대상에서 제외): {preview.heldNames.join(", ")}
              </div>
            )
          )}
          {preview.noEmailNames?.length > 0 && (
            <div className="text-amber-700 mt-1">⚠️ 이메일 미등록: {preview.noEmailNames.join(", ")}</div>
          )}
          {!preview.smtpReady && <div className="text-red-600 mt-1">⚠️ SMTP 미설정 — 발송할 수 없습니다.</div>}
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-2 mt-4">
        <button className="btn-ghost" disabled={!!busy} onClick={() => loadPreview()}>
          대상 새로고침
        </button>
        <button className="btn-outline" disabled={!!busy} onClick={() => run("dry")}>
          {busy === "dry" ? "실행 중…" : "모의 실행"}
        </button>
        <button className="btn-outline" disabled={!!busy} onClick={() => run("force")}>
          {busy === "force" ? "발송 중…" : "지금 발송"}
        </button>
        {/* 정시 발송 — 분은 항상 0 으로 저장 */}
        <button className="btn-primary" onClick={() => onSave({ ...f, minute: 0 })}>저장</button>
      </div>
    </div>
  );
}

function StatBox({ k, v, ok }: { k: string; v: string; ok?: boolean }) {
  return (
    <div className="border border-slate-200 rounded-xl px-3 py-2">
      <div className="text-[11px] text-slate-400">{k}</div>
      <div className={`text-sm font-semibold tnum ${ok ? "text-emerald-600" : "text-slate-700"}`}>{v}</div>
    </div>
  );
}

function EmailLogCard({ logs }: { logs: any[] }) {
  if (!logs.length) return null;
  return (
    <div className="card p-5">
      <h2 className="font-bold text-slate-800 mb-3">최근 발송 이력</h2>
      <div className="max-h-64 overflow-y-auto">
        <table className="w-full text-xs">
          <thead className="text-slate-400">
            <tr>
              <th className="text-left py-1">일시</th>
              <th className="text-left">받는 사람</th>
              <th className="text-left">제목</th>
              <th className="text-left">상태</th>
            </tr>
          </thead>
          <tbody>
            {logs.map((l) => (
              <tr key={l.id} className="border-t border-slate-100">
                <td className="py-1 tnum text-slate-500">{l.at}</td>
                <td className="truncate max-w-[160px]">{l.to}</td>
                <td className="truncate max-w-[260px] text-slate-600">{l.subject}</td>
                <td>
                  <span className={`pill ${l.status === "SENT" ? "bg-emerald-50 text-emerald-700" : l.status === "FAILED" ? "bg-red-50 text-red-600" : "bg-slate-100 text-slate-500"}`}>
                    {l.status === "SENT" ? "발송" : l.status === "FAILED" ? "실패" : "대기"}
                  </span>
                  {l.error && <span className="text-red-400 ml-1">{l.error}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * 슬랙 앱 설정에 붙여넣어야 하는 요청 URL 3개.
 * 배포 주소를 직접 적다 오타를 내는 일이 잦아 화면에서 그대로 복사하게 둔다
 * (브라우저 주소 = 이 배포 주소이므로 서버에 물어볼 필요가 없다).
 */
function SlackUrls() {
  const [copied, setCopied] = useState("");
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  if (!origin) return null;

  const rows: Array<[string, string]> = [
    ["슬래시 명령 (/연차 · /보강)", `${origin}/api/slack/command`],
    ["버튼·모달 (Interactivity)", `${origin}/api/slack/interactivity`],
    ["앱 홈 (Event Subscriptions)", `${origin}/api/slack/events`],
  ];

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
      setTimeout(() => setCopied(""), 1500);
    } catch {
      window.prompt("아래 주소를 복사하세요", url);
    }
  };

  return (
    <details className="mt-4 border-t border-slate-100 pt-3">
      <summary className="text-xs text-slate-500 cursor-pointer select-none">
        슬랙 앱에 붙여넣을 요청 URL 보기
      </summary>
      <p className="text-[11px] text-slate-400 mt-2">
        <b>매니페스트 복사</b> 로 한 번에 넣으면 아래 값이 이미 채워져 있어 따로 쓸 일이 없습니다.
        슬랙 앱 설정에서 항목 하나만 손으로 고칠 때 쓰세요.
      </p>
      <div className="mt-2 space-y-1">
        {rows.map(([label, url]) => (
          <div key={url} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="w-52 shrink-0 text-slate-500">{label}</span>
            <code className="bg-slate-50 border border-slate-200 rounded px-2 py-1 text-slate-700 break-all">
              {url}
            </code>
            <button className="btn-outline py-0.5 px-2 text-[11px]" onClick={() => copy(url)}>
              {copied === url ? "복사됨" : "복사"}
            </button>
          </div>
        ))}
      </div>
    </details>
  );
}

function IntegrationCard({ integrations: g, onTestEmail, onPostLauncher, onCopyManifest, onTestGcal, onCheckSchema }: any) {
  const envHint = g.serverless
    ? "Vercel → Settings → Environment Variables 에 추가 후 재배포"
    : ".env 파일에 추가 후 서버 재시작";

  const slackHint = g.slack
    ? g.slackChannel
      ? "연차 신청·승인, 발송 알림 사용 가능"
      : "SLACK_APPROVAL_CHANNEL 미설정 — 승인 채널 지정 필요"
    : !g.slackToken && !g.slackSecret
    ? "SLACK_BOT_TOKEN · SLACK_SIGNING_SECRET 필요 (선택 기능)"
    : `${!g.slackToken ? "SLACK_BOT_TOKEN" : "SLACK_SIGNING_SECRET"} 누락`;

  return (
    <div className="card p-5">
      <h2 className="font-bold text-slate-800 mb-1">외부 연동 상태</h2>
      <p className="text-xs text-slate-400 mb-4">{envHint}</p>
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Status
          label="SMTP 이메일"
          ok={g.smtp}
          required
          hint={
            g.smtp
              ? `${g.smtpHost}${g.smtpUser ? ` · ${g.smtpUser}` : ""}`
              : "SMTP_HOST · SMTP_USER · SMTP_PASS 필요 — 설정 전에는 명세서 발송 불가"
          }
        />
        <Status label="슬랙 연동" ok={g.slack} hint={slackHint} />
        <Status
          label="구글 캘린더 (휴가)"
          ok={g.gcal}
          hint={
            g.gcal
              ? "승인된 휴가가 캘린더에 자동 등록·취소 시 삭제됩니다"
              : "GOOGLE_SERVICE_ACCOUNT_JSON(키 파일 통째로) · GOOGLE_CALENDAR_ID 필요 (선택)"
          }
        />
        <Status
          label="구글 캘린더 (보강)"
          ok={g.gcalMakeup}
          hint={
            g.gcalMakeup
              ? "보강계획이 '보강캘린더'에 자동 등록됩니다 (휴가와 별개 캘린더)"
              : "GOOGLE_MAKEUP_CALENDAR_ID 필요 — 휴가 캘린더와 섞이지 않도록 별도 지정 (선택)"
          }
        />
        <Status
          label="예약 발송 실행"
          ok={g.scheduler}
          hint={
            g.serverless
              ? `Vercel Cron · 매시 정각${g.cronSecret ? " · CRON_SECRET 설정됨" : ""}`
              : g.scheduler
              ? "내부 스케줄러 구동 중 (60초 주기)"
              : "ENABLE_SCHEDULER=true 필요"
          }
        />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn-outline" onClick={onTestEmail}>테스트 메일 발송</button>
        {g.slack && (
          <>
            <button className="btn-outline" onClick={() => onPostLauncher("leave")}>
              슬랙 채널에 휴가신청 버튼 게시
            </button>
            <button className="btn-outline" onClick={() => onPostLauncher("makeup")}>
              슬랙 채널에 보강신청 버튼 게시
            </button>
          </>
        )}
        <button className="btn-outline" onClick={onCopyManifest}>
          슬랙 앱 매니페스트 복사
        </button>
        <button className="btn-outline" onClick={onTestGcal}>
          구글 캘린더 연결 테스트
        </button>
        <button className="btn-outline" onClick={onCheckSchema}>
          DB 스키마 점검
        </button>
      </div>
      <SlackUrls />

      {!g.smtp && (
        <p className="text-xs text-amber-700 mt-3">
          ⚠️ SMTP가 설정되지 않아 <b>급여명세서 발송(수동·예약 모두)이 동작하지 않습니다.</b> 설정 방법은{" "}
          <code>docs/SETUP.md</code> 를 참고하세요.
        </p>
      )}
      {/* 키가 없으면 조용히 평문으로 저장된다 — 조용한 게 제일 나쁘므로 화면에 띄운다 */}
      {!g.pii && (
        <div className="rounded border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 mt-3">
          <div className="font-bold mb-0.5">⚠️ 개인정보가 평문으로 저장되고 있습니다</div>
          <div>
            <code>ENCRYPTION_KEY</code> 가 없어 <b>주민등록번호·계좌번호</b>가 암호화되지 않습니다.
            DB 백업이 새거나 접속이 뚫리면 그대로 읽힙니다.
          </div>
          <div className="mt-1">
            <code>openssl rand -base64 32</code> 로 키를 만들어 환경변수에 넣은 뒤,{" "}
            <code>npm run db:encrypt-pii</code> 로 기존 데이터를 옮기세요.
            <b> 키를 잃으면 복구할 수 없으니 따로 보관하세요.</b>
          </div>
        </div>
      )}
      <p className="text-xs text-slate-400 mt-3">
        연동 설정 방법은 프로젝트의 <code>docs/SETUP.md</code> 를 참고하세요.
      </p>
    </div>
  );
}

function Status({ label, ok, hint, required }: { label: string; ok: boolean; hint: string; required?: boolean }) {
  return (
    <div className={`border rounded-xl p-4 ${!ok && required ? "border-amber-300 bg-amber-50/40" : "border-slate-200"}`}>
      <div className="flex items-center justify-between">
        <span className="font-medium text-sm">
          {label}
          {required && <span className="text-[10px] text-amber-600 ml-1">필수</span>}
        </span>
        <span className={`pill ${ok ? "bg-emerald-50 text-emerald-700" : required ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-400"}`}>
          {ok ? "연결됨" : "미설정"}
        </span>
      </div>
      <div className="text-xs text-slate-400 mt-2 break-all">{hint}</div>
    </div>
  );
}

function F({ l, children, full }: { l: string; children: React.ReactNode; full?: boolean }) {
  return <div className={full ? "md:col-span-3" : ""}><label className="label">{l}</label>{children}</div>;
}
function pct(v: number) { return (v * 100).toFixed(4).replace(/\.?0+$/, ""); }
function unpct(v: string) { return Number(v) / 100; }

/* ============================== 부서 관리 ==============================
   부서를 코드 상수가 아니라 데이터로 두는 이유는 **부서마다 받아야 할 입사 서류가 다르기
   때문**이다. 그래서 부서를 추가할 때 서류 정책을 함께 묻는다 — 나중에 "이 부서는 무슨
   서류를 받아야 하지?" 를 아무도 모르는 채로 남기지 않기 위해서다. */
function DepartmentCard() {
  const [data, setData] = useState<any>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/settings/departments");
    if (res.ok) setData(await res.json());
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function send(method: string, body: any, url = "/api/settings/departments") {
    setBusy(true);
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: method === "DELETE" ? undefined : JSON.stringify(body),
    });
    setBusy(false);
    if (!res.ok) {
      alert((await res.json().catch(() => ({}))).error || "실패");
      return false;
    }
    await load();
    return true;
  }

  if (!data) return null;
  const fields: Array<{ key: string; label: string; hint: string }> = data.docFields ?? [];

  return (
    <div className="card p-5">
      <h2 className="font-bold text-slate-800 mb-1">부서 관리</h2>
      <p className="text-xs text-slate-500 mb-3">
        부서마다 <b>입사 때 받아야 할 서류가 다릅니다.</b> 부서를 추가할 때 어떤 서류를 발급할지
        함께 정해 주세요. <b>부서가 비어 있는 직원은 신규입사 패키지를 발급할 수 없습니다</b> —
        어떤 서약서를 넣을지 판단할 근거가 없기 때문입니다.
      </p>

      {data.missingDept > 0 && (
        <div className="rounded border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 mb-3">
          ⚠️ 부서가 비어 있는 재직 직원이 <b>{data.missingDept}명</b> 있습니다 — 직원 정보에서
          부서를 채워야 서류 발급이 됩니다.
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-slate-400 border-b border-slate-100">
            <tr>
              <th className="text-left py-1.5">부서</th>
              <th className="text-center">인원</th>
              {fields.map((f) => (
                <th key={f.key} className="text-center px-1" title={f.hint}>
                  {f.label}
                </th>
              ))}
              <th className="text-center px-1" title="지정하면 이 부서의 연차 신청이 운영진 승인 전에 이 사람의 슬랙 확인을 먼저 거칩니다. 본인 신청은 건너뛰고 바로 운영진 승인으로 갑니다.">
                연차 중간결재
              </th>
              <th className="text-center">사용</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.departments.map((d: any) => (
              <tr key={d.id} className={`border-b border-slate-50 ${d.active ? "" : "opacity-50"}`}>
                <td className="py-1.5 font-semibold text-slate-700">{d.name}</td>
                <td className="text-center text-slate-500">{d.employeeCount}</td>
                {fields.map((f) => (
                  <td key={f.key} className="text-center">
                    <input
                      type="checkbox"
                      checked={!!d[f.key]}
                      disabled={busy}
                      onChange={(e) => send("PATCH", { id: d.id, [f.key]: e.target.checked })}
                    />
                  </td>
                ))}
                <td className="text-center">
                  <select
                    className="input py-0.5 px-1 text-xs w-28"
                    value={d.leaveApproverId ?? ""}
                    disabled={busy}
                    onChange={(e) =>
                      send("PATCH", { id: d.id, leaveApproverId: e.target.value || null })
                    }
                  >
                    <option value="">없음 (바로 승인)</option>
                    {(data.approverChoices ?? []).map((e: any) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                        {e.position ? ` ${e.position}` : ""}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="text-center">
                  <input
                    type="checkbox"
                    checked={d.active}
                    disabled={busy}
                    onChange={(e) => send("PATCH", { id: d.id, active: e.target.checked })}
                  />
                </td>
                <td className="text-right">
                  <button
                    className="text-slate-300 hover:text-rose-600 disabled:opacity-40"
                    disabled={busy || d.employeeCount > 0}
                    title={d.employeeCount > 0 ? "소속 직원이 있어 삭제할 수 없습니다" : "삭제"}
                    onClick={() => {
                      if (confirm(`'${d.name}' 부서를 삭제할까요?`))
                        send("DELETE", null, `/api/settings/departments?id=${d.id}`);
                    }}
                  >
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {adding ? (
        <DeptAddForm
          fields={fields}
          busy={busy}
          onCancel={() => setAdding(false)}
          onSubmit={async (body) => {
            if (await send("POST", body)) setAdding(false);
          }}
        />
      ) : (
        <button className="btn-outline mt-3 text-xs" onClick={() => setAdding(true)}>
          + 부서 추가
        </button>
      )}

      <div className="mt-3 text-[11px] text-slate-400 space-y-0.5">
        {fields.map((f) => (
          <div key={f.key}>
            · <b>{f.label}</b> — {f.hint}
          </div>
        ))}
        <div>· 쓰지 않을 부서는 삭제하지 말고 <b>사용</b> 을 끄세요 — 이미 그 부서인 직원의 서류 판정에는 계속 쓰입니다.</div>
        <div>
          · <b>연차 중간결재</b> — 지정한 부서의 연차 신청은 그 사람의 슬랙 확인(중간결재)을 거친 뒤
          운영진 승인으로 넘어갑니다. 결재자 <b>본인 신청은 건너뛰고</b> 바로 운영진 승인으로 가며,
          결재자가 부재중이면 운영진이 연차 화면의 승인 대기 목록에서 바로 처리할 수 있습니다.
          슬랙 연동이 있는 재직자만 지정할 수 있습니다.
        </div>
      </div>
    </div>
  );
}

/** 부서 추가 폼 — 이름과 **서류 정책을 함께** 받는다 */
function DeptAddForm({
  fields,
  busy,
  onCancel,
  onSubmit,
}: {
  fields: Array<{ key: string; label: string; hint: string }>;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (body: any) => void;
}) {
  const [name, setName] = useState("");
  const [policy, setPolicy] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, f.key === "docHealth"]))
  );

  return (
    <div className="mt-3 rounded border border-brand-200 bg-brand-50/40 p-3">
      <div className="text-xs font-bold text-slate-700 mb-2">새 부서</div>
      <input
        className="input w-56 text-sm"
        placeholder="부서명 (예: 상담팀)"
        value={name}
        onChange={(e) => setName(e.target.value)}
        autoFocus
      />
      <div className="text-[11px] text-slate-500 mt-3 mb-1">
        이 부서 직원에게 <b>어떤 서류를 발급할까요?</b>
      </div>
      <div className="space-y-1.5">
        {fields.map((f) => (
          <label key={f.key} className="flex items-start gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={!!policy[f.key]}
              onChange={(e) => setPolicy((p) => ({ ...p, [f.key]: e.target.checked }))}
            />
            <span>
              <b>{f.label}</b>
              <span className="block text-[11px] text-slate-400">{f.hint}</span>
            </span>
          </label>
        ))}
      </div>
      <div className="flex gap-2 mt-3">
        <button
          className="btn-primary text-xs disabled:opacity-40"
          disabled={busy || !name.trim()}
          onClick={() => onSubmit({ name: name.trim(), ...policy })}
        >
          추가
        </button>
        <button className="btn-outline text-xs" onClick={onCancel} disabled={busy}>
          취소
        </button>
      </div>
    </div>
  );
}
