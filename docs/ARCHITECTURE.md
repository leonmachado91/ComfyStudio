# ComfyStudio — Architecture

## Core Principles

1. **1 workflow = 1 independent app.** There is no monolithic "super-app" translating parameters across unrelated models. Each app lives in `apps/<id>/` with its own `manifest.json` and API-format graph (`workflow.api.json`).
2. **ComfyUI graphs are pure inference engines.** UX nodes (LLM assistants, prompt galleries, LoRA pickers, image comparators, preview nodes, sticky notes) live in ComfyStudio, not in the workflow graph.
3. **Agnostic core & zero-apps boot.** The backend and frontend contain zero hardcoded app IDs, model names, or personal paths. Booting with an empty `apps/` directory presents a functional Studio with onboarding instructions, Prompts, Preset Maker, LoRAs, and Settings.
4. **Navigation grouping only.** `image-gen`, `image-edit`, `image-upscale`, `image-outpaint`, `video`, `upscale`, `audio`, and `standalone` are navigation categories ordered purely by manifest metadata (`variant_order`, `family_label`, `short_name`).

## System Layers

| Layer | Location | Responsibility |
| --- | --- | --- |
| **Shared contract** | `shared/types.ts` | Canonical DTOs imported by both backend (`server/types.ts`) and frontend (`web/src/types.ts`). |
| **Backend server** | `server/index.ts`, `server/http.ts`, `server/routes/*` | Native Node 24 HTTP server, security headers, Range media streaming, SSE events, static `web/dist` serving. |
| **Registry & validator** | `server/registry.ts`, `schema/app.schema.json` | Loads `apps/*`, verifies SHA-256 hashes, bindings, model assets, speed profiles, and live ComfyUI `/object_info`. |
| **Execution runner** | `server/runner.ts`, `server/comfy-client.ts` | Sequential queue (VRAM-friendly), WebSocket progress sync, `/history` reconciliation, media resize/upload caching, LoRA & mask injection. |
| **Extensions runtime** | `server/extensions/{sdk,loader}.ts`, `web/src/extensions/*` | Dynamic ESM loader for `server.ts` (`#studio/sdk`) and Vite glob loader for `ui.tsx` (`@studio/sdk`) wrapped in `ExtensionErrorBoundary`. |
| **Persistence** | `server/store.ts` (`node:sqlite`) | SQLite WAL database under `COMFYSTUDIO_DATA_DIR` (`jobs`, `outputs`, `uploads`, `lora_favorites`, `prompt_presets`, `generation_recipes`, `app_overrides`, `studio_meta`). |
| **MCP server** | `server/mcp.ts` | Stdio JSON-RPC MCP server calling the same local HTTP API with request timeouts. |
| **Frontend Web** | `web/src/` (React 19 + Vite 6) | Floating icon rail, justified date-grouped gallery, floating composer with anchored popovers, specialized workspaces (`Edit`, `Outpaint`, `Upscale`), LoRAs/CivitAI/HF manager, Prompt Library, Preset Maker, Settings. |
| **Optional plugin** | `integrations/ComfyUI-ComfyStudio/` | Adds a ComfyUI top-bar launcher button, fullscreen `<iframe>` overlay, and lifecycle management (not required for standalone mode). |

## Modular Backend Route Map

`server/index.ts` composes shared services and dispatches sequentially to:

- `server/routes/system.ts` — `/api/ping`, `/api/health`, `/api/events` (SSE), `/api/system-prompt-templates`, `/api/metrics/*`, `/api/latents`
- `server/routes/apps.ts` — `/api/apps`, `/api/apps/revalidate`, `/api/apps/:id`, `/api/apps/:id/config`, `/api/apps/:id/ext/*`
- `server/routes/recipes.ts` — `/api/recipes`, `/api/recipes/:id`, `/api/recipes/:id/cover`
- `server/routes/prompts.ts` — `/api/prompt-categories`, `/api/prompts`, `/api/prompts/:id`, `/api/prompts/:id/thumb`, `/api/prompts/:id/style-ref`
- `server/routes/loras.ts` — `/api/loras*`, `/api/civitai/*`, `/api/hf/*`, `/api/downloads*`
- `server/routes/media.ts` — `/api/uploads`, `/api/uploads/:id/file`, `/api/uploads/:id/poster`, `DELETE /api/uploads/:id`
- `server/routes/preset-maker.ts` — `/api/preset-maker/{keyframes,promote-frame,chat}`
- `server/routes/refine-settings.ts` — `/api/refine`, `/api/settings`, `/api/settings/test-refine`
- `server/routes/jobs-outputs.ts` — `/api/generate`, `/api/jobs*`, `/api/outputs*`

