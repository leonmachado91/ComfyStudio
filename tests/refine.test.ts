import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { PROJECT_ROOT } from "../server/config.ts";
import { refinePrompt, testRefineConnection } from "../server/refine.ts";
import { AppRegistry } from "../server/registry.ts";
import { StudioStore } from "../server/store.ts";
import type { StudioSettings } from "../server/types.ts";

const TINY_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex",
);

const FIXTURES_APPS = path.join(PROJECT_ROOT, "tests", "fixtures", "apps");

describe("refinePrompt & testRefineConnection", () => {
  let server: http.Server;
  let baseUrl = "";
  let tempDir = "";
  let lastAuth = "";
  let lastBody: Record<string, unknown> = {};

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cs-refine-"));
    server = http.createServer(async (req, res) => {
      lastAuth = req.headers.authorization ?? "";
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      lastBody = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: '"Editorial espresso cup on dark walnut, soft sage rim light."' } }],
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Mock server missing address");
    baseUrl = `http://127.0.0.1:${addr.port}/v1`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("refines via local provider without auth header and strips wrapping quotes", async () => {
    const registry = new AppRegistry(FIXTURES_APPS);
    registry.load();
    const app = registry.get("t2i-basic")!;
    const settings: StudioSettings = {
      comfyUrl: "http://127.0.0.1:8190",
      comfyModelsDir: tempDir,
      comfyLorasDir: tempDir,
      tailscaleUrl: "",
      refMaxMp: 1.0,
      refine: {
        provider: "local",
        localBaseUrl: baseUrl,
        localModel: "qwen3-local",
        openaiBaseUrl: "",
        openaiModel: "",
        openaiApiKey: "",
      },
      civitaiApiKey: "",
    };

    const result = await refinePrompt({ prompt: "xícara de café", app, settings });
    assert.equal(result.provider, "local");
    assert.equal(result.model, "qwen3-local");
    assert.equal(result.refinedPrompt, "Editorial espresso cup on dark walnut, soft sage rim light.");
    assert.equal(lastAuth, "");
  });

  it("sends Bearer token and multimodal image_url on openai_compatible provider", async () => {
    const registry = new AppRegistry(FIXTURES_APPS);
    registry.load();
    const app = registry.get("img-refs")!;
    const settings: StudioSettings = {
      comfyUrl: "http://127.0.0.1:8190",
      comfyModelsDir: tempDir,
      comfyLorasDir: tempDir,
      tailscaleUrl: "",
      refMaxMp: 1.0,
      refine: {
        provider: "openai_compatible",
        localBaseUrl: "",
        localModel: "",
        openaiBaseUrl: baseUrl,
        openaiModel: "gemini-3.7-flash",
        openaiApiKey: "secret-key",
      },
      civitaiApiKey: "",
    };

    const store = new StudioStore({
      dataDir: tempDir,
      outputsDir: path.join(tempDir, "outputs"),
      uploadsDir: path.join(tempDir, "uploads"),
      defaultSettings: settings,
    });
    fs.writeFileSync(path.join(tempDir, "uploads", "ref1.png"), TINY_PNG);
    store.insertUpload({
      id: "ref1",
      fileName: "ref1.png",
      relativePath: "ref1.png",
      mimeType: "image/png",
      sizeBytes: TINY_PNG.length,
      createdAt: new Date().toISOString(),
      url: "/api/uploads/ref1/file",
    });

    const result = await refinePrompt({
      prompt: "editorial poster",
      app,
      settings,
      mediaRefs: [{ id: "ref1", fileName: "ref1.png", mimeType: "image/png" }],
      store,
    });
    assert.equal(result.provider, "openai_compatible");
    assert.equal(lastAuth, "Bearer secret-key");
    const messages = lastBody.messages as Array<{ role: string; content: unknown }>;
    assert.ok(Array.isArray(messages[1].content), "multimodal content should be an array");
    const parts = messages[1].content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
    assert.equal(parts[1].type, "text");
    assert.match(parts[1].text ?? "", /reference image/i);
    assert.equal(parts[2].type, "image_url");
    assert.ok(parts[2].image_url?.url.startsWith("data:image/png;base64,"));

    const ping = await testRefineConnection(settings);
    assert.equal(ping.ok, true);
    store.close();
  });

  it("keeps style_ref last, labels it explicitly as STYLE REFERENCE ONLY, and instructs LLM to mention its exact token", async () => {
    const registry = new AppRegistry(FIXTURES_APPS);
    registry.load();
    const app = registry.get("img-refs")!;
    const settings: StudioSettings = {
      comfyUrl: "http://127.0.0.1:8190",
      comfyModelsDir: tempDir,
      comfyLorasDir: tempDir,
      tailscaleUrl: "",
      refMaxMp: 1.0,
      refine: {
        provider: "openai_compatible",
        localBaseUrl: "",
        localModel: "",
        openaiBaseUrl: baseUrl,
        openaiModel: "gemini-3.7-flash",
        openaiApiKey: "secret-key",
      },
      civitaiApiKey: "",
    };

    const store = new StudioStore({
      dataDir: tempDir,
      outputsDir: path.join(tempDir, "outputs"),
      uploadsDir: path.join(tempDir, "uploads"),
      defaultSettings: settings,
    });
    for (const id of ["subj1", "style1"]) {
      fs.writeFileSync(path.join(tempDir, "uploads", `${id}.png`), TINY_PNG);
      store.insertUpload({
        id,
        fileName: `${id}.png`,
        relativePath: `${id}.png`,
        mimeType: "image/png",
        sizeBytes: TINY_PNG.length,
        createdAt: new Date().toISOString(),
        url: `/api/uploads/${id}/file`,
      });
    }

    await refinePrompt({
      prompt: "a portrait in neon rain",
      app,
      settings,
      // Deliberately put style_ref BEFORE user ref to prove ordering puts it last.
      mediaRefs: [
        { id: "style1", fileName: "style1.png", mimeType: "image/png", role: "style_ref", label: "Estilo: Neon Noir" },
        { id: "subj1", fileName: "subj1.png", mimeType: "image/png", role: "reference" },
      ],
      store,
    });

    const messages = lastBody.messages as Array<{ role: string; content: unknown }>;
    const sysText = String(messages[0].content);
    assert.match(sysText, /STYLE REFERENCE ONLY/i);
    assert.match(sysText, /exact token/i);

    const parts = messages[1].content as Array<{ type: string; text?: string }>;
    const textLabels = parts.filter((p) => p.type === "text").map((p) => p.text ?? "");
    assert.match(textLabels[1], /<Picture 1>.*reference image/i);
    assert.match(textLabels[2], /<Picture 2>.*STYLE REFERENCE ONLY.*Neon Noir/i);
    store.close();
  });

  it("uses text-only refine-only instructions without picture tokens on T2I-only apps like krea2-create", async () => {
    const registry = new AppRegistry(FIXTURES_APPS);
    registry.load();
    const app = registry.get("t2i-basic")!;
    const settings: StudioSettings = {
      comfyUrl: "http://127.0.0.1:8190",
      comfyModelsDir: tempDir,
      comfyLorasDir: tempDir,
      tailscaleUrl: "",
      refMaxMp: 1.0,
      refine: {
        provider: "openai_compatible",
        localBaseUrl: "",
        localModel: "",
        openaiBaseUrl: baseUrl,
        openaiModel: "gemini-3.7-flash",
        openaiApiKey: "secret-key",
      },
      civitaiApiKey: "",
    };

    const store = new StudioStore({
      dataDir: tempDir,
      outputsDir: path.join(tempDir, "outputs"),
      uploadsDir: path.join(tempDir, "uploads"),
      defaultSettings: settings,
    });
    for (const id of ["k-subj", "k-style"]) {
      fs.writeFileSync(path.join(tempDir, "uploads", `${id}.png`), TINY_PNG);
      store.insertUpload({
        id,
        fileName: `${id}.png`,
        relativePath: `${id}.png`,
        mimeType: "image/png",
        sizeBytes: TINY_PNG.length,
        createdAt: new Date().toISOString(),
        url: `/api/uploads/${id}/file`,
      });
    }

    await refinePrompt({
      prompt: "a solitary lighthouse",
      app,
      settings,
      mediaRefs: [
        { id: "k-subj", fileName: "k-subj.png", mimeType: "image/png", role: "reference" },
        { id: "k-style", fileName: "k-style.png", mimeType: "image/png", role: "style_ref", label: "Estilo: Woodblock" },
      ],
      store,
    });

    const messages = lastBody.messages as Array<{ role: string; content: unknown }>;
    const sysText = String(messages[0].content);
    assert.match(sysText, /TEXT-ONLY/i);
    assert.match(sysText, /NEVER mention/i);

    const parts = messages[1].content as Array<{ type: string; text?: string }>;
    const textLabels = parts.filter((p) => p.type === "text").map((p) => p.text ?? "");
    assert.doesNotMatch(textLabels[1], /<Picture|image 1/i);
    assert.match(textLabels[1], /Visual reference 1/i);
    assert.doesNotMatch(textLabels[2], /<Picture|image 2/i);
    assert.match(textLabels[2], /STYLE REFERENCE ONLY.*Woodblock/i);
    store.close();
  });
});
