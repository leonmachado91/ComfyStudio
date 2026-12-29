# ComfyStudio — App Manifest Contract (`manifest.json`)

Every app lives at `apps/<id>/` (or `examples/apps/<id>/`) and must validate against `schema/app.schema.json`.

## Minimal Example

```json
{
  "id": "my-t2i",
  "name": "My T2I",
  "short_name": "My T2I",
  "model_family": "my-model",
  "family_label": "My Model",
  "variant_label": "Standard",
  "variant_order": 0,
  "description": "Short description shown in the catalog.",
  "group": "image-gen",
  "zone": "rail",
  "workflow": "workflow.api.json",
  "workflow_sha256": "<sha256 hex of workflow.api.json>",
  "output_kind": "image",
  "output_nodes": ["6"],
  "refine_multimodal": true,
  "refine_system_prompt": "Refine the idea into a clear English prompt.",
  "modules": [
    { "id": "prompt", "kind": "prompt" },
    { "id": "dimensions", "kind": "dimensions" },
    { "id": "sampling", "kind": "sampling" },
    { "id": "quantity", "kind": "quantity" }
  ],
  "params": [
    { "key": "prompt", "module": "prompt", "type": "string", "label": "Prompt", "default": "", "draft_key": "prompt" },
    { "key": "seed", "module": "sampling", "type": "seed", "label": "Seed", "default": -1, "draft_key": "seed" },
    { "key": "quantity", "module": "quantity", "type": "integer", "label": "Qty", "default": 1, "min": 1, "max": 8 }
  ],
  "bindings": [
    { "param": "prompt", "node": "2", "field": "text", "expected_type": "STRING" },
    { "param": "seed", "node": "4", "field": "seed", "expected_type": "INT" }
  ]
}
```

## Required Root Fields

| Field | Description |
| --- | --- |
| `id` | Unique kebab-case identifier matching the folder name (`^[a-z0-9]+(?:-[a-z0-9]+)*$`). |
| `name`, `description` | Display name and catalog summary. |
| `group` | One of: `image-gen`, `image-edit`, `image-upscale`, `image-outpaint`, `video`, `upscale`, `audio`, `standalone`. |
| `zone` | `rail`, `shelf`, or `catalog`. |
| `workflow` | Relative path to ComfyUI API-format JSON (convention: `workflow.api.json`). |
| `workflow_sha256` | Exact SHA-256 hex digest of the workflow file (drift emits a `warning`). |
| `output_kind` | `image`, `video`, or `audio`. |
| `output_nodes` | Array of node IDs whose ComfyUI outputs are persisted to the gallery. |
| `modules` | Declared Layer A/B modules rendered by the Studio. |
| `bindings` | Maps semantic parameter keys to `{ node, field, expected_type }`. |

## Grouping & Ordering

- `model_family`: shared identifier linking sibling variants (e.g. FP16 vs INT8 vs W4A8) so **Generation Recipes** can be shared across them.
- `family_label`, `variant_label`: shown in the model selector pill and cards.
- `variant_order`: numeric sort key used across groups, Home, Catalog, and target pickers (no ID hardcoding in the frontend).

## Supported Module Kinds

- `prompt` — text prompt + stackable presets + AI Refine button.
- `media_refs` — uploads/gallery refs (`options: { max, accept }`). When absent on an image/video app with `refine_multimodal: true`, the Composer automatically shows the **Só Refine** strip.
- `keyframes` — first/last frame slots for I2V workflows.
- `lora_stack` — LoRA picker and weights (requires `lora_target`).
- `dimensions` — aspect ratio, megapixels, or W×H.
- `sampling` — seed, steps, cfg, sampler/scheduler, speed profiles.
- `quantity` — sequential queue count (protects low-VRAM GPUs unless `supports_batch_native: true`).
- `duration` — seconds for video/audio.
- `mask_paint` — interactive brush/eraser mask canvas (requires `mask_target`).
- `compare_view` — before/after comparison overlay.
- `outpaint_canvas` — interactive padding/rotation outpainting workspace.
- `upscale_image`, `upscale_video`, `upscale_latent` — dedicated upscale workspaces.
- `controls` — generic primitives (`toggle`, `select`, `slider`, `number`, `text`).

## Bindings & Expected Types

Supported `expected_type` values: `STRING`, `INT`, `FLOAT`, `BOOLEAN`, `COMBO`, `MEDIA_STATE`. Dot-separated paths (e.g. `resolution.megapixels`, `format.quality`) validate V3 `COMFY_DYNAMICCOMBO_V3` sub-inputs automatically.

## Optional Capabilities

- `mention_format`: `{ image, video, audio }` templates (e.g. `{ "image": "<Picture {n}>" }`).
- `lora_target`: `{ mode: "model_only" | "model_and_clip", backend?: "native" | "leon_gallery", model_source_node, model_source_output, model_consumers, clip_source_node?, clip_source_output?, clip_consumers?, base_model_hint? }`.
- `speed_profiles`: preset step/LoRA/node override combinations; missing LoRAs mark only that profile unavailable without breaking the app.
- `aspect_lock`: `{ param, requires_media_ref?, node, field, value }`.
- `keyframe_role_target`: `{ node, field, first_value?, last_value? }` — switches the workflow's keyframe role field to `last_value` (default `"last"`) when only `last_frame` is supplied.
- `mask_target`: `{ mode: "latent_inpaint" | "h3_av_inpaint", image_source, vae_source?, latent_consumer?, latent_consumers?, latent_source?, decoded_source?, composite_consumers?, width_source?, height_source?, disable_when_masked? }`.
- `model_assets`: `[{ node, field }]` checked against `/object_info` combo options.
- `ui_entry`, `server_entry`, `layout` (`"default" | "workspace" | "bespoke"`), `ext_config`.

## Validation CLI

```bash
node scripts/validate-apps.ts --dir=apps
npm run validate:examples
```