## Key Runtime Flows

### LoRA Injection (`server/lora-inject.ts`)
- Defaults to **native ComfyUI nodes** (`LoraLoaderModelOnly` for `model_only`, `LoraLoader` for `model_and_clip`).
- If the workflow already contains a `LeonLoraGallery` node at `lora_target.model_source_node`, or explicitly opts into `lora_target.backend: "leon_gallery"`, entries are merged into `stack_json` with `apply_mode: "auto"` (useful for W4A8 ConvRot bypass workflows).

### AI Refine, Style Refs & Refine-Only Attachments
- **Apps with `media_refs`:** references are ordered `source` → user refs → `style_ref`. Style references are explicitly labeled `STYLE REFERENCE ONLY` so the LLM extracts only palette, lighting, texture, rendering medium, and atmosphere and keeps their mention token in the refined prompt.
- **Text-only apps with `refine_multimodal: true`:** Composer enables a dashed **Só Refine** strip (up to 6 images, no aspect lock, no `@` mentions). `/api/refine` forwards attached images and preset style refs to the LLM with explicit **TEXT-ONLY** instructions forbidding any picture tokens (`<Picture 1>`, `image 1`, etc.), while `StudioRunner` skips uploading them to ComfyUI.
- **Preset promotion:** when AI Refine applies a refined prompt and clears stacked text presets to avoid duplication, active `style_ref` images are returned and promoted into the Composer strip with a `style_ref` badge.

### Generation Recipes (`server/recipes.ts`)
- Recipes store LoRAs, `speed_profile`, sanitized parameters, optional `aspect`/`dimensions`/`prompts` sections, and cover image.
- Compatibility matches exact `sourceAppId` first, then sibling variants sharing `model_family`. Prompt/seed are intentionally isolated when applying a recipe.

### Media Pipeline (`server/media.ts`)
- Uploads are streamed with size caps and strict MIME allowlisting.
- Reference images are resized and cached on demand via Python/Pillow (`refMaxMp`) before upload to ComfyUI; video posters are cached via PyAV.
- Serving uses `sendFileWithRange` with HTTP `206` support, stream error handling, and `X-Content-Type-Options: nosniff`.

### Security Model
- Loopback (`127.0.0.1`) or private-network single-user deployment.
- Malformed `Host` headers fall back safely instead of crashing `new URL()`.
- Active MIME types (`svg`, `html`, `xml`, `js`, `css`, `pdf`) are rejected on upload (`HTTP 415`); legacy active rows are served as `application/octet-stream` with `Content-Disposition: attachment` and `Content-Security-Policy: sandbox; default-src 'none'`.
- `X-Frame-Options: DENY` is intentionally omitted so the optional ComfyUI plugin can render Studio in an `<iframe>`; parent `postMessage` uses the verified referrer origin via `web/src/utils/parentOrigin.ts`.
- Rich HTML descriptions (e.g. CivitAI) pass through `sanitizeRichHtml()`, stripping `<script>`, `<style>`, `<svg>`, `<math>`, `<base>`, `<meta>`, `<link>`, `<template>`, event handlers, and non-`http(s)`/`mailto:` URLs.
- API keys (`civitaiApiKey`, `hfToken`, `openaiApiKey`) are redacted as `••••••••` in `GET /api/settings` and preserved on partial `PATCH` updates.
- Downloads use stream backpressure (`drain`) and destroy the file stream before cleaning `.part` files.
