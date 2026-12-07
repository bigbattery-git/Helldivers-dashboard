# @tracking-log/sdk-js

tracking-log 수집 API v1(SRS 4.1)로 오류를 보내는 JS/TS SDK다. 진입점은 세 개다.

| 진입점 | 쓰는 곳 | 자동 수집 |
|---|---|---|
| `@tracking-log/sdk-js/browser` | 브라우저, Next.js `instrumentation-client.ts` | `window` `error`, `unhandledrejection` |
| `@tracking-log/sdk-js/node` | Node 서버·크론(Node 18 이상) | `uncaughtException`, `unhandledRejection` |
| `@tracking-log/sdk-js/nextjs` | Next.js `instrumentation.ts`(Node 런타임, Next.js 15.3 이상) | `onRequestError` |

source map 업로드 명령 `tracking-log-sourcemaps`도 들어 있다. ESM과 CJS를 둘 다 낸다.

## 설치

npm에 올리지 않았다. 저장소 안에서는 workspace 의존성으로, 밖에서는 git 경로나 로컬 경로로 설치한다.

```bash
pnpm --filter @tracking-log/sdk-js build
pnpm add ../tracking-log/packages/sdk-js   # 다른 저장소에서
```

## 초기화 옵션 (FR-SDK-01)

| 옵션 | 설명 |
|---|---|
| `endpoint` | 수집 서비스 공개 주소. 예: `https://tracking-log.example.com` |
| `projectId` | 프로젝트 `public_id`(예: `p_7Hk2mQx9`) |
| `key` | 수집 키(`tlk_...`) |
| `environment` | 기본 `production` |
| `release` | 선택. 브라우저 스택을 source map으로 변환하려면 꼭 넣는다(업로드할 때와 같은 값) |
| `enabled` | 기본 `true` |
| `timeoutMs` | 기본 서버 3000, 브라우저 5000 |
| `beforeSend` | 보내기 직전 이벤트를 고치거나 `null`을 돌려 버린다 |
| `debug` | SDK 자기 오류를 콘솔에 한 줄 남긴다 |
| `inAppExclude` | 파일 경로에 들어 있으면 `in_app = false`로 볼 문자열 목록 |
| `scrubKeys` | 민감 정보로 볼 키 단어 추가(예: `"pin"`, `"card number"`) |
| `scrubPatterns` | 값에서 지울 정규식 추가 |

`key`·`projectId`·`endpoint`가 없거나 `enabled: false`면 모든 함수가 아무것도 하지 않는다. 두 번 초기화하면 뒤의 설정으로 바뀐다.

## 브라우저

```ts
import { init, captureException, setUser, setTag } from "@tracking-log/sdk-js/browser";

init({
  endpoint: "https://tracking-log.example.com",
  projectId: "p_7Hk2mQx9",
  key: "tlk_...",
  release: "shop-web@2026.12.06-1",
});

setUser({ id: "u_1042" });
setTag("page", "cart");

try {
  checkout();
} catch (e) {
  captureException(e, { extra: { cartSize: 3 } });
}
```

- 이벤트에 `source = browser`, 현재 `location.href`를 `request.url`로 넣는다.
- 대시보드의 프로젝트 설정에서 이 페이지의 origin을 허용 목록에 넣어야 한다(4.1.7).
- 직렬화한 본문이 60,000바이트 이하면 `fetch`의 `keepalive`로 보내 페이지를 떠나는 순간의 오류도 보낸다. 더 크면 `keepalive` 없이 보낸다.

## Node 서버·크론

```ts
import { init, captureException, flush } from "@tracking-log/sdk-js/node";

init({ endpoint: process.env.TRACKING_LOG_ENDPOINT, projectId: "p_7Hk2mQx9", key: process.env.TRACKING_LOG_KEY });

// 크론처럼 짧게 끝나는 프로그램은 끝나기 전에 남은 이벤트를 보낸다.
await flush(2000);
```

