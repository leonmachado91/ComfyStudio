# ComfyStudio — AI Agent Authoring Guide

Read this guide before modifying ComfyStudio or wrapping a ComfyUI workflow into an app.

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
   - Export the workflow in **API format** (`{ "nodeId": { "class_type": "...", "inputs": {...} } }`).
   - Query `http://<comfy>/object_info/<class_type>` to verify exact input names, types (`STRING`, `INT`, `FLOAT`, `BOOLEAN`, `COMBO`, `COMFY_DYNAMICCOMBO_V3`), and available model/LoRA filenames.
2. **Prune UX-only nodes:** Remove note/preview/compare/assistant nodes while preserving loaders, conditioning, samplers, schedulers, quantization, memory optimization, and save nodes.
3. **Scaffold `apps/<id>/`:** Run `npm run new:app -- <id> --template=basic|workspace|fullstack --group=<group> --workflow=/path/to/workflow.api.json` and ensure `workflow_sha256` matches `sha256sum apps/<id>/workflow.api.json`.
4. **Declare modules (Layer A / B) and bindings:**
   - Pick only modules the workflow truly consumes (`prompt`, `media_refs`, `keyframes`, `lora_stack`, `dimensions`, `sampling`, `quantity`, `duration`, `mask_paint`, `compare_view`, `outpaint_canvas`, `upscale_*`, `controls`).
   - Set `variant_order`, `model_family`, `family_label`, and `variant_label` so sibling variants group and order cleanly without editing `web/src/App.tsx`.
   - Set `refine_multimodal: true` to let AI Refine inspect images (text-only apps without `media_refs` automatically enter **Só Refine** mode).
   - Omit `lora_target.backend` to default to native `LoraLoaderModelOnly`/`LoraLoader`.
5. **Extensions (Layer C):** Import backend helpers strictly from **`#studio/sdk`** (never `../../server/...`) and frontend helpers from **`@studio/sdk`**.
6. **Validate:** Run `node scripts/validate-apps.ts --dir=apps`, `npm run typecheck`, `npm run build:web`, and `npm test`, then `POST /api/apps/revalidate`.

## 3. Security Checklist

- Use `safeDecodeParam` / `sanitizeHeaderFileName` around `decodeURIComponent`.
- Throw `HttpError(status, message)` for client errors (`400`/`404`/`409`/`413`/`415`).
- Reject active upload MIME types (`svg`, `html`, `xml`, `js`, `css`, `pdf`) via `assertAllowedUploadMime`.
- Never add `X-Frame-Options: DENY` (breaks the optional ComfyUI plugin iframe).
- Use `postMessageToParent` instead of `window.parent.postMessage(..., "*")`.
- Always pass `AbortSignal.timeout(...)` on outbound `fetch()` calls.
- Never log, commit, or return raw API keys.
- Always revoke `URL.createObjectURL` handles on replace/unmount.
- Scan `git ls-files` for personal paths, private IPs, and tokens before pushing.
