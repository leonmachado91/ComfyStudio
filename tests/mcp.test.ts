import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { after, before, describe, it } from "node:test";
import { createStudioServer, type StudioServerHandle } from "../server/index.ts";

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

describe("MCP stdio server", () => {
  let tmpDir: string;
  let handle: StudioServerHandle;
  let mcpProc: ChildProcessWithoutNullStreams;
  const pending = new Map<string, (msg: JsonRpcResponse) => void>();
  let parseErrors: JsonRpcResponse[] = [];

  function sendRaw(line: string): void {
    mcpProc.stdin.write(`${line}\n`);
  }

  function rpc(id: number, method: string, params?: Record<string, unknown>): Promise<JsonRpcResponse> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(String(id));
        reject(new Error(`MCP RPC timeout for ${method} (id=${id})`));
      }, 10_000);
      pending.set(String(id), (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      sendRaw(JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) }));
    });
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cs-mcp-"));
    const appsDir = path.join(tmpDir, "apps");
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

    const mcpScript = path.resolve(process.cwd(), "server", "mcp.ts");
    mcpProc = spawn(process.execPath, [mcpScript], {
      env: { ...process.env, COMFYSTUDIO_URL: `http://127.0.0.1:${addr.port}` },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const rl = readline.createInterface({ input: mcpProc.stdout, crlfDelay: Infinity });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const msg = JSON.parse(trimmed) as JsonRpcResponse;
      if (msg.id === null) {
        parseErrors.push(msg);
        return;
      }
      const resolver = pending.get(String(msg.id));
      if (resolver) {
        pending.delete(String(msg.id));
        resolver(msg);
      }
    });
  });

  after(async () => {
    mcpProc.stdin.end();
    await new Promise<void>((resolve) => {
      if (mcpProc.exitCode !== null) return resolve();
      mcpProc.once("exit", () => resolve());
      setTimeout(() => {
        mcpProc.kill("SIGKILL");
        resolve();
      }, 2000);
    });
    await handle.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("handles initialize, ping, tools/list, invalid JSON, and unknown method", async () => {
    const init = await rpc(1, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test", version: "1.0" },
    });
    assert.equal(init.result?.protocolVersion, "2024-11-05");
    assert.deepEqual(init.result?.serverInfo, { name: "comfystudio", version: "0.1.0" });

    sendRaw(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }));

    const ping = await rpc(2, "ping");
    assert.deepEqual(ping.result, {});

    const tools = await rpc(3, "tools/list");
    const toolList = (tools.result?.tools as Array<{ name: string }>) ?? [];
    assert.deepEqual(
      toolList.map((t) => t.name),
      ["status", "list_apps", "get_app", "upload_media", "generate", "list_jobs", "cancel_job", "list_outputs"],
    );

    const unknown = await rpc(4, "does/not/exist");
    assert.equal(unknown.error?.code, -32601);

    parseErrors = [];
    sendRaw("{not-valid-json");
    const deadline = Date.now() + 2000;
    while (parseErrors.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(parseErrors[0]?.error?.code, -32700);
  });

  it("calls live studio endpoints and returns structured errors on missing apps", async () => {
    const statusRes = await rpc(5, "tools/call", { name: "status", arguments: {} });
    const statusText = ((statusRes.result?.content as Array<{ text: string }>) ?? [])[0]?.text ?? "{}";
    const statusJson = JSON.parse(statusText) as { ok: boolean; apps: { total: number } };
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.apps.total, 0);

    const appsRes = await rpc(6, "tools/call", { name: "list_apps", arguments: {} });
    const appsText = ((appsRes.result?.content as Array<{ text: string }>) ?? [])[0]?.text ?? "{}";
    assert.deepEqual(JSON.parse(appsText), { apps: [] });

    const missingApp = await rpc(7, "tools/call", { name: "get_app", arguments: { app_id: "nonexistent" } });
    assert.equal(missingApp.result?.isError, true);

    const samplePng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2eoAAAAASUVORK5CYII=",
      "base64",
    );
    const pngPath = path.join(tmpDir, "dot.png");
    fs.writeFileSync(pngPath, samplePng);
    const uploadRes = await rpc(8, "tools/call", { name: "upload_media", arguments: { file_path: pngPath } });
    assert.notEqual(uploadRes.result?.isError, true);
    const uploadJson = JSON.parse(
      ((uploadRes.result?.content as Array<{ text: string }>) ?? [])[0]?.text ?? "{}",
    ) as { upload: { id: string; mimeType: string } };
    assert.ok(uploadJson.upload.id);
    assert.equal(uploadJson.upload.mimeType, "image/png");

    const jobsRes = await rpc(9, "tools/call", { name: "list_jobs", arguments: { limit: 5 } });
    const outsRes = await rpc(10, "tools/call", { name: "list_outputs", arguments: { limit: 5 } });
    assert.deepEqual(JSON.parse(((jobsRes.result?.content as Array<{ text: string }>) ?? [])[0]?.text ?? "{}"), {
      jobs: [],
    });
    assert.deepEqual(JSON.parse(((outsRes.result?.content as Array<{ text: string }>) ?? [])[0]?.text ?? "{}"), {
      outputs: [],
    });
  });
});
