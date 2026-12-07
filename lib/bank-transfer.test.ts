import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import {
  buildBankTransferWorkbook,
  buildTransferRows,
  incomeLabelOf,
  maskAccount,
  normalizeAccountNo,
  normalizeBankName,
  parseBankAccountWorkbook,
  planBankAccounts,
  TRANSFER_HEADER,
  type TransferPayrollRecord,
} from "./bank-transfer";

const rec = (
  o: Partial<TransferPayrollRecord> & {
    name: string;
    net: number;
  } & Partial<TransferPayrollRecord["employee"]>
): TransferPayrollRecord => ({
  net: o.net,
  retentionD: o.retentionD ?? 0,
  incomeType: o.incomeType ?? "EMPLOYEE",
  payScheme: o.payScheme ?? "MONTHLY",
  ratioEmployee: o.ratioEmployee,
  bizIncomeP: o.bizIncomeP,
  bizTaxD: o.bizTaxD,
  bizLocalTaxD: o.bizLocalTaxD,
  nonCompeteP: o.nonCompeteP,
  gross: o.gross,
  incomeTaxD: o.incomeTaxD,
  localTaxD: o.localTaxD,
  employee: {
    name: o.name,
    empNo: o.empNo ?? "1",
    isContractor: o.isContractor ?? false,
    bankName: "bankName" in o ? o.bankName : "신한은행",
    bankAccount: "bankAccount" in o ? o.bankAccount : "110503740850",
    bankHolder: o.bankHolder ?? null,
    retentionBank: o.retentionBank ?? null,
    retentionAccount: o.retentionAccount ?? null,
    bizIncomeBank: o.bizIncomeBank ?? null,
    bizIncomeAccount: o.bizIncomeAccount ?? null,
    bizIncomeHolder: o.bizIncomeHolder ?? null,
  },
});

const build = (records: TransferPayrollRecord[]) =>
  buildTransferRows({ year: 2026, month: 7, alias: "유쌤", records });

describe("은행명·계좌번호 정리", () => {
  it("약칭·영문 표기를 정식 명칭으로 맞춘다", () => {
    expect(normalizeBankName("국민")).toBe("국민은행");
    expect(normalizeBankName("KB")).toBe("국민은행");
    expect(normalizeBankName(" 하나 ")).toBe("하나은행");
    expect(normalizeBankName("IBK기업")).toBe("기업은행");
    expect(normalizeBankName("카카오")).toBe("카카오뱅크");
    expect(normalizeBankName("우체국")).toBe("우체국");
  });

  it("표에 없는 은행은 임의로 고치지 않는다 — 잘못 고치면 이체가 실패한다", () => {
    expect(normalizeBankName("케이프투자증권")).toBe("케이프투자증권");
    expect(normalizeBankName("")).toBe("");
  });

  it("계좌번호는 구분자를 떼고 숫자만 남긴다", () => {
    expect(normalizeAccountNo("110-503-740850")).toBe("110503740850");
    expect(normalizeAccountNo(" 1002 432 860232 ")).toBe("1002432860232");
    expect(normalizeAccountNo(null)).toBe("");
  });

  it("계좌번호는 뒤 4자리만 보여 준다", () => {
    expect(maskAccount("110503740850")).toBe("••••••••0850");
    expect(maskAccount("850")).toBe("850");
  });
});

describe("입금통장표시 — 받는 사람 통장에 찍히는 문구", () => {
  it("위탁계약(프리랜서)만 '사업소득'", () => {
    expect(incomeLabelOf(rec({ name: "이미라", net: 1, payScheme: "HOURLY", isContractor: true }))).toBe("사업소득");
    expect(incomeLabelOf(rec({ name: "김은진", net: 1, payScheme: "RATIO" }))).toBe("사업소득");
  });

  it("세무구분이 3.3% 여도 근로자면 '급여' — 통장에 사업소득으로 찍히면 근로자성을 스스로 부정한다", () => {
    expect(incomeLabelOf(rec({ name: "박채영", net: 1, incomeType: "FREELANCE" }))).toBe("급여");
  });

  it("문구가 원본 파일과 같다", () => {
    const { rows } = build([rec({ name: "홍경지", net: 3_324_410 })]);
    expect(rows[0].depositMemo).toBe("유쌤_7월급여");
    expect(rows[0].withdrawMemo).toBe("홍경지_7월");
  });
});

