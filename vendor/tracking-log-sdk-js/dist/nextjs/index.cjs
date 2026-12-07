"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/nextjs/index.ts
var nextjs_exports = {};
__export(nextjs_exports, {
  captureException: () => captureException,
  flush: () => flush,
  init: () => init,
  onRequestError: () => onRequestError,
  requestErrorOptions: () => requestErrorOptions,
  setTag: () => setTag,
  setUser: () => setUser
});
module.exports = __toCommonJS(nextjs_exports);

// src/node/index.ts
var http = __toESM(require("http"), 1);
var https = __toESM(require("https"), 1);

// src/core/stack.ts
var V8_LINE = /^\s*at (?:(.+?) \((.+?)(?::(\d+))?(?::(\d+))?\)|(.+?)(?::(\d+))?(?::(\d+))?)$/;
var GECKO_LINE = /^\s*(.*?)@(.+?)(?::(\d+))?(?::(\d+))?$/;
function toInt(s) {
  if (s === void 0) return void 0;
  const n = Number.parseInt(s, 10);
  return Number.isFinite(n) && n > 0 ? n : void 0;
}
function cleanFunction(fn) {
  if (fn === void 0) return void 0;
  const f = fn.replace(/^async /, "").trim();
  return f === "" ? void 0 : f;
}
function parseLine(line) {
  if (/^\s*at /.test(line)) {
    const m = V8_LINE.exec(line);
    if (!m) return null;
    if (m[2] !== void 0) {
      const evalAt = /\((.+?):(\d+):(\d+)\)/.exec(m[2]);
      if (m[2].startsWith("eval at ") && evalAt) {
        return {
          function: cleanFunction(m[1]),
          file: evalAt[1],
          line: toInt(evalAt[2]),
          column: toInt(evalAt[3])
        };
      }
      return { function: cleanFunction(m[1]), file: m[2], line: toInt(m[3]), column: toInt(m[4]) };
    }
    return { file: m[5], line: toInt(m[6]), column: toInt(m[7]) };
  }
  const g = GECKO_LINE.exec(line);
  if (g && g[2] !== void 0 && (g[3] !== void 0 || g[2].includes("/") || g[2].includes(":"))) {
    return { function: cleanFunction(g[1]), file: g[2], line: toInt(g[3]), column: toInt(g[4]) };
  }
  return null;
}
function parseStack(stack) {
  if (!stack) return [];
  const frames = [];
  const lines = stack.split("\n");
  const isV8 = lines.some((l) => /^\s*at /.test(l));
  for (const line of lines) {
    if (isV8 && !/^\s*at /.test(line)) continue;
    const f = parseLine(line);
    if (!f) continue;
    const frame = {};
    if (f.file !== void 0 && f.file !== "") frame.file = f.file;
    if (f.function !== void 0) frame.function = f.function;
    if (f.line !== void 0) frame.line = f.line;
    if (f.column !== void 0) frame.column = f.column;
    frames.push(frame);
  }
  return frames;
}
var DEFAULT_NOT_IN_APP = [
  "/node_modules/",
  "\\node_modules\\",
  "/_next/static/chunks/framework-",
  "/_next/static/chunks/webpack-"
];
var RUNTIME_FILES = /* @__PURE__ */ new Set(["native", "<anonymous>"]);
function isInApp(file, inAppExclude = []) {
  if (file === void 0) return true;
  if (file.startsWith("node:") || RUNTIME_FILES.has(file)) return false;
  for (const s of DEFAULT_NOT_IN_APP) if (file.includes(s)) return false;
  for (const s of inAppExclude) if (s !== "" && file.includes(s)) return false;
  return true;
}
function framesFromStack(stack, inAppExclude = []) {
  return parseStack(stack).map((f) => ({ ...f, in_app: isInApp(f.file, inAppExclude) }));
}

