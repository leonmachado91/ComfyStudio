import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { createStudioServer, type StudioServerHandle } from "../server/index.ts";
import { sanitizeRichHtml } from "../web/src/components/loraUtils.ts";

describe("HTTP security, error handling & sanitization", () => {
  let tmpDir: string;
  let appsDir: string;
  let handle: StudioServerHandle;
  let port: number;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cs-sec-"));
    appsDir = path.join(tmpDir, "apps");
    fs.mkdirSync(appsDir, { recursive: true });
    handle = createStudioServer({
      port: 0,
      host: "127.0.0.1",
      comfyUrl: "http://127.0.0.1:19999",
      dataDir: path.join(tmpDir, "data"),
      appsDir,
    });
    await new Promise<void>((resolve) => handle.server.listen(0, "127.0.0.1", () => resolve()));
    const addr = handle.server.address();
    assert.ok(addr && typeof addr === "object");
    port = addr.port;
  });

  after(async () => {
    await handle.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function rawRequest(
    method: string,
    reqPath: string,
    body: Buffer | string | null = null,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
    return new Promise((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port, method, path: reqPath, headers, agent: false },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
          res.on("end", () =>
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks).toString("utf8"),
            }),
          );
        },
      );
      req.on("error", reject);
      if (body !== null) req.write(body);
      req.end();
    });
  }

  it("handles malformed Host, invalid URI encoding, bad JSON, and oversized payloads cleanly @spec:AC-SEC-01", async () => {
    const badHost = await rawRequest("GET", "/api/ping", null, { Host: "bad host:with spaces" });
    assert.equal(badHost.status, 200);
    assert.equal(badHost.headers["x-content-type-options"], "nosniff");
    assert.equal(badHost.headers["x-frame-options"], undefined);

    const badAppParam = await rawRequest("GET", "/api/apps/%ZZ");
    assert.equal(badAppParam.status, 400);

    const badUploadParam = await rawRequest("GET", "/api/uploads/%ZZ/file");
    assert.equal(badUploadParam.status, 400);

    const badFileName = await rawRequest("POST", "/api/uploads", Buffer.from([137, 80, 78, 71]), {
      "Content-Type": "image/png",
      "X-File-Name": "%ZZ",
    });
    assert.equal(badFileName.status, 400);

    const badJson = await rawRequest("POST", "/api/generate", "{not-json", {
      "Content-Type": "application/json",
    });
    assert.equal(badJson.status, 400);

    const oversized = await rawRequest(
      "POST",
      "/api/generate",
      JSON.stringify({ pad: "x".repeat(2.2 * 1024 * 1024) }),
      { "Content-Type": "application/json" },
    );
    assert.equal(oversized.status, 413);
  });

  it("rejects active SVG/HTML uploads and forces safe headers on legacy stored SVG files @spec:AC-SEC-01", async () => {
    const svgRes = await rawRequest(
      "POST",
      "/api/uploads",
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      { "Content-Type": "image/svg+xml", "X-File-Name": "xss.svg" },
    );
    assert.equal(svgRes.status, 415);

    const dataUrlSvg = await rawRequest(
      "POST",
      "/api/uploads",
      JSON.stringify({ dataUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", fileName: "x.svg" }),
      { "Content-Type": "application/json" },
    );
    assert.equal(dataUrlSvg.status, 415);

    // Legacy SVG row already in DB must be served as sandboxed attachment, never inline SVG.
    const legacyId = "legacy-svg-test";
    fs.mkdirSync(handle.config.uploadsDir, { recursive: true });
    const legacyBytes = Buffer.from("<svg><script>alert(1)</script></svg>");
    fs.writeFileSync(path.join(handle.config.uploadsDir, `${legacyId}.png`), legacyBytes);
    handle.store.insertUpload({
      id: legacyId,
      fileName: `${legacyId}.png`,
      relativePath: `${legacyId}.png`,
      mimeType: "image/svg+xml",
      sizeBytes: legacyBytes.length,
      createdAt: new Date().toISOString(),
      url: `/api/uploads/${legacyId}/file`,
    });

    const served = await rawRequest("GET", `/api/uploads/${legacyId}/file`);
    assert.equal(served.status, 200);
    assert.equal(served.headers["content-type"], "application/octet-stream");
    assert.equal(served.headers["content-disposition"], "attachment");
    assert.match(String(served.headers["content-security-policy"] ?? ""), /sandbox/i);
    assert.equal(served.headers["x-content-type-options"], "nosniff");
  });

  it("blocks path traversal on lora preview and extension routes @spec:AC-SEC-01", async () => {
    const trav1 = await rawRequest("GET", "/api/loras/preview?name=..%2f..%2fsettings.json");
    assert.equal(trav1.status, 400);
    const trav2 = await rawRequest("GET", "/api/loras/preview?name=..%5c..%5csettings.json");
    assert.equal(trav2.status, 400);
  });

  it("sanitizes dangerous tags and schemes in sanitizeRichHtml @spec:AC-SEC-03", () => {
    const dirty = [
      '<svg onload="alert(1)"><script>alert(2)</script></svg>',
      '<math><mi>x</mi></math>',
      '<base href="https://evil.example/">',
      '<meta http-equiv="refresh" content="0;url=https://evil.example">',
      '<a href="javascript:alert(3)">js</a>',
      '<a href="data:text/html,<script>alert(4)</script>">data</a>',
      '<a href="vbscript:msgbox(1)">vbs</a>',
      '<img src="data:image/svg+xml;base64,PHN2Zz4=" onerror="alert(5)">',
      "<p>Safe text</p>",
    ].join("");
    const cleaned = sanitizeRichHtml(dirty);
    assert.doesNotMatch(cleaned, /<svg|<math|<base|<meta|<script/i);
    assert.doesNotMatch(cleaned, /onerror=|onload=|javascript:|vbscript:|data:/i);
    assert.match(cleaned, /Safe text/);
  });

  it("supports booting with zero apps and exposes reconnectWebSocket on runner @spec:AC-SEC-02", async () => {
    const health = await rawRequest("GET", "/api/health");
    assert.equal(health.status, 200);
    const parsed = JSON.parse(health.body) as { apps: { total: number } };
    assert.equal(parsed.apps.total, 0);
    assert.equal(typeof handle.runner.reconnectWebSocket, "function");
  });
});
