import { C as CaptureOptions, T as Transport, I as InitOptions, a as Client } from '../client-Ds2433-r.cjs';
export { E as EventPayload, L as Level, b as TransportResult } from '../client-Ds2433-r.cjs';

/** 브라우저 기본 timeout(FR-SDK-05). */
declare const BROWSER_TIMEOUT_MS = 5000;
/** keepalive 본문 한도 64 KiB에 여유를 둔 값(FR-SDK-11). 진행 중인 keepalive 요청과 한도를 나눠 쓰므로 SDK 자신의 것도 합산한다. */
declare const KEEPALIVE_MAX_BYTES = 60000;
type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
declare function createFetchTransport(fetchImpl: FetchLike): Transport;
interface BrowserTarget {
    addEventListener(type: string, listener: (ev: never) => void): void;
    location?: {
        href: string;
    };
}
/** window(또는 테스트용 대상)에 처리기를 단다. 기존 처리기는 그대로 두고 기본 동작도 막지 않는다(FR-SDK-02). */
declare function installBrowserHandlers(target: BrowserTarget, client?: Client): void;
/** 초기화(FR-SDK-01). 두 번 부르면 뒤의 설정으로 바꾼다. */
declare function init(options: InitOptions): void;
declare function captureException(error: unknown, options?: CaptureOptions): void;
declare function setUser(user: {
    id: string;
} | null): void;
declare function setTag(key: string, value: string): void;
declare function flush(timeoutMs?: number): Promise<boolean>;
/**
 * Next.js error.tsx·global-error.tsx용(FR-SDK-13). 오류 경계가 잡은 렌더링 오류를 보낸다.
 * digest가 있으면 tags.next_digest에 넣는다. 같은 오류 객체는 한 번만 보낸다.
 */
declare function captureRenderError(error: unknown, options?: CaptureOptions): void;

export { BROWSER_TIMEOUT_MS, CaptureOptions, Client, InitOptions, KEEPALIVE_MAX_BYTES, Transport, captureException, captureRenderError, createFetchTransport, flush, init, installBrowserHandlers, setTag, setUser };