// src/core/event.ts
var CAUSE_BUILD_LIMIT = 6;
function errorType(err) {
  const name = typeof err.name === "string" && err.name !== "" ? err.name : "";
  if (name !== "" && name !== "Error") return name;
  const ctor = err.constructor?.name;
  if (typeof ctor === "string" && ctor !== "" && ctor !== "Object") return ctor;
  return name !== "" ? name : "Error";
}
function describeNonError(value) {
  if (typeof value === "string") return value;
  if (value === void 0) return "undefined";
  try {
    const s = JSON.stringify(value);
    if (typeof s === "string") return s;
  } catch {
  }
  return String(value);
}
function isErrorLike(v) {
  if (v instanceof Error) return true;
  return typeof v === "object" && v !== null && typeof v.message === "string" && typeof v.stack === "string";
}
function single(err, inAppExclude) {
  if (isErrorLike(err)) {
    const stack = typeof err.stack === "string" ? err.stack : void 0;
    const out = {
      type: errorType(err),
      message: typeof err.message === "string" ? err.message : String(err.message)
    };
    const frames = framesFromStack(stack, inAppExclude);
    if (frames.length > 0) out.frames = frames;
    if (stack) out.raw_stack = stack;
    return out;
  }
  return { type: "Error", message: describeNonError(err) };
}
function exceptionFromError(err, inAppExclude = []) {
  const main = single(err, inAppExclude);
  const causes = [];
  const seen = /* @__PURE__ */ new Set([err]);
  let cur = isErrorLike(err) ? err.cause : void 0;
  while (cur !== void 0 && cur !== null && !seen.has(cur) && causes.length < CAUSE_BUILD_LIMIT) {
    seen.add(cur);
    causes.push(single(cur, inAppExclude));
    cur = isErrorLike(cur) ? cur.cause : void 0;
  }
  if (causes.length > 0) main.causes = causes;
  return main;
}

