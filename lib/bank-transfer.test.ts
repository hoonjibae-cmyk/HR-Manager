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
// 「수수료와 별도로」). 그래서 이체 파일도 급여와 섞지 않고 **같은 계좌로 가는 다른 줄**로 낸다 —
// 받는 사람 통장에 「유쌤_보상금」으로 찍힌다. 두 줄을 더하면 예전의 한 줄(실지급액)과 같다.

describe("경업금지 보상금 — 급여와 다른 줄로 나간다", () => {
  // 가상 강사: 실수령 3,160,000원 가운데 보상금 300,000원
  const worker = (o: Partial<Parameters<typeof rec>[0]> = {}) =>
    rec({ name: "가상강사", net: 3_160_000, nonCompeteP: 300_000, bankName: "국민", bankAccount: "455-40101-030548", ...o });

  it("급여 줄에서 보상금만큼 빠지고, 같은 계좌로 보상금 줄이 따로 붙는다", () => {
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
      {
        bank: "국민은행",
        account: "45540101030548",
        amount: 300_000,
        holder: "가상강사",
        // 받는 사람 통장에 찍히는 문구 — 요청한 글자 그대로(약칭 + _보상금)
        depositMemo: "유쌤_보상금",
        // 학원 통장에는 누구의 어느 달 보상금인지 남는다(유보금 줄의 '…_7월유보' 와 같은 꼴)
        withdrawMemo: "가상강사_7월보상",
        kind: "NONCOMPETE",
        name: "가상강사",
      },
    ]);
    expect(plan.nonCompeteSplit).toEqual(["가상강사"]);
    expect(plan.nonCompeteShort).toEqual([]);
  });

  it("두 줄을 더하면 실지급액 그대로다 — 나가는 돈의 합계는 바뀌지 않는다", () => {
    const plan = build([worker(), rec({ name: "가상직원", net: 2_000_000 })]);
    expect(plan.total).toBe(3_160_000 + 2_000_000);
    expect(plan.rows.filter((r) => r.name === "가상강사").reduce((a, r) => a + r.amount, 0)).toBe(3_160_000);
  });

  it("보상금이 없는 사람은 예전 그대로 한 줄이다", () => {
    for (const nonCompeteP of [undefined, null, 0, -1]) {
      const plan = build([worker({ nonCompeteP })]);
      expect(plan.rows).toHaveLength(1);
      expect(plan.rows[0]).toMatchObject({ amount: 3_160_000, depositMemo: "유쌤_7월급여", kind: "PAY" });
      expect(plan.nonCompeteSplit).toEqual([]);
    }
  });

  it("순서는 사업소득(위탁) → 급여 → 보상금 → 퇴직유보금 — 종류별로 모아 은행 화면에서 훑기 쉽게", () => {
    const plan = build([
      worker({ payScheme: "INCENTIVE", retentionD: 50_000 }),
      rec({ name: "가상직원", net: 2_000_000 }),
      rec({ name: "가상위탁", net: 5_802_000, payScheme: "RATIO", nonCompeteP: 450_000 }),
    ]);
    expect(plan.rows.map((r) => `${r.name}:${r.kind}:${r.amount}`)).toEqual([
      "가상위탁:PAY:5352000",
      "가상강사:PAY:2860000",
      "가상직원:PAY:2000000",
      "가상위탁:NONCOMPETE:450000",
      "가상강사:NONCOMPETE:300000",
      "가상강사:RETENTION:50000",
    ]);
    expect(plan.total).toBe(5_802_000 + 3_160_000 + 2_000_000 + 50_000);
  });

  it("위탁계약자도 가른다 — 본 줄은 '사업소득', 보상금 줄은 같은 '…_보상금'", () => {
    // 수수료 555만 + 보상금 45만에 3.3%(198,000원)가 함께 걸려 실지급 5,802,000원.
    // 보상금 줄은 명세서의 보상금 금액 그대로이고, 원천징수분은 본 줄에서 빠져 있다
    const plan = build([rec({ name: "가상위탁", net: 5_802_000, payScheme: "RATIO", incomeType: "FREELANCE", nonCompeteP: 450_000 })]);
    expect(plan.rows.map((r) => [r.depositMemo, r.withdrawMemo, r.amount])).toEqual([
      ["유쌤_7월사업소득", "가상위탁_7월", 5_352_000],
      ["유쌤_보상금", "가상위탁_7월보상", 450_000],
    ]);
  });

  it("예금주가 본인과 다르면(보호자 명의) 보상금 줄도 그 이름으로 나간다 — 급여 줄과 같은 통장이다", () => {
    const plan = build([worker({ bankHolder: "가상보호자" })]);
    expect(plan.rows.map((r) => r.holder)).toEqual(["가상보호자", "가상보호자"]);
    expect(plan.rows[1].withdrawMemo).toBe("가상강사_7월보상"); // 학원 통장에는 직원 이름으로
  });

  it("퇴직유보금 통장·사업소득용 계좌가 따로 있어도 보상금은 급여 계좌로 간다", () => {
    const plan = build([
      worker({
        payScheme: "INCENTIVE",
        retentionD: 50_000,
        retentionBank: "우리",
        retentionAccount: "1002-833519064",
        bizIncomeBank: "카카오뱅크",
        bizIncomeAccount: "3333011234567",
      }),
    ]);
    expect(plan.rows.map((r) => [r.kind, r.account])).toEqual([
      ["PAY", "45540101030548"],
      ["NONCOMPETE", "45540101030548"],
      ["RETENTION", "1002833519064"],
    ]);
  });

  it("계좌가 비면 두 줄 모두 만들지 않고, 이름은 한 번만 알린다", () => {
    const plan = build([worker({ bankAccount: "" })]);
    expect(plan.rows).toEqual([]);
    expect(plan.missingAccount).toEqual(["가상강사"]);
    expect(plan.nonCompeteSplit).toEqual([]);
  });

  it("실지급액이 보상금보다 적으면 보상금 줄만 실지급액만큼 나가고, 누구인지 알린다", () => {
    // 급여에서 다 못 뗀 공제(주차비·실비 등)가 보상금까지 깎은 달 — 이체할 수 있는 돈은 실지급액뿐이다
    const plan = build([worker({ net: 250_000 })]);
    expect(plan.rows).toEqual([
      expect.objectContaining({ kind: "NONCOMPETE", amount: 250_000, depositMemo: "유쌤_보상금" }),
    ]);
    expect(plan.total).toBe(250_000);
    expect(plan.nonCompeteShort).toEqual(["가상강사(보상금 300,000원 중 250,000원)"]);
    expect(plan.zeroAmount).toEqual([]);
    // 실지급액이 보상금과 꼭 같으면 급여 줄이 없을 뿐 모자란 것은 아니다
    const exact = build([worker({ net: 300_000 })]);
    expect(exact.rows.map((r) => [r.kind, r.amount])).toEqual([["NONCOMPETE", 300_000]]);
    expect(exact.nonCompeteShort).toEqual([]);
  });

  it("실지급액이 0 이하면 보상금이 있어도 줄이 없다 — 지급액 0원으로 알린다", () => {
    for (const net of [0, -10_000]) {
      const plan = build([worker({ net })]);
      expect(plan.rows).toEqual([]);
      expect(plan.zeroAmount).toEqual(["가상강사"]);
      expect(plan.nonCompeteSplit).toEqual([]);
      expect(plan.nonCompeteShort).toEqual([]);
    }
  });

  it("비율제 근로계약(상한) — 보상금은 이 회사 파일에서만 갈리고, 별도 사업장 파일에는 실리지 않는다", () => {
    // 실수령 6,202,150 = 이 회사 4,800,000(비율급 4,350,000 + 보상금 450,000) + 별도 사업장 1,402,150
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
    expect(company.rows.map((x) => [x.depositMemo, x.amount])).toEqual([
      ["유쌤_7월급여", 4_350_000],
      ["유쌤_보상금", 450_000],
    ]);
    const biz = buildTransferRows({ year: 2026, month: 7, alias: "가상A", records: [r], payer: "BIZ" });
    expect(biz.rows.map((x) => [x.depositMemo, x.amount])).toEqual([["가상A_7월사업소득", 1_402_150]]);
    expect(biz.nonCompeteSplit).toEqual([]);
    expect(company.total + biz.total).toBe(6_202_150);
  });

  it("약칭이 바뀌면 보상금 줄의 문구도 따라간다", () => {
    const plan = buildTransferRows({ year: 2026, month: 11, alias: "가상학원", records: [worker()] });
    expect(plan.rows.map((r) => r.depositMemo)).toEqual(["가상학원_11월급여", "가상학원_보상금"]);
    expect(plan.rows[1].withdrawMemo).toBe("가상강사_11월보상");
  });

  it("워크북에 그대로 실리고, 다시 읽으면 급여 계좌로 읽힌다 — 유보금·사업소득용 계좌로 잘못 들어가지 않는다", () => {
    const { buffer } = buildBankTransferWorkbook({ year: 2026, month: 7, alias: "유쌤", records: [worker()] });
    const wb = XLSX.read(buffer, { type: "buffer" });
    const aoa = XLSX.utils.sheet_to_json<any[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, blankrows: false, raw: true });
    expect(aoa[0]).toEqual(TRANSFER_HEADER);
    expect(aoa.slice(1).map((r) => r.slice(0, 6))).toEqual([
      ["국민은행", "45540101030548", 2_860_000, "가상강사", "유쌤_7월급여", "가상강사_7월"],
      ["국민은행", "45540101030548", 300_000, "가상강사", "유쌤_보상금", "가상강사_7월보상"],
    ]);
    // 계좌 일괄 등록으로 되읽기 — 보상금 줄은 급여 계좌와 같은 통장이다
    const { rows } = parseBankAccountWorkbook(buffer);
    expect(rows.map((r) => r.kind)).toEqual(["PAY", "PAY"]);
    const plan = planBankAccounts(rows, [{ id: 1, name: "가상강사" }]);
    expect(plan.rows.map((r) => r.data)).toEqual([
      { bankName: "국민은행", bankAccount: "45540101030548" },
      { bankName: "국민은행", bankAccount: "45540101030548" },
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
