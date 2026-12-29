# AGENTS.md — Canonical Guide for AI Coding Agents

Read this file before modifying ComfyStudio or wrapping a ComfyUI workflow into an app.

## 1. Core Architectural Invariants

1. **Workflow-agnostic core:** Never hardcode model names, app IDs, personal paths, or private IPs inside `server/`, `shared/`, or `web/src/`. All workflow-specific logic belongs inside `apps/<id>/`.
2. **1 workflow = 1 app:** Each app is a self-contained directory at `apps/<id>/` with `manifest.json` + `workflow.api.json` (plus optional `server.ts` and `ui.tsx`).
3. **Pure inference graphs:** Strip UI-only nodes (prompt galleries, LLM assistants, preview nodes, sticky notes, image comparators) before saving `workflow.api.json`. ComfyStudio owns UX, prompts, AI refine, presets, recipes, and LoRA management.
4. **Native LoRA loading by default:** `injectLoraChain()` injects standard ComfyUI `LoraLoader` / `LoraLoaderModelOnly` nodes unless the graph already uses `LeonLoraGallery` or the manifest explicitly declares `lora_target.backend: "leon_gallery"`.
5. **Single source of truth for types:** Shared DTOs live in `shared/types.ts`. Both `server/types.ts` and `web/src/types.ts` re-export from it.
6. **Zero extra npm dependencies:** Rely on Node 24 built-ins (`node:http`, `node:sqlite`, `node:test`, `fetch`, `WebSocket`), React 19, Vite 6, TypeScript 5.8, and `lucide-react`.
7. **Self-contained tests:** `npm test` must pass with an empty `apps/` directory. Put test fixtures under `tests/fixtures/apps/`.
8. **Respect active instances:** Never kill arbitrary network/proxy processes or global ports. Restart only the Studio listener (`npm run restart` or `POST /api/comfystudio/restart`). Never open a live SQLite WAL file directly from another OS layer while Node holds the lock; inspect live state via HTTP.

## 2. How to Wrap a User's ComfyUI Workflow into an App

1. **Inspect the workflow JSON and live `/object_info`:**
   - Ensure the workflow is exported in **API format** (`{ "nodeId": { "class_type": "...", "inputs": {...} } }`).
   - Query `http://<comfy>/object_info/<class_type>` to verify exact input names, types (`STRING`, `INT`, `FLOAT`, `BOOLEAN`, `COMBO`, `COMFY_DYNAMICCOMBO_V3`), and available model/LoRA filenames.
2. **Prune UX-only nodes:**
   - Remove note/preview/compare/assistant nodes while preserving loaders, conditioning, samplers, schedulers, quantization, memory optimization, and save nodes.
3. **Scaffold or create `apps/<id>/`:**
   - Run `npm run new:app -- <id> --template=basic|workspace|fullstack --group=<group> --workflow=/path/to/workflow.api.json`.
   - Compute `workflow_sha256` with `sha256sum apps/<id>/workflow.api.json` (must match the exact bytes written to disk).
4. **Declare modules (Layer A / B) and bindings:**
   - Pick only the modules the workflow truly consumes (`prompt`, `media_refs`, `keyframes`, `lora_stack`, `dimensions`, `sampling`, `quantity`, `duration`, `mask_paint`, `compare_view`, `outpaint_canvas`, `upscale_*`, `controls`).
   - Set `variant_order` (`0`, `1`, `2`…) and `model_family` / `family_label` / `variant_label` so sibling variants group and order cleanly without any code changes in `web/src/App.tsx`.
   - Set `refine_multimodal: true` if you want AI Refine to inspect attached images (even on text-only apps without `media_refs`, which automatically enter **Só Refine** mode).
   - For LoRAs, set `lora_target` pointing to the model source output and all model consumers (omit `backend` to default to native `LoraLoaderModelOnly`/`LoraLoader`).
5. **Add extensions (Layer C) only when declarative bindings aren't enough:**
   - Backend extension (`server.ts`): **always import from `#studio/sdk`** (never relative `../../server/...` paths!) so the app works identically in `apps/<id>/` or `examples/apps/<id>/`.
   - Frontend extension (`ui.tsx`): **always import from `@studio/sdk`** and wrap custom viewers defensively without breaking `ExtensionErrorBoundary`.
6. **Validate:**
   - Run `node scripts/validate-apps.ts --dir=apps` (or `npm run validate:examples` when editing `examples/apps/`).
   - Run `npm run typecheck`, `npm run build:web`, and `npm test`.
   - Trigger `POST /api/apps/revalidate` or restart Studio and verify the app reports `status: "ready"` with `0` diagnostics.

## 3. Repository Layout

- `shared/types.ts` — canonical shared DTOs.
- `server/http.ts` — `HttpError`, security headers (`nosniff`, safe iframe support), URL/header guards, upload MIME validation, Range streaming.
- `server/routes/*.ts` — modular HTTP route handlers (`system`, `apps`, `recipes`, `prompts`, `loras`, `media`, `preset-maker`, `refine-settings`, `jobs-outputs`).
- `server/index.ts` — server composition, SSE broadcasting, static `web/dist` serving.
- `server/registry.ts` — manifest + graph + `/object_info` validator.
- `server/runner.ts` — sequential job queue, WebSocket progress sync, orphan reconciliation, LoRA/mask injection.
- `server/extensions/{sdk,loader}.ts` — `#studio/sdk` exports and dynamic ESM extension loader.
- `web/src/` — React 19 UI, state (`state/`), extensions (`extensions/`), design tokens (`tokens.css`).
- `integrations/ComfyUI-ComfyStudio/` — optional ComfyUI top-bar launcher & lifecycle plugin.
- `examples/apps/` — 37 reference apps (intentionally separate from `apps/`).
- `apps/` — user's local apps (gitignored except `.gitkeep`).

## 4. Security Checklist for Changes

- Wrap `decodeURIComponent` with `safeDecodeParam` / `sanitizeHeaderFileName` (`400` on invalid encoding).
- Throw `HttpError(status, message)` for client errors (`400`/`404`/`409`/`413`/`415`) instead of returning `500`.
- Reject active upload MIME types (`svg`, `html`, `xml`, `js`, `css`, `pdf`) via `assertAllowedUploadMime`.
- Never use `X-Frame-Options: DENY` (breaks the optional ComfyUI plugin iframe).
- Never use `window.parent.postMessage(msg, "*")`; use `postMessageToParent` from `web/src/utils/parentOrigin.ts`.
- Always pass `AbortSignal.timeout(...)` on outbound `fetch()` calls.
- Never log, commit, or return raw API keys (`civitaiApiKey`, `hfToken`, `openaiApiKey`).
- Always revoke `URL.createObjectURL` handles on replace/unmount.
- Before pushing to Git, scan `git ls-files` for personal paths, private IPs, and tokens.
