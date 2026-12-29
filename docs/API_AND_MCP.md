# ComfyStudio — HTTP API, SSE & MCP

Base URL: `http://127.0.0.1:3100` (configurable via `COMFYSTUDIO_HOST` / `COMFYSTUDIO_PORT`). All responses include `X-Content-Type-Options: nosniff`. Client errors return structured JSON `{ "error": "..." }` with `400`, `404`, `409`, `413`, or `415`.

## System & Events

- `GET /api/ping` — lightweight liveness probe (`{ ok: true }`).
- `GET /api/health` — ComfyUI connectivity, GPU/VRAM stats, and app counts (`total`, `ready`, `degraded`, `broken`).
- `GET /api/events` — Server-Sent Events stream (`ready`, `job.updated`, `job.removed`, `output.created`, `output.updated`, `output.deleted`, `download.updated`, `prompts.updated`, `recipes.updated`, `apps.updated`, `comfy.status`).
- `GET /api/system-prompt-templates` — built-in AI Refine system prompt templates.
- `GET /api/metrics/estimates` / `GET /api/metrics/summary` — historical stage/ETA estimates.
- `GET /api/latents` — catalog of saved Studio AV latents and ComfyUI latent files.

## Apps & Extensions

- `GET /api/apps` — list loaded apps with resolved overrides, speed profiles, and diagnostics.
- `POST /api/apps/revalidate` — reload manifests, query ComfyUI `/object_info`, and reload `server.ts` extensions.
- `GET /api/apps/:id` — single app detail.
- `PATCH /api/apps/:id/config` — override `refine_system_prompt` and/or `refine_multimodal`.
- `DELETE /api/apps/:id/config` — reset app overrides to manifest defaults.
- `ANY /api/apps/:id/ext/*` — dispatch to custom `server.ts` extension routes (path-traversal guarded).

## Generation, Jobs & Outputs

- `POST /api/generate` — enqueue `{ appId, params }`; returns `202` with created jobs (sequential queue).
- `GET /api/jobs?limit=60` — recent jobs.
- `POST /api/jobs/:id/cancel` — interrupt and cancel a job.
- `POST /api/jobs/:id/retry` — retry without duplicating assembled presets.
- `DELETE /api/jobs/:id` — remove job record.
- `GET /api/outputs?group=&appId=&kind=&favorite=&limit=120` — list persisted outputs.
- `GET|HEAD /api/outputs/:id/file` — stream output with HTTP `206` Range support.
- `GET|HEAD /api/outputs/:id/poster` — cached JPEG poster frame for video outputs.
- `POST /api/outputs/:id/frame` — save extracted video frame as a gallery image output.
- `PATCH /api/outputs/:id` — toggle `{ favorite }`.
- `DELETE /api/outputs/:id` — delete output record and file.

## Uploads & Media

- `GET /api/uploads?kind=&limit=120` — list stored uploads.
- `POST /api/uploads` — raw binary stream (up to 100 MB, `X-File-Name` header) or JSON `{ dataUrl | dataBase64, fileName, mimeType }`. Rejects active MIME types (`svg`, `html`, `xml`, `js`, `css`, `pdf`) with `415`.
- `GET|HEAD /api/uploads/:id/file` — stream upload with Range support (legacy active MIME types served as sandboxed attachments).
- `GET|HEAD /api/uploads/:id/poster` — cached video poster.
- `DELETE /api/uploads/:id` — delete upload + resized cache (`409` if linked as a prompt `style_ref`).

## Prompts, Style Refs & Preset Maker

- `GET /api/prompt-categories` — categories with counts and conflict rules.
- `GET /api/prompts?kind=&group=&family=&q=&hasThumb=` — list/filter presets (includes seeded Cinema Atlas).
- `POST /api/prompts`, `GET /api/prompts/:id`, `PATCH /api/prompts/:id`, `DELETE /api/prompts/:id` — preset CRUD.
- `GET|HEAD /api/prompts/:id/thumb`, `POST /api/prompts/:id/thumb` — thumbnail upload/copy/URL/clear.
- `POST /api/prompts/:id/style-ref` — upload, link upload/output, copy from thumb, toggle `enabled`, or clear `style_ref`.
- `POST /api/preset-maker/keyframes` — extract 2–6 video keyframes via `ffmpeg`.
- `GET|HEAD /api/preset-maker/keyframes/:uploadId/:fileName` — serve extracted keyframe.
- `POST /api/preset-maker/promote-frame` — copy a keyframe into `uploads`.
- `POST /api/preset-maker/chat` — multimodal LLM chat returning structured preset drafts.

## Recipes

- `GET /api/recipes?appId=&family=&q=` — list recipes sorted by match quality (`exact` then `family`).
- `POST /api/recipes`, `GET /api/recipes/:id`, `PATCH /api/recipes/:id`, `DELETE /api/recipes/:id` — recipe CRUD.
- `GET|HEAD /api/recipes/:id/cover`, `POST /api/recipes/:id/cover` — recipe cover upload/copy/clear.

## LoRAs, CivitAI & Hugging Face

- `GET /api/loras?includeTechnical=true` — merge local `.metadata.json` catalog with ComfyUI.
- `PATCH /api/loras/meta`, `POST /api/loras/move`, `POST /api/loras/identify`, `POST /api/loras/link-hf`, `POST /api/loras/check-updates`, `DELETE /api/loras?name=`.
- `GET /api/loras/preview?name=` — local preview or optional fallback to ComfyUI `/leon_gallery/preview`.
- `GET /api/loras/favorites`, `POST /api/loras/favorites`, `DELETE /api/loras/favorites/:id`, `GET|HEAD /api/loras/favorites/:id/preview`.
- `GET /api/civitai/models`, `GET /api/civitai/models/:id`, `POST /api/civitai/download`.
- `GET /api/hf/models`, `GET /api/hf/repo`.
- `GET /api/downloads`, `POST /api/downloads/:id/cancel`.

## AI Refine & Settings

- `POST /api/refine` — accepts `{ appId, prompt, presetIds, styleRefDisabledIds, mediaRefs }`; injects active style refs (including **Refine-only** on text-only multimodal apps) and returns `{ refinedPrompt, provider, model, styleRefs, attachedStylePresetIds, warnings }`.
- `GET /api/settings` — returns settings with `civitaiApiKey`, `hfToken`, and `refine.openaiApiKey` redacted as `••••••••`.
- `PATCH /api/settings` — updates settings (preserving redacted keys and reconnecting the runner WebSocket when `comfyUrl` changes).
- `POST /api/settings/test-refine` — verifies connectivity to the configured LLM endpoint.

## MCP Server (`server/mcp.ts`)

Run as a stdio MCP server (env: `COMFYSTUDIO_URL`, default `http://127.0.0.1:3100`):

```bash
npm run mcp
# or: node server/mcp.ts
```

Example MCP client configuration:

```json
{
  "mcpServers": {
    "comfystudio": {
      "command": "node",
      "args": ["/path/to/ComfyStudio/server/mcp.ts"],
      "env": { "COMFYSTUDIO_URL": "http://127.0.0.1:3100" }
    }
  }
}
```

Exposed tools (with HTTP timeouts): `status`, `list_apps` (includes `has_outpaint` and `refine_multimodal`), `get_app`, `upload_media`, `generate` (sets `timedOut: true` when `timeout_seconds` expires before completion), `list_jobs`, `cancel_job`, `list_outputs`.
