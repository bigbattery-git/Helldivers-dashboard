import { C as CaptureOptions, I as InitOptions, T as Transport, a as Client } from '../client-Ds2433-r.cjs';
export { E as EventPayload, L as Level, b as TransportResult } from '../client-Ds2433-r.cjs';

/** 서버 기본 timeout(FR-SDK-05). */
declare const NODE_TIMEOUT_MS = 3000;
/** 처리되지 않은 예외로 끝날 때 전송을 기다리는 최대 시간(FR-SDK-12). */
declare const EXIT_FLUSH_MS = 2000;
declare function createNodeTransport(): Transport;
/** 프로세스에 하나만 둔다(ESM·CJS 사본이 함께 불려도 같은 상태를 쓴다). */
declare function getNodeClient(): Client;
/** --unhandled-rejections 모드(execArgv, NODE_OPTIONS 순, 마지막 값). 없으면 기본 throw. */
declare function unhandledRejectionMode(execArgv: readonly string[], nodeOptions: string | undefined): string;
interface ProcessLike {
    on(event: string, listener: (...args: never[]) => void): unknown;
    listenerCount(event: string): number;
    execArgv: string[];
    env: Record<string, string | undefined>;
}
interface InstallDeps {
    exit: (code: number) => void;
    writeStderr: (s: string) => void;
}
/**
 * 처리되지 않은 오류 처리기를 단다(FR-SDK-02, FR-SDK-12). 원래 처리기는 지우지 않는다.
 * Node는 uncaughtException 리스너가 하나라도 있으면 "스택 출력 후 코드 1로 종료"하는 기본 동작을 하지 않으므로
 * [확인: Node 24 process 문서], 리스너가 SDK 것 하나뿐이면 최대 2초 보내고 나서 기본 동작(스택을 stderr에, 종료 코드 1)을 직접 한다.
 * 다른 리스너가 있으면 그쪽이 이미 기본 동작을 바꾼 것이므로 보내기만 한다.
 * unhandledRejection 리스너를 달면 기본 throw 모드의 "예외로 올리기"가 꺼지므로, throw·strict 모드에서는 리스너를 달지 않고
 * uncaughtException(origin = unhandledRejection)으로 받는다. warn·none 모드는 리스너가 동작을 바꾸지 않으므로 단다.
 */
declare function installNodeHandlers(proc: ProcessLike, client: Client, deps?: InstallDeps): void;
/** 초기화(FR-SDK-01). 두 번 부르면 뒤의 설정으로 바꾼다. 처리기는 한 번만 단다. */
declare function init(options: InitOptions): void;
declare function captureException(error: unknown, options?: CaptureOptions): void;
declare function setUser(user: {
    id: string;
} | null): void;
declare function setTag(key: string, value: string): void;
/** 크론처럼 짧게 끝나는 프로그램용: 남은 이벤트를 최대 timeoutMs 기다려 보낸다(FR-SDK-12). */
declare function flush(timeoutMs?: number): Promise<boolean>;

export { CaptureOptions, Client, EXIT_FLUSH_MS, InitOptions, NODE_TIMEOUT_MS, Transport, captureException, createNodeTransport, flush, getNodeClient, init, installNodeHandlers, setTag, setUser, unhandledRejectionMode };
export type { InstallDeps, ProcessLike };
