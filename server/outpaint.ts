import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ExtensionExecuteContext, ExtensionExecuteResult } from "./extensions/sdk.ts";
import { readImageDimensions, toPythonPath } from "./media.ts";
import type { ComfyPromptGraph, MediaRef } from "./types.ts";

export interface OutpaintGeometryInput {
  srcW: number;
  srcH: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  rotateDeg: number;
  targetMp?: number;
  maxMp?: number;
  preserveResolution?: boolean;
  multiple?: number;
}

export interface OutpaintPlan {
  srcW: number;
  srcH: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  rotateDeg: number;
  rotW: number;
  rotH: number;
  totalW: number;
  totalH: number;
  canvasW: number;
  canvasH: number;
  workScale: number;
  offsetX: number;
  offsetY: number;
  extraLeft: number;
  extraTop: number;
  preserveResolution: boolean;
  keptRatio: number;
  effectiveMp: number;
}

export function roundToMultiple(value: number, multiple = 32, minVal = 256): number {
  const step = Math.max(1, Math.round(multiple));
  return Math.max(minVal, Math.round(value / step) * step);
}

export function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function computeOutpaintPlan(input: OutpaintGeometryInput): OutpaintPlan {
  const multiple = input.multiple ?? 32;
  const srcW = Math.max(1, Math.round(input.srcW));
  const srcH = Math.max(1, Math.round(input.srcH));
  const padLeft = Math.max(0, Math.round(input.padLeft));
  const padRight = Math.max(0, Math.round(input.padRight));
  const padTop = Math.max(0, Math.round(input.padTop));
  const padBottom = Math.max(0, Math.round(input.padBottom));
  const rotateDeg = clampNumber(input.rotateDeg, 0, -45, 45);
  const preserveResolution = Boolean(input.preserveResolution);

  const rad = (Math.abs(rotateDeg) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rotW = rotateDeg === 0 ? srcW : Math.ceil(srcW * cos + srcH * sin);
  const rotH = rotateDeg === 0 ? srcH : Math.ceil(srcW * sin + srcH * cos);

  const totalW = Math.max(1, rotW + padLeft + padRight);
  const totalH = Math.max(1, rotH + padTop + padBottom);

  let workScale = 1;
  let canvasW: number;
  let canvasH: number;
  let extraLeft = 0;
  let extraTop = 0;
  let offsetX = padLeft;
  let offsetY = padTop;

  if (preserveResolution) {
    // Ceil to multiple so the existing image is NEVER shrunk or resampled; slack becomes gray padding.
    canvasW = Math.max(256, Math.ceil(totalW / multiple) * multiple);
    canvasH = Math.max(256, Math.ceil(totalH / multiple) * multiple);
    extraLeft = Math.floor((canvasW - totalW) / 2);
    extraTop = Math.floor((canvasH - totalH) / 2);
    offsetX = padLeft + extraLeft;
    offsetY = padTop + extraTop;
  } else {
    const maxMp = Math.max(0.25, input.maxMp ?? 2.0);
    const targetMp = clampNumber(input.targetMp, Math.min(1.4, maxMp), 0.15, maxMp);
    const rawScale = Math.sqrt((targetMp * 1_000_000) / (totalW * totalH));
    const maxAllowedScale = Math.sqrt((maxMp * 1_000_000) / (totalW * totalH));
    // Never upscale a small canvas above 1:1 when enforcing a max-MP cap.
    workScale = Math.min(1, rawScale, maxAllowedScale);

    if (workScale >= 0.9999) {
      canvasW = Math.max(256, Math.ceil(totalW / multiple) * multiple);
      canvasH = Math.max(256, Math.ceil(totalH / multiple) * multiple);
      extraLeft = Math.floor((canvasW - totalW) / 2);
      extraTop = Math.floor((canvasH - totalH) / 2);
      offsetX = padLeft + extraLeft;
      offsetY = padTop + extraTop;
    } else {
      canvasW = roundToMultiple(totalW * workScale, multiple, 256);
      canvasH = roundToMultiple(totalH * workScale, multiple, 256);

      while ((canvasW * canvasH) / 1_000_000 > maxMp * 1.06 && (canvasW > 256 || canvasH > 256)) {
        if (canvasW >= canvasH && canvasW > 256) {
          canvasW -= multiple;
        } else if (canvasH > 256) {
          canvasH -= multiple;
        } else {
          break;
        }
      }
      const sx = canvasW / totalW;
      const sy = canvasH / totalH;
      offsetX = Math.round(padLeft * sx);
      offsetY = Math.round(padTop * sy);
    }
  }

  const keptRatio = Math.max(
    0,
    Math.min(1, (srcW * srcH) / (preserveResolution || workScale >= 0.9999 ? canvasW * canvasH : totalW * totalH)),
  );
  const effectiveMp = (canvasW * canvasH) / 1_000_000;

  return {
    srcW,
    srcH,
    padLeft,
    padRight,
    padTop,
    padBottom,
    rotateDeg,
    rotW,
    rotH,
    totalW,
    totalH,
    canvasW,
    canvasH,
    workScale,
    offsetX,
    offsetY,
    extraLeft,
    extraTop,
    preserveResolution,
    keptRatio,
    effectiveMp,
  };
}

export function buildOutpaintPrompt(trigger: string, userPrompt: string): string {
  const cleanTrigger = trigger.trim();
  const cleanUser = userPrompt.trim();
  if (!cleanUser) return cleanTrigger;
  if (cleanUser.toLowerCase().startsWith(cleanTrigger.toLowerCase())) {
    return cleanUser.replace(/\s+/g, " ").trim();
  }
  return `${cleanTrigger} ${cleanUser}`;
}

function runPython(pythonExe: string, script: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonExe, ["-c", script, ...args], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += String(d); });
    child.stderr.on("data", (d) => { stderr += String(d); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve(stdout.trim());
      } else {
        reject(new Error(`Outpaint Pillow error (exit ${code}): ${stderr.slice(0, 400)}`));
      }
    });
  });
}

