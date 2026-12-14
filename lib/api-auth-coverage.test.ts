import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "fs";
import { join, relative } from "path";

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory()
      ? routeFiles(path)
      : entry.name === "route.ts"
        ? [path]
        : [];
  });
}

const dedicatedAuth = new Set([
  "app/api/management/payroll-summary/route.ts",
  "app/api/management/expense-delivery/route.ts",
  "app/api/auth/login/route.ts",
  "app/api/auth/logout/route.ts",
  "app/api/auth/portal/route.ts",
  // 캘린더 변경 알림 — 크론과 같은 CRON_SECRET(Bearer) 대조. x-vercel-cron 헤더는 위조되므로 믿지 않는다
  "app/api/calendar-alerts/route.ts",
  "app/api/cron/route.ts",
  // Durable placement reply queue: exact CRON_SECRET Bearer comparison, no cookie auth.
  "app/api/cron/placement-replies/route.ts",
  "app/api/directory/app-users/route.ts",
  // 휴가 사용 확인서 — 직원 본인이 슬랙 DM 버튼으로 받은 15분짜리 서명 링크(용도를 가른 토큰 + 발급 기록의 주인 재대조)
  "app/api/documents/leave-cert/file/route.ts",
  // 휴일 표 — 학생 카드가 x-api-key 로 받아 간다 (명부 창구와 같은 열쇠)
  "app/api/directory/holidays/route.ts",
  "app/api/directory/teachers/route.ts",
  // 학생카드 명부 전용 키를 양쪽 메서드에서 검사하는 서버 간 확인 자료 수신 창구.
  "app/api/integrations/student-card/incentive/route.ts",
  "app/api/portal/self-service/route.ts",
  "app/api/portal/self-service/certificate/route.ts",
  "app/api/portal/monthly-operations/notify/route.ts",
  // 포털 조교 인증번호 DM — 다른 포털 라우트와 같은 authenticatedPortalStaff 서명 검증
  "app/api/portal/guest-login/route.ts",
  "app/api/slack/command/route.ts",
  "app/api/slack/events/route.ts",
  "app/api/slack/interactivity/route.ts",
  "app/api/slack/notify/route.ts",
  // OMR service-key only; immutable Slack result snapshots.
  "app/api/slack/placement-results/route.ts",
  // OMR-only service key plus a fresh HR employee role check before queuing comments.
  "app/api/slack/placement-assigned/route.ts",
  // 직원 본인 문서 — 슬랙이 본인에게 준 15분짜리 서명 토큰 + 제출 주인 대조
  "app/api/vacation/doc/route.ts",
]);

describe("HR API authentication coverage", () => {
  it("protects every non-integration API route with the current HR user check", () => {
    const root = process.cwd();
    const missing = routeFiles(join(root, "app", "api"))
      .map((file) => relative(root, file).replaceAll("\\", "/"))
      .filter((file) => !dedicatedAuth.has(file))
      .filter((file) => !/\b(?:isAuthed|currentHrUser)\(/.test(readFileSync(join(root, file), "utf8")));
    expect(missing).toEqual([]);
  });
});