// src/core/scrub.ts
var FILTERED = "[Filtered]";
var MAX_DEPTH_MARK = "[MaxDepth]";
var MAX_SCRUB_DEPTH = 10;
var SENSITIVE_WORDS = [
  "password",
  "passwd",
  "pass",
  "pwd",
  "secret",
  "token",
  "apikey",
  "auth",
  "authorization",
  "cookie",
  "session",
  "sessionid",
  "credential",
  "credentials",
  "jwt",
  "bearer"
];
var SENSITIVE_PAIRS = /* @__PURE__ */ new Set(["api key", "set cookie", "access token", "refresh token"]);
var AUTH_VALUE = /\b(?:Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi;
var KEY_SHAPE = /(?<![A-Za-z0-9])tl[ks]_[A-Za-z0-9_-]+/g;
function splitKeyWords(key) {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase().split(/[-_.\s]+/).filter((w) => w !== "");
}
function createScrubRules(extraKeys = [], extraPatterns = []) {
  const words = new Set(SENSITIVE_WORDS);
  for (const k of extraKeys) {
    const w = k.trim().toLowerCase().replace(/\s+/g, " ");
    if (w !== "") words.add(w);
  }
  const patterns = extraPatterns.map(
    (p) => p.flags.includes("g") ? p : new RegExp(p.source, `${p.flags}g`)
  );
  return {
    isSensitiveKey(key) {
      const parts = splitKeyWords(key);
      for (let i = 0; i < parts.length; i++) {
        if (words.has(parts[i])) return true;
        if (i > 0) {
          const pair = `${parts[i - 1]} ${parts[i]}`;
          if (SENSITIVE_PAIRS.has(pair) || words.has(pair)) return true;
        }
      }
      return false;
    },
    scrubValue(s) {
      let out = s.replace(AUTH_VALUE, FILTERED).replace(KEY_SHAPE, FILTERED);
      for (const p of patterns) {
        p.lastIndex = 0;
        out = out.replace(p, FILTERED);
      }
      return out;
    }
  };
}
function decodeParamName(name) {
  try {
    return decodeURIComponent(name.replace(/\+/g, " "));
  } catch {
    return name;
  }
}
function scrubParams(query, rules) {
  return query.split("&").map((pair) => {
    const eq = pair.indexOf("=");
    if (eq < 0) return pair;
    return rules.isSensitiveKey(decodeParamName(pair.slice(0, eq))) ? `${pair.slice(0, eq)}=${FILTERED}` : pair;
  }).join("&");
}
function scrubUrl(url, rules) {
  const hashAt = url.indexOf("#");
  const beforeHash = hashAt < 0 ? url : url.slice(0, hashAt);
  const hash = hashAt < 0 ? null : url.slice(hashAt + 1);
  const qAt = beforeHash.indexOf("?");
  let out = qAt < 0 ? beforeHash : `${beforeHash.slice(0, qAt)}?${scrubParams(beforeHash.slice(qAt + 1), rules)}`;
  if (hash !== null) out += `#${hash.includes("=") ? scrubParams(hash, rules) : hash}`;
  return rules.scrubValue(out);
}
function scrubFlat(map, rules) {
  const out = {};
  for (const [k, v] of Object.entries(map)) {
    out[k] = rules.isSensitiveKey(k) ? FILTERED : rules.scrubValue(String(v));
  }
  return out;
}
function scrubExtra(value, rules) {
  const seen = /* @__PURE__ */ new WeakSet();
  const walk = (v, depth) => {
    if (v === null) return null;
    if (typeof v === "bigint") return v.toString();
    if (typeof v === "function" || typeof v === "symbol" || v === void 0) return void 0;
    if (typeof v !== "object") return v;
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
    if (depth > MAX_SCRUB_DEPTH) return MAX_DEPTH_MARK;
    if (seen.has(v)) return "[Circular]";
    seen.add(v);
    let result;
    if (Array.isArray(v)) {
      result = v.map((item) => {
        const r = walk(item, depth + 1);
        return r === void 0 ? null : r;
      });
    } else if (v instanceof Error) {
      result = { name: v.name, message: rules.scrubValue(v.message) };
    } else {
      const out = {};
      for (const [k, item] of Object.entries(v)) {
        if (rules.isSensitiveKey(k)) {
          out[k] = FILTERED;
          continue;
        }
        const r = walk(item, depth + 1);
        if (r !== void 0) out[k] = r;
      }
      result = out;
    }
    seen.delete(v);
    return result;
  };
  return walk(value, 1);
}
function scrubException(e, rules) {
  const out = { ...e, message: rules.scrubValue(e.message) };
  if (e.raw_stack !== void 0) out.raw_stack = rules.scrubValue(e.raw_stack);
  return out;
}
function scrubEvent(e, rules) {
  const out = { ...e };
  out.exception = scrubException(e.exception, rules);
  if (e.exception.causes)
    out.exception.causes = e.exception.causes.map((c) => scrubException(c, rules));
  if (e.request) {
    const req = { ...e.request };
    if (req.url !== void 0) req.url = scrubUrl(req.url, rules);
    if (req.headers) req.headers = scrubFlat(req.headers, rules);
    out.request = req;
  }
  if (e.tags) out.tags = scrubFlat(e.tags, rules);
  if (e.extra) out.extra = scrubExtra(e.extra, rules);
  return out;
}

// src/core/truncate.ts
var LIMITS = {
  messageChars: 8192,
  frames: 50,
  extraBytes: 16384,
  causes: 5,
  /** 서버가 저장하는 raw_stack 상한(4.1.4). SDK도 여기까지만 보낸다. */
  rawStackBytes: 32768,
  /** 서버 기본 MAX_EVENT_BYTES와 같은 값. */
  bodyBytes: 204800
};
var encoder = new TextEncoder();
function byteLength(s) {
  return encoder.encode(s).length;
}
function cutChars(s, max) {
  if (s.length <= max) return s;
  let end = max;
  const code = s.charCodeAt(end - 1);
  if (code >= 55296 && code <= 56319) end -= 1;
  return s.slice(0, end);
}
function cutBytes(s, max) {
  let out = cutChars(s, max);
  let over = byteLength(out) - max;
  while (over > 0) {
    out = cutChars(out, out.length - Math.max(1, Math.floor(over / 4)));
    over = byteLength(out) - max;
  }
  return out;
}
function shrinkException(e) {
  const out = { ...e, message: cutChars(e.message, LIMITS.messageChars) };
  if (e.raw_stack !== void 0) out.raw_stack = cutBytes(e.raw_stack, LIMITS.rawStackBytes);
  if (e.frames && e.frames.length > LIMITS.frames) out.frames = e.frames.slice(0, LIMITS.frames);
  return out;
}
function shrinkAndSerialize(event) {
  const e = { ...event };
  e.exception = shrinkException(event.exception);
  if (event.exception.causes) {
    e.exception.causes = event.exception.causes.slice(0, LIMITS.causes).map(shrinkException);
  }
  if (e.extra !== void 0) {
    const extraJson = JSON.stringify(e.extra);
    if (extraJson === void 0 || byteLength(extraJson) > LIMITS.extraBytes)
      e.extra = { _truncated: true };
  }
  const steps = [
    (x) => {
      delete x.extra;
    },
    (x) => {
      delete x.tags;
    },
    (x) => {
      if (x.request) {
        x.request = { ...x.request };
        delete x.request.headers;
      }
    }
  ];
  let body = JSON.stringify(e);
  let bytes = byteLength(body);
  for (const step of steps) {
    if (bytes <= LIMITS.bodyBytes) break;
    step(e);
    body = JSON.stringify(e);
    bytes = byteLength(body);
  }
  return bytes <= LIMITS.bodyBytes ? { body, bytes } : null;
}

// src/core/version.ts
var SDK_NAME = "tracking-log-js";
var SDK_VERSION = "0.1.0";

// src/core/client.ts
var SEND_LIMIT_PER_MINUTE = 60;
var MAX_QUEUE = 30;
var DEFAULT_RETRY_AFTER_SECONDS = 60;
var WINDOW_MS = 6e4;
function retryAfterMs(value, now) {
  if (value !== null) {
    const v = value.trim();
    if (/^\d+$/.test(v)) return Number.parseInt(v, 10) * 1e3;
    const date = Date.parse(v);
    if (!Number.isNaN(date)) return Math.max(0, date - now);
  }
  return DEFAULT_RETRY_AFTER_SECONDS * 1e3;
}
var Client = class {
  constructor(deps) {
    this.deps = deps;
    this.opts = {};
    this.rules = createScrubRules();
    this.tags = {};
    this.queue = [];
    this.inFlight = 0;
    this.sendTimes = [];
    this.pausedUntil = 0;
    this.stopped = false;
    this.warnedStop = false;
    this.busy = false;
    this.captured = /* @__PURE__ */ new WeakSet();
    this.idleWaiters = [];
    this.now = deps.now ?? Date.now;
  }
  /** 두 번 부르면 뒤의 설정으로 바꾼다(4.5.1). 중지 상태도 새 설정 기준으로 풀어 준다. */
  configure(opts) {
    this.opts = { ...opts };
    this.rules = createScrubRules(opts.scrubKeys, opts.scrubPatterns);
    this.stopped = false;
    this.warnedStop = false;
    this.pausedUntil = 0;
  }
  /** key·projectId·endpoint가 있고 enabled가 false가 아니면 동작한다(FR-SDK-01). */
  isActive() {
    const o = this.opts;
    return o.enabled !== false && !!o.key && !!o.projectId && !!o.endpoint;
  }
  get options() {
    return this.opts;
  }
  setUser(user) {
    if (!this.isActive()) return;
    try {
      this.user = user && typeof user.id === "string" ? { id: user.id } : void 0;
    } catch (e) {
      this.debug("setUser \uC2E4\uD328", e);
    }
  }
  setTag(key, value) {
    if (!this.isActive()) return;
    try {
      this.tags[String(key)] = String(value);
    } catch (e) {
      this.debug("setTag \uC2E4\uD328", e);
    }
  }
  /** 수동 전송(FR-SDK-03). 사용자 코드에 예외를 던지지 않는다(FR-SDK-05). */
  captureException(error, options = {}) {
    const settle = options.onSettled;
    let handedOff = false;
    try {
      if (!this.isActive() || this.busy) return;
      const isObject = typeof error === "object" && error !== null;
      if (isObject && this.captured.has(error)) return;
      this.busy = true;
      try {
        handedOff = this.process(error, options);
      } finally {
        this.busy = false;
      }
      if (handedOff && isObject) this.captured.add(error);
    } catch (e) {
      this.debug("\uC774\uBCA4\uD2B8\uB97C \uB9CC\uB4E4\uC9C0 \uBABB\uD568", e);
    } finally {
      if (!handedOff) settle?.();
    }
  }
  /** 대기 중인 이벤트를 최대 timeoutMs 동안 보낸다. 다 보냈으면 true. 예외를 던지지 않는다. */
  flush(timeoutMs) {
    const limit = timeoutMs ?? this.opts.timeoutMs ?? this.deps.defaultTimeoutMs;
    if (this.queue.length === 0 && this.inFlight === 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      let finished = false;
      const timer = setTimeout(() => {
        if (finished) return;
        finished = true;
        resolve(false);
      }, limit);
      timer.unref?.();
      this.idleWaiters.push(() => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolve(true);
      });
    });
  }
  /** 오류 하나를 이벤트로 만들어 대기열에 넣는다. 대기열에 넘겼으면 true. */
  process(error, options) {
    const now = this.now();
    if (this.stopped || now < this.pausedUntil) return false;
    if (this.countRecentSends(now) + this.queue.length >= SEND_LIMIT_PER_MINUTE) {
      this.debug("1\uBD84 60\uAC74 \uC0C1\uD55C\uC73C\uB85C \uBC84\uB9BC");
      return false;
    }
    const o = this.opts;
    let event = this.build(error, options);
    if (o.beforeSend) {
      try {
        event = o.beforeSend(event);
      } catch (e) {
        this.debug("beforeSend\uC5D0\uC11C \uC608\uC678\uAC00 \uB098 \uC774\uBCA4\uD2B8\uB97C \uBC84\uB9BC", e);
        return false;
      }
      if (event === null || typeof event !== "object") return false;
    }
    const scrubbed = scrubEvent(event, this.rules);
    const serialized = shrinkAndSerialize(scrubbed);
    if (serialized === null) {
      this.debug("\uD06C\uAE30\uB97C \uC904\uC5EC\uB3C4 204,800\uBC14\uC774\uD2B8\uB97C \uB118\uC5B4 \uBC84\uB9BC");
      return false;
    }
    const done = [];
    if (options.onSettled) done.push(options.onSettled);
    this.queue.push({ body: serialized.body, bytes: serialized.bytes, done });
    while (this.queue.length > MAX_QUEUE) {
      const dropped = this.queue.shift();
      for (const d of dropped?.done ?? []) d();
      this.debug("\uB300\uAE30 30\uAC74\uC744 \uB118\uC5B4 \uAC00\uC7A5 \uC624\uB798\uB41C \uC774\uBCA4\uD2B8\uB97C \uBC84\uB9BC");
    }
    this.pump();
    return true;
  }
  build(error, options) {
    const o = this.opts;
    const event = {
      exception: exceptionFromError(error, o.inAppExclude),
      source: this.deps.source,
      level: options.level ?? "error",
      timestamp: new Date(this.now()).toISOString(),
      environment: o.environment ?? "production",
      sdk: { name: SDK_NAME, version: SDK_VERSION }
    };
    if (o.release) event.release = o.release;
    const user = options.user ?? this.user;
    if (user && typeof user.id === "string") event.user = { id: user.id };
    const tags = { ...this.tags, ...options.tags ?? {} };
    if (Object.keys(tags).length > 0) {
      event.tags = Object.fromEntries(Object.entries(tags).map(([k, v]) => [k, String(v)]));
    }
    if (options.extra) event.extra = { ...options.extra };
    if (options.fingerprint) event.fingerprint = [...options.fingerprint];
    const request = options.request ?? this.deps.defaultRequest?.();
    if (request) {
      event.request = { ...request };
      if (request.headers) event.request.headers = { ...request.headers };
    }
    return event;
  }
  countRecentSends(now) {
    while (this.sendTimes.length > 0 && now - this.sendTimes[0] >= WINDOW_MS)
      this.sendTimes.shift();
    return this.sendTimes.length;
  }
  endpointUrl() {
    const base = (this.opts.endpoint ?? "").replace(/\/+$/, "");
    return `${base}/api/v1/projects/${encodeURIComponent(this.opts.projectId ?? "")}/events`;
  }
  /** 한 번에 하나씩 보낸다. 전송은 기다리지 않는 비동기라 호출한 쪽 흐름을 막지 않는다(FR-SDK-05). */
  pump() {
    if (this.inFlight > 0) return;
    const item = this.queue.shift();
    if (!item) {
      this.notifyIdle();
      return;
    }
    const now = this.now();
    if (this.stopped || now < this.pausedUntil) {
      this.dropAll(item);
      this.notifyIdle();
      return;
    }
    this.inFlight += 1;
    this.sendTimes.push(now);
    const timeoutMs = this.opts.timeoutMs ?? this.deps.defaultTimeoutMs;
    let p;
    try {
      p = this.deps.transport.send(
        this.endpointUrl(),
        this.opts.key ?? "",
        item.body,
        item.bytes,
        timeoutMs
      );
    } catch (e) {
      p = Promise.reject(e);
    }
    p.then(
      (res) => this.handleResult(res),
      (e) => this.debug("\uC804\uC1A1 \uC2E4\uD328(\uBC84\uB9BC)", e)
    ).finally(() => {
      this.inFlight -= 1;
      for (const d of item.done) d();
      this.pump();
    }).catch((e) => this.debug("\uC804\uC1A1 \uB4A4 \uCC98\uB9AC \uC2E4\uD328", e));
  }
  handleResult(res) {
    if (res === null) {
      this.debug("\uB124\uD2B8\uC6CC\uD06C \uC624\uB958 \uB610\uB294 timeout(\uBC84\uB9BC)");
      return;
    }
    if (res.status === 429) {
      this.pausedUntil = this.now() + retryAfterMs(res.retryAfter, this.now());
      this.dropAll();
      this.debug(`429: ${Math.round((this.pausedUntil - this.now()) / 1e3)}\uCD08 \uB3D9\uC548 \uBCF4\uB0B4\uC9C0 \uC54A\uC74C`);
      return;
    }
    if (res.status === 401 || res.status === 403) {
      this.stopped = true;
      this.dropAll();
      if (!this.warnedStop) {
        this.warnedStop = true;
        this.warn(
          `\uC218\uC9D1 \uC11C\uBC84\uAC00 ${res.status}\uB85C \uAC70\uBD80\uD574 \uC774 \uD504\uB85C\uC138\uC2A4(\uD398\uC774\uC9C0)\uC5D0\uC11C\uB294 \uB354 \uBCF4\uB0B4\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4. key\xB7projectId\uB97C \uD655\uC778\uD558\uC138\uC694.`
        );
      }
      return;
    }
    if (res.status !== 202) this.debug(`\uC751\uB2F5 ${res.status}(\uBC84\uB9BC)`);
  }
  dropAll(extra) {
    const all = extra ? [extra, ...this.queue] : this.queue;
    this.queue = [];
    for (const item of all) for (const d of item.done) d();
  }
  notifyIdle() {
    if (this.inFlight > 0 || this.queue.length > 0) return;
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const w of waiters) w();
  }
  debug(msg, err) {
    if (!this.opts.debug) return;
    try {
      const detail = err instanceof Error ? `: ${err.message}` : "";
      console.warn(`[tracking-log] ${msg}${detail}`);
    } catch {
    }
  }
  warn(msg) {
    try {
      console.warn(`[tracking-log] ${msg}`);
    } catch {
    }
  }
};

