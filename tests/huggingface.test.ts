import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  buildHfSearchQueries,
  fetchHfModelDetail,
  parseHfUrlOrRepo,
  searchHfModels,
} from "../server/huggingface.ts";
import {
  LoraDownloadManager,
  checkLoraUpdates,
  identifyLocalLora,
  linkLocalLoraToHf,
  listLocalLoraCatalog,
  resolveSafeLoraPath,
} from "../server/loras.ts";

describe("Hugging Face LoRA integration", () => {
  let tempDir = "";

  before(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cs-hf-"));
  });

  after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("parses owner/repo and full Hugging Face blob/resolve URLs safely", () => {
    assert.deepEqual(parseHfUrlOrRepo("Omnico/Krea2_turbo_diff_loras"), {
      repoId: "Omnico/Krea2_turbo_diff_loras",
    });
    assert.deepEqual(
      parseHfUrlOrRepo("https://huggingface.co/alice/my-lora/blob/main/weights/style_v1.safetensors"),
      {
        repoId: "alice/my-lora",
        revision: "main",
        filename: "weights/style_v1.safetensors",
      },
    );
    assert.deepEqual(
      parseHfUrlOrRepo("https://huggingface.co/alice/my-lora/resolve/main/style_v2.safetensors?download=true"),
      {
        repoId: "alice/my-lora",
        revision: "main",
        filename: "style_v2.safetensors",
      },
    );
    assert.equal(parseHfUrlOrRepo("https://evil.com/alice/my-lora"), null);
    assert.equal(parseHfUrlOrRepo("../escape/repo"), null);
  });

  it("normalizes HF search pagination cursor and repo detail with LFS sha256 and README", async () => {
    const fakeFetch = (async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes("/api/models?")) {
        return new Response(
          JSON.stringify([
            {
              id: "alice/awesome-lora",
              author: "alice",
              downloads: 1200,
              likes: 45,
              gated: false,
              lastModified: "2026-12-01T00:00:00.000Z",
              tags: ["lora", "base_model:krea/Krea-2-Turbo"],
              siblings: [
                { rfilename: "style_v1.safetensors" },
                { rfilename: "images/sample1.png" },
              ],
            },
          ]),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              Link: '<https://huggingface.co/api/models?cursor=next123>; rel="next"',
            },
          },
        );
      }
      if (s.includes("/api/models/alice/awesome-lora")) {
        return new Response(
          JSON.stringify({
            id: "alice/awesome-lora",
            author: "alice",
            sha: "commit-abc-123",
            downloads: 1200,
            likes: 45,
            gated: false,
            lastModified: "2026-12-01T00:00:00.000Z",
            tags: ["lora", "base_model:krea/Krea-2-Turbo"],
            cardData: {
              base_model: "krea/Krea-2-Turbo",
              instance_prompt: "awsm_ink",
              widget: [{ output: { url: "https://huggingface.co/alice/awesome-lora/resolve/main/images/sample1.png" } }],
            },
            siblings: [
              {
                rfilename: "style_v1.safetensors",
                size: 102400,
                lfs: { sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", size: 102400 },
              },
              { rfilename: "images/sample1.png" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (s.includes("/raw/main/README.md")) {
        return new Response("---\ntags:\n- lora\n---\n# Awesome LoRA\nGreat ink style.", { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const search = await searchHfModels({ query: "awesome" }, fakeFetch);
    assert.equal(search.items.length, 1);
    assert.equal(search.items[0].id, "alice/awesome-lora");
    assert.equal(search.items[0].safetensorsCount, 1);
    assert.equal(search.metadata.nextCursor, "next123");

    const detail = await fetchHfModelDetail("alice/awesome-lora", "", fakeFetch);
    assert.equal(detail.files.length, 1);
    assert.equal(detail.files[0].sha256, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    assert.deepEqual(detail.trainedWords, ["awsm_ink"]);
    assert.equal(detail.readme.startsWith("# Awesome LoRA"), true);
    assert.equal(detail.images.length, 1);
  });

  it("links a local LoRA to HF, detects LFS update when sha256 differs, and keeps tokens isolated by host", async () => {
    const loraRel = "krea2/styles/local_ink.safetensors";
    const full = resolveSafeLoraPath(tempDir, loraRel)!;
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, "old-local-bytes");

    const fakeFetch = (async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes("/api/models/alice/local-ink")) {
        return new Response(
          JSON.stringify({
            id: "alice/local-ink",
            author: "alice",
            sha: "commit-new-999",
            downloads: 500,
            likes: 18,
            gated: false,
            lastModified: "2026-12-20T00:00:00.000Z",
            tags: ["lora"],
            cardData: { base_model: "krea/Krea-2", instance_prompt: "ink_hf" },
            siblings: [
              {
                rfilename: "local_ink.safetensors",
                size: 2048,
                lfs: { sha256: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", size: 2048 },
              },
              { rfilename: "preview.jpg" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (s.includes("/raw/main/README.md")) {
        return new Response("HF ink model README.", { status: 200 });
      }
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as typeof fetch;

    const linked = await linkLocalLoraToHf(
      tempDir,
      loraRel,
      "https://huggingface.co/alice/local-ink/blob/main/local_ink.safetensors",
      "",
      fakeFetch,
    );
    assert.equal(linked.source, "huggingface");
    assert.equal(linked.hfRepo, "alice/local-ink");
    assert.equal(linked.hfFilename, "local_ink.safetensors");
    assert.equal(linked.updateAvailable, true);
    assert.match(String(linked.latestDownloadUrl), /huggingface\.co\/alice\/local-ink\/resolve\/main\/local_ink\.safetensors/);

    const catalog = listLocalLoraCatalog(tempDir, { includeTechnical: true });
    const entry = catalog.find((i) => i.name.includes("local_ink.safetensors"));
    assert.ok(entry);
    assert.equal(entry.hfRepo, "alice/local-ink");

    const upd = await checkLoraUpdates(tempDir, { targetName: loraRel }, fakeFetch);
    assert.equal(upd.updatesFound, 1);

    // Ensure HF token isn't sent to civitai.com and civitai key isn't sent to huggingface.co
    const seenHeaders: Array<{ url: string; auth: string | null }> = [];
    const manager = new LoraDownloadManager();
    const headerFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const hdrs = new Headers(init?.headers);
      seenHeaders.push({ url: String(url), auth: hdrs.get("Authorization") });
      return new Response(new Uint8Array([7, 8]), { status: 200, headers: { "content-length": "2" } });
    }) as typeof fetch;

    const t1 = manager.startDownload({
      id: "hf-dl-test",
      lorasDir: tempDir,
      subfolder: "krea2/styles",
      fileName: "hf_check.safetensors",
      downloadUrl: "https://huggingface.co/alice/local-ink/resolve/main/hf_check.safetensors",
      apiKey: "CIVITAI_SECRET",
      hfToken: "HF_SECRET",
      fetchImpl: headerFetch,
    });
    const end = Date.now() + 2000;
    while (Date.now() < end && t1.status === "downloading") await new Promise((r) => setTimeout(r, 15));
    assert.equal(t1.status, "succeeded");
    assert.equal(seenHeaders[0].auth, "Bearer HF_SECRET");
  });

  it("identifies a local LoRA via Hugging Face LFS sha256 fallback when CivitAI returns 404", async () => {
    const queries = buildHfSearchQueries({
      fileName: "ideogram46_skin_texture_v1.safetensors",
      baseFamily: "ideogram-4.6",
    });
    assert.equal(queries.includes("ideogram skin texture"), true);
    assert.equal(
      buildHfSearchQueries({ fileName: "pytorch_lora_weights.safetensors", baseFamily: "ideogram-4.6" }).length,
      0,
    );

    const loraRel = "ideogram-4.6/utility/ideogram46_skin_texture_v1.safetensors";
    const full = resolveSafeLoraPath(tempDir, loraRel)!;
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const bytes = Buffer.from("exact-hf-weights-bytes");
    fs.writeFileSync(full, bytes);
    const localSha = crypto.createHash("sha256").update(bytes).digest("hex");

    fs.writeFileSync(
      full.replace(/\.safetensors$/, ".metadata.json"),
      JSON.stringify({ model_name: "Pele Realista Manual", manual_fields: ["model_name"] }),
    );

    const seenUrls: string[] = [];
    const fakeFetch = (async (url: string | URL | Request) => {
      const s = String(url);
      seenUrls.push(s);
      if (s.includes("civitai.com/api/v1/model-versions/by-hash/")) {
        return new Response("Not Found", { status: 404 });
      }
      if (s.includes("huggingface.co/api/models?")) {
        assert.equal(s.includes("filter=lora"), false);
        return new Response(
          JSON.stringify([
            { id: "other/wrong-repo", downloads: 9999 },
            { id: "rdg0409/ideogram-4.6-dev-skin-texture-lora", downloads: 200 },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (s.includes("/api/models/other/wrong-repo")) {
        return new Response(
          JSON.stringify({
            id: "other/wrong-repo",
            siblings: [
              {
                rfilename: "ideogram46_skin_texture_v1.safetensors",
                lfs: { sha256: "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff" },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (s.includes("/api/models/rdg0409/ideogram-4.6-dev-skin-texture-lora")) {
        return new Response(
          JSON.stringify({
            id: "rdg0409/ideogram-4.6-dev-skin-texture-lora",
            author: "rdg0409",
            sha: "commit-skin-1",
            downloads: 200,
            likes: 12,
            gated: false,
            lastModified: "2026-12-20T00:00:00.000Z",
            tags: ["base_model:ideogram-ai/Ideogram-4.6-dev"],
            cardData: { base_model: "ideogram-ai/Ideogram-4.6-dev", instance_prompt: "skin_tex" },
            siblings: [
              {
                rfilename: "ID46dev_NB3_000001400.safetensors",
                size: bytes.length,
                lfs: { sha256: localSha, size: bytes.length },
              },
              { rfilename: "sample.png" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (s.includes("/raw/main/README.md")) {
        return new Response("# Skin Texture\nDetailed pores.", { status: 200 });
      }
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/png" } });
    }) as typeof fetch;

    const result = await identifyLocalLora(tempDir, loraRel, "", fakeFetch, { hfToken: "HF_TOK" });
    assert.equal(result.matched, true);
    assert.equal(result.source, "huggingface");
    assert.equal(result.item.hfRepo, "rdg0409/ideogram-4.6-dev-skin-texture-lora");
    assert.equal(result.item.hfFilename, "ID46dev_NB3_000001400.safetensors");
    assert.equal(result.item.label, "Pele Realista Manual");
    assert.deepEqual(result.item.trainedWords, ["skin_tex"]);
    assert.equal(result.item.updateAvailable, false);
    assert.equal(seenUrls.some((u) => u.includes("rdg0409/ideogram-4.6-dev-skin-texture-lora")), true);
  });

  it("does not falsely link a Hugging Face repo when LFS sha256 does not match", async () => {
    const loraRel = "minimax-h3/motion/unmatched_orbit360.safetensors";
    const full = resolveSafeLoraPath(tempDir, loraRel)!;
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, "different-bytes-here");

    const fakeFetch = (async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes("civitai.com")) return new Response("Not Found", { status: 404 });
      if (s.includes("huggingface.co/api/models?")) {
        return new Response(JSON.stringify([{ id: "Soul25r/orbit360LoRA", downloads: 500 }]), { status: 200 });
      }
      if (s.includes("/api/models/Soul25r/orbit360LoRA")) {
        return new Response(
          JSON.stringify({
            id: "Soul25r/orbit360LoRA",
            siblings: [
              {
                rfilename: "unmatched_orbit360.safetensors",
                lfs: { sha256: "0000000000000000000000000000000000000000000000000000000000000000" },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const result = await identifyLocalLora(tempDir, loraRel, "", fakeFetch);
    assert.equal(result.matched, false);
    assert.equal(result.item.hfRepo ?? null, null);
  });
});