const PREPARE_PY = `
import sys, os
from PIL import Image, ImageOps, ImageFilter

src_path, out_canvas, out_mask = sys.argv[1], sys.argv[2], sys.argv[3]
pad_l, pad_r, pad_t, pad_b = int(sys.argv[4]), int(sys.argv[5]), int(sys.argv[6]), int(sys.argv[7])
rotate_deg = float(sys.argv[8])
canvas_w, canvas_h = int(sys.argv[9]), int(sys.argv[10])
bg_hex = sys.argv[11].lstrip("#")
mask_grow = int(sys.argv[12])
preserve_res = len(sys.argv) > 13 and sys.argv[13] == "1"
extra_l = int(sys.argv[14]) if len(sys.argv) > 14 else 0
extra_t = int(sys.argv[15]) if len(sys.argv) > 15 else 0

bg_rgb = (int(bg_hex[0:2], 16), int(bg_hex[2:4], 16), int(bg_hex[4:6], 16))

with Image.open(src_path) as raw:
    im = ImageOps.exif_transpose(raw).convert("RGBA")

if abs(rotate_deg) > 0.01:
    # Positive UI angle = clockwise rotation; PIL rotate uses counter-clockwise.
    rotated = im.rotate(-rotate_deg, resample=Image.Resampling.BICUBIC, expand=True, fillcolor=(0, 0, 0, 0))
else:
    rotated = im

rot_w, rot_h = rotated.size
total_w = max(1, rot_w + pad_l + pad_r)
total_h = max(1, rot_h + pad_t + pad_b)

alpha = rotated.getchannel("A")
kept_alpha = alpha.point(lambda a: 0 if a >= 245 else 255)

if preserve_res or (canvas_w >= total_w and canvas_h >= total_h and canvas_w - total_w <= 64 and canvas_h - total_h <= 64):
    # Place source pixels 1:1 untouched inside the /32-aligned canvas; rounding slack is gray padding.
    canvas = Image.new("RGB", (canvas_w, canvas_h), bg_rgb)
    canvas.paste(rotated.convert("RGB"), (pad_l + extra_l, pad_t + extra_t), alpha)
    mask = Image.new("L", (canvas_w, canvas_h), 255)
    mask.paste(kept_alpha, (pad_l + extra_l, pad_t + extra_t))
else:
    canvas = Image.new("RGB", (total_w, total_h), bg_rgb)
    canvas.paste(rotated.convert("RGB"), (pad_l, pad_t), alpha)
    mask = Image.new("L", (total_w, total_h), 255)
    mask.paste(kept_alpha, (pad_l, pad_t))
    if (canvas_w, canvas_h) != (total_w, total_h):
        canvas = canvas.resize((canvas_w, canvas_h), Image.Resampling.LANCZOS)
        mask = mask.resize((canvas_w, canvas_h), Image.Resampling.NEAREST)

# Slight optional dilation ensures edges overlap by a couple px so #808080 never shows through
if mask_grow > 0:
    k = mask_grow * 2 + 1
    mask = mask.filter(ImageFilter.MaxFilter(size=k))

os.makedirs(os.path.dirname(out_canvas), exist_ok=True)
tmp_c = out_canvas + ".tmp"
tmp_m = out_mask + ".tmp"
canvas.save(tmp_c, format="PNG")
mask.save(tmp_m, format="PNG")
os.replace(tmp_c, out_canvas)
os.replace(tmp_m, out_mask)
print(f"{canvas.size[0]}x{canvas.size[1]}")
`.trim();

