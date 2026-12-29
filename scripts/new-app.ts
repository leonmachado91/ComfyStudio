import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PROJECT_ROOT } from "../server/config.ts";
import type { AppGroup, AppLayout, AppManifest, OutputKind } from "../server/types.ts";

type TemplateKind = "basic" | "workspace" | "fullstack";

interface ParsedArgs {
  id: string;
  name?: string;
  template: TemplateKind;
  group: AppGroup;
  outputKind: OutputKind;
  layout?: AppLayout;
  workflowPath?: string;
  dryRun: boolean;
}

const VALID_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VALID_GROUPS = new Set<AppGroup>([
    "image-gen",
    "image-edit",
    "image-upscale",
    "image-outpaint",
    "video",
    "upscale",
    "audio",
    "standalone",
]);
const VALID_TEMPLATES = new Set<TemplateKind>(["basic", "workspace", "fullstack"]);
const VALID_OUTPUT_KINDS = new Set<OutputKind>(["image", "video", "audio"]);

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags = new Map<string, string>();
  for (const arg of argv) {
    if (arg === "--dry-run") {
      flags.set("dry-run", "true");
    } else if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq > 0) {
        flags.set(arg.slice(2, eq), arg.slice(eq + 1));
      } else {
        flags.set(arg.slice(2), "true");
      }
    } else {
      positional.push(arg);
    }
  }

  const id = (positional[0] ?? "").trim();
  if (!VALID_ID.test(id)) {
    throw new Error(
      "Uso: npm run new:app -- <id> [--template=basic|workspace|fullstack] [--group=standalone] [--name='Meu App'] [--workflow=path] [--dry-run]",
    );
  }
  const template = (flags.get("template") ?? "basic") as TemplateKind;
  if (!VALID_TEMPLATES.has(template)) {
    throw new Error(`Template inválido '${template}'. Use: basic, workspace ou fullstack.`);
  }
  const group = (flags.get("group") ?? "standalone") as AppGroup;
  if (!VALID_GROUPS.has(group)) {
    throw new Error(`Grupo inválido '${group}'.`);
  }
  const outputKind = (flags.get("output") ?? "image") as OutputKind;
  if (!VALID_OUTPUT_KINDS.has(outputKind)) {
    throw new Error(`Output kind inválido '${outputKind}'.`);
  }
  return {
    id,
    name: flags.get("name")?.trim(),
    template,
    group,
    outputKind,
    layout: (flags.get("layout") as AppLayout | undefined) ?? (template === "basic" ? "default" : "workspace"),
    workflowPath: flags.get("workflow")?.trim(),
    dryRun: flags.get("dry-run") === "true",
  };
}

