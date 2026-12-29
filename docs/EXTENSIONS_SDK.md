# ComfyStudio — Extensions SDK (Layer C)

When declarative bindings are not enough (custom multi-pass pipelines, Pillow stitching, 360° viewers, bespoke HTTP endpoints), an app folder can include `server.ts` and/or `ui.tsx`.

## Backend Extensions (`server.ts`)

**Always import from `#studio/sdk`** (defined in `package.json` `imports`). Do **not** use relative `../../server/...` paths — `#studio/sdk` works identically whether the app lives in `apps/<id>/` or `examples/apps/<id>/`.

```ts
import { defineServerExtension, resolveSourceDims, floor32 } from "#studio/sdk";

export default defineServerExtension({
  validate(ctx) {
    return [];
  },
  prepareGraph({ graph, params, mediaRefs, store }) {
    const dims = resolveSourceDims(mediaRefs, store);
    if (dims && graph["13"]) {
      graph["13"].inputs.width = floor32(dims.width);
      graph["13"].inputs.height = floor32(dims.height);
    }
    return graph;
  },
  // execute(ctx) — optional full multi-step orchestration with AbortSignal
  // onOutput(artifact, entry, ctx) — optional output metadata enrichment
  // routes / registerRoutes(router, ctx) — mounted under /api/apps/<id>/ext/*
});
```

### Exported Helpers (`#studio/sdk`)

- `defineServerExtension(ext)` — typed extension wrapper.
- `resolveSourceDims(mediaRefs, store)` — resolves base/source image dimensions from ref metadata, upload row, or file header bytes.
- `floor32(n)`, `round32(n)` — dimension alignment helpers (minimum 256 px).
- `readImageDimensions(bytes, mimeType)` — fast PNG/JPEG/WebP/MP4 dimension parser.
- `executeOutpaintJob(ctx, opts)` — shared Pillow canvas padding + ComfyUI run + feather/tone-match stitch pipeline.
- `setLoraGalleryFirstStrength(graph, nodeId, strength, loraName)` — helper for fixed-LoRA workflows using `LeonLoraGallery`.

### Error Isolation

Extension load failures, validation exceptions, and route errors are isolated into that app's diagnostics (`server_extension_error`) so broken apps never crash the Studio server or affect sibling apps.

## Frontend Extensions (`ui.tsx`)

Import from `@studio/sdk`. Vite automatically discovers `apps/*/ui.tsx` and `apps/*/ui/index.tsx` via `import.meta.glob` (and intentionally does **not** bundle `examples/apps/*/ui.tsx`).

```tsx
import { defineUIExtension, extFetch, GalleryByDate, type ExtensionWorkspaceProps } from "@studio/sdk";

function CustomWorkspace(props: ExtensionWorkspaceProps) {
  return <GalleryByDate {...props} onSelectOutput={props.onOpenPreview} />;
}

export default defineUIExtension({
  Workspace: CustomWorkspace,
  hideDefaultComposer: false,
  // ComposerSlot, InspectorSlot, PreviewTab, previewTabLabel
});
```

### Available Slots

- `Workspace` — replaces the center stage while keeping Rail, QueueDock, PreviewModal, and SettingsModal.
- `ComposerSlot` — adds custom controls inside the standard Composer.
- `InspectorSlot` — adds a section inside the advanced parameters popover.
- `PreviewTab` + `previewTabLabel` — adds an interactive view inside `PreviewModal` (e.g. equirectangular 360° viewer).

All slots render inside `ExtensionErrorBoundary`.

### Exported UI Primitives (`@studio/sdk`)

`api`, `extFetch`, `AudioCard`, `CompareOverlay`, `GalleryByDate`, `MediaSourcePicker`, `PromptEditor`, `RangeSlider`, `VideoPlayer`, `VideoThumb`, plus `JobRecord`, `MediaRef`, `OutputArtifact`, `StudioApp` types.