describe("이체 줄 만들기", () => {
  it("세후 실지급액을 그대로 입금액으로 싣는다", () => {
    const { rows, total } = build([
      rec({ name: "김수민", net: 3_151_830, bankName: "국민", bankAccount: "455-40101-030548" }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      bank: "국민은행",
      account: "45540101030548",
      amount: 3_151_830,
      holder: "김수민",
      kind: "PAY",
    });
    expect(total).toBe(3_151_830);
  });

  it("퇴직유보금은 급여와 별도 줄로 나간다 (확인서 제6조 — 별도 통장 송금)", () => {
    const { rows } = build([rec({ name: "하수정", net: 9_653_018, retentionD: 401_042 })]);
    expect(rows.map((r) => r.kind)).toEqual(["PAY", "RETENTION"]);
    expect(rows[1].amount).toBe(401_042);
    expect(rows[1].depositMemo).toBe("퇴직유보금_7월");
    expect(rows[1].withdrawMemo).toBe("하수정_7월유보");
  });

  it("유보금 통장이 따로 지정돼 있으면 그 계좌로 보낸다 (안정미: 급여 기업은행 · 유보 우리은행)", () => {
    const { rows } = build([
      rec({
        name: "안정미",
        net: 8_347_120,
        retentionD: 117_919,
        bankName: "기업은행",
        bankAccount: "50003160201010",
        retentionBank: "우리",
        retentionAccount: "1002-833519064",
      }),
    ]);
    expect(rows[0]).toMatchObject({ bank: "기업은행", account: "50003160201010" });
    expect(rows[1]).toMatchObject({ bank: "우리은행", account: "1002833519064" });
  });

  it("유보금 통장이 없으면 급여 계좌로 보낸다 (이서영)", () => {
    const { rows } = build([
      rec({
        name: "이서영",
        net: 4_117_610,
        retentionD: 16_667,
        bankName: "국민은행",
        bankAccount: "52650201200763",
      }),
    ]);
    expect(rows[1].account).toBe("52650201200763");
  });

  it("계좌가 비면 줄을 만들지 않고 누구인지 알린다 — 빈칸이면 파일 전체가 반려된다", () => {
    const { rows, missingAccount } = build([
      rec({ name: "강하은", net: 126_948, bankAccount: "" }),
      rec({ name: "김수민", net: 3_151_830 }),
    ]);
    expect(rows).toHaveLength(1);
    expect(missingAccount).toEqual(["강하은"]);
  });

  it("보낼 금액이 0 이면 건너뛴다", () => {
    const { rows, zeroAmount } = build([rec({ name: "퇴사자", net: 0 })]);
    expect(rows).toHaveLength(0);
    expect(zeroAmount).toEqual(["퇴사자"]);
  });

  it("예금주가 본인과 다르면 그 이름으로 나간다 (미성년 조교의 보호자 명의)", () => {
    const { rows } = build([rec({ name: "박지호", net: 338_573, bankHolder: "박정훈" })]);
    expect(rows[0].holder).toBe("박정훈");
    expect(rows[0].withdrawMemo).toBe("박지호_7월"); // 우리 통장에는 직원 이름으로 남는다
  });

  it("순서는 사업소득(위탁) → 급여 → 퇴직유보금 — 은행 화면에서 눈으로 훑는 순서다", () => {
    const { rows } = build([
      rec({ name: "박채영", net: 3_522_119 }),
      rec({ name: "하수정", net: 9_653_018, retentionD: 401_042 }),
      rec({ name: "김은진", net: 11_299_955, payScheme: "RATIO" }),
    ]);
    expect(rows.map((r) => `${r.name}:${r.kind}`)).toEqual([
      "김은진:PAY",
      "박채영:PAY",
      "하수정:PAY",
      "하수정:RETENTION",
    ]);
  });
});

describe("워크북 출력 — 은행이 읽는 파일", () => {
  const read = (records: TransferPayrollRecord[]) => {
    const { buffer, ...plan } = buildBankTransferWorkbook({
      year: 2026,
      month: 7,
      alias: "유쌤",
      records,
    });
    const wb = XLSX.read(buffer, { type: "buffer" });
    const ws = wb.Sheets[wb.SheetNames[0]];
    return {
      plan,
      names: wb.SheetNames,
      aoa: XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, blankrows: false, raw: true }),
      ws,
    };
  };

  it("머리글이 양식 그대로다 — 구조를 바꾸면 은행이 읽지 못한다", () => {
    const { aoa } = read([rec({ name: "김수민", net: 3_151_830 })]);
    expect(aoa[0]).toEqual(TRANSFER_HEADER);
  });

  it("계좌번호는 문자로 저장한다 — 숫자면 앞자리 0 이 날아가고 지수 표기가 된다", () => {
    const { ws, aoa } = read([
      rec({ name: "공여진", net: 1_411_050, bankName: "케이뱅크", bankAccount: "0100106357083" }),
    ]);
    expect(ws["B2"].t).toBe("s");
    expect(aoa[1][1]).toBe("0100106357083");
  });

  it("금액은 숫자로 저장한다", () => {
    const { ws } = read([rec({ name: "김수민", net: 3_151_830 })]);
    expect(ws["C2"].t).toBe("n");
    expect(ws["C2"].v).toBe(3_151_830);
  });

  it("작성안내 시트를 함께 담는다", () => {
    const { names } = read([rec({ name: "김수민", net: 3_151_830 })]);
    expect(names).toEqual(["Sheet1", "Sheet2"]);
  });

  it("합계가 급여 + 유보금과 맞는다", () => {
    const { plan } = read([
      rec({ name: "하수정", net: 9_653_018, retentionD: 401_042 }),
      rec({ name: "박채영", net: 3_522_119 }),
    ]);
    expect(plan.total).toBe(9_653_018 + 401_042 + 3_522_119);
  });
});

