import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { PROJECT_ROOT } from "../server/config.ts";
import { createStudioServer } from "../server/index.ts";
import { AppRegistry } from "../server/registry.ts";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

function writeApp(
  appsDir: string,
  id: string,
  extraManifest: Record<string, unknown>,
  serverCode?: string,
  uiCode?: string,
) {
  const dir = path.join(appsDir, id);
  fs.mkdirSync(dir, { recursive: true });
  const graph = {
    "1": { class_type: "CLIPTextEncode", inputs: { text: "default" } },
    "2": { class_type: "SaveImage", inputs: { images: ["1", 0], filename_prefix: id } },
  };
  const wfRaw = JSON.stringify(graph);
  const sha = crypto.createHash("sha256").update(wfRaw).digest("hex");
  fs.writeFileSync(path.join(dir, "workflow.api.json"), wfRaw);
  fs.writeFileSync(
    path.join(dir, "manifest.json"),
    JSON.stringify({
      id,
      name: id,
      description: `Fixture ${id}`,
      group: "standalone",
      zone: "shelf",
      workflow: "workflow.api.json",
      workflow_sha256: sha,
      output_kind: "image",
      output_nodes: ["2"],
      modules: [{ id: "prompt", kind: "prompt", label: "Prompt" }],
      params: [
        { key: "prompt", module: "prompt", type: "string", label: "Prompt", default: "" },
      ],
      bindings: [{ param: "prompt", node: "1", field: "text", expected_type: "STRING" }],
      ...extraManifest,
    }),
  );
  if (serverCode !== undefined) fs.writeFileSync(path.join(dir, "server.ts"), serverCode);
  if (uiCode !== undefined) fs.writeFileSync(path.join(dir, "ui.tsx"), uiCode);
}