- `uncaughtException`: 다른 처리기가 없으면 최대 2초 보내고 나서 Node 기본 동작처럼 스택을 표준 오류에 쓰고 종료 코드 1로 끝낸다. 다른 처리기가 있으면 보내기만 하고 그 처리기에 맡긴다.
- `unhandledRejection`: 기본 모드(`--unhandled-rejections=throw`)와 `strict`에서는 Node가 예외로 올린 것을 `uncaughtException` 쪽에서 받는다(태그 `mechanism=unhandledRejection`). SDK가 `unhandledRejection` 리스너를 달면 Node 기본 동작이 바뀌므로 달지 않는다. `warn`·`none` 모드에서만 리스너를 단다.
  - 직접 `process.on("unhandledRejection", ...)`을 단 앱은 Node가 예외로 올리지 않으므로 자동 수집되지 않는다. 그 처리기 안에서 `captureException(reason)`을 부른다. `warn-with-error-code` 모드도 같다.
- 전송은 `node:http(s)`와 SDK 전용 Agent로 수집 서비스에 직접 연결한다. `HTTP_PROXY`·`HTTPS_PROXY`·`NODE_USE_ENV_PROXY`가 있어도 프록시를 거치지 않는다(FR-SDK-22). 프록시를 켜는 옵션은 없다.

## Next.js (15.3 이상)

`instrumentation.ts`(서버):

```ts
import type { Instrumentation } from "next";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { init } = await import("@tracking-log/sdk-js/nextjs");
    init({
      endpoint: process.env.TRACKING_LOG_ENDPOINT,
      projectId: process.env.TRACKING_LOG_PROJECT_ID,
      key: process.env.TRACKING_LOG_KEY,
      release: process.env.TRACKING_LOG_RELEASE,
    });
  }
}

export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { onRequestError } = await import("@tracking-log/sdk-js/nextjs");
    await onRequestError(err, request, context);
  }
};
```

- `digest`는 `tags.next_digest`에, 요청 경로·메서드는 `request`에, `context`(routerKind, routePath, routeType, renderSource, revalidateReason)는 `extra.next`에 들어간다. 요청 헤더는 보내지 않는다.
- `onRequestError`는 그 이벤트가 전송될 때까지(최대 `timeoutMs`) 기다린다.
- Edge 런타임은 지원하지 않는다(`node:http`를 쓴다).

`instrumentation-client.ts`(브라우저, 앱 코드보다 먼저 실행):

```ts
import { init } from "@tracking-log/sdk-js/browser";

init({
  endpoint: process.env.NEXT_PUBLIC_TRACKING_LOG_ENDPOINT,
  projectId: process.env.NEXT_PUBLIC_TRACKING_LOG_PROJECT_ID,
  key: process.env.NEXT_PUBLIC_TRACKING_LOG_KEY,
  release: process.env.NEXT_PUBLIC_TRACKING_LOG_RELEASE,
});
```

`error.tsx`·`global-error.tsx`가 잡은 렌더링 오류는 `window` `error` 이벤트로 오지 않을 수 있으므로 직접 보낸다. 같은 오류 객체는 한 번만 보내므로 두 경로로 와도 중복되지 않는다.

```tsx
"use client";
import { useEffect } from "react";
import { captureRenderError } from "@tracking-log/sdk-js/browser";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    captureRenderError(error);
  }, [error]);
  return <button onClick={() => reset()}>다시 시도</button>;
}
```

## 전송 정책

- 전송은 기다리지 않는 비동기다. 실패(timeout, 네트워크 오류, `5xx`)하면 재시도하지 않고 버린다. 사용자 코드에 예외를 던지지 않는다(FR-SDK-05).
- SDK 자신의 오류는 수집하지 않는다. `debug: true`일 때만 콘솔에 한 줄 남긴다(FR-SDK-06).
- `429`: `Retry-After` 초 동안 보내지 않는다(없으면 60초). `401`·`403`: 그 프로세스(브라우저는 그 페이지)가 끝날 때까지 보내지 않고 경고를 한 번 남긴다. 브라우저에서 CORS 헤더가 없어 상태를 읽을 수 없는 응답은 네트워크 오류로 보고 버린다(FR-SDK-07).
- 1분에 최대 60건, 대기 30건(넘치면 오래된 것부터 버림)(FR-SDK-08).
- 크기: 메시지 8,192자, 프레임 50개(오류 지점 쪽 유지), `extra` 16,384바이트(넘으면 `{"_truncated": true}`), 원인 예외 5개, `raw_stack` 32,768바이트. 그래도 본문이 204,800바이트를 넘으면 `extra` → `tags` → `request.headers` 순으로 비우고, 그래도 넘으면 버린다(FR-SDK-09).

