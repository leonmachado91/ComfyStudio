# Contributing to ComfyStudio

Thanks for helping improve ComfyStudio!

## Guiding Principles

- **Keep the core workflow-agnostic.** Model- or workflow-specific logic belongs in `apps/<id>/` (or `examples/apps/<id>/`), never hardcoded in `server/`, `shared/`, or `web/src/`.
- **Minimal dependencies.** Use Node 24 built-ins and the existing frontend stack (`react`, `vite`, `lucide-react`, `typescript`).
- **One source of truth.** Put shared request/response types in `shared/types.ts`.
- **Small, focused modules.** Add new HTTP routes under `server/routes/` using helpers from `server/http.ts`.
- **Never commit personal data.** Keep `apps/`, `data/`, `.env`, local paths, private IPs, and API tokens out of Git.

## Development Workflow

```bash
npm install
npm run dev:server   # watches server/index.ts on :3100
npm run dev:web      # Vite dev server on :5173 proxying /api -> :3100
```

## Verification Checklist (Required Before PR)

```bash
npm run typecheck         # server + shared + tests + scripts + web + extensions
npm run build:web         # Vite production build
npm test                  # must pass with zero dependency on apps/
npm run validate:examples # if you touched schema/, registry.ts, or examples/apps/
```

## Adding a Reference Example

1. Put the app under `examples/apps/<id>/` with `manifest.json`, `workflow.api.json`, and optional `server.ts` / `ui.tsx`.
2. Import backend helpers strictly from `#studio/sdk` and frontend helpers from `@studio/sdk`.
3. Document any required custom node packs in the PR description.
4. Run `npm run validate:examples` and confirm `0 error(s), 0 warning(s)`.