function titleFromId(id: string): string {
  return id
    .split("-")
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

function buildWorkflowJson(id: string, workflowPath?: string): string {
  if (workflowPath) {
    const abs = path.resolve(workflowPath);
    if (!fs.existsSync(abs)) throw new Error(`Workflow não encontrado: ${abs}`);
    return fs.readFileSync(abs, "utf8");
  }
  const placeholder = {
    "1": {
      class_type: "CLIPTextEncode",
      inputs: {
        text: "placeholder prompt",
      },
      _meta: { title: "Prompt" },
    },
    "2": {
      class_type: "SaveImage",
      inputs: {
        images: ["1", 0],
        filename_prefix: `comfystudio/${id}_`,
      },
      _meta: { title: "Save Output" },
    },
  };
  return `${JSON.stringify(placeholder, null, 2)}\n`;
}

function buildUiTemplate(id: string, name: string): string {
  return `import { defineUIExtension, extFetch, GalleryByDate, type ExtensionWorkspaceProps } from "@studio/sdk";
import { useEffect, useState } from "react";

function ${id.replace(/[^a-zA-Z0-9]/g, "") || "Custom"}Workspace({
  app,
  appsById,
  outputs,
  activeJobs,
  failedJobs,
  onOpenPreview,
  onToggleFavorite,
  onCancelJob,
  onRetryJob,
}: ExtensionWorkspaceProps) {
  const [info, setInfo] = useState<string>("");

  useEffect(() => {
    let alive = true;
    extFetch<{ ok?: boolean; appId?: string }>(app.id, "info")
      .then((res) => {
        if (alive && res.appId) setInfo(res.appId);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [app.id]);

  return (
    <GalleryByDate
      outputs={outputs}
      activeJobs={activeJobs}
      failedJobs={failedJobs}
      appsById={appsById}
      emptyTitle={info ? \`${name} (\${info})\` : ${JSON.stringify(name)}}
      emptyText={app.description}
      onSelectOutput={(output) => onOpenPreview(output, outputs)}
      onToggleFavorite={onToggleFavorite}
      onCancelJob={onCancelJob}
      onRetryJob={onRetryJob}
    />
  );
}

export default defineUIExtension({
  Workspace: ${id.replace(/[^a-zA-Z0-9]/g, "") || "Custom"}Workspace,
});
`;
}

function buildServerTemplate(id: string): string {
  return `import { defineServerExtension } from "../../server/extensions/sdk.ts";

export default defineServerExtension({
  async validate({ app }) {
    if (!app.graph || Object.keys(app.graph).length === 0) {
      return [
        {
          level: "error",
          code: "workflow_empty",
          message: "Grafo vazio em ${id}.",
        },
      ];
    }
    return [];
  },

  async prepareGraph({ graph }) {
    return graph;
  },

  registerRoutes(router, ctx) {
    router.get("/info", (_req, res) => {
      res.json(200, { ok: true, appId: ctx.app.manifest.id });
    });
  },
});
`;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const appDir = path.join(PROJECT_ROOT, "apps", args.id);
  if (!args.dryRun && fs.existsSync(appDir)) {
    throw new Error(`Diretório já existe: ${appDir}`);
  }

  const displayName = args.name || titleFromId(args.id);
  const workflowRaw = buildWorkflowJson(args.id, args.workflowPath);
  const sha256 = crypto.createHash("sha256").update(workflowRaw).digest("hex");

  const manifest: AppManifest = {
    id: args.id,
    name: displayName,
    short_name: displayName,
    description: `Experiência personalizada (${args.template}) gerada por new:app.`,
    group: args.group,
    zone: args.group === "standalone" ? "shelf" : "catalog",
    workflow: "workflow.api.json",
    workflow_sha256: sha256,
    output_kind: args.outputKind,
    output_nodes: ["2"],
    modules: [
      { id: "prompt", kind: "prompt", label: "Prompt" },
      { id: "quantity", kind: "quantity", label: "Quantidade" },
    ],
    params: [
      {
        key: "prompt",
        module: "prompt",
        type: "string",
        label: "Prompt",
        section: "composer",
        default: "",
        draft_key: "prompt",
        required: true,
      },
      {
        key: "quantity",
        module: "quantity",
        type: "integer",
        label: "Quantidade",
        section: "composer",
        default: 1,
        min: 1,
        max: 4,
        step: 1,
      },
    ],
    bindings: [
      { param: "prompt", node: "1", field: "text", expected_type: "STRING" },
    ],
    ...(args.template === "workspace" || args.template === "fullstack"
      ? {
          ui_entry: "ui.tsx",
          layout: args.layout ?? "workspace",
        }
      : {}),
    ...(args.template === "fullstack"
      ? {
          server_entry: "server.ts",
        }
      : {}),
  };

  const files: Array<{ rel: string; content: string }> = [
    { rel: "manifest.json", content: `${JSON.stringify(manifest, null, 2)}\n` },
    { rel: "workflow.api.json", content: workflowRaw },
  ];
  if (args.template === "workspace" || args.template === "fullstack") {
    files.push({ rel: "ui.tsx", content: buildUiTemplate(args.id, displayName) });
  }
  if (args.template === "fullstack") {
    files.push({ rel: "server.ts", content: buildServerTemplate(args.id) });
  }

  if (args.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          appDir,
          files: files.map((f) => ({ path: path.join("apps", args.id, f.rel), bytes: Buffer.byteLength(f.content) })),
          manifest,
        },
        null,
        2,
      ),
    );
    return;
  }

  fs.mkdirSync(appDir, { recursive: true });
  for (const file of files) {
    fs.writeFileSync(path.join(appDir, file.rel), file.content, "utf8");
  }
  console.log(`Criado app '${args.id}' em ${appDir} (${files.map((f) => f.rel).join(", ")}).`);
}

main();