// src/node/index.ts
var NODE_TIMEOUT_MS = 3e3;
var EXIT_FLUSH_MS = 2e3;
var httpAgent = new http.Agent({ keepAlive: false });
var httpsAgent = new https.Agent({ keepAlive: false });
function createNodeTransport() {
  return {
    send(url, key, body, bytes, timeoutMs) {
      return new Promise((resolve) => {
        let settled = false;
        const done = (r) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(r);
        };
        let req;
        let timer;
        try {
          const u = new URL(url);
          const isHttps = u.protocol === "https:";
          if (!isHttps && u.protocol !== "http:") {
            resolve(null);
            return;
          }
          const mod = isHttps ? https : http;
          req = mod.request(u, {
            method: "POST",
            agent: isHttps ? httpsAgent : httpAgent,
            headers: {
              "Content-Type": "application/json",
              "Content-Length": String(bytes),
              "X-Tracking-Key": key
            }
          });
        } catch {
          resolve(null);
          return;
        }
        timer = setTimeout(() => {
          req.destroy();
          done(null);
        }, timeoutMs);
        req.on("response", (res) => {
          const ra = res.headers["retry-after"];
          res.resume();
          res.on("error", () => {
          });
          done({ status: res.statusCode ?? 0, retryAfter: typeof ra === "string" ? ra : null });
        });
        req.on("error", () => done(null));
        req.end(body);
      });
    }
  };
}
var STATE_KEY = /* @__PURE__ */ Symbol.for("tracking-log.sdk-js.node");
function getNodeClient() {
  const g = globalThis;
  let s = g[STATE_KEY];
  if (!s) {
    s = {
      client: new Client({
        source: "server",
        defaultTimeoutMs: NODE_TIMEOUT_MS,
        transport: createNodeTransport()
      }),
      installed: false
    };
    g[STATE_KEY] = s;
  }
  return s.client;
}
function nodeState() {
  getNodeClient();
  return globalThis[STATE_KEY];
}
function unhandledRejectionMode(execArgv, nodeOptions) {
  let mode = "throw";
  for (const a of [...execArgv, ...(nodeOptions ?? "").split(/\s+/)]) {
    const m = /^--unhandled-rejections=(.+)$/.exec(a);
    if (m?.[1]) mode = m[1];
  }
  return mode;
}
function installNodeHandlers(proc, client, deps = {
  exit: (code) => process.exit(code),
  writeStderr: (s) => {
    process.stderr.write(s);
  }
}) {
  let exiting = false;
  proc.on("uncaughtException", (err, origin) => {
    try {
      const onlyListener = proc.listenerCount("uncaughtException") <= 1;
      client.captureException(err, {
        level: onlyListener ? "fatal" : "error",
        tags: {
          mechanism: origin === "unhandledRejection" ? "unhandledRejection" : "uncaughtException"
        }
      });
      if (!onlyListener || exiting) return;
      exiting = true;
      const finish = () => {
        try {
          const stack = err instanceof Error && err.stack ? err.stack : String(err);
          deps.writeStderr(`${stack}
`);
        } catch {
        }
        deps.exit(1);
      };
      client.flush(EXIT_FLUSH_MS).then(finish, finish);
    } catch {
      if (!exiting && proc.listenerCount("uncaughtException") <= 1) deps.exit(1);
    }
  });
  const mode = unhandledRejectionMode(proc.execArgv, proc.env.NODE_OPTIONS);
  if (mode === "warn" || mode === "none") {
    proc.on("unhandledRejection", (reason) => {
      client.captureException(reason, { tags: { mechanism: "unhandledRejection" } });
    });
  }
}
function init(options) {
  try {
    const s = nodeState();
    s.client.configure(options);
    if (s.client.isActive() && !s.installed) {
      s.installed = true;
      installNodeHandlers(process, s.client);
    }
  } catch {
  }
}
function captureException(error, options) {
  getNodeClient().captureException(error, options);
}
function setUser(user) {
  getNodeClient().setUser(user);
}
function setTag(key, value) {
  getNodeClient().setTag(key, value);
}
function flush(timeoutMs) {
  return getNodeClient().flush(timeoutMs);
}

