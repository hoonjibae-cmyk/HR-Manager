// 문서 링크 토큰 — 용도(scope)를 가른다.
//
// 방학 신청 문서와 휴가 사용 확인서가 같은 토큰 기계를 쓰는데, 둘 다 '번호 + 슬랙 사용자' 를 서명한다.
// 용도를 서명에 넣지 않으면 **방학 문서 링크의 토큰이 같은 번호의 확인서를 여는 데 쓰일 수 있다**(번호는 표마다 따로 센다).

import { describe, it, expect } from "vitest";
import { signDocToken, verifyDocToken, DOC_TOKEN_TTL_SEC, LEAVE_CERT_TOKEN_SCOPE } from "./vacation-token";

const secret = "s".repeat(40);
const now = Date.UTC(2026, 11, 14, 3, 0, 0);

describe("문서 링크 토큰", () => {
  it("용도를 안 주면 방학 신청 문서용이다 — 이미 나간 링크가 그대로 열린다", () => {
    const t = signDocToken({ sid: 5, u: "U1" }, secret, now);
    expect(verifyDocToken(t, secret, now)).toEqual({ sid: 5, u: "U1" });
    expect(signDocToken({ sid: 5, u: "U1" }, secret, now, "vacdoc")).toBe(t);
  });

  it("**확인서용 토큰은 확인서 용도로만 열린다**", () => {
    const t = signDocToken({ sid: 5, u: "U1" }, secret, now, LEAVE_CERT_TOKEN_SCOPE);
    expect(verifyDocToken(t, secret, now, LEAVE_CERT_TOKEN_SCOPE)).toEqual({ sid: 5, u: "U1" });
    expect(verifyDocToken(t, secret, now)).toBeNull();
  });

  it("**방학 문서용 토큰으로 확인서를 열 수 없다**", () => {
    const t = signDocToken({ sid: 5, u: "U1" }, secret, now);
    expect(verifyDocToken(t, secret, now, LEAVE_CERT_TOKEN_SCOPE)).toBeNull();
  });

  it("확인서용 토큰도 서명·만료를 본다", () => {
    const t = signDocToken({ sid: 5, u: "U1" }, secret, now, LEAVE_CERT_TOKEN_SCOPE);
    expect(verifyDocToken(t, "y".repeat(40), now, LEAVE_CERT_TOKEN_SCOPE)).toBeNull();
    expect(verifyDocToken(t, secret, now + (DOC_TOKEN_TTL_SEC + 5) * 1000, LEAVE_CERT_TOKEN_SCOPE)).toBeNull();
    expect(verifyDocToken(t, secret, now + (DOC_TOKEN_TTL_SEC - 5) * 1000, LEAVE_CERT_TOKEN_SCOPE)).toEqual({ sid: 5, u: "U1" });
    const [, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ sid: 6, u: "U1", exp: 9e9 })).toString("base64url");
    expect(verifyDocToken(`${forged}.${sig}`, secret, now, LEAVE_CERT_TOKEN_SCOPE)).toBeNull();
  });
});
