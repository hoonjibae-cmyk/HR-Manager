// 작업 이력 기록.
//
// 관리자 로그인이 비밀번호 공유 방식이라 '누가' 는 특정되지 않는다(actor=ADMIN).
// 슬랙에서 온 작업(휴가 승인·반려 등)은 슬랙 사용자까지 남고,
// 예약 발송은 CRON 으로 남아 사람이 한 일과 구분된다.

import { prisma } from "./db";
import { headers } from "next/headers";

export const ACTION_LABEL: Record<string, string> = {
  LOGIN: "로그인",
  LOGIN_FAILED: "로그인 거부",
  LOGOUT: "로그아웃",
  PAYROLL_RUN: "급여 일괄 산정",
  PAYROLL_EDIT: "급여 개별 수정",
  PAYROLL_DELETE: "급여 기록 삭제",
  PAYROLL_PRUNE: "퇴직자 급여 시트 제외",
  PAYROLL_ADD: "퇴직자 급여 시트 수동 추가",
  PAYROLL_UNLOCK: "발송 잠금 해제",
  PAYROLL_TIMESHEET: "시간기록표 반영",
  PAYROLL_INCENTIVE: "인센티브 명단 반영",
  HEADCOUNT_SYNC: "학생카드 15일자 인원 수신",
  PAYROLL_REVENUE_REVIEW: "학생카드 매출 검토·확정",
  PAYROLL_EXPORT: "세무사무소 제출자료 내려받기",
  PAYSLIP_SEND: "명세서 발송",
  PAYSLIP_SEND_SCHEDULED: "명세서 예약 발송",
  PAYSLIP_HOLD: "명세서 발송 보류",
  PAYSLIP_HOLD_RELEASE: "명세서 발송 보류 해제",
  DOC_ISSUE: "문서 발급",
  EMPLOYEE_CREATE: "직원 등록",
  EMPLOYEE_UPDATE: "직원 정보 수정",
  EMPLOYEE_DELETE: "직원 삭제",
  CONTRACT_CREATE: "계약 작성",
  CONTRACT_UPDATE: "계약 수정",
  CONTRACT_DELETE: "계약 삭제",
  CONTRACT_EFFECTIVE: "계약 발효 — 직원 카드 반영",
  CONTRACT_FILE_ADD: "계약 서명본 스캔 첨부",
  CONTRACT_FILE_DELETE: "계약 서명본 스캔 삭제",
  EMPLOYEE_FILE_ADD: "직원 서류함 파일 업로드",
  EMPLOYEE_FILE_DELETE: "직원 서류함 파일 삭제",
  LEAVE_REQUEST: "휴가 신청",
  LEAVE_OVERDRAFT_CONSENT: "연차 초과사용 급여공제 동의",
  LEAVE_APPROVE: "휴가 승인",
  LEAVE_REJECT: "휴가 반려",
  LEAVE_CANCEL: "휴가 취소 확정",
  LEAVE_ADJUST: "연차 수동 조정",
  LEAVE_CARRYOVER: "연차 이월 처리",
  LEAVE_IMPORT: "연차 사용내역 일괄 등록",
  LEAVE_COMP_GRANT: "대휴 부여",
  UNPAID_LEAVE_CREATE: "휴직·휴업 등록",
  UNPAID_LEAVE_UPDATE: "휴직·휴업 수정",
  UNPAID_LEAVE_DELETE: "휴직·휴업 삭제",
  MAKEUP_CREATE: "보강계획 사전신청",
  MAKEUP_UPDATE: "보강 실근무 확인",
  MAKEUP_DELETE: "보강 신청 삭제",
  SETTINGS_UPDATE: "설정 변경",
  HOLIDAY_SYNC: "공휴일 동기화",
  HOLIDAY_EDIT: "공휴일 직접 수정",
  NOTIFY_CONTRACT_EXPIRY: "계약 종료 예고 알림",
  NOTIFY_BIRTHDAY: "생일 안내 알림",
  NOTIFY_PROBATION_END: "수습 종료(본채용 판단) 알림",
  NOTIFY_DAILY_LEAVE: "오늘 휴가 안내",
  NOTIFY_DAILY_MAKEUP: "오늘 보강 안내",
  DAYOFF_SYNC: "평일 휴무 동기화",
  VACATION_PUBLISH: "방학 근무·연차 공고 게시",
  VACATION_CLOSED: "방학 근무·연차 공고 마감",
  VACATION_PUBLISHED: "방학 근무·연차 공고 다시 열기",
  VACATION_ARCHIVED: "방학 근무·연차 공고 보관",
  VACATION_REMIND: "방학 근무·연차 확인 요청",
  VACATION_SUBMIT: "방학 근무·연차 제출",
};

/** 되돌리기 어렵거나 돈·개인정보가 오가는 작업 (이력 화면 기본 필터) */
export const SENSITIVE_ACTIONS = [
  "PAYROLL_RUN",
  "PAYROLL_EDIT",
  "PAYROLL_REVENUE_REVIEW",
  // 15일자 인원 — 그 숫자가 인센티브 금액을 정한다
  "HEADCOUNT_SYNC",
  "PAYROLL_DELETE",
  "PAYROLL_UNLOCK",
  "PAYSLIP_SEND",
  "PAYSLIP_SEND_SCHEDULED",
  // 발송 보류 — 걸고 푸는 일이 명세서가 나가느냐를 정한다
  "PAYSLIP_HOLD",
  "PAYSLIP_HOLD_RELEASE",
  "DOC_ISSUE",
  "CONTRACT_CREATE",
  "CONTRACT_UPDATE",
  "CONTRACT_DELETE",
  "EMPLOYEE_DELETE",
  // 무급휴직 — 등록·수정·삭제가 그 달 급여와 퇴직급여 적립을 바꾼다
  "UNPAID_LEAVE_CREATE",
  "UNPAID_LEAVE_UPDATE",
  "UNPAID_LEAVE_DELETE",
];

export interface LogInput {
  action: keyof typeof ACTION_LABEL | string;
  summary: string;
  actor?: string; // ADMIN | SLACK | CRON | SYSTEM
  actorName?: string | null;
  target?: string | null;
  employeeId?: number | null;
  meta?: unknown;
}

/** 요청 IP (공유 비밀번호라 최소한의 구분 단서로 남긴다) */
async function requestIp(): Promise<string | null> {
  try {
    const h = await headers();
    const fwd = h.get("x-forwarded-for");
    return fwd ? fwd.split(",")[0].trim() : h.get("x-real-ip");
  } catch {
    return null; // 요청 컨텍스트 밖(크론 등)
  }
}

/**
 * 이력 한 줄 기록.
 * 기록 실패가 본 작업을 막으면 안 되므로 어떤 경우에도 예외를 던지지 않는다.
 */
export async function logActivity(input: LogInput): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        action: String(input.action),
        actor: input.actor ?? "ADMIN",
        actorName: input.actorName ?? null,
        target: input.target ?? null,
        employeeId: input.employeeId ?? null,
        summary: input.summary,
        detail: input.meta === undefined ? "{}" : JSON.stringify(input.meta),
        ip: input.actor === "CRON" ? null : await requestIp(),
      },
    });
  } catch (e: any) {
    console.error("[activity] 기록 실패:", e?.message);
  }
}