describe("계좌 일괄 등록 — 같은 양식을 거꾸로 읽는다", () => {
  const sheet = (aoa: any[][]) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Sheet1");
    return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  };

  const file = sheet([
    TRANSFER_HEADER,
    ["신한은행", "110503740850", "", "김은진", "유쌤_7월사업소득", "김은진_7월"],
    ["기업은행", "50003160201010", "", "안정미", "유쌤_7월급여", "안정미_7월"],
    ["우리은행", "1002833519064", "", "안정미", "퇴직유보금_7월", "안정미_7월유보"],
  ]);

  it("은행·계좌·예금주를 읽는다", () => {
    const { rows } = parseBankAccountWorkbook(file);
    expect(rows).toHaveLength(3);
    // 입금통장표시가 '사업소득' 인 줄 — 어느 칸에 넣을지는 직원을 보고 정한다(아래 「사업소득 줄」)
    expect(rows[0]).toMatchObject({ name: "김은진", bankName: "신한은행", bankAccount: "110503740850", kind: "BIZ_INCOME" });
    expect(rows[1]).toMatchObject({ name: "안정미", kind: "PAY" });
  });

  it("유보금 줄은 퇴직유보금 통장으로 간다 — 뭉뚱그리면 급여 계좌를 덮어쓴다", () => {
    const { rows } = parseBankAccountWorkbook(file);
    expect(rows[2]).toMatchObject({ name: "안정미", kind: "RETENTION", bankName: "우리은행" });

    const plan = planBankAccounts(rows, [
      { id: 1, name: "김은진" },
      { id: 2, name: "안정미" },
    ]);
    const 안정미 = plan.rows.filter((r) => r.name === "안정미");
    expect(안정미[0].data).toEqual({ bankName: "기업은행", bankAccount: "50003160201010" });
    expect(안정미[1].data).toEqual({ retentionBank: "우리은행", retentionAccount: "1002833519064" });
    expect(plan.changeCount).toBe(6);
  });

  it("계좌가 빈 줄은 조용히 버리지 않고 센다", () => {
    const { rows, skipped } = parseBankAccountWorkbook(
      sheet([TRANSFER_HEADER, ["국민은행", "", "", "강하은"], ["국민은행", "111", "", "김수민"]])
    );
    expect(rows).toHaveLength(1);
    expect(skipped).toBe(1);
  });

  it("이미 값이 있으면 덮어쓰지 않는다 — 계좌를 잘못 덮으면 돈이 남에게 간다", () => {
    const { rows } = parseBankAccountWorkbook(file);
    const target = [{ id: 1, name: "김은진", bankName: "국민은행", bankAccount: "999" }];
    const keep = planBankAccounts(rows, target);
    expect(keep.rows[0].changes).toEqual([]);
    expect(keep.rows[0].kept).toHaveLength(2);

    const over = planBankAccounts(rows, target, { overwrite: true });
    expect(over.rows[0].data).toEqual({ bankName: "신한은행", bankAccount: "110503740850" });
  });

  it("표기만 다르고 같은 계좌면 변경으로 보지 않는다", () => {
    const { rows } = parseBankAccountWorkbook(
      sheet([TRANSFER_HEADER, ["국민", "456-01-030548", "", "김수민"]])
    );
    const plan = planBankAccounts(rows, [
      { id: 1, name: "김수민", bankName: "국민은행", bankAccount: "456-01-030548" },
    ]);
    expect(plan.changeCount).toBe(0);
    expect(plan.rows[0].kept).toEqual([]);
  });

  it("등록되지 않은 이름은 알린다", () => {
    const { rows } = parseBankAccountWorkbook(file);
    const plan = planBankAccounts(rows, [{ id: 1, name: "김은진" }]);
    expect(plan.unmatched).toEqual(["안정미"]);
    expect(plan.matchedCount).toBe(1);
  });

  it("동명이인은 자동으로 넣지 않는다", () => {
    const { rows } = parseBankAccountWorkbook(file);
    const plan = planBankAccounts(rows, [
      { id: 1, name: "김은진" },
      { id: 2, name: "안정미" },
      { id: 3, name: "안정미" },
    ]);
    expect(plan.rows[1].errors[0]).toContain("2명");
    expect(plan.rows[1].data).toEqual({});
  });

  it("내보낸 파일을 그대로 다시 읽어도 같은 계좌가 나온다 (왕복)", () => {
    const { buffer } = buildBankTransferWorkbook({
      year: 2026,
      month: 7,
      alias: "유쌤",
      records: [
        rec({ name: "안정미", net: 8_347_120, retentionD: 117_919, bankName: "기업은행", bankAccount: "50003160201010", retentionBank: "우리은행", retentionAccount: "1002833519064" }),
      ],
    });
    const { rows } = parseBankAccountWorkbook(buffer);
    expect(rows).toEqual([
      { rowNo: 2, name: "안정미", bankName: "기업은행", bankAccount: "50003160201010", kind: "PAY" },
      { rowNo: 3, name: "안정미", bankName: "우리은행", bankAccount: "1002833519064", kind: "RETENTION" },
    ]);
  });
});

/* ───────────── 경업금지 보상금 — 급여와 다른 줄로 (v1.69) ───────────── */
//
// 보상금은 계약서가 「임금 항목과 구분하여 지급」한다고 적는 돈이다(근로계약서 제4조 · 위탁계약서 제5조는
// 「수수료와 별도로」). 그래서 이체도 급여와 섞지 않고 **다른 줄**로 낸다(v1.69).
//
// **그 줄은 이 회사 파일이 아니라 별도 사업장(2관) 파일에 실린다**(v1.79.0 요청 — 「급여이체 엑셀 파일을 생성할 때
// 경업금지보상금은 2관학원 소속으로」). 보상금의 실제 지급처가 2관이고(세무 자료도 2관의 「경업금지보상금」 시트다)
// 출금 계좌가 다른 사업자라 한 파일에 섞을 수 없다. 받는 통장(급여 계좌)과 통장에 찍히는 문구(「유쌤_보상금」)는 그대로다.
// 두 파일을 더하면 예전의 한 줄(실지급액)과 같다.