const STITCH_PY = `
import sys, os
from PIL import Image, ImageFilter, ImageChops

gen_path, orig_canvas_path, mask_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
feather_px = max(0, int(sys.argv[5]))
tone_match = sys.argv[6] == "1"

with Image.open(gen_path) as g_raw:
    gen = g_raw.convert("RGB")
with Image.open(orig_canvas_path) as o_raw:
    orig = o_raw.convert("RGB")
with Image.open(mask_path) as m_raw:
    mask = m_raw.convert("L")

if gen.size != orig.size:
    gen = gen.resize(orig.size, Image.Resampling.LANCZOS)
if mask.size != orig.size:
    mask = mask.resize(orig.size, Image.Resampling.NEAREST)

# Clamp mask binary first
hard_mask = mask.point(lambda v: 255 if v >= 128 else 0)

# Optional gentle tone matching measured along the seam band (just inside vs just outside)
if tone_match:
    px_g = gen.load()
    px_o = orig.load()
    px_m = hard_mask.load()
    w, h = orig.size
    band_out = hard_mask.filter(ImageFilter.MaxFilter(size=25))
    band_in = hard_mask.filter(ImageFilter.MinFilter(size=25))
    px_bo = band_out.load()
    px_bi = band_in.load()
    step = max(1, min(w, h) // 240)
    # Sample kept pixels near the seam (inside border) and generated pixels just outside it
    sums_in = [0.0, 0.0, 0.0]
    cnt_in = 0
    sums_out = [0.0, 0.0, 0.0]
    cnt_out = 0
    for y in range(0, h, step):
        for x in range(0, w, step):
            m = px_m[x, y]
            if m == 0 and px_bo[x, y] > 128:
                oo = px_o[x, y]
                sums_in[0] += oo[0]
                sums_in[1] += oo[1]
                sums_in[2] += oo[2]
                cnt_in += 1
            elif m == 255 and px_bi[x, y] < 128:
                og = px_g[x, y]
                sums_out[0] += og[0]
                sums_out[1] += og[1]
                sums_out[2] += og[2]
                cnt_out += 1
    if cnt_in >= 20 and cnt_out >= 20:
        dr = max(-24, min(24, round((sums_in[0] / cnt_in) - (sums_out[0] / cnt_out))))
        dg = max(-24, min(24, round((sums_in[1] / cnt_in) - (sums_out[1] / cnt_out))))
        db = max(-24, min(24, round((sums_in[2] / cnt_in) - (sums_out[2] / cnt_out))))
        if abs(dr) >= 2 or abs(dg) >= 2 or abs(db) >= 2:
            r, g, b = gen.split()
            r = r.point(lambda v: max(0, min(255, v + dr)))
            g = g.point(lambda v: max(0, min(255, v + dg)))
            b = b.point(lambda v: max(0, min(255, v + db)))
            gen = Image.merge("RGB", (r, g, b))

# Keep feather strictly on the inside of the original border so #808080 from orig_canvas NEVER bleeds out
if feather_px > 0:
    blurred = hard_mask.filter(ImageFilter.GaussianBlur(radius=feather_px / 2.0))
    # Taking max(hard_mask, blurred) guarantees pixels in the generated region remain 100% generated
    blend_mask = ImageChops.lighter(hard_mask, blurred)
else:
    blend_mask = hard_mask

comp = Image.composite(gen, orig, blend_mask)
os.makedirs(os.path.dirname(out_path), exist_ok=True)
tmp = out_path + ".tmp"
comp.save(tmp, format="PNG")
os.replace(tmp, out_path)
print(f"{comp.size[0]}x{comp.size[1]}")
`.trim();

