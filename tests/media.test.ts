import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { loadConfig } from "../server/config.ts";
import { computeTargetDimensions, ensureResizedVariant, readImageDimensions } from "../server/media.ts";

describe("Centralized reference media pipeline", () => {
  let tempDir = "";
  const cfg = loadConfig();

  before(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cs-media-"));
  });

  after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("computes target dimensions preserving aspect ratio without upscaling small images", () => {
    const small = computeTargetDimensions(800, 600, { maxMp: 1.0 });
    assert.equal(small.needsResize, false);

    const alignedSource = computeTargetDimensions(2010, 1515, { maxMp: 0, alignMultiple: 32 });
    assert.equal(alignedSource.needsResize, true);
    assert.equal(alignedSource.width, 1984);
    assert.equal(alignedSource.height, 1504);

    const big = computeTargetDimensions(4000, 2000, { maxMp: 1.0 });
    assert.equal(big.needsResize, true);
    assert.ok(big.width * big.height <= 1_050_000, `expected <= 1.05MP, got ${big.width}x${big.height}`);
    const origRatio = 4000 / 2000;
    const newRatio = big.width / big.height;
    assert.ok(Math.abs(origRatio - newRatio) < 0.02);
  });

  it("reads JPEG/PNG dimensions and resizes a 3000x2000 image via Pillow with cache reuse", async (t) => {
    const isWinPyFromWsl = process.platform !== "win32" && cfg.pythonExe.toLowerCase().endsWith(".exe");
    const winTempBase =
      isWinPyFromWsl && process.env.COMFYSTUDIO_WIN_TEMP
        ? process.env.COMFYSTUDIO_WIN_TEMP
        : tempDir;
    if (isWinPyFromWsl && !process.env.COMFYSTUDIO_WIN_TEMP) {
      t.skip("Windows Python from WSL requires COMFYSTUDIO_WIN_TEMP pointing to a Windows drive temp folder");
      return;
    }
    const probe = spawnSync(cfg.pythonExe, ["-c", "import PIL"], { encoding: "utf8" });
    if (probe.status !== 0) {
      t.skip(`Pillow unavailable in ${cfg.pythonExe}`);
      return;
    }
    const workDir = fs.mkdtempSync(path.join(winTempBase, "cs-media-"));
    const src = path.join(workDir, "big.jpg");
    const pySrc = isWinPyFromWsl && /^\/mnt\/[a-z]\//i.test(src)
      ? `${src[5].toUpperCase()}:\\${src.slice(7).replaceAll("/", "\\")}`
      : src;
    const gen = spawnSync(
      cfg.pythonExe,
      ["-c", "from PIL import Image; import sys; Image.new('RGB',(3000,2000),(40,80,60)).save(sys.argv[1],'JPEG',quality=95)", pySrc],
      { encoding: "utf8" },
    );
    assert.equal(gen.status, 0, gen.stderr);

    const bytes = fs.readFileSync(src);
    const dims = readImageDimensions(bytes, "image/jpeg");
    assert.deepEqual(dims, { width: 3000, height: 2000 });

    const cacheDir = path.join(workDir, "cache");
    const first = await ensureResizedVariant({
      sourcePath: src,
      cacheDir,
      uploadId: "big-1",
      originalFileName: "big.jpg",
      originalMimeType: "image/jpeg",
      width: dims?.width,
      height: dims?.height,
      maxMp: 1.0,
      pythonExe: cfg.pythonExe,
    });
    assert.equal(first.resized, true);
    assert.ok(first.width && first.height && first.width * first.height <= 1_050_000);
    assert.equal(fs.existsSync(first.path), true);

    const second = await ensureResizedVariant({
      sourcePath: src,
      cacheDir,
      uploadId: "big-1",
      originalFileName: "big.jpg",
      originalMimeType: "image/jpeg",
      width: dims?.width,
      height: dims?.height,
      maxMp: 1.0,
      pythonExe: cfg.pythonExe,
    });
    assert.equal(second.path, first.path);
    fs.rmSync(workDir, { recursive: true, force: true });
  });
});