describe("경업금지 보상금 — 별도 사업장(2관) 파일에 실린다", () => {
  // 가상 강사: 실수령 3,160,000원 가운데 보상금 300,000원
  const worker = (o: Partial<Parameters<typeof rec>[0]> = {}) =>
    rec({ name: "가상강사", net: 3_160_000, nonCompeteP: 300_000, bankName: "국민", bankAccount: "455-40101-030548", ...o });
  // 별도 사업장 파일 — 사업소득 줄은 그 사업장의 약칭, 보상금 줄은 이 회사의 약칭(받는 사람 통장 문구는 그대로)
  const bizFile = (records: TransferPayrollRecord[], o: { month?: number; nonCompeteAlias?: string } = {}) =>
    buildTransferRows({
      year: 2026,
      month: o.month ?? 7,
      alias: "가상2관",
      nonCompeteAlias: o.nonCompeteAlias ?? "유쌤",
      records,
      payer: "BIZ",
    });

  it("이 회사 파일에는 보상금 줄이 없다 — 급여 줄에서 보상금만큼 빠지고, 누구의 보상금이 빠졌는지 알린다", () => {
    const plan = build([worker()]);
    expect(plan.rows).toEqual([
      {
        bank: "국민은행",
        account: "45540101030548",
        amount: 2_860_000,
        holder: "가상강사",
        depositMemo: "유쌤_7월급여",
        withdrawMemo: "가상강사_7월",
        kind: "PAY",
        name: "가상강사",
      },
    ]);
    expect(plan.total).toBe(2_860_000);
    // 별도 사업장 파일을 따로 받아야 한다 — 조용히 빠지면 보상금이 지급되지 않는다
    expect(plan.nonCompeteExcluded).toEqual(["가상강사"]);
    expect(plan.nonCompeteSplit).toEqual([]);
    expect(plan.nonCompeteShort).toEqual([]);
  });

  it("별도 사업장 파일에 보상금 줄이 실린다 — 급여 계좌로, 통장 문구는 요청한 글자 그대로", () => {
    const plan = bizFile([worker()]);
    expect(plan.rows).toEqual([
      {
        bank: "국민은행",
        account: "45540101030548",
        amount: 300_000,
        holder: "가상강사",
        // 받는 사람 통장에 찍히는 문구 — 예전 그대로(이 회사 약칭 + _보상금). 지급처가 바뀌어도 직원이 보는 글자는 같다
        depositMemo: "유쌤_보상금",
        // 보내는 통장(별도 사업장)에는 누구의 어느 달 보상금인지 남는다(유보금 줄의 '…_7월유보' 와 같은 꼴)
        withdrawMemo: "가상강사_7월보상",
        kind: "NONCOMPETE",
        name: "가상강사",
      },
    ]);
    expect(plan.nonCompeteSplit).toEqual(["가상강사"]);
    expect(plan.nonCompeteExcluded).toEqual([]);
    expect(plan.nonCompeteShort).toEqual([]);
  });

  it("두 파일을 더하면 실지급액 그대로다 — 나가는 돈의 합계는 바뀌지 않는다", () => {
    const records = [worker(), rec({ name: "가상직원", net: 2_000_000 })];
    const company = build(records);
    const biz = bizFile(records);
    expect(company.total + biz.total).toBe(3_160_000 + 2_000_000);
    expect(company.rows.map((r) => [r.name, r.amount])).toEqual([
      ["가상강사", 2_860_000],
      ["가상직원", 2_000_000],
    ]);
    expect(biz.rows.map((r) => [r.name, r.amount])).toEqual([["가상강사", 300_000]]);
  });

  it("보상금이 없는 사람은 예전 그대로 — 이 회사 파일 한 줄이고 별도 사업장 파일에는 없다", () => {
    for (const nonCompeteP of [undefined, null, 0, -1]) {
      const company = build([worker({ nonCompeteP })]);
      expect(company.rows).toHaveLength(1);
      expect(company.rows[0]).toMatchObject({ amount: 3_160_000, depositMemo: "유쌤_7월급여", kind: "PAY" });
      expect(company.nonCompeteExcluded).toEqual([]);
      const biz = bizFile([worker({ nonCompeteP })]);
      expect(biz.rows).toEqual([]);
      expect(biz.nonCompeteSplit).toEqual([]);
    }
  });

  it("이 회사 파일의 순서는 사업소득(위탁) → 급여 → 퇴직유보금 — 보상금 줄이 빠졌을 뿐 예전 그대로", () => {
    const plan = build([
      worker({ payScheme: "INCENTIVE", retentionD: 50_000 }),
      rec({ name: "가상직원", net: 2_000_000 }),
      rec({ name: "가상위탁", net: 5_802_000, payScheme: "RATIO", nonCompeteP: 450_000 }),
    ]);
    expect(plan.rows.map((r) => `${r.name}:${r.kind}:${r.amount}`)).toEqual([
      "가상위탁:PAY:5352000",
      "가상강사:PAY:2860000",
      "가상직원:PAY:2000000",
      "가상강사:RETENTION:50000",
    ]);
    expect(plan.nonCompeteExcluded).toEqual(["가상강사", "가상위탁"]);
  });

  it("별도 사업장 파일의 순서는 사업소득 → 보상금(위탁 → 근로) — 종류별로 모아 은행 화면에서 훑기 쉽게", () => {
    const plan = bizFile([
      worker({ payScheme: "INCENTIVE", retentionD: 50_000 }),
      rec({ name: "가상직원", net: 2_000_000 }),
      rec({ name: "가상위탁", net: 5_802_000, payScheme: "RATIO", nonCompeteP: 450_000 }),
      rec({
        name: "가상비율",
        net: 6_202_150,
        payScheme: "RATIO",
        ratioEmployee: true,
        bizIncomeP: 1_450_000,
        bizTaxD: 43_500,
        bizLocalTaxD: 4_350,
        nonCompeteP: 450_000,
      }),
    ]);
    expect(plan.rows.map((r) => `${r.name}:${r.kind}:${r.amount}:${r.depositMemo}`)).toEqual([
      "가상비율:PAY:1402150:가상2관_7월사업소득",
      "가상위탁:NONCOMPETE:450000:유쌤_보상금",
      "가상강사:NONCOMPETE:300000:유쌤_보상금",
      "가상비율:NONCOMPETE:450000:유쌤_보상금",
    ]);
    // 퇴직유보금은 이 회사가 보낸다 — 별도 사업장 파일에 실리지 않는다
    expect(plan.rows.some((r) => r.kind === "RETENTION")).toBe(false);
    expect(plan.total).toBe(1_402_150 + 450_000 + 300_000 + 450_000);
  });

  it("위탁계약자(3.3%) — 보상금 줄은 보상금 명세서의 차인지급액이고, 이 회사 줄은 그만큼 뺀 금액이다", () => {
    // 수수료 555만 + 보상금 45만 = 600만에 3.3%(소득세 180,000 · 지방소득세 18,000)가 걸려 실지급 5,802,000원.
    // 지급처가 갈리므로 원천징수도 지급액 비율로 나눈다 — 보상금 45만 몫은 13,500 + 1,350 = 14,850원
    // (보상금 명세서·세무 자료의 「경업금지보상금」 시트와 같은 배분 — lib/non-compete-statement.ts)
    const r = rec({
      name: "가상위탁",
      net: 5_802_000,
      gross: 6_000_000,
      incomeTaxD: 180_000,
      localTaxD: 18_000,
      payScheme: "RATIO",
      incomeType: "FREELANCE",
      nonCompeteP: 450_000,
    });
    const company = build([r]);
    expect(company.rows.map((x) => [x.depositMemo, x.withdrawMemo, x.amount])).toEqual([
      ["유쌤_7월사업소득", "가상위탁_7월", 5_366_850],
    ]);
    const biz = bizFile([r]);
    expect(biz.rows.map((x) => [x.depositMemo, x.withdrawMemo, x.amount])).toEqual([["유쌤_보상금", "가상위탁_7월보상", 435_150]]);
    expect(company.total + biz.total).toBe(5_802_000);
  });

  it("3.3% 로 진행하는 근로계약자도 같은 배분이다 — 통장 문구만 '급여'", () => {
    const r = rec({
      name: "가상강사",
      net: 3_868_000,
      gross: 4_000_000,
      incomeTaxD: 120_000,
      localTaxD: 12_000,
      incomeType: "FREELANCE",
      nonCompeteP: 300_000,
    });
    const company = build([r]);
    const biz = bizFile([r]);
    // 보상금 30만 몫의 3.3% = 9,000 + 900
    expect(biz.rows.map((x) => x.amount)).toEqual([290_100]);
    expect(company.rows.map((x) => [x.depositMemo, x.amount])).toEqual([["유쌤_7월급여", 3_577_900]]);
    expect(company.total + biz.total).toBe(3_868_000);
  });

  it("근로계약(4대보험)은 공제가 근로소득에 남는다 — 보상금 줄은 보상금 금액 그대로", () => {
    const r = worker({ gross: 3_500_000, incomeTaxD: 80_000, localTaxD: 8_000 });
    expect(bizFile([r]).rows.map((x) => x.amount)).toEqual([300_000]);
    expect(build([r]).rows.map((x) => x.amount)).toEqual([2_860_000]);
  });

  it("3.3% 기록인데 지급액 계가 없으면(배분할 근거가 없다) 보상금 금액 그대로 싣는다 — 합계는 여전히 실지급액", () => {
    const r = rec({ name: "가상위탁", net: 5_802_000, payScheme: "RATIO", incomeType: "FREELANCE", nonCompeteP: 450_000 });
    const company = build([r]);
    const biz = bizFile([r]);
    expect(biz.rows.map((x) => x.amount)).toEqual([450_000]);
    expect(company.rows.map((x) => x.amount)).toEqual([5_352_000]);
    expect(company.total + biz.total).toBe(5_802_000);
  });

  it("예금주가 본인과 다르면(보호자 명의) 보상금 줄도 그 이름으로 나간다 — 급여 줄과 같은 통장이다", () => {
    const plan = bizFile([worker({ bankHolder: "가상보호자" })]);
    expect(plan.rows.map((r) => r.holder)).toEqual(["가상보호자"]);
    expect(plan.rows[0].withdrawMemo).toBe("가상강사_7월보상"); // 보내는 통장에는 직원 이름으로
  });

  it("퇴직유보금 통장·사업소득용 계좌가 따로 있어도 보상금은 급여 계좌로 간다", () => {
    const r = worker({
      payScheme: "INCENTIVE",
      retentionD: 50_000,
      retentionBank: "우리",
      retentionAccount: "1002-833519064",
      bizIncomeBank: "카카오뱅크",
      bizIncomeAccount: "3333011234567",
    });
    expect(bizFile([r]).rows.map((x) => [x.kind, x.account])).toEqual([["NONCOMPETE", "45540101030548"]]);
    expect(build([r]).rows.map((x) => [x.kind, x.account])).toEqual([
      ["PAY", "45540101030548"],
      ["RETENTION", "1002833519064"],
    ]);
  });

  it("급여 계좌가 비면 두 파일 모두 줄을 만들지 않고 누구인지 알린다 — 별도 사업장 파일은 보상금 줄임을 밝힌다", () => {
    const r = worker({ bankAccount: "" });
    const company = build([r]);
    expect(company.rows).toEqual([]);
    expect(company.missingAccount).toEqual(["가상강사"]);
    const biz = bizFile([r]);
    expect(biz.rows).toEqual([]);
    expect(biz.missingAccount).toEqual(["가상강사(보상금)"]);
    expect(biz.nonCompeteSplit).toEqual([]);
  });

  it("실지급액이 보상금보다 적으면 보상금 줄만 실지급액만큼 나가고, 누구인지 알린다", () => {
    // 급여에서 다 못 뗀 공제(주차비·실비 등)가 보상금까지 깎은 달 — 이체할 수 있는 돈은 실지급액뿐이다
    const r = worker({ net: 250_000 });
    const biz = bizFile([r]);
    expect(biz.rows).toEqual([expect.objectContaining({ kind: "NONCOMPETE", amount: 250_000, depositMemo: "유쌤_보상금" })]);
    expect(biz.nonCompeteShort).toEqual(["가상강사(보상금 300,000원 중 250,000원)"]);
    // 이 회사 파일에는 줄이 없다 — 0원이 아니라 '별도 사업장 파일로 갔다' 로 알린다
    const company = build([r]);
    expect(company.rows).toEqual([]);
    expect(company.zeroAmount).toEqual([]);
    expect(company.nonCompeteExcluded).toEqual(["가상강사"]);
    expect(company.total + biz.total).toBe(250_000);
    // 실지급액이 보상금과 꼭 같으면 급여 줄이 없을 뿐 모자란 것은 아니다
    const exact = worker({ net: 300_000 });
    expect(bizFile([exact]).rows.map((x) => [x.kind, x.amount])).toEqual([["NONCOMPETE", 300_000]]);
    expect(bizFile([exact]).nonCompeteShort).toEqual([]);
    expect(build([exact]).rows).toEqual([]);
    expect(build([exact]).zeroAmount).toEqual([]);
  });

  it("실지급액이 0 이하면 보상금이 있어도 어느 파일에도 줄이 없다 — 이 회사 파일이 지급액 0원으로 알린다", () => {
    for (const net of [0, -10_000]) {
      const company = build([worker({ net })]);
      expect(company.rows).toEqual([]);
      expect(company.zeroAmount).toEqual(["가상강사"]);
      expect(company.nonCompeteExcluded).toEqual([]);
      const biz = bizFile([worker({ net })]);
      expect(biz.rows).toEqual([]);
      expect(biz.nonCompeteSplit).toEqual([]);
      expect(biz.nonCompeteShort).toEqual([]);
    }
  });

  it("비율제 근로계약(상한) — 별도 사업장 파일에 사업소득과 보상금이 함께 실리고, 이 회사 파일에는 비율급만 남는다", () => {
    // 실수령 6,202,150 = 이 회사 4,350,000(비율급) + 별도 사업장 1,852,150(사업소득 1,402,150 + 보상금 450,000)
    const r = rec({
      name: "가상강사",
      net: 6_202_150,
      payScheme: "RATIO",
      ratioEmployee: true,
      bizIncomeP: 1_450_000,
      bizTaxD: 43_500,
      bizLocalTaxD: 4_350,
      nonCompeteP: 450_000,
    });
    const company = build([r]);
    expect(company.rows.map((x) => [x.depositMemo, x.amount])).toEqual([["유쌤_7월급여", 4_350_000]]);
    expect(company.bizExcluded).toEqual(["가상강사"]);
    expect(company.nonCompeteExcluded).toEqual(["가상강사"]);
    const biz = bizFile([r]);
    expect(biz.rows.map((x) => [x.depositMemo, x.amount])).toEqual([
      ["가상2관_7월사업소득", 1_402_150],
      ["유쌤_보상금", 450_000],
    ]);
    expect(biz.nonCompeteSplit).toEqual(["가상강사"]);
    expect(company.total + biz.total).toBe(6_202_150);
  });

  it("사업소득용 계좌가 있는 사람 — 사업소득 줄은 그 계좌로, 보상금 줄은 급여 계좌로 간다", () => {
    const r = rec({
      name: "가상강사",
      net: 6_202_150,
      payScheme: "RATIO",
      ratioEmployee: true,
      bizIncomeP: 1_450_000,
      bizTaxD: 43_500,
      bizLocalTaxD: 4_350,
      nonCompeteP: 450_000,
      bizIncomeBank: "카카오",
      bizIncomeAccount: "3333-01-1234567",
    });
    const biz = bizFile([r]);
    expect(biz.rows.map((x) => [x.kind, x.bank, x.account])).toEqual([
      ["PAY", "카카오뱅크", "3333011234567"],
      ["NONCOMPETE", "신한은행", "110503740850"],
    ]);
    // 보상금 줄은 급여 계좌라 '사업소득용 계좌가 없어 급여 계좌로' 경고와 무관하다
    expect(biz.bizToSalaryAccount).toEqual([]);
  });

  it("어느 계좌도 없는 사람은 이름을 한 번만 알린다 — 사업소득 줄과 보상금 줄이 함께 빠진다", () => {
    const r = rec({
      name: "가상강사",
      net: 6_202_150,
      payScheme: "RATIO",
      ratioEmployee: true,
      bizIncomeP: 1_450_000,
      bizTaxD: 43_500,
      bizLocalTaxD: 4_350,
      nonCompeteP: 450_000,
      bankName: null,
      bankAccount: null,
    });
    const biz = bizFile([r]);
    expect(biz.rows).toEqual([]);
    expect(biz.missingAccount).toEqual(["가상강사"]);
  });

  it("보상금 줄의 통장 문구는 이 회사의 약칭을 따른다 — 약칭을 안 넘기면 파일의 약칭", () => {
    const plan = bizFile([worker()], { month: 11, nonCompeteAlias: "가상학원" });
    expect(plan.rows.map((r) => r.depositMemo)).toEqual(["가상학원_보상금"]);
    expect(plan.rows[0].withdrawMemo).toBe("가상강사_11월보상");
    const noAlias = buildTransferRows({ year: 2026, month: 11, alias: "가상2관", records: [worker()], payer: "BIZ" });
    expect(noAlias.rows.map((r) => r.depositMemo)).toEqual(["가상2관_보상금"]);
  });

  it("워크북에 그대로 실리고, 다시 읽으면 급여 계좌로 읽힌다 — 유보금·사업소득용 계좌로 잘못 들어가지 않는다", () => {
    const { buffer } = buildBankTransferWorkbook({
      year: 2026,
      month: 7,
      alias: "가상2관",
      nonCompeteAlias: "유쌤",
      records: [worker()],
      payer: "BIZ",
    });
    const wb = XLSX.read(buffer, { type: "buffer" });
    const aoa = XLSX.utils.sheet_to_json<any[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, blankrows: false, raw: true });
    expect(aoa[0]).toEqual(TRANSFER_HEADER);
    expect(aoa.slice(1).map((r) => r.slice(0, 6))).toEqual([
      ["국민은행", "45540101030548", 300_000, "가상강사", "유쌤_보상금", "가상강사_7월보상"],
    ]);
    // 계좌 일괄 등록으로 되읽기 — 보상금 줄은 급여 계좌와 같은 통장이다
    const { rows } = parseBankAccountWorkbook(buffer);
    expect(rows.map((r) => r.kind)).toEqual(["PAY"]);
    const plan = planBankAccounts(rows, [{ id: 1, name: "가상강사" }]);
    expect(plan.rows.map((r) => r.data)).toEqual([{ bankName: "국민은행", bankAccount: "45540101030548" }]);
    // 이 회사 파일에는 급여 줄만 남는다
    const own = buildBankTransferWorkbook({ year: 2026, month: 7, alias: "유쌤", records: [worker()] });
    const ownAoa = XLSX.utils.sheet_to_json<any[]>(XLSX.read(own.buffer, { type: "buffer" }).Sheets["Sheet1"], {
      header: 1,
      blankrows: false,
      raw: true,
    });
    expect(ownAoa.slice(1).map((r) => r.slice(0, 6))).toEqual([
      ["국민은행", "45540101030548", 2_860_000, "가상강사", "유쌤_7월급여", "가상강사_7월"],
    ]);
  });
});