const INSPECT_DIMS_PY = `
import sys
from PIL import Image, ImageOps
with Image.open(sys.argv[1]) as im:
    im = ImageOps.exif_transpose(im)
    print(f"{im.size[0]}x{im.size[1]}")
`.trim();

export async function readOrientedImageDims(
  pythonExe: string,
  filePath: string,
  mimeType = "image/png",
): Promise<{ width: number; height: number }> {
  try {
    const out = await runPython(pythonExe, INSPECT_DIMS_PY, [toPythonPath(filePath, pythonExe)]);
    const m = out.match(/(\d+)x(\d+)/);
    if (m) return { width: Number(m[1]), height: Number(m[2]) };
  } catch {
    // fallback to fast header parser
  }
  const dims = readImageDimensions(fs.readFileSync(filePath), mimeType);
  if (!dims) throw new Error(`Não foi possível ler dimensões da imagem base: ${path.basename(filePath)}`);
  return dims;
}

export async function renderOutpaintCanvasAndMask(options: {
  pythonExe: string;
  inputPath: string;
  outCanvasPath: string;
  outMaskPath: string;
  plan: OutpaintPlan;
  bgHex?: string;
  maskGrowPx?: number;
}): Promise<{ width: number; height: number }> {
  const out = await runPython(options.pythonExe, PREPARE_PY, [
    toPythonPath(options.inputPath, options.pythonExe),
    toPythonPath(options.outCanvasPath, options.pythonExe),
    toPythonPath(options.outMaskPath, options.pythonExe),
    String(options.plan.padLeft),
    String(options.plan.padRight),
    String(options.plan.padTop),
    String(options.plan.padBottom),
    String(options.plan.rotateDeg),
    String(options.plan.canvasW),
    String(options.plan.canvasH),
    options.bgHex ?? "#808080",
    String(Math.max(0, Math.round(options.maskGrowPx ?? 0))),
    options.plan.preserveResolution ? "1" : "0",
    String(Math.max(0, Math.round(options.plan.extraLeft ?? 0))),
    String(Math.max(0, Math.round(options.plan.extraTop ?? 0))),
  ]);
  const m = out.match(/(\d+)x(\d+)/);
  return {
    width: m ? Number(m[1]) : options.plan.canvasW,
    height: m ? Number(m[2]) : options.plan.canvasH,
  };
}

export async function stitchOutpaintOutput(options: {
  pythonExe: string;
  generatedPath: string;
  originalCanvasPath: string;
  maskPath: string;
  outputPath: string;
  featherPx: number;
  toneMatch?: boolean;
}): Promise<{ width: number; height: number }> {
  const out = await runPython(options.pythonExe, STITCH_PY, [
    toPythonPath(options.generatedPath, options.pythonExe),
    toPythonPath(options.originalCanvasPath, options.pythonExe),
    toPythonPath(options.maskPath, options.pythonExe),
    toPythonPath(options.outputPath, options.pythonExe),
    String(Math.max(0, Math.round(options.featherPx))),
    options.toneMatch ? "1" : "0",
  ]);
  const m = out.match(/(\d+)x(\d+)/);
  return {
    width: m ? Number(m[1]) : 0,
    height: m ? Number(m[2]) : 0,
  };
}

