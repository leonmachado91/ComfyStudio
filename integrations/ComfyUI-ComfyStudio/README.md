# ComfyUI-ComfyStudio (Optional Integration Plugin)

Optional ComfyUI custom node extension that embeds ComfyStudio inside ComfyUI's top bar and manages its local Node.js server lifecycle.

> **Standalone mode does not require this plugin.** You can run ComfyStudio directly with `npm start` and open `http://127.0.0.1:3100`.

## What it provides

- **Top-bar launcher button** opening ComfyStudio in a fullscreen overlay `<iframe>`.
- **Automatic lifecycle management**: starts the Node 24 server when ComfyUI launches and stops it cleanly on exit (including a Windows Job Object with `KILL_ON_JOB_CLOSE`).
- **Environment handoff**: automatically passes `COMFYUI_URL`, `COMFYSTUDIO_PYTHON`, `COMFYUI_LORAS_DIR`, and `COMFYUI_MODELS_DIR` to ComfyStudio.
- **Control endpoints** on ComfyUI:
  - `GET /api/comfystudio/status`
  - `POST /api/comfystudio/start`
  - `POST /api/comfystudio/restart`

## Installation

### Option A — Symlink (recommended)

Symlink this folder into `ComfyUI/custom_nodes/ComfyUI-ComfyStudio`. Because the symlink resolves back to `<ComfyStudio>/integrations/ComfyUI-ComfyStudio`, the plugin locates the ComfyStudio root automatically.

### Option B — Copy

Copy this folder to `ComfyUI/custom_nodes/ComfyUI-ComfyStudio` and set the `COMFYSTUDIO_ROOT` environment variable to your ComfyStudio directory.

Optional environment variables:
- `COMFYSTUDIO_ROOT`: absolute path to your ComfyStudio checkout.
- `COMFYSTUDIO_PORT`: server port (default `3100`).
- `COMFYSTUDIO_NODE`: explicit path to the `node` (>= 24) executable if it is not on `PATH`.