/* ───────────── 사업소득용 계좌 (v1.62) ───────────── */
//
// 근로소득(이 회사)과 사업소득(별도 사업장)을 함께 받는 직원 — 비율제 근로계약 + 근로소득 상한.
// 급여 계좌·퇴직유보금 계좌와 별도로 사업소득용 계좌를 두면 별도 사업장 파일이 그 계좌로 나간다.

describe("사업소득용 계좌 — 별도 사업장이 보내는 사업소득은 다른 통장으로", () => {
  // 가상 직원: 실수령 5,350,000 가운데 별도 사업장 몫 1,450,000 − 3.3%(43,500 + 4,350) = 1,402,150
  const split = (o: Partial<TransferPayrollRecord["employee"]> = {}) =>
    rec({
      name: "가상강사",
      net: 5_350_000,
      payScheme: "RATIO",
      ratioEmployee: true,
      bizIncomeP: 1_450_000,
      bizTaxD: 43_500,
      bizLocalTaxD: 4_350,
      bankName: "신한",
      bankAccount: "110-503-740850",
      ...o,
    });
  const bizFile = (records: TransferPayrollRecord[]) =>
    buildTransferRows({ year: 2026, month: 11, alias: "가상A", records, payer: "BIZ" });

  it("사업소득용 계좌가 있으면 별도 사업장 파일은 그 계좌로 나간다", () => {
    const plan = bizFile([split({ bizIncomeBank: "카카오", bizIncomeAccount: "3333-01-1234567" })]);
    expect(plan.rows).toEqual([
      expect.objectContaining({
        bank: "카카오뱅크",
        account: "3333011234567",
        amount: 1_402_150,
        holder: "가상강사",
        depositMemo: "가상A_11월사업소득",
      }),
    ]);
    expect(plan.bizToSalaryAccount).toEqual([]);
    expect(plan.missingAccount).toEqual([]);
  });

  it("이 회사 파일(근로소득)은 그대로 급여 계좌로 나간다 — 두 통장이 갈린다", () => {
    const r = split({ bizIncomeBank: "카카오뱅크", bizIncomeAccount: "3333011234567" });
    const company = build([r]);
    expect(company.rows).toEqual([
      expect.objectContaining({ bank: "신한은행", account: "110503740850", amount: 5_350_000 - 1_402_150, depositMemo: "유쌤_7월급여" }),
    ]);
    expect(company.bizExcluded).toEqual(["가상강사"]);
    // 이 회사 파일에는 사업소득 줄이 없으므로 알릴 것도 없다
    expect(company.bizToSalaryAccount).toEqual([]);
    // 두 파일을 더하면 그 사람의 실수령 전체
    expect(company.total + bizFile([r]).total).toBe(5_350_000);
  });

  it("사업소득용 계좌가 없으면 급여 계좌로 나가고 누구인지 알린다 — 조용히 한 통장에 섞이지 않게", () => {
    const plan = bizFile([split()]);
    expect(plan.rows).toEqual([expect.objectContaining({ bank: "신한은행", account: "110503740850", amount: 1_402_150 })]);
    expect(plan.bizToSalaryAccount).toEqual(["가상강사"]);
  });

  it("예금주 — 사업소득용 계좌는 그 계좌의 예금주를 쓰고, 급여 계좌의 예금주를 빌리지 않는다", () => {
    // 급여 계좌는 가족 명의, 사업소득용 계좌는 상호 명의 사업자 통장
    const own = bizFile([split({ bankHolder: "가상보호자", bizIncomeBank: "국민", bizIncomeAccount: "123456789012", bizIncomeHolder: " 가상연구소(가상강사) " })]);
    expect(own.rows[0].holder).toBe("가상연구소(가상강사)");
    // 사업소득용 예금주가 비면 성명 — 급여 계좌의 예금주(가상보호자)가 아니다
    const blank = bizFile([split({ bankHolder: "가상보호자", bizIncomeBank: "국민", bizIncomeAccount: "123456789012" })]);
    expect(blank.rows[0].holder).toBe("가상강사");
    // 사업소득용 계좌가 없어 급여 계좌로 가면 그 계좌의 예금주 그대로
    expect(bizFile([split({ bankHolder: "가상보호자" })]).rows[0].holder).toBe("가상보호자");
  });

  it("반만 들어 있으면 급여 계좌로 넘겨짚지 않는다 — 줄을 만들지 않고 무엇이 빠졌는지 알린다", () => {
    const noAccount = bizFile([split({ bizIncomeBank: "국민은행" })]);
    expect(noAccount.rows).toEqual([]);
    expect(noAccount.missingAccount).toEqual(["가상강사(사업소득용 계좌 — 계좌번호 빠짐)"]);
    expect(noAccount.bizToSalaryAccount).toEqual([]);

    const noBank = bizFile([split({ bizIncomeAccount: "123-456" })]);
    expect(noBank.rows).toEqual([]);
    expect(noBank.missingAccount).toEqual(["가상강사(사업소득용 계좌 — 은행 빠짐)"]);
  });

  it("어느 계좌도 없으면 계좌 없음으로 알린다", () => {
    const plan = bizFile([split({ bankName: null, bankAccount: null })]);
    expect(plan.rows).toEqual([]);
    expect(plan.missingAccount).toEqual(["가상강사"]);
  });

  it("급여 계좌가 비어도 사업소득용 계좌가 있으면 별도 사업장 파일은 나간다", () => {
    const r = split({ bankName: null, bankAccount: null, bizIncomeBank: "국민은행", bizIncomeAccount: "123456789012" });
    expect(bizFile([r]).rows).toHaveLength(1);
    // 이 회사 파일은 급여 계좌가 없어 빠진다 — 사업소득용 계좌로 대신 보내지 않는다
    const company = build([r]);
    expect(company.rows).toEqual([]);
    expect(company.missingAccount).toEqual(["가상강사"]);
  });

  it("퇴직유보금·위탁계약자의 줄은 사업소득용 계좌와 무관하다 — 이 회사 파일은 예전 그대로", () => {
    const plan = build([
      rec({ name: "가상위탁", net: 3_000_000, payScheme: "RATIO", isContractor: true, bizIncomeBank: "국민은행", bizIncomeAccount: "999" }),
      rec({ name: "가상인센", net: 2_000_000, retentionD: 100_000, payScheme: "INCENTIVE", bizIncomeBank: "국민은행", bizIncomeAccount: "999" }),
    ]);
    expect(plan.rows.map((r) => [r.name, r.depositMemo, r.account])).toEqual([
      ["가상위탁", "유쌤_7월사업소득", "110503740850"],
      ["가상인센", "유쌤_7월급여", "110503740850"],
      ["가상인센", "퇴직유보금_7월", "110503740850"],
    ]);
  });
});