describe("Backend extension loader, runner hooks, HTTP routes & new:app", () => {
  let tmpRoot = "";
  let appsDir = "";
  let dataDir = "";
  let mockComfy: http.Server;
  let mockComfyUrl = "";
  const seenPrompts: Array<Record<string, { inputs: Record<string, unknown> }>> = [];
  const historyMap = new Map<string, unknown>();

  before(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cs-ext-"));
    appsDir = path.join(tmpRoot, "apps");
    dataDir = path.join(tmpRoot, "data");
    fs.mkdirSync(appsDir, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    mockComfy = http.createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "POST" && url.pathname === "/prompt") {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.from(c));
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          prompt: Record<string, { inputs: Record<string, unknown> }>;
        };
        seenPrompts.push(body.prompt);
        const promptId = `p-${seenPrompts.length}`;
        historyMap.set(promptId, {
          status: { completed: true, status_str: "success", messages: [] },
          outputs: { "2": { images: [{ filename: `${promptId}.png`, subfolder: "", type: "output" }] } },
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ prompt_id: promptId }));
        return;
      }
      if (req.method === "GET" && url.pathname.startsWith("/history/")) {
        const id = url.pathname.slice("/history/".length);
        const entry = historyMap.get(id);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(entry ? { [id]: entry } : {}));
        return;
      }
      if (req.method === "GET" && url.pathname === "/view") {
        res.writeHead(200, { "Content-Type": "image/png" });
        res.end(TINY_PNG);
        return;
      }
      if (req.method === "GET" && url.pathname === "/system_stats") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ system: { comfyui_version: "0.50.0" }, devices: [] }));
        return;
      }
      if (req.method === "GET" && url.pathname === "/queue") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ queue_running: [], queue_pending: [] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => mockComfy.listen(0, "127.0.0.1", resolve));
    const addr = mockComfy.address();
    mockComfyUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => mockComfy.close(() => resolve()));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("isolates broken server.ts while loading healthy prepareGraph/onOutput/execute/routes apps", async () => {
    writeApp(
      appsDir,
      "broken-ext",
      { server_entry: "server.ts" },
      "export default { this is broken syntax !!!",
    );
    writeApp(
      appsDir,
      "hook-app",
      { layout: "workspace", ext_config: { tag: "demo" } },
      `
export default {
  validate() {
    return [{ level: "warning", code: "ext_note", message: "nota de extensão" }];
  },
  prepareGraph({ graph, params }) {
    graph["1"].inputs.text = "MOD:" + String(params.prompt ?? "");
    return graph;
  },
  onOutput(artifact) {
    return { ...artifact, params: { ...artifact.params, postTag: "from-onOutput" } };
  },
  routes: {
    "GET /ping": (_req, res) => res.json(200, { pong: true, ext: "hook-app" }),
  },
  registerRoutes(router) {
    router.get("/items/:itemId", (req, res) => res.json(200, { itemId: req.params.itemId }));
  },
};
`,
      "export default {};",
    );
    writeApp(
      appsDir,
      "multipass-app",
      {},
      `
export default {
  async execute(ctx) {
    ctx.emitProgress(0.25, "Pass 1/2", 1, 2);
    const g1 = ctx.buildGraph({ params: { ...ctx.job.params, prompt: "PASS1" } });
    const s1 = await ctx.submitPrompt(g1);
    await ctx.waitForHistory(s1.prompt_id);
    ctx.emitProgress(0.75, "Pass 2/2", 2, 2);
    const g2 = ctx.buildGraph({ params: { ...ctx.job.params, prompt: "PASS2" } });
    const s2 = await ctx.submitPrompt(g2);
    const e2 = await ctx.waitForHistory(s2.prompt_id);
    const file = e2.outputs["2"].images[0];
    const fetched = await ctx.fetchOutputFile(file);
    const art = ctx.persistOutput({ bytes: fetched.bytes, ext: ".png", mimeType: fetched.mimeType, params: { passes: 2 } });
    return { outputIds: [art.id], message: "2 passes done" };
  },
};
`,
    );

    const handle = createStudioServer({
      appsDir,
      dataDir,
      outputsDir: path.join(dataDir, "outputs"),
      uploadsDir: path.join(dataDir, "uploads"),
      uploadsCacheDir: path.join(dataDir, "uploads", "cache"),
      comfyUrl: mockComfyUrl,
      port: 0,
    });
    await new Promise<void>((resolve) => handle.server.listen(0, "127.0.0.1", resolve));
    const addr = handle.server.address();
    const baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;

    try {
      const appsRes = await fetch(`${baseUrl}/api/apps`).then((r) => r.json()) as {
        apps: Array<{ id: string; status: string; diagnostics: Array<{ code: string }>; extension: { has_ui: boolean; has_server: boolean; layout: string } }>;
      };
      const broken = appsRes.apps.find((a) => a.id === "broken-ext")!;
      assert.equal(broken.status, "broken");
      assert.equal(broken.diagnostics.some((d) => d.code === "server_extension_error"), true);

      const hook = appsRes.apps.find((a) => a.id === "hook-app")!;
      assert.equal(hook.status, "degraded");
      assert.equal(hook.extension.has_ui, true);
      assert.equal(hook.extension.has_server, true);
      assert.equal(hook.extension.layout, "workspace");

      // Extension HTTP routes + traversal block
      const ping = await fetch(`${baseUrl}/api/apps/hook-app/ext/ping`).then((r) => r.json());
      assert.deepEqual(ping, { pong: true, ext: "hook-app" });

      const item = await fetch(`${baseUrl}/api/apps/hook-app/ext/items/abc42`).then((r) => r.json());
      assert.deepEqual(item, { itemId: "abc42" });

      const bad = await fetch(`${baseUrl}/api/apps/hook-app/ext/..%2Fsecret`);
      assert.equal(bad.status, 400);

      // Run hook-app -> prepareGraph + onOutput
      const hookJobs = handle.runner.enqueue({ appId: "hook-app", params: { prompt: "hello" } });
      const waitJob = async (jobId: string) => {
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          const j = handle.store.getJob(jobId);
          if (j && ["succeeded", "failed", "cancelled"].includes(j.status)) return j;
          await new Promise((r) => setTimeout(r, 40));
        }
        throw new Error(`Timeout waiting for job ${jobId}`);
      };
      const j1 = await waitJob(hookJobs[0].id);
      assert.equal(j1.status, "succeeded", j1.error);
      assert.equal(seenPrompts[0]["1"].inputs.text, "MOD:hello");
      const out1 = handle.store.getOutput(j1.outputIds[0])!;
      assert.equal(out1.params.postTag, "from-onOutput");

      // Run multipass-app -> execute()
      const mpJobs = handle.runner.enqueue({ appId: "multipass-app", params: { prompt: "ignored" } });
      const j2 = await waitJob(mpJobs[0].id);
      assert.equal(j2.status, "succeeded", j2.error);
      assert.equal(j2.message, "2 passes done");
      assert.equal(seenPrompts[1]["1"].inputs.text, "PASS1");
      assert.equal(seenPrompts[2]["1"].inputs.text, "PASS2");
      const out2 = handle.store.getOutput(j2.outputIds[0])!;
      assert.equal(out2.params.passes, 2);
    } finally {
      await handle.close();
    }
  });

  it("scaffolds a valid fullstack app via scripts/new-app.ts --dry-run", () => {
    const raw = execFileSync(
      process.execPath,
      [path.join(PROJECT_ROOT, "scripts", "new-app.ts"), "smoke-ext", "--template=fullstack", "--dry-run"],
      { encoding: "utf8" },
    );
    const parsed = JSON.parse(raw) as {
      dryRun: boolean;
      files: Array<{ path: string }>;
      manifest: { id: string; ui_entry: string; server_entry: string; layout: string };
    };
    assert.equal(parsed.dryRun, true);
    assert.equal(parsed.manifest.id, "smoke-ext");
    assert.equal(parsed.manifest.ui_entry, "ui.tsx");
    assert.equal(parsed.manifest.server_entry, "server.ts");
    assert.equal(parsed.manifest.layout, "workspace");
    assert.equal(parsed.files.length, 4);

    // Ensure registry loads an empty dir cleanly without touching apps/
    const emptyReg = new AppRegistry(path.join(tmpRoot, "empty-apps"));
    assert.deepEqual(emptyReg.load(), []);
  });
});
