# ComfyStudio

**ComfyStudio** is a workflow-agnostic production studio built on top of [ComfyUI](https://github.com/comfyanonymous/ComfyUI).

ComfyUI remains the inference engine. ComfyStudio turns any ComfyUI API workflow into a clean, responsive app with unified prompts, AI refinement, style references, recipes, LoRA management (local, CivitAI, Hugging Face), mask painting, outpainting, upscaling, queue tracking, history, and MCP tooling — **without hardcoding any specific model or workflow into the core**.

> **Zero apps are bundled in `apps/`.** ComfyStudio ships clean and ready for you (or your AI coding agent) to wrap your own workflows into standalone app folders. See `examples/apps/` for 37 real-world reference apps and [`AGENTS.md`](AGENTS.md) for the canonical AI-agent authoring guide.

## Key Capabilities

- **1 workflow = 1 independent app** (`apps/<id>/manifest.json` + `workflow.api.json`), validated against `schema/app.schema.json` and your live ComfyUI `/object_info`.
- **3-layer UI architecture:** rich domain modules (`prompt`, `media_refs`, `lora_stack`, `dimensions`, `sampling`, `quantity`, `duration`, `mask_paint`, `compare_view`, `outpaint_canvas`, `keyframes`, `upscale_*`), generic parameter primitives (`toggle`, `select`, `slider`, `number`, `text`), and isolated per-app extensions (`ui.tsx` + `server.ts` via `#studio/sdk` and `@studio/sdk`).
- **Native LoRA injection by default:** automatically chains standard ComfyUI `LoraLoader` / `LoraLoaderModelOnly` nodes (with optional `LeonLoraGallery` support for workflows that already use it or opt into `backend: "leon_gallery"`).
- **AI Prompt Refine (text + multimodal):** works with any local (llama.cpp, LM Studio, Ollama) or OpenAI-compatible LLM endpoint. Text-only apps with `refine_multimodal: true` expose **Refine-only** image attachments so the LLM can analyze visual references and style presets without emitting picture tokens.
- **Prompt Library, Cinema Atlas & Preset Maker:** 405 curated cinematography/technique entries + 78 thumbnails embedded as default library, stackable presets, explicit `style_ref` images (promoted cleanly on refine), and an AI-assisted Preset Maker with ffmpeg video keyframe extraction.
- **Generation Recipes:** save and share LoRAs, speed profiles, parameters, optional aspect/dimensions/prompts across variants of the same `model_family`.
- **Local-first & MCP-ready:** SQLite (`node:sqlite`), local media/upload cache, SSE live progress synced to ComfyUI WebSocket, and a built-in stdio MCP server (`server/mcp.ts`).

## Requirements

- **Node.js >= 24** (runs TypeScript natively with zero build step for the server, uses built-in `node:sqlite` and `node:test`).
- **ComfyUI** running locally or reachable on your private network (default `http://127.0.0.1:8188`).
- **Optional:** Python 3 with `Pillow` (and `PyAV` for video posters) for high-quality image resize caching and outpaint stitching.
- **Optional:** `ffmpeg` + `ffprobe` on `PATH` for Preset Maker video keyframe extraction.

## Quickstart (Standalone)

```bash
git clone https://github.com/leonmachado91/ComfyStudio.git
cd ComfyStudio
npm install
cp .env.example .env   # adjust COMFYUI_URL, COMFYSTUDIO_PYTHON, etc.
npm run build:web
npm start
```

Open `http://127.0.0.1:3100`. On first launch with an empty `apps/` directory, the Home page shows a welcome guide along with quick access to **Prompts**, **Preset Maker**, **LoRAs**, and **Settings**.

To expose ComfyStudio to an MCP-compatible agent client over stdio, run `npm run mcp` (or point the client at `node /path/to/ComfyStudio/server/mcp.ts` with `COMFYSTUDIO_URL=http://127.0.0.1:3100`). See [`docs/API_AND_MCP.md`](docs/API_AND_MCP.md) for the config snippet and exposed tools.

## Optional ComfyUI Embedded Plugin

To add a **ComfyStudio** top-bar button, fullscreen overlay `<iframe>`, and automatic server start/stop inside ComfyUI Desktop/Standalone, install the optional plugin in `integrations/ComfyUI-ComfyStudio/`. See [`integrations/ComfyUI-ComfyStudio/README.md`](integrations/ComfyUI-ComfyStudio/README.md).

Standalone mode works completely without this plugin.

## Adding Your Own Apps

### Scaffold with the CLI

```bash
npm run new:app -- my-app --template=basic --group=image-gen --workflow=/path/to/workflow.api.json
# Templates: basic | workspace | fullstack
# Groups: image-gen | image-edit | image-upscale | image-outpaint | video | upscale | audio | standalone
```

### Author with an AI Coding Agent

Point your agent at [`AGENTS.md`](AGENTS.md) together with your exported ComfyUI API workflow JSON (`workflow.api.json`). The guide explains how to prune UI-only nodes, inspect `/object_info`, write a valid `manifest.json` + SHA-256 hash, use `#studio/sdk` for extensions, and verify everything cleanly.

### Reference Examples (`examples/apps/`)

`examples/apps/` contains 37 real-world reference apps across all 8 groups (image generation, editing, mask inpainting, outpainting, image/video/latent upscale, video I2V/T2V/Ref2VA, audio SFX, and a 360° panorama custom workspace). They are intentionally **kept separate from `apps/`** and are **never required by the core or tests**.

To try an example:

```bash
cp -r examples/apps/<app-id> apps/<app-id>
npm run build:web   # only needed if the app includes ui.tsx
```

Validate all examples against the schema:

```bash
npm run validate:examples
```

> **Note on custom nodes in `examples/apps/`:** The core studio requires **zero** custom node packs. Individual example workflows reference 15 custom node packs (e.g. `ComfyUI-Leon-Utils` in 11 examples that use `LeonLoraGallery`, `ComfyUI-MiniMaxH3-Easy`, `ComfyUI-H3-Image-EasyFix`, `ComfyUI-ReCaVSR`, `ComfyUI-Spectrum-*`, `comfyui-kjnodes`, `comfyui-easy-use`, `comfyui-turing-utils`, `comfyui-obvpm`, `comfyui-av-latent-io`, `H3-Optimizations`, `Comfyui_Minimax_h3_latent_Upscaler`, `ComfyUI-Mickmumpitz-Nodes`). Install only the packs needed by the specific example you copy.

## Documentation

| Document | Contents |
| --- | --- |
| [`AGENTS.md`](AGENTS.md) | Canonical rules for AI agents building apps or contributing to ComfyStudio |
| [`docs/PRODUCT.md`](docs/PRODUCT.md) | Product vision, navigation model, and UI states |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Visual tokens, palette, typography, and layout contract |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System layers, backend route map, runtime flow, and security model |
| [`docs/APP_CONTRACT.md`](docs/APP_CONTRACT.md) | Full `manifest.json` contract, module kinds, bindings, speed profiles, and masking |
| [`docs/EXTENSIONS_SDK.md`](docs/EXTENSIONS_SDK.md) | Writing custom `server.ts` (`#studio/sdk`) and `ui.tsx` (`@studio/sdk`) extensions |
| [`docs/API_AND_MCP.md`](docs/API_AND_MCP.md) | HTTP REST endpoints, SSE events, and MCP stdio tools |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Contribution guidelines and verification checklist |

## Scripts

```bash
npm start               # start Node 24 server (serves API + built web/dist)
npm run dev:server      # watch mode for server
npm run dev:web         # Vite dev server (:5173 proxying /api -> :3100)
npm run build:web       # production frontend bundle
npm run typecheck       # strict TypeScript check (server, shared, tests, scripts, web, extensions)
npm test                # self-contained unit & integration suite (uses tests/fixtures/apps/)
npm run validate:examples # validate all 37 reference manifests in examples/apps/
npm run new:app -- ...  # scaffold a new app under apps/<id>/
```

## Security Model

ComfyStudio is designed for **local loopback (`127.0.0.1`) or private-network (e.g. Tailscale)** single-user use. It applies `X-Content-Type-Options: nosniff`, blocks active SVG/HTML uploads (`HTTP 415`), sandboxes legacy active MIME types as attachments, sanitizes rich HTML descriptions, guards all file path resolutions against traversal, validates `Host` and URI encodings safely, and masks stored API keys in `GET /api/settings`. Do not expose it directly to the public internet without an authenticating reverse proxy.

## License

[MIT](LICENSE) © 2026 Leonardo Machado
