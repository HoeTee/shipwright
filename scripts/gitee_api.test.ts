import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { buildRequest, redact, selectFields } from "./gitee_api.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "gitee_api.ts");

function runCliAsync(
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (c: Buffer) => out.push(c));
    child.stderr.on("data", (c: Buffer) => err.push(c));
    child.on("error", reject);
    child.on("close", (status) => {
      resolve({
        status,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });
  });
}

describe("gitee_api unit helpers", () => {
  it("redacts sensitive keys and raw or encoded token strings recursively", () => {
    const token = "sec+ret/tok en!";
    const value = {
      access_token: token,
      Authorization: "Bearer xyz",
      nested: [
        { secret: "hidden", note: `raw=${token}` },
        `url=https://gitee.com/api/v5/user?access_token=${encodeURIComponent(token)}`,
        `plus=sec%2Bret%2Ftok+en%21`,
      ],
      ok: true,
    };
    assert.deepEqual(redact(value, token), {
      access_token: "[REDACTED]",
      Authorization: "[REDACTED]",
      nested: [
        { secret: "[REDACTED]", note: "raw=[REDACTED]" },
        "url=https://gitee.com/api/v5/user?access_token=[REDACTED]",
        "plus=[REDACTED]",
      ],
      ok: true,
    });
  });

  it("builds GET, JSON POST, and form POST requests and rejects unsafe inputs", () => {
    const getReq = buildRequest(
      "https://gitee.com/api/v5/",
      "/repos/org/repo/pulls",
      "GET",
      { page: 2, state: "open" },
      "tok123",
    );
    assert.equal(getReq.method, "GET");
    assert.equal(getReq.body, null);
    assert.equal(
      getReq.fullUrl,
      "https://gitee.com/api/v5/repos/org/repo/pulls?access_token=tok123&page=2&state=open",
    );

    const jsonReq = buildRequest(
      "https://gitee.com/api/v5",
      "repos/org/repo/pulls",
      "POST",
      { title: "Hello", labels: ["a", "b"] },
      "tok123",
    );
    assert.equal(jsonReq.headers["Content-Type"], "application/json");
    assert.equal(
      jsonReq.body?.toString("utf8"),
      JSON.stringify({ title: "Hello", labels: ["a", "b"] }),
    );

    const formReq = buildRequest(
      "http://127.0.0.1:8080/api/v5",
      "repos/org/repo/pulls",
      "POST",
      { title: "a b", tag: ["x", "y"] },
      "tok123",
      "form",
      true,
    );
    assert.equal(
      formReq.headers["Content-Type"],
      "application/x-www-form-urlencoded",
    );
    assert.equal(formReq.body?.toString("utf8"), "title=a+b&tag=x&tag=y");

    assert.throws(
      () => buildRequest("http://127.0.0.1/api/v5", "user", "GET", {}, "t"),
      /--allow-http/,
    );
    assert.throws(
      () => buildRequest("https://u:p@gitee.com/api/v5", "user", "GET", {}, "t"),
      /credentials/,
    );
    assert.throws(
      () => buildRequest("https://gitee.com/api/v5", "../etc/passwd", "GET", {}, "t"),
      /traversal/,
    );
    assert.throws(
      () => buildRequest("https://gitee.com/api/v5", "user%2f..%2fadmin", "GET", {}, "t"),
      /traversal/,
    );
    assert.throws(
      () => buildRequest("https://gitee.com/api/v5", "user", "POST", { access_token: "x" }, "t"),
      /credential fields/,
    );
  });

  it("selects requested top-level fields across objects and arrays", () => {
    assert.deepEqual(selectFields({ id: 1, login: "octo", extra: "drop" }, ["login", "missing"]), {
      login: "octo",
      missing: null,
    });
    assert.deepEqual(
      selectFields([{ id: 1, a: 2 }, { id: 3 }], ["id", "a"]),
      [{ id: 1, a: 2 }, { id: 3, a: null }],
    );
    assert.equal(selectFields("plain", ["id"]), "plain");
    assert.deepEqual(selectFields({ id: 1 }, null), { id: 1 });
  });
});

describe("gitee_api CLI", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sw-gitee-api-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("prints help and handles missing token vs dry-run preview", () => {
    const help = spawnSync(process.execPath, [SCRIPT, "--help"], {
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Usage: node gitee_api\.ts/);

    const envNoToken = { ...process.env };
    delete envNoToken.GITEE_TOKEN;

    const noToken = spawnSync(process.execPath, [SCRIPT, "--path", "user"], {
      encoding: "utf8",
      env: envNoToken,
      windowsHide: true,
    });
    assert.equal(noToken.status, 2);
    assert.deepEqual(JSON.parse(noToken.stdout), {
      ok: false,
      error: "GITEE_TOKEN is not configured",
    });

    const bodyFile = path.join(tempDir, "body.json");
    fs.writeFileSync(bodyFile, "\uFEFF" + JSON.stringify({ title: "PR 1" }), "utf8");
    const dryRun = spawnSync(
      process.execPath,
      [SCRIPT, "--path", "repos/o/r/pulls", "--method", "POST", "--body-file", bodyFile, "--dry-run"],
      {
        encoding: "utf8",
        env: { ...envNoToken, GITEE_TOKEN: "secret-token-value" },
        windowsHide: true,
      },
    );
    assert.equal(dryRun.status, 0, dryRun.stderr);
    const preview = JSON.parse(dryRun.stdout);
    assert.equal(preview.phase, "request_preview_only");
    assert.equal(preview.request_sent, false);
    assert.equal(preview.credential_present, true);
    assert.ok(!dryRun.stdout.includes("secret-token-value"));
    assert.match(preview.url, /access_token=\[REDACTED\]/);
  });

  it("executes against a local HTTP server, selects fields, does not follow redirects, and redacts errors", async () => {
    const token = "live-secret-999";
    const received: Array<{ method?: string; url?: string; body: string }> = [];
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        received.push({ method: req.method, url: req.url, body: Buffer.concat(chunks).toString("utf8") });
        if (req.url?.startsWith("/api/v5/user")) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ id: 7, login: "alice", token: token }));
        } else if (req.url?.startsWith("/api/v5/redirect")) {
          res.writeHead(302, { Location: "/api/v5/user" });
          res.end("redirected");
        } else {
          res.writeHead(401, { "Content-Type": "text/plain" });
          res.end(`bad token ${token}`);
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}/api/v5`;

    try {
      const okRes = await runCliAsync(
        ["--api-base", base, "--path", "user", "--select", "login,id", "--allow-http"],
        { ...process.env, GITEE_TOKEN: token },
      );
      assert.equal(okRes.status, 0, okRes.stderr);
      assert.deepEqual(JSON.parse(okRes.stdout), {
        ok: true,
        http_status: 200,
        data: { login: "alice", id: 7 },
      });
      assert.ok(!okRes.stdout.includes(token));

      const redirRes = await runCliAsync(
        ["--api-base", base, "--path", "redirect", "--allow-http"],
        { ...process.env, GITEE_TOKEN: token },
      );
      assert.equal(redirRes.status, 1);
      assert.equal(JSON.parse(redirRes.stdout).http_status, 302);

      const errRes = await runCliAsync(
        ["--api-base", base, "--path", "fail", "--allow-http"],
        { ...process.env, GITEE_TOKEN: token },
      );
      assert.equal(errRes.status, 1);
      assert.deepEqual(JSON.parse(errRes.stdout), {
        ok: false,
        http_status: 401,
        error: "bad token [REDACTED]",
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
