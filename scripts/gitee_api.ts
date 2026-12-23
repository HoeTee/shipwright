#!/usr/bin/env node
/**
 * Small Gitee API v5 executor; token comes from GITEE_TOKEN, never argv.
 *
 * Verified API specification: https://gitee.com/api/v5/swagger_doc (5.4.93).
 * The documented PR operations use access_token in the query string.
 * GET fields become query parameters. Writes use JSON unless --body-format form.
 * This helper does not configure Gitee Go, infer permissions, or auto-paginate.
 */

import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SENSITIVE_KEYS = new Set([
  "access_token",
  "token",
  "refresh_token",
  "authorization",
  "password",
  "client_secret",
  "secret",
]);

const METHODS = new Set(["GET", "POST", "PATCH", "PUT"]);
const BODY_FORMATS = new Set(["json", "form"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function quoteStrict(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function quotePlus(value: string): string {
  return quoteStrict(value).replace(/%20/g, "+");
}

function unquoteLoose(value: string): string {
  return value.replace(/%(?:[0-9A-Fa-f]{2})+/g, (segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });
}

function encodeFormFields(fields: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [key, rawVal] of Object.entries(fields)) {
    const encodedKey = quotePlus(key);
    if (Array.isArray(rawVal)) {
      for (const item of rawVal) {
        parts.push(`${encodedKey}=${quotePlus(String(item))}`);
      }
    } else {
      parts.push(`${encodedKey}=${quotePlus(String(rawVal))}`);
    }
  }
  return parts.join("&");
}

function toAsciiJson(value: unknown, indent?: number): string {
  const text = JSON.stringify(value, null, indent);
  return text.replace(/[\u007f-\uffff]/g, (ch) => {
    const hex = ch.charCodeAt(0).toString(16).padStart(4, "0");
    return `\\u${hex}`;
  });
}

export function redact(value: unknown, token: string): unknown {
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = SENSITIVE_KEYS.has(key.toLowerCase())
        ? "[REDACTED]"
        : redact(item, token);
    }
    return out;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redact(item, token));
  }
  if (typeof value === "string" && token) {
    let result = value;
    const secrets = new Set([
      token,
      encodeURIComponent(token),
      quoteStrict(token),
      quotePlus(token),
    ]);
    for (const secret of secrets) {
      if (secret) {
        result = result.split(secret).join("[REDACTED]");
      }
    }
    return result;
  }
  return value;
}

export interface BuiltRequest {
  fullUrl: string;
  method: string;
  headers: Record<string, string>;
  body: Buffer | null;
}

export function buildRequest(
  apiBase: string,
  apiPath: string,
  method: string,
  fields: unknown,
  token: string,
  bodyFormat = "json",
  allowHttp = false,
): BuiltRequest {
  let base: URL;
  try {
    base = new URL(apiBase);
  } catch {
    throw new Error("api-base must be an absolute HTTP(S) URL");
  }
  if ((base.protocol !== "http:" && base.protocol !== "https:") || !base.hostname) {
    throw new Error("api-base must be an absolute HTTP(S) URL");
  }
  if (base.protocol === "http:" && !allowHttp) {
    throw new Error(
      "HTTP requires explicit --allow-http for a documented local/private endpoint",
    );
  }
  if (
    base.username ||
    base.password ||
    base.search.length > 1 ||
    base.hash.length > 1
  ) {
    throw new Error(
      "api-base must not contain credentials, query parameters or a fragment",
    );
  }
  const decoded = unquoteLoose(apiPath);
  if (
    decoded.split("/").some((part) => part === "." || part === "..") ||
    /[:?#\\]/.test(decoded)
  ) {
    throw new Error(
      "path must be a relative API path without traversal or URL components",
    );
  }
  if (
    !isRecord(fields) ||
    Object.keys(fields).some((key) => SENSITIVE_KEYS.has(key.toLowerCase()))
  ) {
    throw new Error("body-file must contain an object without credential fields");
  }

  const query: Record<string, unknown> = { access_token: token };
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "review-workflow-tooling/1",
  };
  let body: Buffer | null = null;

  if (method === "GET") {
    Object.assign(query, fields);
  } else if (bodyFormat === "form") {
    body = Buffer.from(encodeFormFields(fields), "utf8");
    headers["Content-Type"] = "application/x-www-form-urlencoded";
  } else {
    body = Buffer.from(JSON.stringify(fields), "utf8");
    headers["Content-Type"] = "application/json";
  }

  const trimmedBase = apiBase.replace(/\/+$/, "");
  const trimmedPath = apiPath.replace(/^\/+/, "");
  const fullUrl = `${trimmedBase}/${trimmedPath}?${encodeFormFields(query)}`;
  return { fullUrl, method, headers, body };
}

