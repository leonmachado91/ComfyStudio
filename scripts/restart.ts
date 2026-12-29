import { execFileSync } from "node:child_process";

const STUDIO_PORT = Number(process.env.COMFYSTUDIO_PORT ?? 3100);
const COMFY_URL = (process.env.COMFYUI_URL ?? "http://127.0.0.1:8190").replace(/\/+$/, "");
const STUDIO_PING = `http://127.0.0.1:${STUDIO_PORT}/api/ping`;
const IS_WSL = process.platform === "linux";

async function tryPluginRestart(): Promise<boolean> {
  try {
    const res = await fetch(`${COMFY_URL}/api/comfystudio/restart`, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 404 || res.status === 405) return false;
    const data = (await res.json()) as { restarted?: boolean; error?: string };
    if (data.restarted) return true;
    if (data.error) throw new Error(data.error);
    return false;
  } catch {
    return false;
  }
}

function stopLoopbackStudioNode(): number[] {
  const psScript = `
$pids = @(
  Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort ${STUDIO_PORT} -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique
)
$stopped = @()
foreach ($procId in $pids) {
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$procId" -ErrorAction SilentlyContinue
  if (-not $proc) { continue }
  $isStudioNode = ($proc.Name -ieq 'node.exe') -and ($proc.CommandLine -match 'ComfyStudio[\\\\/]server[\\\\/]index\\.ts')
  if (-not $isStudioNode) {
    Write-Error "Refusing to stop non-ComfyStudio listener PID $procId ($($proc.Name)): $($proc.CommandLine)"
    exit 2
  }
  Stop-Process -Id $procId -Force -ErrorAction Stop
  $stopped += $procId
}
$stopped | ConvertTo-Json -Compress
`.trim();

  const psExe = IS_WSL
    ? "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe"
    : "powershell.exe";
  const out = execFileSync(psExe, ["-NoProfile", "-Command", psScript], {
    encoding: "utf8",
  }).trim();
  if (!out) return [];
  const parsed = JSON.parse(out) as number | number[];
  return Array.isArray(parsed) ? parsed : [parsed];
}

async function waitForPortFree(timeoutMs = 5_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await fetch(STUDIO_PING, { signal: AbortSignal.timeout(300) });
      await new Promise((r) => setTimeout(r, 150));
    } catch {
      return;
    }
  }
}

async function startViaPlugin(): Promise<void> {
  const res = await fetch(`${COMFY_URL}/api/comfystudio/start`, {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`POST ${COMFY_URL}/api/comfystudio/start failed with HTTP ${res.status}`);
  }
  const body = await res.text();
  process.stdout.write(`${body}\n`);
}

async function waitForReady(timeoutMs = 15_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(STUDIO_PING, { signal: AbortSignal.timeout(500) });
      if (res.ok) return;
    } catch {
      // still starting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`ComfyStudio did not answer ${STUDIO_PING} within ${timeoutMs}ms.`);
}

const restartedByPlugin = await tryPluginRestart();
if (!restartedByPlugin) {
  const stopped = stopLoopbackStudioNode();
  if (stopped.length > 0) {
    process.stdout.write(`Stopped ComfyStudio loopback node PID(s): ${stopped.join(", ")}\n`);
  }
  await waitForPortFree();
  await startViaPlugin();
}
await waitForReady();
process.stdout.write(`ComfyStudio ready on http://127.0.0.1:${STUDIO_PORT}\n`);
