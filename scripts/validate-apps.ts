import fs from "node:fs";
import path from "node:path";
import { PROJECT_ROOT } from "../server/config.ts";
import { AppRegistry } from "../server/registry.ts";

const args = process.argv.slice(2);
const dirFlag = args.find((a) => a.startsWith("--dir="));
const relDir = dirFlag ? dirFlag.slice("--dir=".length).trim() : "apps";
const targetDir = path.resolve(PROJECT_ROOT, relDir);
const schemaPath = path.join(PROJECT_ROOT, "schema", "app.schema.json");

if (!fs.existsSync(targetDir)) {
  process.stderr.write(`Directory not found: ${targetDir}\n`);
  process.exit(1);
}

const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8")) as {
  properties?: Record<string, unknown>;
  required?: string[];
};
const allowedRootKeys = new Set(Object.keys(schema.properties ?? {}));
const requiredKeys = schema.required ?? [];

const registry = new AppRegistry(targetDir);
const apps = registry.load();
await registry.loadExtensions();

let errors = 0;
let warnings = 0;

for (const app of apps) {
  const rawManifest = JSON.parse(
    fs.readFileSync(path.join(app.dir, "manifest.json"), "utf8"),
  ) as Record<string, unknown>;
  const extraKeys = Object.keys(rawManifest).filter((k) => !allowedRootKeys.has(k));
  const missingKeys = requiredKeys.filter((k) => !(k in rawManifest));

  if (extraKeys.length > 0) {
    process.stderr.write(`[ERROR] ${app.manifest.id}: unknown manifest keys: ${extraKeys.join(", ")}\n`);
    errors += 1;
  }
  if (missingKeys.length > 0) {
    process.stderr.write(`[ERROR] ${app.manifest.id}: missing required keys: ${missingKeys.join(", ")}\n`);
    errors += 1;
  }
  for (const diag of app.diagnostics) {
    if (diag.level === "error") {
      errors += 1;
      process.stderr.write(`[ERROR] ${app.manifest.id}: (${diag.code}) ${diag.message}\n`);
    } else {
      warnings += 1;
      process.stdout.write(`[WARN]  ${app.manifest.id}: (${diag.code}) ${diag.message}\n`);
    }
  }
}

process.stdout.write(
  `Validated ${apps.length} app(s) in ${relDir}: ${errors} error(s), ${warnings} warning(s).\n`,
);
process.exit(errors > 0 ? 1 : 0);
