#!/usr/bin/env node

// src/cli/upload-sourcemaps.ts
import { readdir, readFile, stat, unlink } from "fs/promises";
import { join, relative, sep } from "path";
var MAX_FILE_BYTES = 20 * 1024 * 1024;
var MAX_REQUEST_BYTES = 90 * 1024 * 1024;
var MAX_FILES_PER_REQUEST = 50;
var MAX_RATE_LIMIT_RETRIES = 3;
var REQUEST_TIMEOUT_MS = 12e4;
var MAP_FILE = /\.(?:js|mjs|cjs)\.map$/;
function normalizePrefix(prefix) {
  let p = prefix.trim().replace(/\\/g, "/");
  if (!p.startsWith("/")) p = `/${p}`;
  p = p.replace(/\/+$/, "");
  return p;
}
function urlPathFor(relMapPath, prefix) {
  const rel = relMapPath.split(sep).join("/").replace(/^\/+/, "").replace(/\.map$/, "");
  return `${normalizePrefix(prefix)}/${rel}`;
}
async function findMapFiles(dir, prefix) {
  const out = [];
  const walk = async (d) => {
    const entries = await readdir(d, { withFileTypes: true });
    for (const ent of entries) {
      const p = join(d, ent.name);
      if (ent.isDirectory()) await walk(p);
      else if (ent.isFile() && MAP_FILE.test(ent.name)) {
        const s = await stat(p);
        out.push({ path: p, filePath: urlPathFor(relative(dir, p), prefix), size: s.size });
      }
    }
  };
  await walk(dir);
  out.sort((a, b) => a.filePath.localeCompare(b.filePath));
  return out;
}
function batchFiles(files) {
  const batches = [];
  let cur = [];
  let curBytes = 0;
  for (const f of files) {
    if (cur.length > 0 && (cur.length >= MAX_FILES_PER_REQUEST || curBytes + f.size > MAX_REQUEST_BYTES)) {
      batches.push(cur);
      cur = [];
      curBytes = 0;
    }
    cur.push(f);
    curBytes += f.size;
  }
  if (cur.length > 0) batches.push(cur);
  return batches;
}
function retryAfterMs(v) {
  if (v && /^\d+$/.test(v.trim())) return Number.parseInt(v.trim(), 10) * 1e3;
  return 6e4;
}
async function describeError(res) {
  try {
    const j = await res.json();
    const e = j.error;
    if (e)
      return `${res.status} ${e.code ?? ""} ${e.message ?? ""}${e.details ? ` ${JSON.stringify(e.details)}` : ""}`.trim();
  } catch {
  }
  return String(res.status);
}
async function uploadBatch(opts, batch, deps) {
  const url = `${opts.endpoint.replace(/\/+$/, "")}/api/v1/projects/${encodeURIComponent(opts.projectId)}/sourcemaps`;
  const manifest = {
    release: opts.release,
    files: batch.map((f, i) => ({ part: `map${i}`, file_path: f.filePath }))
  };
  const contents = await Promise.all(batch.map((f) => readFile(f.path)));
  for (let attempt = 0; ; attempt++) {
    const form = new FormData();
    form.append("manifest", JSON.stringify(manifest));
    batch.forEach((f, i) => {
      const name = f.filePath.split("/").pop() ?? `map${i}`;
      form.append(
        `map${i}`,
        new Blob([new Uint8Array(contents[i])], { type: "application/json" }),
        `${name}.map`
      );
    });
    const res = await deps.fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${opts.uploadKey}` },
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (res.status === 201) {
      await res.body?.cancel().catch(() => {
      });
      return;
    }
    if (res.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
      const wait = retryAfterMs(res.headers.get("Retry-After"));
      await res.body?.cancel().catch(() => {
      });
      deps.log(`429 rate_limited: ${Math.round(wait / 1e3)}\uCD08 \uB4A4 \uB2E4\uC2DC \uC62C\uB9BD\uB2C8\uB2E4.`);
      await deps.sleep(wait);
      continue;
    }
    throw new Error(`\uC5C5\uB85C\uB4DC \uC2E4\uD328: ${await describeError(res)}`);
  }
}
async function uploadSourceMaps(opts, deps) {
  const all = await findMapFiles(opts.dir, opts.urlPrefix);
  const skipped = all.filter((f) => f.size > MAX_FILE_BYTES).map((f) => f.filePath);
  const files = all.filter((f) => f.size <= MAX_FILE_BYTES);
  for (const s of skipped) deps.log(`\uAC74\uB108\uB700(20 MB \uCD08\uACFC): ${s}`);
  if (all.length === 0) deps.log(".map \uD30C\uC77C\uC774 \uC5C6\uC2B5\uB2C8\uB2E4.");
  for (const batch of batchFiles(files)) {
    await uploadBatch(opts, batch, deps);
    deps.log(`\uC62C\uB9BC: ${batch.length}\uAC1C`);
  }
  let deleted = 0;
  if (opts.deleteAfterUpload) {
    for (const f of all) {
      await unlink(f.path);
      deleted++;
    }
    deps.log(`\uC9C0\uC6C0: .map ${deleted}\uAC1C`);
  }
  return { uploaded: files.length, skipped, deleted };
}
var USAGE = `\uC0AC\uC6A9\uBC95: tracking-log-sourcemaps --release <release> --dir <\uC0B0\uCD9C\uBB3C \uD3F4\uB354> --url-prefix <URL \uC811\uB450 \uACBD\uB85C>
  [--endpoint <\uACF5\uAC1C \uC8FC\uC18C>] [--project <projectId>] [--delete-after-upload]
\uD658\uACBD \uBCC0\uC218: TRACKING_LOG_UPLOAD_KEY(\uD544\uC218, tls_...), TRACKING_LOG_ENDPOINT, TRACKING_LOG_PROJECT_ID, TRACKING_LOG_RELEASE`;
function parseArgs(argv, env) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) return { ok: false, error: `\uC54C \uC218 \uC5C6\uB294 \uC778\uC790: ${a}` };
    const eq = a.indexOf("=");
    if (eq > 0) {
      flags[a.slice(2, eq)] = a.slice(eq + 1);
    } else if (a === "--delete-after-upload") {
      flags["delete-after-upload"] = true;
    } else {
      const v = argv[i + 1];
      if (v === void 0 || v.startsWith("--"))
        return { ok: false, error: `${a}\uC5D0 \uAC12\uC774 \uC5C6\uC2B5\uB2C8\uB2E4.` };
      flags[a.slice(2)] = v;
      i++;
    }
  }
  const known = /* @__PURE__ */ new Set([
    "endpoint",
    "project",
    "release",
    "dir",
    "url-prefix",
    "delete-after-upload"
  ]);
  for (const k of Object.keys(flags))
    if (!known.has(k)) return { ok: false, error: `\uC54C \uC218 \uC5C6\uB294 \uC635\uC158: --${k}` };
  const str = (k, envName) => {
    const v = flags[k];
    if (typeof v === "string" && v !== "") return v;
    return envName ? env[envName] : void 0;
  };
  const endpoint = str("endpoint", "TRACKING_LOG_ENDPOINT");
  const projectId = str("project", "TRACKING_LOG_PROJECT_ID");
  const release = str("release", "TRACKING_LOG_RELEASE");
  const dir = str("dir");
  const urlPrefix = str("url-prefix");
  const uploadKey = env.TRACKING_LOG_UPLOAD_KEY;
  const missing = [];
  if (!endpoint) missing.push("--endpoint \uB610\uB294 TRACKING_LOG_ENDPOINT");
  if (!projectId) missing.push("--project \uB610\uB294 TRACKING_LOG_PROJECT_ID");
  if (!release) missing.push("--release \uB610\uB294 TRACKING_LOG_RELEASE");
  if (!dir) missing.push("--dir");
  if (!urlPrefix) missing.push("--url-prefix");
  if (!uploadKey) missing.push("TRACKING_LOG_UPLOAD_KEY");
  if (missing.length > 0)
    return { ok: false, error: `\uD544\uC694\uD55C \uAC12\uC774 \uC5C6\uC2B5\uB2C8\uB2E4: ${missing.join(", ")}` };
  if (release.length > 200)
    return { ok: false, error: "release\uB294 200\uC790 \uC774\uD558\uC5EC\uC57C \uD569\uB2C8\uB2E4." };
  return {
    ok: true,
    options: {
      endpoint,
      projectId,
      release,
      dir,
      urlPrefix,
      uploadKey,
      deleteAfterUpload: flags["delete-after-upload"] === true
    }
  };
}
async function main(argv, env, deps) {
  const parsed = parseArgs(argv, env);
  if (!parsed.ok) {
    deps.log(parsed.error);
    deps.log(USAGE);
    return 2;
  }
  try {
    const s = await uploadSourceMaps(parsed.options, deps);
    deps.log(`\uC644\uB8CC: release ${parsed.options.release}, ${s.uploaded}\uAC1C \uC62C\uB9BC`);
    return s.skipped.length > 0 ? 1 : 0;
  } catch (e) {
    deps.log(e instanceof Error ? e.message : String(e));
    return 1;
  }
}

// src/cli/bin.ts
main(process.argv.slice(2), process.env, {
  fetch: globalThis.fetch,
  log: (line) => {
    process.stderr.write(`${line}
`);
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms))
}).then(
  (code) => {
    process.exitCode = code;
  },
  () => {
    process.exitCode = 1;
  }
);