// src/nextjs/index.ts
var CONTEXT_KEYS = [
  "routerKind",
  "routePath",
  "routeType",
  "renderSource",
  "revalidateReason"
];
function requestErrorOptions(err, request, context) {
  const options = {};
  const digest = err?.digest;
  if (typeof digest === "string" && digest !== "") options.tags = { next_digest: digest };
  if (request && typeof request.path === "string") {
    options.request = { url: request.path };
    if (typeof request.method === "string") options.request.method = request.method;
  }
  if (context) {
    const extra = {};
    for (const k of CONTEXT_KEYS) {
      const v = context[k];
      if (typeof v === "string") extra[k] = v;
    }
    if (Object.keys(extra).length > 0) options.extra = { next: extra };
  }
  return options;
}
async function onRequestError(err, request, context) {
  try {
    const client = getNodeClient();
    if (!client.isActive()) return;
    const limit = client.options.timeoutMs ?? NODE_TIMEOUT_MS;
    let timer;
    const settled = new Promise((resolve) => {
      client.captureException(err, {
        ...requestErrorOptions(err, request, context),
        onSettled: resolve
      });
    });
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, limit);
      timer.unref?.();
    });
    await Promise.race([settled, timeout]);
    clearTimeout(timer);
  } catch {
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  captureException,
  flush,
  init,
  onRequestError,
  requestErrorOptions,
  setTag,
  setUser
});
