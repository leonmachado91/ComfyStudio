import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  extractVideoKeyframes,
  parsePresetMakerResponse,
  resolveSafeKeyframePath,
  runPresetMakerChat,
} from "../server/preset-maker.ts";
import type { StudioSettings } from "../server/types.ts";

function makeSettings(): StudioSettings {
  return {
    comfyUrl: "http://127.0.0.1:8190",
    comfyModelsDir: "/tmp",
    comfyLorasDir: "/tmp",
    tailscaleUrl: "",
    refMaxMp: 1,
    refine: {
      provider: "openai_compatible",
      localBaseUrl: "",
      localModel: "",
      openaiBaseUrl: "http://127.0.0.1:9999/v1",
      openaiModel: "vision-test",
      openaiApiKey: "sk-SECRET-DO-NOT-LEAK",
    },
    civitaiApiKey: "",
  };
}

test("@spec:AC-PMK-02 parsePresetMakerResponse parses fenced JSON, validates kind, and falls back gracefully", () => {
  const fenced = [
    "Aqui vai:",
    "```json",
    JSON.stringify({
      reply: "Extraí uma paleta Kodak quente.",
      draft: {
        kind: "color_look",
        title: "Kodak Warm Halation",
        description: "Tons quentes com halation sutil.",
        prompt: "Shot on warm analog film with [Subject], gentle halation on highlights.",
        promptVideo: "Warm analog film look with [Subject], subtle organic film grain motion.",
        families: ["image", "video"],
        tags: ["kodak", "analog"],
      },
      warnings: ["Removi o fundo urbano específico."],
    }),
    "```",
  ].join("\n");

  const parsed = parsePresetMakerResponse(fenced);
  assert.equal(parsed.reply, "Extraí uma paleta Kodak quente.");
  assert.equal(parsed.draft?.kind, "color_look");
  assert.equal(parsed.draft?.title, "Kodak Warm Halation");
  assert.match(parsed.draft?.prompt ?? "", /\[Subject\]/);
  assert.deepEqual(parsed.warnings, ["Removi o fundo urbano específico."]);

  const invalidKind = parsePresetMakerResponse(
    JSON.stringify({
      reply: "Pronto",
      draft: { kind: "nonexistent", title: "X", prompt: "Prompt X." },
    }),
  );
  assert.equal(invalidKind.draft?.kind, "style");

  const plainText = parsePresetMakerResponse("Só um comentário sem JSON.");
  assert.equal(plainText.draft, null);
  assert.equal(plainText.reply, "Só um comentário sem JSON.");
});

test("@spec:AC-PMK-02 runPresetMakerChat sends multimodal image_url payload and never leaks API key", async () => {
  let capturedAuth = "";
  let capturedBody: { model?: string; messages?: Array<{ role: string; content: unknown }> } = {};
  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    capturedAuth = headers.Authorization ?? "";
    capturedBody = JSON.parse(String(init?.body ?? "{}"));
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                reply: "Estilo analisado.",
                draft: {
                  kind: "style",
                  title: "Muted Teal Grain",
                  description: "Paleta dessaturada com grão fino.",
                  prompt: "Muted teal shadows and warm skin tones on [Subject], subtle 35mm grain.",
                  promptVideo: null,
                  families: ["image", "video"],
                  tags: ["teal", "grain"],
                },
                warnings: [],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const res = await runPresetMakerChat({
    settings: makeSettings(),
    messages: [{ role: "user", text: "Analise o estilo dessa imagem." }],
    images: [{ label: "Image 1", dataUrl: "data:image/jpeg;base64,/9j/4AAQ", uploadId: "u1" }],
    fetchImpl: mockFetch,
  });

  assert.equal(capturedAuth, "Bearer sk-SECRET-DO-NOT-LEAK");
  assert.equal(capturedBody.model, "vision-test");
  const userMsg = capturedBody.messages?.find((m) => m.role === "user");
  assert.ok(Array.isArray(userMsg?.content));
  assert.equal(res.draft?.title, "Muted Teal Grain");
  assert.ok(!JSON.stringify(res).includes("sk-SECRET-DO-NOT-LEAK"));
});

test("@spec:AC-PMK-01 extractVideoKeyframes extracts JPEG frames via ffmpeg and blocks path traversal", async () => {
  assert.equal(resolveSafeKeyframePath("/tmp/kf", "../etc", "frame-01.jpg"), null);
  assert.equal(resolveSafeKeyframePath("/tmp/kf", "vid1", "../evil.jpg"), null);

  let hasFfmpeg = true;
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
  } catch {
    hasFfmpeg = false;
  }
  if (!hasFfmpeg) return;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "comfystudio-pmk-"));
  try {
    const mp4 = path.join(dir, "sample.mp4");
    execFileSync(
      "ffmpeg",
      ["-y", "-f", "lavfi", "-i", "color=c=0x88aa66:s=320x240:d=1.2", "-pix_fmt", "yuv420p", mp4],
      { stdio: "ignore" },
    );
    const frames = await extractVideoKeyframes({
      videoPath: mp4,
      uploadId: "vid-test-1",
      cacheDir: path.join(dir, "cache"),
      count: 4,
    });
    assert.equal(frames.length, 4);
    for (const f of frames) {
      const abs = resolveSafeKeyframePath(path.join(dir, "cache"), f.uploadId, f.fileName);
      assert.ok(abs && fs.existsSync(abs));
      assert.ok(fs.statSync(abs!).size > 100);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