describe("계좌 일괄 등록 — '사업소득' 줄은 직원을 보고 칸을 정한다", () => {
  const worker = { id: 1, name: "가상강사", payScheme: "RATIO", ratioEmployee: true };
  const contractor = { id: 2, name: "가상위탁", payScheme: "RATIO", ratioEmployee: false };

  it("비율제 근로자의 사업소득 줄은 사업소득용 계좌로 — 이 회사가 보내는 몫은 '급여' 로 찍히기 때문이다", () => {
    const plan = planBankAccounts(
      [{ rowNo: 2, name: "가상강사", bankName: "카카오뱅크", bankAccount: "3333011234567", kind: "BIZ_INCOME" }],
      [{ ...worker, bankName: "신한은행", bankAccount: "110503740850" }]
    );
    expect(plan.rows[0].data).toEqual({ bizIncomeBank: "카카오뱅크", bizIncomeAccount: "3333011234567" });
    expect(plan.rows[0].changes.map((c) => c.label)).toEqual(["사업소득용 은행", "사업소득용 계좌"]);
    // 계좌번호는 화면에 가려서 낸다
    expect(plan.rows[0].changes[1].to).toBe("•••••••••4567");
  });

  it("위탁계약자의 사업소득 줄은 그 사람의 급여 계좌다 — 예전 그대로", () => {
    const plan = planBankAccounts(
      [{ rowNo: 2, name: "가상위탁", bankName: "신한은행", bankAccount: "110503740850", kind: "BIZ_INCOME" }],
      [contractor]
    );
    expect(plan.rows[0].data).toEqual({ bankName: "신한은행", bankAccount: "110503740850" });
  });

  it("별도 사업장 이체 파일을 덮어쓰기로 올려도 급여 계좌가 사업소득용 계좌로 덮이지 않는다", () => {
    const r = rec({
      name: "가상강사",
      net: 5_350_000,
      payScheme: "RATIO",
      ratioEmployee: true,
      bizIncomeP: 1_450_000,
      bizTaxD: 43_500,
      bizLocalTaxD: 4_350,
      bizIncomeBank: "카카오뱅크",
      bizIncomeAccount: "3333011234567",
    });
    const { buffer } = buildBankTransferWorkbook({ year: 2026, month: 11, alias: "가상A", records: [r], payer: "BIZ" });
    const { rows } = parseBankAccountWorkbook(buffer);
    expect(rows).toEqual([{ rowNo: 2, name: "가상강사", bankName: "카카오뱅크", bankAccount: "3333011234567", kind: "BIZ_INCOME" }]);

    // 급여 계좌만 등록된 직원 — 사업소득용 계좌 칸이 채워지고 급여 계좌는 손대지 않는다
    const plan = planBankAccounts(rows, [{ ...worker, bankName: "신한은행", bankAccount: "110503740850" }], { overwrite: true });
    expect(plan.rows[0].data).toEqual({ bizIncomeBank: "카카오뱅크", bizIncomeAccount: "3333011234567" });
    expect(Object.keys(plan.rows[0].data)).not.toContain("bankAccount");
  });

  it("이 회사 파일의 '급여' 줄은 비율제 근로자도 급여 계좌로 간다", () => {
    const plan = planBankAccounts(
      [{ rowNo: 2, name: "가상강사", bankName: "신한은행", bankAccount: "110503740850", kind: "PAY" }],
      [worker]
    );
    expect(plan.rows[0].data).toEqual({ bankName: "신한은행", bankAccount: "110503740850" });
  });

  it("이미 사업소득용 계좌가 있으면 덮어쓰지 않는다 (기본)", () => {
    const rows = [{ rowNo: 2, name: "가상강사", bankName: "카카오뱅크", bankAccount: "3333011234567", kind: "BIZ_INCOME" as const }];
    const target = [{ ...worker, bizIncomeBank: "국민은행", bizIncomeAccount: "999" }];
    const keep = planBankAccounts(rows, target);
    expect(keep.rows[0].changes).toEqual([]);
    expect(keep.rows[0].kept).toHaveLength(2);
    expect(planBankAccounts(rows, target, { overwrite: true }).rows[0].data).toEqual({
      bizIncomeBank: "카카오뱅크",
      bizIncomeAccount: "3333011234567",
    });
  });
});
