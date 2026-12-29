import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { PROJECT_ROOT, loadConfig } from "../server/config.ts";
import { toPythonPath } from "../server/media.ts";
import {
  buildOutpaintPrompt,
  computeOutpaintPlan,
  renderOutpaintCanvasAndMask,
  stitchOutpaintOutput,
} from "../server/outpaint.ts";

const IDEOGRAM_TRIGGER =
  "Outpaint the image: replace the solid gray areas with a seamless continuation of the scene, keeping the existing picture unchanged.";
const H3_TRIGGER =
  "Outpaint <Picture 1>: replace the solid gray areas with a seamless continuation of the scene, keeping the existing picture unchanged. Scene:";

function getPythonExe(): string {
  const cfg = loadConfig();
  return cfg.pythonExe;
}

describe("Outpaint geometry, prompt & Pillow pipeline", () => {
  it("computes /32-aligned canvas dimensions, caps MP and tracks kept ratio @spec:AC-003", () => {
    const plan = computeOutpaintPlan({
      srcW: 1000,
      srcH: 1000,
      padLeft: 300,
      padRight: 300,
      padTop: 0,
      padBottom: 0,
      rotateDeg: 0,
      targetMp: 1.4,
      maxMp: 2.0,
      multiple: 32,
    });
    assert.equal(plan.canvasW % 32, 0);
    assert.equal(plan.canvasH % 32, 0);
    assert.ok(plan.effectiveMp <= 1.55, `effectiveMp too high: ${plan.effectiveMp}`);
    assert.ok(plan.canvasW > plan.canvasH, "expected landscape canvas");
    assert.ok(plan.keptRatio > 0.55 && plan.keptRatio < 0.7, `unexpected keptRatio: ${plan.keptRatio}`);
    assert.ok(plan.offsetX > 0, "expected left padding offset");

    // Rotation expands bounding box even when explicit paddings are zero
    const rotated = computeOutpaintPlan({
      srcW: 1000,
      srcH: 1000,
      padLeft: 0,
      padRight: 0,
      padTop: 0,
      padBottom: 0,
      rotateDeg: 15,
      targetMp: 1.4,
      maxMp: 2.0,
      multiple: 32,
    });
    assert.ok(rotated.rotW > 1000 && rotated.rotH > 1000, "rotation should expand bounding box");
    assert.ok(rotated.keptRatio < 0.85, "rotation leaves empty gray wedges");

    // Target MP clamps strictly to maxMp
    const clamped = computeOutpaintPlan({
      srcW: 2048,
      srcH: 2048,
      padLeft: 512,
      padRight: 512,
      padTop: 0,
      padBottom: 0,
      rotateDeg: 0,
      targetMp: 10.0,
      maxMp: 4.0,
      multiple: 32,
    });
    assert.ok(clamped.effectiveMp <= 4.3, `should clamp near 4 MP, got ${clamped.effectiveMp}`);

    // preserveResolution NEVER downscales the source image; canvas ceils to /32 with slack padding
    const native = computeOutpaintPlan({
      srcW: 1000,
      srcH: 800,
      padLeft: 100,
      padRight: 150,
      padTop: 50,
      padBottom: 50,
      rotateDeg: 0,
      preserveResolution: true,
      multiple: 32,
    });
    assert.equal(native.workScale, 1);
    assert.equal(native.canvasW, Math.ceil(1250 / 32) * 32);
    assert.equal(native.canvasH, Math.ceil(900 / 32) * 32);
    assert.equal(native.canvasW % 32, 0);
    assert.equal(native.canvasH % 32, 0);
    assert.ok(native.offsetX >= 100 && native.offsetY >= 50);
  });

  it("preserves small canvas at 1:1 even when maxMp cap is enabled", () => {
    const small = computeOutpaintPlan({
      srcW: 1000,
      srcH: 800,
      padLeft: 100,
      padRight: 100,
      padTop: 0,
      padBottom: 0,
      rotateDeg: 0,
      preserveResolution: false,
      targetMp: 4.0,
      maxMp: 4.0,
      multiple: 32,
    });
    assert.equal(small.workScale, 1);
    assert.equal(small.canvasW, Math.ceil(1200 / 32) * 32);
    assert.equal(small.canvasH, Math.ceil(800 / 32) * 32);
  });

  it("prefixes required LoRA triggers cleanly without duplication @spec:AC-004", () => {
    assert.equal(buildOutpaintPrompt(IDEOGRAM_TRIGGER, ""), IDEOGRAM_TRIGGER);
    assert.equal(
      buildOutpaintPrompt(IDEOGRAM_TRIGGER, "She wears black boots."),
      `${IDEOGRAM_TRIGGER} She wears black boots.`,
    );
    assert.equal(
      buildOutpaintPrompt(IDEOGRAM_TRIGGER, `${IDEOGRAM_TRIGGER} Extra detail.`),
      `${IDEOGRAM_TRIGGER} Extra detail.`,
    );
    assert.equal(
      buildOutpaintPrompt(H3_TRIGGER, "a sunlit room with oak floors"),
      `${H3_TRIGGER} a sunlit room with oak floors`,
    );
    assert.equal(buildOutpaintPrompt(H3_TRIGGER, "   "), H3_TRIGGER);
  });

  it("renders #808080 padded canvas, rotation mask, and stitches original pixels cleanly via Pillow @spec:AC-003", async () => {
    const py = getPythonExe();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "comfystudio-outpaint-"));
    try {
      const srcPath = path.join(tmp, "src.png");
      const canvasPath = path.join(tmp, "canvas.png");
      const maskPath = path.join(tmp, "mask.png");
      const genPath = path.join(tmp, "generated.png");
      const stitchedPath = path.join(tmp, "stitched.png");

      // Create synthetic 320x320 solid orange-ish test source via Pillow
      const mk = spawnSync(
        py,
        [
          "-c",
          `from PIL import Image, ImageDraw
im = Image.new("RGB", (320, 320), (210, 120, 50))
d = ImageDraw.Draw(im)
d.rectangle([40, 40, 280, 280], fill=(40, 140, 190))
im.save(r"${toPythonPath(srcPath, py)}")`,
        ],
        { encoding: "utf8" },
      );
      assert.equal(mk.status, 0, mk.stderr);

      const plan = computeOutpaintPlan({
        srcW: 320,
        srcH: 320,
        padLeft: 160,
        padRight: 160,
        padTop: 0,
        padBottom: 0,
        rotateDeg: 0,
        targetMp: 0.25,
        maxMp: 2.0,
        multiple: 32,
      });

      const rendered = await renderOutpaintCanvasAndMask({
        pythonExe: py,
        inputPath: srcPath,
        outCanvasPath: canvasPath,
        outMaskPath: maskPath,
        plan,
        bgHex: "#808080",
        maskGrowPx: 0,
      });
      assert.equal(rendered.width, plan.canvasW);
      assert.equal(rendered.height, plan.canvasH);
      assert.equal(rendered.width % 32, 0);
      assert.equal(rendered.height % 32, 0);

      // Inspect canvas corners (#808080), center pixel (blue-ish), and mask values
      const check1 = spawnSync(
        py,
        [
          "-c",
          `from PIL import Image
c = Image.open(r"${toPythonPath(canvasPath, py)}").convert("RGB")
m = Image.open(r"${toPythonPath(maskPath, py)}").convert("L")
w, h = c.size
print("CORNER:", c.getpixel((2, 2)), "MASK_CORNER:", m.getpixel((2, 2)))
print("CENTER:", c.getpixel((w // 2, h // 2)), "MASK_CENTER:", m.getpixel((w // 2, h // 2)))`,
        ],
        { encoding: "utf8" },
      );
      assert.equal(check1.status, 0, check1.stderr);
      assert.match(check1.stdout, /CORNER:\s*\(128, 128, 128\)\s+MASK_CORNER:\s*255/);
      assert.match(check1.stdout, /MASK_CENTER:\s*0/);

      // Create synthetic "generated" image (bright green everywhere) and verify stitch restores center & keeps outer green
      const mkGen = spawnSync(
        py,
        [
          "-c",
          `from PIL import Image
im = Image.new("RGB", (${plan.canvasW}, ${plan.canvasH}), (20, 220, 80))
im.save(r"${toPythonPath(genPath, py)}")`,
        ],
        { encoding: "utf8" },
      );
      assert.equal(mkGen.status, 0, mkGen.stderr);

      await stitchOutpaintOutput({
        pythonExe: py,
        generatedPath: genPath,
        originalCanvasPath: canvasPath,
        maskPath,
        outputPath: stitchedPath,
        featherPx: 8,
        toneMatch: false,
      });

      const check2 = spawnSync(
        py,
        [
          "-c",
          `from PIL import Image
s = Image.open(r"${toPythonPath(stitchedPath, py)}").convert("RGB")
c = Image.open(r"${toPythonPath(canvasPath, py)}").convert("RGB")
w, h = s.size
sc = s.getpixel((w // 2, h // 2))
cc = c.getpixel((w // 2, h // 2))
mae = sum(abs(a - b) for a, b in zip(sc, cc)) / 3
print(f"MAE_CENTER={mae:.2f} OUTER={s.getpixel((4, h // 2))}")`,
        ],
        { encoding: "utf8" },
      );
      assert.equal(check2.status, 0, check2.stderr);
      const mMae = check2.stdout.match(/MAE_CENTER=([0-9.]+)/);
      assert.ok(mMae && Number(mMae[1]) < 1.0, `center drifted: ${check2.stdout}`);
      assert.match(check2.stdout, /OUTER=\(20, 220, 80\)/);

      // Test rotation generates gray wedges masked as 255 in corners
      const rotCanvas = path.join(tmp, "rot_canvas.png");
      const rotMask = path.join(tmp, "rot_mask.png");
      const rotPlan = computeOutpaintPlan({
        srcW: 320,
        srcH: 320,
        padLeft: 0,
        padRight: 0,
        padTop: 0,
        padBottom: 0,
        rotateDeg: 18,
        targetMp: 0.2,
        maxMp: 2.0,
        multiple: 32,
      });
      await renderOutpaintCanvasAndMask({
        pythonExe: py,
        inputPath: srcPath,
        outCanvasPath: rotCanvas,
        outMaskPath: rotMask,
        plan: rotPlan,
        bgHex: "#808080",
        maskGrowPx: 0,
      });
      const checkRot = spawnSync(
        py,
        [
          "-c",
          `from PIL import Image
c = Image.open(r"${toPythonPath(rotCanvas, py)}").convert("RGB")
m = Image.open(r"${toPythonPath(rotMask, py)}").convert("L")
w, h = c.size
print("ROT_CORNER:", c.getpixel((2, 2)), "ROT_MASK_CORNER:", m.getpixel((2, 2)), "ROT_MASK_CENTER:", m.getpixel((w // 2, h // 2)))`,
        ],
        { encoding: "utf8" },
      );
      assert.equal(checkRot.status, 0, checkRot.stderr);
      assert.match(checkRot.stdout, /ROT_CORNER:\s*\(128, 128, 128\)\s+ROT_MASK_CORNER:\s*255\s+ROT_MASK_CENTER:\s*0/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("keeps schema reference valid from project root", () => {
    const schema = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, "schema", "app.schema.json"), "utf8")) as {
      properties: { group: { enum: string[] } };
    };
    assert.ok(schema.properties.group.enum.includes("image-outpaint"));
  });
});
