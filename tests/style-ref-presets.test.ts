import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  appSupportsImageStyleRef,
  planStyleRefInjection,
} from "../server/prompts.ts";
import { StudioStore } from "../server/store.ts";
import type { AppManifest, MediaRef, PromptPreset } from "../server/types.ts";

function makeTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "comfystudio-sref-"));
  const store = new StudioStore({
    dataDir: dir,
    outputsDir: path.join(dir, "outputs"),
    uploadsDir: path.join(dir, "uploads"),
    defaultSettings: {
      comfyUrl: "http://127.0.0.1:8190",
      comfyModelsDir: dir,
      comfyLorasDir: dir,
      tailscaleUrl: "",
      refMaxMp: 1,
      refine: {
        provider: "local",
        localBaseUrl: "",
        localModel: "",
        openaiBaseUrl: "",
        openaiModel: "",
        openaiApiKey: "",
      },
      civitaiApiKey: "",
    },
  });
  return { dir, store, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function makeManifest(overrides: Partial<AppManifest> = {}): AppManifest {
  return {
    id: "h3-image-official-create",
    name: "H3 Official",
    description: "",
    group: "image-gen",
    zone: "rail",
    workflow: "workflow.api.json",
    workflow_sha256: "",
    output_kind: "image",
    output_nodes: ["9"],
    mention_format: { image: "<Picture {n}>", video: "<Video {n}>", audio: "<Audio {n}>" },
    modules: [
      { id: "prompt", kind: "prompt" },
      { id: "media_refs", kind: "media_refs", options: { max: 4 } },
    ],
    params: [],
    bindings: [],
    ...overrides,
  };
}

function makePreset(overrides: Partial<PromptPreset> = {}): PromptPreset {
  const now = new Date().toISOString();
  return {
    id: "style-noir",
    kind: "style",
    title: "Neon Noir",
    description: "Estética escura com neon úmido",
    prompt: "Neon noir aesthetic, wet asphalt reflections, deep shadows.",
    families: ["image", "video"],
    tags: ["noir"],
    styleRefUploadId: "up-style-1",
    styleRefEnabled: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test("@spec:AC-SREF-01 StudioStore persists styleRefUploadId and styleRefEnabled separately from thumb", () => {
  const { store, cleanup } = makeTempStore();
  try {
    store.insertUpload({
      id: "up-style-1",
      fileName: "noir-ref.png",
      relativePath: "up-style-1.png",
      mimeType: "image/png",
      sizeBytes: 123,
      width: 512,
      height: 512,
      createdAt: new Date().toISOString(),
    });
    const created = store.upsertPromptPreset({
      id: "style-test-1",
      kind: "style",
      title: "Noir",
      prompt: "Noir style.",
      thumbFileName: "cover-1.png",
      styleRefUploadId: "up-style-1",
      styleRefEnabled: true,
    });
    assert.equal(created.thumbFileName, "cover-1.png");
    assert.equal(created.styleRefUploadId, "up-style-1");
    assert.equal(created.styleRefEnabled, true);
    assert.equal(created.styleRefUrl, "/api/uploads/up-style-1/file");

    const disabled = store.upsertPromptPreset({
      id: "style-test-1",
      kind: "style",
      title: "Noir",
      prompt: "Noir style.",
      styleRefEnabled: false,
    });
    assert.equal(disabled.styleRefUploadId, "up-style-1");
    assert.equal(disabled.styleRefEnabled, false);
    assert.equal(disabled.thumbFileName, "cover-1.png");

    const cleared = store.upsertPromptPreset({
      id: "style-test-1",
      kind: "style",
      title: "Noir",
      prompt: "Noir style.",
      styleRefUploadId: null,
    });
    assert.equal(cleared.styleRefUploadId, null);
    assert.equal(cleared.styleRefUrl, null);
    assert.equal(cleared.thumbFileName, "cover-1.png");
  } finally {
    cleanup();
  }
});

test("@spec:AC-SREF-02 appSupportsImageStyleRef allows image/video media_refs and blocks upscale/standalone/video-only", () => {
  assert.deepEqual(appSupportsImageStyleRef(makeManifest()), { ok: true, max: 4 });
  assert.deepEqual(
    appSupportsImageStyleRef(makeManifest({ modules: [{ id: "prompt", kind: "prompt" }] })),
    { ok: false, max: 0 },
  );
  assert.deepEqual(
    appSupportsImageStyleRef(
      makeManifest({
        group: "upscale",
        modules: [{ id: "media_refs", kind: "media_refs", options: { max: 4, accept: "image/*" } }],
      }),
    ),
    { ok: false, max: 0 },
  );
  assert.deepEqual(
    appSupportsImageStyleRef(
      makeManifest({
        group: "standalone",
        modules: [{ id: "media_refs", kind: "media_refs", options: { max: 1 } }],
      }),
    ),
    { ok: false, max: 0 },
  );
  assert.deepEqual(
    appSupportsImageStyleRef(
      makeManifest({
        group: "video",
        modules: [{ id: "media_refs", kind: "media_refs", options: { max: 4, accept: "video/*,audio/*" } }],
      }),
    ),
    { ok: false, max: 0 },
  );
  assert.deepEqual(
    appSupportsImageStyleRef(
      makeManifest({
        modules: [{ id: "media_refs", kind: "media_refs", options: { max: 4, allow_style_ref: false } }],
      }),
    ),
    { ok: false, max: 0 },
  );
});

test("@spec:AC-SREF-02 planStyleRefInjection appends style_ref after user refs preserving indices and mention format", () => {
  const userRef: MediaRef = {
    id: "up-user-1",
    fileName: "subject.png",
    mimeType: "image/png",
    role: "reference",
  };
  const styleUpload: MediaRef = {
    id: "up-style-1",
    fileName: "noir.png",
    mimeType: "image/png",
  };

  // H3 format (<Picture 2>)
  const h3Res = planStyleRefInjection({
    manifest: makeManifest(),
    existingRefs: [userRef],
    presets: [makePreset()],
    resolveUploadRef: (id) => (id === "up-style-1" ? styleUpload : null),
  });
  assert.equal(h3Res.mediaRefs.length, 2);
  assert.equal(h3Res.mediaRefs[0].id, "up-user-1");
  assert.equal(h3Res.mediaRefs[1].id, "up-style-1");
  assert.equal(h3Res.mediaRefs[1].role, "style_ref");
  assert.deepEqual(h3Res.attachedPresetIds, ["style-noir"]);
  assert.match(h3Res.promptSuffixes[0], /<Picture 2>/);
  assert.match(h3Res.promptSuffixes[0], /Neon Noir/);
  assert.match(h3Res.promptSuffixes[0], /style reference/i);
  assert.equal(h3Res.warnings.length, 0);

  // Qwen format (<image2>)
  const qwenRes = planStyleRefInjection({
    manifest: makeManifest({ mention_format: { image: "<image{n}>" } }),
    existingRefs: [userRef],
    presets: [makePreset()],
    resolveUploadRef: (id) => (id === "up-style-1" ? styleUpload : null),
  });
  assert.match(qwenRes.promptSuffixes[0], /<image2>/);

  // Retry deduplication: pre-existing role="style_ref" is kept once and never duplicated.
  const retryRes = planStyleRefInjection({
    manifest: makeManifest(),
    existingRefs: [userRef, { ...styleUpload, role: "style_ref" }],
    presets: [makePreset()],
    resolveUploadRef: (id) => (id === "up-style-1" ? styleUpload : null),
  });
  assert.equal(retryRes.mediaRefs.length, 2);
  assert.equal(retryRes.attachedPresetIds.length, 1);

  // Preserving a promoted style_ref from AI Refine when applying another preset later:
  const promotedStyle: MediaRef = {
    id: "up-style-promoted",
    fileName: "old-style.png",
    mimeType: "image/png",
    role: "style_ref",
    label: "Estilo: Antigo",
  };
  const newStyleUpload: MediaRef = {
    id: "up-style-2",
    fileName: "warm.png",
    mimeType: "image/png",
  };
  const combinedRes = planStyleRefInjection({
    manifest: makeManifest(),
    existingRefs: [promotedStyle, userRef],
    presets: [makePreset({ id: "style-warm", title: "Warm Film", styleRefUploadId: "up-style-2" })],
    resolveUploadRef: (id) => (id === "up-style-2" ? newStyleUpload : null),
  });
  assert.deepEqual(
    combinedRes.mediaRefs.map((r) => r.id),
    ["up-user-1", "up-style-promoted", "up-style-2"],
  );
  assert.match(combinedRes.promptSuffixes[0], /<Picture 3>/);

  // Full slots (4/4): skips attachment with warning, keeps user refs untouched.
  const fullRefs: MediaRef[] = [1, 2, 3, 4].map((n) => ({
    id: `u${n}`,
    fileName: `u${n}.png`,
    mimeType: "image/png",
    role: "reference",
  }));
  const fullRes = planStyleRefInjection({
    manifest: makeManifest(),
    existingRefs: fullRefs,
    presets: [makePreset()],
    resolveUploadRef: () => styleUpload,
  });
  assert.equal(fullRes.mediaRefs.length, 4);
  assert.equal(fullRes.attachedPresetIds.length, 0);
  assert.equal(fullRes.promptSuffixes.length, 0);
  assert.equal(fullRes.warnings.length, 1);

  // Disabled via disabledIds
  const offRes = planStyleRefInjection({
    manifest: makeManifest(),
    existingRefs: [userRef],
    presets: [makePreset()],
    disabledIds: new Set(["style-noir"]),
    resolveUploadRef: () => styleUpload,
  });
  assert.equal(offRes.mediaRefs.length, 1);
  assert.equal(offRes.attachedPresetIds.length, 0);
  assert.equal(offRes.warnings.length, 0);

  // T2I app (no media_refs module): no crash, text-only warning.
  const t2iRes = planStyleRefInjection({
    manifest: makeManifest({ id: "krea2-create", modules: [{ id: "prompt", kind: "prompt" }] }),
    existingRefs: [],
    presets: [makePreset()],
    resolveUploadRef: () => styleUpload,
  });
  assert.equal(t2iRes.mediaRefs.length, 0);
  assert.equal(t2iRes.attachedPresetIds.length, 0);
  assert.equal(t2iRes.warnings.length, 1);

  // Same T2I-only app with forRefineOnly=true DOES attach the style_ref for the multimodal LLM,
  // without emitting <Picture N> or image N tokens in promptSuffixes.
  const refineOnlyRes = planStyleRefInjection({
    manifest: makeManifest({ modules: [{ id: "prompt", kind: "prompt", label: "Prompt" }] }),
    existingRefs: [],
    presets: [makePreset()],
    forRefineOnly: true,
    resolveUploadRef: (id) => (id === "up-style-1" ? styleUpload : null),
  });
  assert.equal(refineOnlyRes.mediaRefs.length, 1);
  assert.equal(refineOnlyRes.mediaRefs[0].role, "style_ref");
  assert.equal(refineOnlyRes.attachedPresetIds.length, 1);
  assert.doesNotMatch(refineOnlyRes.promptSuffixes[0], /<Picture|image \d/i);
});
