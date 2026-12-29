import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  LoraDownloadManager,
  checkLoraUpdates,
  deleteLocalLora,
  identifyLocalLora,
  listLocalLoraCatalog,
  moveLocalLora,
  readLocalLoraPreview,
  resolveSafeLoraPath,
  searchCivitaiModels,
  updateLocalLoraSidecar,
} from "../server/loras.ts";

describe("Local LoRA management & CivitAI", () => {
  let tempDir = "";

  before(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cs-loras-"));
  });

  after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("blocks path traversal and updates/deletes sidecar metadata safely", () => {
    assert.equal(resolveSafeLoraPath(tempDir, "../evil.safetensors"), null);
    assert.equal(resolveSafeLoraPath(tempDir, "sub/../../evil.safetensors"), null);

    const loraRel = "krea2/sample.safetensors";
    const full = resolveSafeLoraPath(tempDir, loraRel)!;
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, "weights");
    fs.writeFileSync(full.replace(".safetensors", ".preview.png"), "png");

    updateLocalLoraSidecar(tempDir, loraRel, {
      label: "Sample Style",
      description: "Clean ink look",
      trainedWords: ["ink_style"],
      category: "style",
      recommendedWeight: 0.75,
    });
    const sidecarPath = full.replace(".safetensors", ".metadata.json");
    assert.equal(fs.existsSync(sidecarPath), true);
    const saved = JSON.parse(fs.readFileSync(sidecarPath, "utf8")) as Record<string, unknown>;
    assert.equal(saved.model_name, "Sample Style");
    assert.equal(saved.recommended_weight, 0.75);

    const prev = readLocalLoraPreview(tempDir, loraRel);
    assert.equal(prev?.mimeType, "image/png");

    deleteLocalLora(tempDir, loraRel);
    assert.equal(fs.existsSync(full), false);
    assert.equal(fs.existsSync(sidecarPath), false);
    assert.equal(fs.existsSync(full.replace(".safetensors", ".preview.png")), false);
  });

  // @spec:AC-002 @spec:AC-003
  it("lists canonical .metadata.json catalog, preserves manual edits on identify, checks updates, and replaces file on update", async () => {
    const loraRel = "krea2/styles/hero_style_v1.safetensors";
    const full = resolveSafeLoraPath(tempDir, loraRel)!;
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, "dummy-weights-v1");

    updateLocalLoraSidecar(tempDir, loraRel, {
      label: "Meu Nome Manual",
      category: "style",
      recommendedWeight: 0.85,
      notes: "Usar em 0.85",
    });

    const catalogBefore = listLocalLoraCatalog(tempDir, { includeTechnical: true });
    const entryBefore = catalogBefore.find((x) => x.name === "krea2\\styles\\hero_style_v1.safetensors" || x.name === loraRel);
    assert.ok(entryBefore);
    assert.equal(entryBefore.label, "Meu Nome Manual");
    assert.equal(entryBefore.recommendedWeight, 0.85);
    assert.equal(entryBefore.category, "style");

    const fakeFetch = (async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes("/model-versions/by-hash/")) {
        return new Response(
          JSON.stringify({
            id: 1001,
            modelId: 500,
            name: "v1.0",
            baseModel: "Krea 2",
            publishedAt: "2026-10-01T00:00:00.000Z",
            trainedWords: ["hero_trigger"],
            description: "<p>From CivitAI</p>",
            images: [{ url: "https://example.com/prev1.jpg", width: 512, height: 512 }],
            model: { id: 500, name: "Hero Style Official", nsfw: false, tags: ["anime"] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (s.includes("/models/500")) {
        return new Response(
          JSON.stringify({
            id: 500,
            name: "Hero Style Official",
            creator: { username: "krea_maker" },
            description: "<p>Full model desc</p>",
            nsfw: false,
            tags: ["anime", "lineart"],
            stats: { downloadCount: 9500, rating: 4.8 },
            modelVersions: [
              {
                id: 1002,
                name: "v2.0",
                baseModel: "Krea 2",
                publishedAt: "2026-12-01T00:00:00.000Z",
                trainedWords: ["hero_trigger_v2"],
                files: [{ name: "hero_style_v2.safetensors", sizeKB: 100, primary: true, downloadUrl: "https://example.com/v2.safetensors" }],
                images: [{ url: "https://example.com/prev2.jpg", width: 512, height: 512 }],
              },
              {
                id: 1001,
                name: "v1.0",
                baseModel: "Krea 2",
                publishedAt: "2026-10-01T00:00:00.000Z",
                trainedWords: ["hero_trigger"],
                files: [{ name: "hero_style_v1.safetensors", sizeKB: 90, primary: true, downloadUrl: "https://example.com/v1.safetensors" }],
                images: [{ url: "https://example.com/prev1.jpg", width: 512, height: 512 }],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(new Uint8Array([9, 8, 7]), { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as typeof fetch;

    const identified = await identifyLocalLora(tempDir, loraRel, "", fakeFetch);
    assert.equal(identified.matched, true);
    // Manual label must not be overwritten by CivitAI identify
    assert.equal(identified.item.label, "Meu Nome Manual");
    assert.equal(identified.item.modelId, 500);
    assert.equal(identified.item.updateAvailable, true);
    assert.equal(identified.item.latestVersionId, 1002);

    const updates = await checkLoraUpdates(tempDir, { targetName: loraRel }, fakeFetch);
    assert.equal(updates.updatesFound, 1);

    const moved = moveLocalLora(tempDir, loraRel, "krea2", "concept");
    assert.equal(moved.name.replaceAll("\\", "/"), "krea2/concepts/hero_style_v1.safetensors");
    assert.equal(fs.existsSync(full), false);
    assert.equal(fs.existsSync(resolveSafeLoraPath(tempDir, moved.name)!), true);

    deleteLocalLora(tempDir, moved.name);
  });

  it("normalizes CivitAI API response and streams downloads to disk", async () => {
    const fakeCivitaiFetch = (async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              id: 101,
              name: "Editorial Ink",
              type: "LORA",
              creator: { username: "artist" },
              description: "<p>Crisp <b>woodcut</b> &amp; ink &gt; style.</p>",
              stats: { downloadCount: 4200, thumbsUpCount: 315, commentCount: 12 },
              nsfw: false,
              tags: ["ink"],
              modelVersions: [
                {
                  id: 202,
                  name: "v1.0",
                  baseModel: "Flux.3 Klein",
                  trainedWords: ["ed_ink"],
                  files: [{ name: "ed_ink.safetensors", sizeKB: 12345, primary: true, downloadUrl: "https://example.com/dl" }],
                  images: [{ url: "https://example.com/sample.jpg", width: 800, height: 1200, nsfwLevel: 1 }],
                },
              ],
            },
          ],
          metadata: { nextCursor: "cursor-2" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    const search = await searchCivitaiModels({ query: "ink", baseModels: ["Flux.3 Klein"] }, fakeCivitaiFetch);
    assert.equal(search.items.length, 1);
    assert.equal(search.items[0].description, "Crisp woodcut & ink > style.");
    assert.equal(search.items[0].thumbsUpCount, 315);
    assert.equal(search.items[0].commentCount, 12);
    assert.equal(search.metadata.nextCursor, "cursor-2");
    assert.equal(search.items[0].versions[0].trainedWords[0], "ed_ink");

    const manager = new LoraDownloadManager();
    const fakeDlFetch = (async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith("/dl")) {
        const bytes = new TextEncoder().encode("safetensors-stream-bytes");
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(bytes);
              controller.close();
            },
          }),
          { status: 200, headers: { "content-length": String(bytes.byteLength) } },
        );
      }
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    }) as typeof fetch;

    const task = manager.startDownload({
      id: "dl-1",
      lorasDir: tempDir,
      subfolder: "flux",
      fileName: "ed_ink.safetensors",
      downloadUrl: "https://example.com/dl",
      previewUrl: "https://example.com/sample.jpg",
      metadata: { model_name: "Editorial Ink" },
      fetchImpl: fakeDlFetch,
    });

    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && task.status === "downloading") {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(task.status, "succeeded");
    assert.equal(fs.existsSync(path.join(tempDir, "flux", "ed_ink.safetensors")), true);
    assert.equal(fs.existsSync(path.join(tempDir, "flux", "ed_ink.metadata.json")), true);
    assert.equal(fs.existsSync(path.join(tempDir, "flux", "ed_ink.preview.jpg")), true);

    const authDlFetch = (async () =>
      new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })) as typeof fetch;
    const authTask = manager.startDownload({
      id: "dl-401",
      lorasDir: tempDir,
      subfolder: "flux",
      fileName: "private.safetensors",
      downloadUrl: "https://example.com/private",
      fetchImpl: authDlFetch,
    });
    const d2 = Date.now() + 2000;
    while (Date.now() < d2 && authTask.status === "downloading") {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(authTask.status, "failed");
    assert.match(String(authTask.error), /API Key/i);
  });
});
