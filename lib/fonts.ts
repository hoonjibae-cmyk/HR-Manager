import { readFileSync } from "fs";
import { join } from "path";

// 한글 폰트(woff2)를 base64 로 임베드하여 어디서 렌더링해도 한글이 정상 출력되도록 함.
let cachedCss: string | null = null;

function b64(file: string): string {
  const p = join(process.cwd(), "assets", "fonts", file);
  return readFileSync(p).toString("base64");
}

// NanumGothic(구글 서브셋)에는 KS 심볼(①~⑳, ㉮~㉱, ㈜, ※, ₩ 등)이 없어
// 서버리스(폴백 폰트 없음)에서 빈칸으로 출력된다. Noto Sans KR 에서 해당
// 구간만 뽑은 초소형 서브셋을 같은 family 이름 + unicode-range 로 덧입힌다.
const SYMBOL_RANGE =
  "U+2460-2487,U+3200-321E,U+3260-327F,U+203B,U+20A9,U+25A0-25CF";

// 낫표(「」) 등 CJK 구두점도 NanumGothic 서브셋에 없다 — 법령 인용(「근로기준법」)에 쓰는데
// 서버리스에서 빈칸으로 빠지면서 그 자리만큼 문장이 벌어져 보였다(로컬은 시스템 폰트로 대체돼
// 멀쩡해 보여서 더 늦게 발견된다). 같은 서체의 다른 서브셋(@fontsource nanum-gothic #109)에서
// 이 구간만 뽑아 2KB 짜리 보강본을 만들어 덧입힌다 — 서체가 같아 본문과 이질감이 없다.
//   만든 법: fontTools subset 으로 U+3000-303F 만 추출 (assets/fonts/NanumGothic-Punct-*.woff2)
const PUNCT_RANGE = "U+3000-303F";

// 체크 표시(☐☑☒✓✔)도 두 서브셋 어디에도 없다 — 방학 연차 신청서의 확인 항목이 서버리스에서
// 체크 없이 글머리표만 남았다(서명한 확인 항목이 안 보이는 셈이다). DejaVu Sans 에서 이 글자들만
// 뽑아 3KB 보강본으로 덧입힌다(라이선스: assets/fonts/CheckMarks-LICENSE.txt).
//
// **화살표(←↑→↓)와 경고 표시(⚠)도 여기서 채운다**(2026-11). NanumGothic 서브셋에는 ↑↓ 만 있고 → 가 없어,
// 「잔여 0.5일 − 신청 1일 → 신청 후 −0.5일」 같은 식의 화살표가 서버리스에서 빈칸으로 나갔다(초과사용 동의 기록·
// 명세서 산출 근거·인센티브 별지의 예시가 그랬다 — 로컬은 시스템 글꼴로 대체돼 멀쩡해 보인다).
// 확인하는 법: @sparticuz/chromium 의 bin/fonts.tar.br(Open Sans 뿐)만 든 FONTCONFIG_FILE 로 뽑아 본다.
// ↑↓ 도 함께 덧입혀 네 방향이 같은 모양이 되게 한다. 빼기 기호(−, U+2212)는 Open Sans 에 있어 그대로 나온다.
//   만든 법: pyftsubset DejaVuSans(-Bold).ttf --unicodes=U+2190-2193,U+26A0,U+2610-2612,U+2713-2714 --flavor=woff2
const CHECK_RANGE = "U+2190-2193,U+26A0,U+2610-2612,U+2713-2714";

/**
 * 바닥글 전용 @font-face — 굵기 하나(400)만.
 *
 * puppeteer 의 머리글/바닥글 틀은 **본문과 다른 문서**라 본문에 심은 폰트가 닿지 않는다.
 * 서버리스 Chromium 에는 시스템 한글 폰트가 아예 없어(로컬은 우연히 있다) 그냥 두면
 * 바닥글의 한글이 빈칸으로 나간다. 그래서 틀 안에 폰트를 따로 심는다.
 * 본문용(`fontFaceCss`)은 굵은체·심볼까지 1MB 라 바닥글엔 과하다.
 */
let cachedFooterCss: string | null = null;
export function footerFontCss(): string {
  if (cachedFooterCss) return cachedFooterCss;
  cachedFooterCss =
    `@font-face{font-family:'NanumGothic';font-style:normal;font-weight:400;` +
    `src:url(data:font/woff2;base64,${b64("NanumGothic-Regular.woff2")}) format('woff2');}`;
  return cachedFooterCss;
}

/** 문서용 @font-face CSS (base64 임베드). 최초 1회 로드 후 캐시. */
export function fontFaceCss(): string {
  if (cachedCss) return cachedCss;
  // 서버리스 렌더링 속도를 위해 최소 폰트만 임베드 (본문/제목 모두 NanumGothic)
  const faces: Array<[string, number, string, string?]> = [
    ["NanumGothic", 400, "NanumGothic-Regular.woff2"],
    ["NanumGothic", 700, "NanumGothic-Bold.woff2"],
    // 심볼 보강 서브셋 — 반드시 본체 뒤에 선언(같은 범위는 나중 선언이 우선)
    ["NanumGothic", 400, "NotoSymbols-Regular.woff2", SYMBOL_RANGE],
    ["NanumGothic", 700, "NotoSymbols-Bold.woff2", SYMBOL_RANGE],
    ["NanumGothic", 400, "NanumGothic-Punct-Regular.woff2", PUNCT_RANGE],
    ["NanumGothic", 700, "NanumGothic-Punct-Bold.woff2", PUNCT_RANGE],
    ["NanumGothic", 400, "CheckMarks-Regular.woff2", CHECK_RANGE],
    ["NanumGothic", 700, "CheckMarks-Bold.woff2", CHECK_RANGE],
  ];
  cachedCss = faces
    .map(
      ([family, weight, file, range]) => `@font-face{
  font-family:'${family}';
  font-style:normal;
  font-weight:${weight};
  src:url(data:font/woff2;base64,${b64(file)}) format('woff2');${range ? `\n  unicode-range:${range};` : ""}
}`
    )
    .join("\n");
  return cachedCss;
}