export function selectFields(
  payload: unknown,
  selected: readonly string[] | null,
): unknown {
  if (!selected || selected.length === 0) {
    return payload;
  }
  if (Array.isArray(payload)) {
    return payload.map((item) => selectFields(item, selected));
  }
  if (isRecord(payload)) {
    const out: Record<string, unknown> = {};
    for (const key of selected) {
      out[key] = Object.prototype.hasOwnProperty.call(payload, key)
        ? payload[key]
        : null;
    }
    return out;
  }
  return payload;
}

interface ParsedArgs {
  help: boolean;
  apiBase: string;
  path?: string;
  method: string;
  bodyFile?: string;
  bodyFormat: string;
  select?: string;
  caFile?: string;
  timeout: number;
  allowHttp: boolean;
  dryRun: boolean;
}

function takeValue(
  argv: readonly string[],
  index: number,
  flag: string,
): [string, number] {
  const raw = argv[index];
  const eq = raw.indexOf("=");
  if (eq !== -1) {
    return [raw.slice(eq + 1), index];
  }
  if (index + 1 >= argv.length) {
    throw new Error(`argument ${flag}: expected one argument`);
  }
  return [argv[index + 1], index + 1];
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    help: false,
    apiBase: "https://gitee.com/api/v5",
    method: "GET",
    bodyFormat: "json",
    timeout: 30,
    allowHttp: false,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      parsed.help = true;
    } else if (arg === "--api-base" || arg.startsWith("--api-base=")) {
      const [val, next] = takeValue(argv, i, "--api-base");
      i = next;
      parsed.apiBase = val;
    } else if (arg === "--path" || arg.startsWith("--path=")) {
      const [val, next] = takeValue(argv, i, "--path");
      i = next;
      parsed.path = val;
    } else if (arg === "--method" || arg.startsWith("--method=")) {
      const [val, next] = takeValue(argv, i, "--method");
      i = next;
      if (!METHODS.has(val)) {
        throw new Error(`argument --method: invalid choice: '${val}'`);
      }
      parsed.method = val;
    } else if (arg === "--body-file" || arg.startsWith("--body-file=")) {
      const [val, next] = takeValue(argv, i, "--body-file");
      i = next;
      parsed.bodyFile = val;
    } else if (arg === "--body-format" || arg.startsWith("--body-format=")) {
      const [val, next] = takeValue(argv, i, "--body-format");
      i = next;
      if (!BODY_FORMATS.has(val)) {
        throw new Error(`argument --body-format: invalid choice: '${val}'`);
      }
      parsed.bodyFormat = val;
    } else if (arg === "--select" || arg.startsWith("--select=")) {
      const [val, next] = takeValue(argv, i, "--select");
      i = next;
      parsed.select = val;
    } else if (arg === "--ca-file" || arg.startsWith("--ca-file=")) {
      const [val, next] = takeValue(argv, i, "--ca-file");
      i = next;
      parsed.caFile = val;
    } else if (arg === "--timeout" || arg.startsWith("--timeout=")) {
      const [val, next] = takeValue(argv, i, "--timeout");
      i = next;
      const num = Number(val);
      if (val.trim() === "" || Number.isNaN(num)) {
        throw new Error(`argument --timeout: invalid float value: '${val}'`);
      }
      parsed.timeout = num;
    } else if (arg === "--allow-http") {
      parsed.allowHttp = true;
    } else if (arg === "--dry-run") {
      parsed.dryRun = true;
    } else {
      throw new Error(`unrecognized argument: ${arg}`);
    }
  }
  if (!parsed.help && parsed.path === undefined) {
    throw new Error("the following arguments are required: --path");
  }
  return parsed;
}