function findSourceRef(mediaRefs: MediaRef[]): MediaRef {
  const ref = mediaRefs.find((r) => r.role === "source") ?? mediaRefs[0];
  if (!ref) {
    throw new Error("Selecione uma imagem base antes de executar o outpainting.");
  }
  return ref;
}

export interface ExecuteOutpaintOptions {
  trigger: string;
  defaultMp?: number;
  maxMp?: number;
  preserveResolution?: boolean;
  defaultStrength: number;
  defaultFeather: number;
  maskGrowPx?: number;
  useNativeSnapback?: boolean;
  toneMatchDefault?: boolean;
  configureGraph: (args: {
    graph: ComfyPromptGraph;
    canvasComfyName: string;
    maskComfyName: string;
    prompt: string;
    plan: OutpaintPlan;
    strength: number;
    feather: number;
    params: Record<string, unknown>;
  }) => void;
}

export async function executeOutpaintJob(
  ctx: ExtensionExecuteContext,
  opts: ExecuteOutpaintOptions,
): Promise<ExtensionExecuteResult> {
  const srcRef = findSourceRef(ctx.mediaRefs);
  const upload = ctx.store.getUpload(srcRef.id);
  if (!upload) {
    throw new Error("Imagem base não encontrada no armazenamento local.");
  }
  const srcPath = ctx.store.resolveUploadPath(upload.relativePath);
  if (!srcPath || !fs.existsSync(srcPath)) {
    throw new Error("Arquivo da imagem base ausente em disco.");
  }

  ctx.emitProgress(0.05, "Preparando canvas e máscara…");
  const orientedDims = await readOrientedImageDims(ctx.pythonExe, srcPath, upload.mimeType);
  const params = ctx.job.params;
  const hasMaxMpParam = params.outpaint_max_mp !== undefined && params.outpaint_max_mp !== null && params.outpaint_max_mp !== "";
  const parsedMaxMp = hasMaxMpParam ? Number(params.outpaint_max_mp) : Number.NaN;
  const preserveResolution = hasMaxMpParam && Number.isFinite(parsedMaxMp)
    ? parsedMaxMp <= 0
    : opts.preserveResolution !== false;
  const effectiveMaxMp =
    !preserveResolution && Number.isFinite(parsedMaxMp) && parsedMaxMp > 0
      ? Math.max(0.5, Math.min(32, parsedMaxMp))
      : opts.maxMp ?? 4.0;
  const plan = computeOutpaintPlan({
    srcW: orientedDims.width,
    srcH: orientedDims.height,
    padLeft: clampNumber(params.pad_left, 0, 0, 8192),
    padRight: clampNumber(params.pad_right, 0, 0, 8192),
    padTop: clampNumber(params.pad_top, 0, 0, 8192),
    padBottom: clampNumber(params.pad_bottom, 0, 0, 8192),
    rotateDeg: clampNumber(params.rotate_deg, 0, -25, 25),
    preserveResolution,
    targetMp: preserveResolution ? undefined : effectiveMaxMp,
    maxMp: effectiveMaxMp,
    multiple: 32,
  });

  const strength = clampNumber(params.outpaint_strength, opts.defaultStrength, 0, 1.5);
  const feather = clampNumber(params.feather, opts.defaultFeather, 0, 128);
  const stitchOriginal = params.stitch_original !== false;
  const toneMatch =
    typeof params.tone_match === "boolean"
      ? params.tone_match
      : Boolean(opts.toneMatchDefault);
  const userPrompt = typeof params.prompt === "string" ? params.prompt : "";
  const fullPrompt = buildOutpaintPrompt(opts.trigger, userPrompt);

  const workDir = path.join(ctx.uploadsCacheDir, "outpaint", ctx.job.id);
  fs.mkdirSync(workDir, { recursive: true });
  const canvasPath = path.join(workDir, "padded.png");
  const maskPath = path.join(workDir, "mask.png");
  const genPath = path.join(workDir, "generated.png");
  const stitchedPath = path.join(workDir, "stitched.png");

  try {
    await renderOutpaintCanvasAndMask({
      pythonExe: ctx.pythonExe,
      inputPath: srcPath,
      outCanvasPath: canvasPath,
      outMaskPath: maskPath,
      plan,
      bgHex: "#808080",
      maskGrowPx: opts.maskGrowPx ?? 2,
    });

    if (ctx.signal.aborted) {
      return { outputIds: [], message: "Cancelado" };
    }

    const canvasBytes = fs.readFileSync(canvasPath);
    const maskBytes = fs.readFileSync(maskPath);
    const [uploadedCanvas, uploadedMask] = await Promise.all([
      ctx.comfy.uploadImage(canvasBytes, `outpaint_${ctx.job.id}_canvas.png`, "image/png", "comfystudio"),
      ctx.comfy.uploadImage(maskBytes, `outpaint_${ctx.job.id}_mask.png`, "image/png", "comfystudio"),
    ]);

    const formatRef = (u: { filename: string; subfolder?: string }) =>
      u.subfolder ? `${u.subfolder}/${u.filename}` : u.filename;

    const graph = ctx.buildGraph({ params: { ...params, prompt: fullPrompt } });
    opts.configureGraph({
      graph,
      canvasComfyName: formatRef(uploadedCanvas),
      maskComfyName: formatRef(uploadedMask),
      prompt: fullPrompt,
      plan,
      strength,
      feather,
      params,
    });

    ctx.emitProgress(0.15, "Enviando para o ComfyUI…");
    const { prompt_id } = await ctx.submitPrompt(graph);
    const entry = await ctx.waitForHistory(prompt_id);
    if (ctx.signal.aborted) {
      return { outputIds: [], message: "Cancelado" };
    }
    if (!entry) {
      throw new Error("Tempo esgotado aguardando resposta do ComfyUI.");
    }

    const outputNodeIds = ctx.app.manifest.output_nodes;
    const files = outputNodeIds.flatMap((nid) => entry.outputs?.[nid]?.images ?? []);
    if (files.length === 0) {
      throw new Error("ComfyUI concluiu sem retornar imagem de outpaint.");
    }

    const outputIds: string[] = [];
    for (const file of files) {
      const { bytes, mimeType } = await ctx.fetchOutputFile(file);
      let finalBytes = bytes;
      let width = plan.canvasW;
      let height = plan.canvasH;

      if (!opts.useNativeSnapback && stitchOriginal) {
        ctx.emitProgress(0.92, "Aplicando stitch dos pixels originais…");
        fs.writeFileSync(genPath, bytes);
        const dims = await stitchOutpaintOutput({
          pythonExe: ctx.pythonExe,
          generatedPath: genPath,
          originalCanvasPath: canvasPath,
          maskPath,
          outputPath: stitchedPath,
          featherPx: feather,
          toneMatch,
        });
        finalBytes = fs.readFileSync(stitchedPath);
        if (dims.width > 0 && dims.height > 0) {
          width = dims.width;
          height = dims.height;
        }
      }

      const persisted = ctx.persistOutput({
        bytes: finalBytes,
        ext: ".png",
        mimeType: !opts.useNativeSnapback && stitchOriginal ? "image/png" : mimeType,
        kind: "image",
        width,
        height,
        durationMs: Date.now() - Date.parse(ctx.job.createdAt),
        comfyFilename: file.filename,
        comfySubfolder: file.subfolder,
        comfyType: file.type,
        params: {
          ...params,
          outpaint_canvas_w: plan.canvasW,
          outpaint_canvas_h: plan.canvasH,
          outpaint_kept_ratio: Number(plan.keptRatio.toFixed(3)),
          outpaint_trigger: opts.trigger,
        },
      });
      outputIds.push(persisted.id);
    }

    return {
      outputIds,
      message: `${plan.canvasW}×${plan.canvasH} (${plan.effectiveMp.toFixed(1)} MP)`,
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
