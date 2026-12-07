type Level = "fatal" | "error" | "warning";
type Source = "server" | "browser" | "mobile";
interface Frame {
    file?: string;
    function?: string;
    line?: number;
    column?: number;
    in_app?: boolean;
}
interface ExceptionPayload {
    type: string;
    message: string;
    frames?: Frame[];
    raw_stack?: string;
    causes?: Omit<ExceptionPayload, "causes">[];
}
interface RequestInfo {
    url?: string;
    method?: string;
    headers?: Record<string, string>;
}
interface EventPayload {
    exception: ExceptionPayload;
    source: Source;
    level?: Level;
    timestamp?: string;
    environment?: string;
    release?: string;
    request?: RequestInfo;
    user_agent?: string;
    user?: {
        id: string;
    };
    tags?: Record<string, string>;
    extra?: Record<string, unknown>;
    fingerprint?: string[];
    sdk: {
        name: string;
        version: string;
    };
}
interface CaptureOptions {
    user?: {
        id: string;
    };
    tags?: Record<string, string>;
    extra?: Record<string, unknown>;
    level?: Level;
    fingerprint?: string[];
    request?: RequestInfo;
}
/** FR-SDK-01·4.5.1 초기화 옵션. */
interface InitOptions {
    /** 공개 주소. 예: https://tracking-log.example.com */
    endpoint?: string;
    /** 프로젝트 public_id(예: p_7Hk2mQx9). */
    projectId?: string;
    /** 수집 키(tlk_...). */
    key?: string;
    environment?: string;
    release?: string;
    enabled?: boolean;
    /** 기본: 서버 3000, 브라우저 5000(FR-SDK-05). */
    timeoutMs?: number;
    /** 보내기 직전 이벤트를 고치거나 null을 돌려 버린다. */
    beforeSend?: (event: EventPayload) => EventPayload | null;
    /** SDK 자기 오류를 콘솔에 한 줄 남긴다(FR-SDK-06). */
    debug?: boolean;
    /** 파일 경로에 들어 있으면 in_app = false로 볼 문자열(FR-SDK-11). */
    inAppExclude?: string[];
    /** 기본 단어 목록에 더할 민감 키 단어(FR-SDK-04, 기본 규칙은 끌 수 없음). */
    scrubKeys?: string[];
    /** 값 모양 규칙에 더할 정규식(FR-SDK-04). */
    scrubPatterns?: RegExp[];
}
/** 전송 결과. 상태 코드를 읽을 수 없으면(네트워크 오류·timeout·CORS 없음) null. */
interface TransportResult {
    status: number;
    retryAfter: string | null;
}
interface Transport {
    send(url: string, key: string, body: string, bytes: number, timeoutMs: number): Promise<TransportResult | null>;
}

interface ClientDeps {
    source: Source;
    defaultTimeoutMs: number;
    transport: Transport;
    /** 이벤트에 기본으로 넣을 request(브라우저: location.href). */
    defaultRequest?: () => RequestInfo | undefined;
    now?: () => number;
}
/** 추가 정보를 붙여 넘기는 내부 옵션. */
interface InternalCaptureOptions extends CaptureOptions {
    /** 이벤트가 전송까지 끝나면(또는 버려지면) 풀리는 약속을 받는다. */
    onSettled?: () => void;
}
declare class Client {
    private readonly deps;
    private opts;
    private rules;
    private user;
    private tags;
    private queue;
    private inFlight;
    private sendTimes;
    private pausedUntil;
    private stopped;
    private warnedStop;
    private busy;
    private captured;
    private idleWaiters;
    private readonly now;
    constructor(deps: ClientDeps);
    /** 두 번 부르면 뒤의 설정으로 바꾼다(4.5.1). 중지 상태도 새 설정 기준으로 풀어 준다. */
    configure(opts: InitOptions): void;
    /** key·projectId·endpoint가 있고 enabled가 false가 아니면 동작한다(FR-SDK-01). */
    isActive(): boolean;
    get options(): Readonly<InitOptions>;
    setUser(user: {
        id: string;
    } | null): void;
    setTag(key: string, value: string): void;
    /** 수동 전송(FR-SDK-03). 사용자 코드에 예외를 던지지 않는다(FR-SDK-05). */
    captureException(error: unknown, options?: InternalCaptureOptions): void;
    /** 대기 중인 이벤트를 최대 timeoutMs 동안 보낸다. 다 보냈으면 true. 예외를 던지지 않는다. */
    flush(timeoutMs?: number): Promise<boolean>;
    /** 오류 하나를 이벤트로 만들어 대기열에 넣는다. 대기열에 넘겼으면 true. */
    private process;
    private build;
    private countRecentSends;
    private endpointUrl;
    /** 한 번에 하나씩 보낸다. 전송은 기다리지 않는 비동기라 호출한 쪽 흐름을 막지 않는다(FR-SDK-05). */
    private pump;
    private handleResult;
    private dropAll;
    private notifyIdle;
    private debug;
    private warn;
}

export { Client as a };
export type { CaptureOptions as C, EventPayload as E, InitOptions as I, Level as L, Transport as T, TransportResult as b };