interface HttpResult {
  status: number;
  body: string;
}

function sendRequest(
  built: BuiltRequest,
  timeoutSeconds: number,
  caFile?: string,
): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(built.fullUrl);
    const isHttps = parsedUrl.protocol === "https:";
    const headers: Record<string, string | number> = { ...built.headers };
    if (built.body !== null) {
      headers["Content-Length"] = built.body.byteLength;
    }

    let ca: Buffer | undefined;
    if (caFile) {
      try {
        ca = fs.readFileSync(caFile);
      } catch (err) {
        reject(err);
        return;
      }
    }

    const req = isHttps
      ? https.request(
          parsedUrl,
          { method: built.method, headers, ca },
          onResponse,
        )
      : http.request(parsedUrl, { method: built.method, headers }, onResponse);

    function onResponse(res: http.IncomingMessage): void {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer | string) => {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
      });
      res.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode ?? 0, body });
      });
      res.on("error", reject);
    }

    req.setTimeout(timeoutSeconds * 1000, () => {
      req.destroy(new Error("Request timed out"));
    });
    req.on("error", reject);
    if (built.body !== null) {
      req.write(built.body);
    }
    req.end();
  });
}

export async function main(
  argv: readonly string[] = process.argv.slice(2),
): Promise<number> {
  let args: ParsedArgs;
  try {
    args = parseArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(
      "Usage: node gitee_api.ts --path <api-path> [--api-base <url>] [--method GET|POST|PATCH|PUT]\n" +
        "  [--body-file <file>] [--body-format json|form] [--select k1,k2] [--ca-file <file>]\n" +
        "  [--timeout <seconds>] [--allow-http] [--dry-run]\n",
    );
    return 0;
  }

  const token = process.env.GITEE_TOKEN ?? "";
  if (!token && !args.dryRun) {
    process.stdout.write(
      `${toAsciiJson({ ok: false, error: "GITEE_TOKEN is not configured" })}\n`,
    );
    return 2;
  }

  try {
    if (!Number.isFinite(args.timeout) || args.timeout <= 0) {
      throw new Error("timeout must be positive and finite");
    }
    let fields: unknown = {};
    if (args.bodyFile) {
      const rawFile = fs
        .readFileSync(args.bodyFile, "utf8")
        .replace(/^\uFEFF/, "");
      fields = JSON.parse(rawFile);
    }
    const effectiveToken = token || "DRY_RUN_TOKEN";
    const built = buildRequest(
      args.apiBase,
      args.path!,
      args.method,
      fields,
      effectiveToken,
      args.bodyFormat,
      args.allowHttp,
    );
    if (args.dryRun) {
      const report = {
        phase: "request_preview_only",
        request_sent: false,
        credential_present: Boolean(token),
        method: args.method,
        url: built.fullUrl,
        body: fields,
      };
      process.stdout.write(
        `${toAsciiJson(redact(report, effectiveToken), 2)}\n`,
      );
      return 0;
    }

    const response = await sendRequest(built, args.timeout, args.caFile);
    if (response.status < 200 || response.status >= 300) {
      const detail = response.body.slice(0, 3000);
      const report = {
        ok: false,
        http_status: response.status,
        error: redact(detail, token),
      };
      process.stdout.write(`${toAsciiJson(report)}\n`);
      return 1;
    }

    let payload: unknown;
    if (response.body) {
      try {
        payload = JSON.parse(response.body);
      } catch {
        payload = response.body;
      }
    } else {
      payload = null;
    }
    const selected = args.select ? args.select.split(",") : null;
    const report = {
      ok: true,
      http_status: response.status,
      data: selectFields(payload, selected),
    };
    process.stdout.write(`${toAsciiJson(redact(report, token), 2)}\n`);
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const report = { ok: false, error: redact(message, token) };
    process.stdout.write(`${toAsciiJson(report)}\n`);
    return 2;
  }
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return (
      fs.realpathSync(process.argv[1]) ===
      fs.realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return (
      path.resolve(process.argv[1]) ===
      path.resolve(fileURLToPath(import.meta.url))
    );
  }
}

if (isMainModule()) {
  main().then((code) => {
    process.exitCode = code;
  });
}
