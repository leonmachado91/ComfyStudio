# ComfyStudio — Product Specification

ComfyStudio is a local-first creative production studio layered over ComfyUI. ComfyUI stays the **inference engine**; ComfyStudio owns the daily creation experience: prompts, AI refinement, style references, recipes, LoRAs, mask editing, outpainting, upscaling, queue, history, and chaining.

## Access Modes

- **Standalone:** `npm start` + browser at `http://127.0.0.1:3100` (zero ComfyUI plugin required).
- **Embedded in ComfyUI (optional):** `integrations/ComfyUI-ComfyStudio/` adds a top-bar button opening Studio inside a fullscreen `<iframe>` with automatic lifecycle management.
- **Private remote network (optional):** responsive desktop and mobile layout usable over Tailscale or LAN.

## Agnostic App Model

ComfyStudio ships with an empty `apps/` folder. Each user (or AI agent following `docs/AI_AGENT_GUIDE.md`) wraps their own ComfyUI API workflows into independent `apps/<id>/` folders across 8 navigation groups:

- **Image Gen** (`image-gen`)
- **Image Edit** (`image-edit`)
- **Image Refine & Upscale** (`image-upscale`)
- **Outpaint** (`image-outpaint`)
- **Video** (`video`)
- **Video Upscale** (`upscale`)
- **Audio** (`audio`)
- **Standalone / Specific** (`standalone`)

Thirty-seven reference apps are provided separately in `examples/apps/`.

## Core Experience

1. **Icon-first vertical rail:** Home, active app groups (shown dynamically only when populated), Apps catalog, General Gallery, LoRAs (local + CivitAI + Hugging Face), Prompt Library (with Cinema Atlas), Preset Maker, Settings, and Back to ComfyUI with live connection LED.
2. **Justified date-grouped gallery:** preserves natural aspect ratios with clean resting cards, hover actions, inline liquid-wave progress, and error/retry cards.
3. **Floating composer:** attached references strip (including dashed **Só Refine** strip on text-only multimodal apps), anchored icon pills (`Model`, `Speed Profile`, `Aspect`, `Prompts & Styles`, `LoRAs`, `Recipes`, `Params`, `Quantity`), AI Refine toggle + instant refine button, and Generate/Cancel CTA.
4. **Specialized workspaces:** `EditWorkspace` (brush/eraser mask + history dock + before/after compare), `OutpaintWorkspace` (padding/rotation canvas + Pillow stitch), `UpscaleWorkspace` (image, video, latent), and custom `ui.tsx` extensions (e.g. 360° panorama viewer).
5. **Reusable assets:** Generation Recipes (shareable across variants of the same `model_family`), Prompt Presets with explicit `style_ref` images (promoted automatically on AI Refine), 405 Cinema Atlas entries, and AI Preset Maker with video keyframe extraction.
6. **Preview / Lightbox:** matte neutral stage, zoom/pan, before/after compare overlay, full sidebar metadata (copyable prompt, refs, params, LoRAs), **Save Recipe**, **Recreate in Composer**, and **Use in…**.

## Mandatory UI States

- **Zero-apps / Empty:** clear onboarding card on Home explaining `apps/<id>/`, `npm run new:app`, `npm run validate:examples`, and the AI agent guide, while keeping Prompts, Preset Maker, and LoRAs usable.
- **Loading / Connecting:** explicit status indicator when ComfyUI is offline or validating.
- **Queued / Running:** live WebSocket step progress, stage label, ETA, and cancel button.
- **Error:** clear inline error distinguishing offline ComfyUI, missing node/model, binding error, or HTTP `4xx`/`5xx`.
- **Success:** native image/video/audio playback with download, favorite, cover toggle, recreate, and chaining.
