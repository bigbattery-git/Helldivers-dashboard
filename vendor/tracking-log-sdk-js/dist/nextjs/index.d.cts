import { C as CaptureOptions } from '../client-Ds2433-r.cjs';
export { a as Client, E as EventPayload, I as InitOptions, L as Level, T as Transport, b as TransportResult } from '../client-Ds2433-r.cjs';
export { captureException, flush, init, setTag, setUser } from '../node/index.cjs';

/** Next.js가 onRequestError에 넘기는 request(Next 15.0+ instrumentation 문서). */
interface NextRequestInfo {
    path: string;
    method: string;
    headers?: Record<string, string | string[] | undefined>;
}
/** Next.js가 onRequestError에 넘기는 context. 버전에 따라 필드가 늘 수 있어 넓게 받는다. */
interface NextErrorContext {
    routerKind?: string;
    routePath?: string;
    routeType?: string;
    renderSource?: string;
    revalidateReason?: string;
    [key: string]: unknown;
}
/** onRequestError에 넘길 수집 옵션을 만든다: digest → tags.next_digest, 경로·메서드 → request, context → extra. */
declare function requestErrorOptions(err: unknown, request: NextRequestInfo | undefined, context: NextErrorContext | undefined): CaptureOptions;
/**
 * instrumentation.ts에서 그대로 내보낸다: `export { onRequestError } from "@tracking-log/sdk-js/nextjs"`.
 * Next.js 문서대로 안의 비동기 작업을 기다리되, 이 이벤트가 전송되거나 버려질 때까지만, 최대 timeoutMs(기본 3초) 기다린다.
 * 예외를 던지지 않는다.
 */
declare function onRequestError(err: unknown, request?: NextRequestInfo, context?: NextErrorContext): Promise<void>;

export { CaptureOptions, onRequestError, requestErrorOptions };
export type { NextErrorContext, NextRequestInfo };