## 민감 정보 지우기 (FR-SDK-04)

보내기 전에 지운다. 기본 규칙은 끌 수 없고 `scrubKeys`·`scrubPatterns`로 더할 수만 있다. `beforeSend`가 넣은 값에도 적용된다.

- 키 이름 규칙: `request.headers`, `request.url`의 쿼리 매개변수, `tags`, `extra`(깊이 10까지). 키를 단어로 나눠 `password`, `token`, `secret`, `auth`, `cookie`, `session` 등이나 `api key`, `access token` 같은 두 단어와 맞으면 값을 `[Filtered]`로 바꾼다. 단어 단위라 `author`는 남지만 `session_count`는 지워진다.
- 값 모양 규칙: 메시지·스택·URL 안의 `Bearer ...`, `Basic ...`, `tlk_`·`tls_`로 시작하는 키.
- `extra`에서 깊이 10보다 깊은 값은 `[MaxDepth]`로 바뀐다. 순환 참조는 `[Circular]`.
- 요청 본문은 보내지 않는다.

## source map 업로드 (FR-SDK-14)

```bash
TRACKING_LOG_UPLOAD_KEY=tls_... npx tracking-log-sourcemaps \
  --endpoint https://tracking-log.example.com \
  --project p_7Hk2mQx9 \
  --release shop-web@2026.12.06-1 \
  --dir .next/static \
  --url-prefix /_next/static \
  --delete-after-upload
```

- 업로드 키는 환경 변수 `TRACKING_LOG_UPLOAD_KEY`로만 받는다(명령 인자로 받지 않는다). `--endpoint`·`--project`·`--release`는 `TRACKING_LOG_ENDPOINT`·`TRACKING_LOG_PROJECT_ID`·`TRACKING_LOG_RELEASE`로도 줄 수 있다.
- `--dir` 아래의 `.js.map`·`.mjs.map`·`.cjs.map` 파일을 찾아, `--url-prefix` + 폴더 기준 경로에서 `.map`을 뗀 값을 압축 파일 URL 경로로 올린다. 예: `.next/static/chunks/app/page-1.js.map` → `/_next/static/chunks/app/page-1.js`.
- 4.2절 규격대로 `multipart/form-data`(`manifest` + `map0`, `map1` …)로 올린다. 요청 하나는 최대 50개·90 MB로 나눈다. 20 MB가 넘는 파일은 건너뛰고 종료 코드 1을 낸다.
- `429`면 `Retry-After`만큼 기다렸다 다시 올린다(최대 3번).
- `--delete-after-upload`: 모두 올린 뒤 `.map` 파일을 지운다. 20 MB를 넘어 건너뛴 파일도 공개되지 않게 함께 지운다. 업로드가 실패하면 하나도 지우지 않는다. `.css.map`은 대상이 아니다.
- Next.js에서 브라우저용 source map은 `next.config`의 `productionBrowserSourceMaps: true`로 만든다. 이 map은 JS 파일과 같은 폴더에 생기고 Next.js가 그대로 서빙하므로, 업로드 뒤 `--delete-after-upload`로 지워 원본 소스가 공개되지 않게 한다.

## 개발

```bash
pnpm --filter @tracking-log/sdk-js typecheck
pnpm --filter @tracking-log/sdk-js test:unit
pnpm --filter @tracking-log/sdk-js test:integration   # 로컬 가짜 HTTP 서버, DB 불필요
pnpm --filter @tracking-log/sdk-js build
```
