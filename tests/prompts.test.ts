import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { ComfyClient } from "../server/comfy-client.ts";
import { PROJECT_ROOT } from "../server/config.ts";
import { createStudioServer } from "../server/index.ts";
import {
  adaptPromptPresetMentions,
  assemblePromptWithPresets,
  isPresetCompatibleWithApp,
  resolveAtlasSubjectPlaceholder,
  resolvePromptThumbPath,
} from "../server/prompts.ts";
import { AppRegistry } from "../server/registry.ts";
import { StudioRunner } from "../server/runner.ts";
import { StudioStore } from "../server/store.ts";
import type { ComfyPromptGraph, StudioSettings } from "../server/types.ts";

const TINY_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex",
);

describe("Prompt library, mention adaptation, app overrides & upload deletion", () => {
  it("adapts mentions in a single pass and preserves <Subject N> verbatim @spec:AC-003", () => {
    const raw = "<Subject 1> from <Picture 1> enters <Video 1> speaking <Audio 1> while matching <image2> and image 3.";
    assert.equal(
      adaptPromptPresetMentions(raw, { image: "image {n}", video: "video {n}", audio: "audio {n}" }),
      "<Subject 1> from image 1 enters video 1 speaking audio 1 while matching image 2 and image 3.",
    );
    assert.equal(
      adaptPromptPresetMentions(raw, { image: "<Picture {n}>", video: "<Video {n}>", audio: "<Audio {n}>" }),
      "<Subject 1> from <Picture 1> enters <Video 1> speaking <Audio 1> while matching <Picture 2> and <Picture 3>.",
    );
    assert.equal(
      adaptPromptPresetMentions("Refine <Picture 1> keeping <Subject 1> identical.", { image: "<image{n}>" }),
      "Refine <image1> keeping <Subject 1> identical.",
    );
  });

  it("assembles user prompt + ordered presets separated by blank lines @spec:AC-003", () => {
    const out = assemblePromptWithPresets(
      "Rainy neon alley.",
      [
        { prompt: "35mm analog film grain." },
        { prompt: "Character from <Picture 1> in neutral pose." },
      ],
      { image: "image {n}" },
    );
    assert.equal(
      out,
      "Rainy neon alley.\n\n35mm analog film grain.\n\nCharacter from image 1 in neutral pose.",
    );
    assert.equal(
      assemblePromptWithPresets("   ", [{ prompt: "Only preset text." }], { image: "image {n}" }),
      "Only preset text.",
    );
  });

  it("validates generated cinema-atlas.json and 78 local thumbs without runtime iris dependency @spec:AC-001", () => {
    const atlasPath = path.join(PROJECT_ROOT, "server", "data", "cinema-atlas.json");
    const thumbsDir = path.join(PROJECT_ROOT, "assets", "cinema-atlas-thumbs");
    assert.equal(fs.existsSync(atlasPath), true);
    const data = JSON.parse(fs.readFileSync(atlasPath, "utf8")) as {
      count: number;
      thumbCount: number;
      entries: Array<{ id: string; kind: string; prompt: string; promptVideo?: string | null; thumbAsset?: string | null; families: string[] }>;
    };
    assert.equal(data.count, 405);
    assert.equal(data.entries.length, 405);
    assert.equal(data.thumbCount, 78);
    const ids = new Set<string>();
    let thumbCount = 0;
    for (const item of data.entries) {
      assert.equal(ids.has(item.id), false, `duplicate id ${item.id}`);
      ids.add(item.id);
      assert.ok(item.prompt.trim() || item.promptVideo?.trim(), `empty prompt ${item.id}`);
      assert.doesNotMatch(item.prompt, /expressive cinematic composition|cannot boomerang|string theme/i);
      if (item.promptVideo) {
        assert.doesNotMatch(item.promptVideo, /Generate A:|string theme|cannot boomerang/i);
      }
      if (item.thumbAsset) {
        thumbCount += 1;
        assert.equal(fs.existsSync(path.join(thumbsDir, item.thumbAsset)), true, `missing thumb ${item.thumbAsset}`);
      }
    }
    assert.equal(thumbCount, 78);
  });

  it("resolves [Subject] placeholders cleanly without touching <Subject N> and picks still vs video variant @spec:AC-002", () => {
    assert.equal(
      resolveAtlasSubjectPlaceholder("Rembrandt lighting on [Subject], triangular cheek glow around <Subject 1>."),
      "Rembrandt lighting on the subject, triangular cheek glow around <Subject 1>.",
    );
    assert.equal(
      resolveAtlasSubjectPlaceholder("[Subject] glides slowly backward while camera holds steady."),
      "The subject glides slowly backward while camera holds steady.",
    );
    const preset = {
      prompt: "STILL_LOOK on [Subject] with <Picture 1>.",
      promptVideo: "VIDEO_MOVE around [Subject] holding <Subject 1>.",
    };
    assert.equal(
      assemblePromptWithPresets("Detetive na chuva.", [preset], { image: "image {n}" }, "image"),
      "Detetive na chuva.\n\nSTILL_LOOK on the subject with image 1.",
    );
    assert.equal(
      assemblePromptWithPresets("Detetive na chuva.", [preset], { image: "<Picture {n}>" }, "video"),
      "Detetive na chuva.\n\nVIDEO_MOVE around the subject holding <Subject 1>.",
    );
  });

  it("matches preset compatibility families accurately @spec:AC-001", () => {
    const registry = new AppRegistry(path.join(PROJECT_ROOT, "tests", "fixtures", "apps"));
    registry.load();
    const t2i = registry.get("t2i-basic")!;
    const i2v = registry.get("vid-i2v")!;
    const sfx = registry.get("audio-sfx")!;
    assert.equal(isPresetCompatibleWithApp({ families: ["all"] }, sfx), true);
    assert.equal(isPresetCompatibleWithApp({ families: ["video", "demo"] }, i2v), true);
    assert.equal(isPresetCompatibleWithApp({ families: ["video"] }, t2i), false);
    assert.equal(isPresetCompatibleWithApp({ families: ["image"] }, t2i), true);
  });

  it("blocks path traversal on prompt thumb resolution @spec:AC-001", () => {
    const base = path.join(os.tmpdir(), "cs-thumb-sec");
    assert.equal(resolvePromptThumbPath(base, "../secret.png"), null);
    assert.equal(resolvePromptThumbPath(base, "sub/file.png"), null);
    assert.equal(resolvePromptThumbPath(base, "..\\secret.png"), null);
    assert.ok(resolvePromptThumbPath(base, "ok-123.png")?.endsWith(path.join("cs-thumb-sec", "ok-123.png")));
  });

  it("seeds idempotently without resurrecting deleted presets and deletes uploads + cache @spec:AC-001 @spec:AC-005", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cs-seed-"));
    const dataDir = path.join(tmp, "data");
    const uploadsDir = path.join(dataDir, "uploads");
    const cacheDir = path.join(uploadsDir, "cache");
    fs.mkdirSync(cacheDir, { recursive: true });
    const defaults: StudioSettings = {
      comfyUrl: "http://127.0.0.1:8190",
      comfyModelsDir: tmp,
      comfyLorasDir: tmp,
      tailscaleUrl: "",
      refMaxMp: 1.0,
      refine: {
        provider: "local",
        localBaseUrl: "",
        localModel: "",
        openaiBaseUrl: "",
        openaiModel: "",
        openaiApiKey: "",
      },
      civitaiApiKey: "",
    };

    const store1 = new StudioStore({
      dataDir,
      outputsDir: path.join(dataDir, "outputs"),
      uploadsDir,
      uploadsCacheDir: cacheDir,
      defaultSettings: defaults,
    });
    const seeded = store1.listPromptPresets();
    assert.equal(seeded.length, 424, `expected 19 defaults + 405 atlas presets, got ${seeded.length}`);
    assert.ok(seeded.some((p) => p.id === "char-sheet-a-pose"));
    assert.ok(seeded.some((p) => p.id === "expression-sheet"));
    assert.ok(seeded.some((p) => p.kind === "style"));
    assert.equal(seeded.filter((p) => p.kind === "lighting").length, 41);
    assert.equal(seeded.filter((p) => p.kind === "camera_movement").length, 97);
    assert.equal(seeded.filter((p) => Boolean(p.thumbFileName)).length, 78);

    // Delete one seeded preset + one atlas preset and reopen store — neither must resurrect
    assert.ok(store1.deletePromptPreset("char-sheet-a-pose"));
    assert.ok(store1.deletePromptPreset("atlas-shot_size-extreme-close-up"));

    // Insert upload + cached variant and delete it
    fs.writeFileSync(path.join(uploadsDir, "u-del.png"), TINY_PNG);
    fs.writeFileSync(path.join(cacheDir, "u-del_1mp.png"), TINY_PNG);
    fs.writeFileSync(path.join(cacheDir, "upload_u-del.jpg"), TINY_PNG);
    store1.insertUpload({
      id: "u-del",
      fileName: "u-del.png",
      relativePath: "u-del.png",
      mimeType: "image/png",
      sizeBytes: TINY_PNG.length,
      createdAt: new Date().toISOString(),
    });
    assert.ok(store1.deleteUpload("u-del"));
    assert.equal(store1.getUpload("u-del"), null);
    assert.equal(fs.existsSync(path.join(uploadsDir, "u-del.png")), false);
    assert.equal(fs.existsSync(path.join(cacheDir, "u-del_1mp.png")), false);
    assert.equal(fs.existsSync(path.join(cacheDir, "upload_u-del.jpg")), false);
    store1.close();

    const store2 = new StudioStore({
      dataDir,
      outputsDir: path.join(dataDir, "outputs"),
      uploadsDir,
      uploadsCacheDir: cacheDir,
      defaultSettings: defaults,
    });
    assert.equal(store2.getPromptPreset("char-sheet-a-pose"), null);
    assert.equal(store2.getPromptPreset("atlas-shot_size-extreme-close-up"), null);
    assert.equal(store2.listPromptPresets().length, seeded.length - 2);
    store2.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  describe("HTTP API & Runner integration", () => {
    let studio: ReturnType<typeof createStudioServer>;
    let studioUrl = "";
    let llmServer: http.Server;
    let llmUrl = "";
    let lastLlmBody: { messages?: Array<{ role: string; content: unknown }> } | null = null;
    let tmp = "";

    before(async () => {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cs-prompts-http-"));
      llmServer = http.createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.from(c));
        lastLlmBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: "Refined combined output." } }] }));
      });
      await new Promise<void>((r) => llmServer.listen(0, "127.0.0.1", r));
      const llmAddr = llmServer.address() as { port: number };
      llmUrl = `http://127.0.0.1:${llmAddr.port}/v1`;

      studio = createStudioServer({
        port: 0,
        host: "127.0.0.1",
        dataDir: path.join(tmp, "data"),
        outputsDir: path.join(tmp, "data", "outputs"),
        uploadsDir: path.join(tmp, "data", "uploads"),
        uploadsCacheDir: path.join(tmp, "data", "uploads", "cache"),
        promptPreviewsDir: path.join(tmp, "data", "prompt-previews"),
        appsDir: path.join(PROJECT_ROOT, "tests", "fixtures", "apps"),
        comfyUrl: "http://127.0.0.1:1",
      });
      studio.store.saveSettings({
        refine: {
          provider: "local",
          localBaseUrl: llmUrl,
          localModel: "test-model",
          openaiBaseUrl: "",
          openaiModel: "",
          openaiApiKey: "",
        },
      });
      await new Promise<void>((r) => studio.server.listen(0, "127.0.0.1", r));
      const addr = studio.server.address() as { port: number };
      studioUrl = `http://127.0.0.1:${addr.port}`;
    });

    after(async () => {
      await studio.close();
      await new Promise<void>((r) => llmServer.close(() => r()));
      fs.rmSync(tmp, { recursive: true, force: true });
    });

    it("supports prompt CRUD, thumb upload/gallery copy, app overrides, refine assembly and upload DELETE @spec:AC-001 @spec:AC-002 @spec:AC-004 @spec:AC-005", async () => {
      // 1. Prompt CRUD
      const createRes = await fetch(`${studioUrl}/api/prompts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "style",
          title: "Noir Verde",
          description: "Iluminação escura com reflexo verde.",
          prompt: "Deep shadow noir lighting with subtle sage rim glow on <Picture 1>.",
          families: ["image"],
          tags: ["noir", "test"],
        }),
      });
      assert.equal(createRes.status, 201);
      const { prompt: created } = (await createRes.json()) as { prompt: { id: string; title: string } };

      const thumbRes = await fetch(`${studioUrl}/api/prompts/${encodeURIComponent(created.id)}/thumb`, {
        method: "POST",
        headers: { "Content-Type": "image/png", "X-File-Name": "thumb.png" },
        body: TINY_PNG,
      });
      assert.equal(thumbRes.status, 200);
      const { prompt: withThumb } = (await thumbRes.json()) as { prompt: { thumbnailUrl: string } };
      assert.ok(withThumb.thumbnailUrl.includes(`/api/prompts/${encodeURIComponent(created.id)}/thumb`));

      const getThumb = await fetch(`${studioUrl}${withThumb.thumbnailUrl}`);
      assert.equal(getThumb.status, 200);
      assert.equal(getThumb.headers.get("content-type"), "image/png");

      // 2. System prompt templates + app override
      const tplRes = await fetch(`${studioUrl}/api/system-prompt-templates`).then((r) => r.json()) as { templates: Array<{ id: string }> };
      assert.ok(tplRes.templates.length >= 9, `expected >=9 templates, got ${tplRes.templates.length}`);

      const patchApp = await fetch(`${studioUrl}/api/apps/t2i-basic/config`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          refine_system_prompt: "CUSTOM_SYSTEM_PROMPT_FOR_TEST",
          refine_multimodal: false,
        }),
      }).then((r) => r.json()) as { app: { refine_system_prompt: string; has_config_override: boolean } };
      assert.equal(patchApp.app.refine_system_prompt, "CUSTOM_SYSTEM_PROMPT_FOR_TEST");
      assert.equal(patchApp.app.has_config_override, true);

      // 3. Refine with empty prompt + presetIds uses override system prompt & assembled preset text
      const refineRes = await fetch(`${studioUrl}/api/refine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appId: "t2i-basic",
          prompt: "",
          presetIds: [created.id],
        }),
      });
      assert.equal(refineRes.status, 200);
      assert.equal(lastLlmBody?.messages?.[0]?.content, "CUSTOM_SYSTEM_PROMPT_FOR_TEST");
      assert.match(String(lastLlmBody?.messages?.[1]?.content ?? ""), /Deep shadow noir lighting/);

      // 4. Restore default app config
      const resetApp = await fetch(`${studioUrl}/api/apps/t2i-basic/config`, {
        method: "DELETE",
      }).then((r) => r.json()) as { app: { refine_system_prompt: string; default_refine_system_prompt: string; has_config_override: boolean } };
      assert.equal(resetApp.app.has_config_override, false);
      assert.equal(resetApp.app.refine_system_prompt, resetApp.app.default_refine_system_prompt);

      // 5. Upload & delete upload
      const upRes = await fetch(`${studioUrl}/api/uploads`, {
        method: "POST",
        headers: { "Content-Type": "image/png", "X-File-Name": "drop.png" },
        body: TINY_PNG,
      }).then((r) => r.json()) as { upload: { id: string } };
      const delUp = await fetch(`${studioUrl}/api/uploads/${encodeURIComponent(upRes.upload.id)}`, {
        method: "DELETE",
      });
      assert.equal(delUp.status, 200);
      const delAgain = await fetch(`${studioUrl}/api/uploads/${encodeURIComponent(upRes.upload.id)}`, {
        method: "DELETE",
      });
      assert.equal(delAgain.status, 404);

      // Delete prompt
      const delP = await fetch(`${studioUrl}/api/prompts/${encodeURIComponent(created.id)}`, { method: "DELETE" });
      assert.equal(delP.status, 200);
    });

    it("serves Cinema Studio-ready /api/prompt-categories, filters /api/prompts, preserves atlasMeta on partial PATCH, and resolves video prompt in /api/refine @spec:AC-002 @spec:AC-003 @spec:AC-004", async () => {
      const catRes = (await fetch(`${studioUrl}/api/prompt-categories`).then((r) => r.json())) as {
        categories: Array<{ id: string; group: string; count: number; withThumbCount: number; conflictMode: string }>;
      };
      assert.equal(catRes.categories.length, 14);
      const cinemaCats = catRes.categories.filter((c) => c.group === "cinema");
      assert.equal(cinemaCats.length, 12);
      assert.equal(cinemaCats.reduce((acc, c) => acc + c.count, 0), 405);
      assert.equal(cinemaCats.reduce((acc, c) => acc + c.withThumbCount, 0), 78);

      const lightingRes = (await fetch(`${studioUrl}/api/prompts?kind=lighting&q=rembrandt`).then((r) => r.json())) as {
        prompts: Array<{ id: string; kind: string; atlasMeta?: { definition?: string | null }; thumbnailUrl?: string | null }>;
      };
      assert.ok(lightingRes.prompts.length >= 1);
      const rembrandt = lightingRes.prompts[0];
      assert.equal(rembrandt.kind, "lighting");
      assert.ok(rembrandt.atlasMeta?.definition);

      const withThumbRes = (await fetch(`${studioUrl}/api/prompts?group=cinema&hasThumb=1`).then((r) => r.json())) as {
        prompts: Array<{ id: string }>;
      };
      assert.equal(withThumbRes.prompts.length, 78);

      // Partial PATCH must NOT wipe atlasMeta or promptVideo
      const origShot = (await fetch(`${studioUrl}/api/prompts?kind=shot_size&q=extreme%20close`).then((r) => r.json())) as {
        prompts: Array<{ id: string; title: string; promptVideo?: string | null; atlasMeta?: { slug: string } }>;
      };
      const ecu = origShot.prompts.find((p) => p.id === "atlas-shot_size-extreme-close-up")!;
      assert.ok(ecu.promptVideo);
      const patched = (await fetch(`${studioUrl}/api/prompts/${encodeURIComponent(ecu.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: `${ecu.title} Edit` }),
      }).then((r) => r.json())) as { prompt: { title: string; promptVideo?: string | null; atlasMeta?: { slug: string } } };
      assert.equal(patched.prompt.promptVideo, ecu.promptVideo);
      assert.equal(patched.prompt.atlasMeta?.slug, "extreme-close-up");

      // /api/refine on video app picks promptVideo and resolves [Subject]
      const vidRefine = await fetch(`${studioUrl}/api/refine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appId: "vid-i2v",
          prompt: "A watchmaker holds her breath.",
          presetIds: [ecu.id, "atlas-camera_movement-dolly-in"],
        }),
      });
      assert.equal(vidRefine.status, 200);
      const sentContent = String(lastLlmBody?.messages?.[1]?.content ?? "");
      assert.doesNotMatch(sentContent, /\[Subject\]/);
      assert.match(sentContent, /dolly push-in/i);
    });

    it("Runner assembles ordered prompt_presets into graph, saves draftPrompt + promptPresets, and never duplicates on retry @spec:AC-003 @spec:AC-004", async () => {
      const capturedGraphs: ComfyPromptGraph[] = [];
      const mockComfy = http.createServer(async (req, res) => {
        const u = new URL(req.url ?? "/", "http://127.0.0.1");
        if (req.method === "POST" && u.pathname === "/prompt") {
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(Buffer.from(c));
          capturedGraphs.push((JSON.parse(Buffer.concat(chunks).toString("utf8")) as { prompt: ComfyPromptGraph }).prompt);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ prompt_id: `p-${capturedGraphs.length}` }));
          return;
        }
        if (req.method === "GET" && u.pathname.startsWith("/history/")) {
          const id = u.pathname.split("/").pop()!;
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ [id]: { status: { status_str: "success", completed: true }, outputs: { "6": { images: [{ filename: "x.png", subfolder: "", type: "output" }] } } } }));
          return;
        }
        if (req.method === "GET" && u.pathname === "/view") {
          res.writeHead(200, { "Content-Type": "image/png" });
          res.end(TINY_PNG);
          return;
        }
        res.writeHead(404);
        res.end();
      });
      await new Promise<void>((r) => mockComfy.listen(0, "127.0.0.1", r));
      const cAddr = mockComfy.address() as { port: number };
      const rTmp = fs.mkdtempSync(path.join(os.tmpdir(), "cs-runner-presets-"));
      const rStore = new StudioStore({
        dataDir: rTmp,
        outputsDir: path.join(rTmp, "outputs"),
        uploadsDir: path.join(rTmp, "uploads"),
        defaultSettings: {
          comfyUrl: `http://127.0.0.1:${cAddr.port}`,
          comfyModelsDir: rTmp,
          comfyLorasDir: rTmp,
          tailscaleUrl: "",
          refMaxMp: 1.0,
          refine: { provider: "local", localBaseUrl: "", localModel: "", openaiBaseUrl: "", openaiModel: "", openaiApiKey: "" },
          civitaiApiKey: "",
        },
      });
      rStore.upsertPromptPreset({ id: "p-first", kind: "function", title: "First", prompt: "FIRST_BLOCK" });
      rStore.upsertPromptPreset({ id: "p-second", kind: "style", title: "Second", prompt: "SECOND_BLOCK" });
      const reg = new AppRegistry(path.join(PROJECT_ROOT, "tests", "fixtures", "apps"));
      reg.load();
      const runner = new StudioRunner({
        comfy: new ComfyClient(`http://127.0.0.1:${cAddr.port}`),
        registry: reg,
        store: rStore,
        outputsDir: path.join(rTmp, "outputs"),
        pollIntervalMs: 20,
      });
      try {
        const [job] = runner.enqueue({
          appId: "t2i-basic",
          params: { prompt: "USER_IDEA", prompt_presets: ["p-second", "p-first"], seed: 7 },
        });
        assert.equal(job.prompt, "USER_IDEA\n\nSECOND_BLOCK\n\nFIRST_BLOCK");
        assert.equal(job.draftPrompt, "USER_IDEA");
        assert.deepEqual(job.promptPresets?.map((p) => p.id), ["p-second", "p-first"]);
        assert.equal("prompt_presets" in job.params, false, "prompt_presets stripped from persisted job.params");

        const [retried] = runner.retry(job.id);
        assert.equal(retried.prompt, "USER_IDEA\n\nSECOND_BLOCK\n\nFIRST_BLOCK");
        assert.equal((retried.prompt.match(/SECOND_BLOCK/g) ?? []).length, 1);

        const deadline = Date.now() + 3000;
        while (Date.now() < deadline && capturedGraphs.length < 2) {
          await new Promise((r) => setTimeout(r, 25));
        }
        assert.equal(capturedGraphs[0]["2"].inputs.text, "USER_IDEA\n\nSECOND_BLOCK\n\nFIRST_BLOCK");
        assert.equal(capturedGraphs[1]["2"].inputs.text, "USER_IDEA\n\nSECOND_BLOCK\n\nFIRST_BLOCK");
        while (
          Date.now() < deadline &&
          rStore.listJobs(10).some((j) => j.status === "queued" || j.status === "running")
        ) {
          await new Promise((r) => setTimeout(r, 25));
        }
      } finally {
        runner.stop();
        rStore.close();
        await new Promise<void>((r) => mockComfy.close(() => r()));
        fs.rmSync(rTmp, { recursive: true, force: true });
      }
    });
  });
});
