"""ComfyUI-ComfyStudio Integration & Lifecycle Manager (Windows-native, zero WSL).

- Auto-starts ComfyStudio directly on Windows Node 24 when ComfyUI Desktop launches.
- Passes ComfyUI's live URL and model/lora paths via env.
- Tears down the Node server cleanly when ComfyUI exits (Windows Job Object KILL_ON_JOB_CLOSE + atexit).
- Registers top-bar button and integrated fullscreen overlay inside ComfyUI.
"""
from __future__ import annotations

import asyncio
import atexit
import ctypes
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from ctypes import wintypes
from pathlib import Path

from aiohttp import web
import folder_paths
from server import PromptServer

WEB_DIRECTORY = "./js"
NODE_CLASS_MAPPINGS: dict = {}
NODE_DISPLAY_NAME_MAPPINGS: dict = {}

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]

STUDIO_PORT = int(os.environ.get("COMFYSTUDIO_PORT", "3100"))
STUDIO_URL = f"http://127.0.0.1:{STUDIO_PORT}/"

_proc: subprocess.Popen | None = None
_job_handle = None
_lock = threading.Lock()
_last_error: str | None = None


def resolve_studio_root(env: dict[str, str] | None = None) -> str:
    src = env if env is not None else os.environ
    explicit = src.get("COMFYSTUDIO_ROOT", "").strip()
    if explicit:
        return explicit
    # If symlinked or placed under <ComfyStudio>/integrations/ComfyUI-ComfyStudio, derive root automatically.
    resolved = Path(__file__).resolve()
    if len(resolved.parents) >= 3 and (resolved.parents[2] / "server" / "index.ts").is_file():
        return str(resolved.parents[2])
    raise FileNotFoundError(
        "COMFYSTUDIO_ROOT is not set. Point COMFYSTUDIO_ROOT to your ComfyStudio folder "
        "(or symlink integrations/ComfyUI-ComfyStudio into ComfyUI/custom_nodes/)."
    )


def resolve_node_exe(env: dict[str, str] | None = None) -> str:
    src = env if env is not None else os.environ
    override = src.get("COMFYSTUDIO_NODE", "").strip()
    if override and Path(override).is_file():
        return override
    found = shutil.which("node")
    if found:
        return found
    fallback = r"C:\Program Files\nodejs\node.exe"
    if Path(fallback).is_file():
        return fallback
    raise FileNotFoundError(r"Node.js (>=24) not found on PATH or C:\Program Files\nodejs\node.exe")


def build_launch_cmd(node_exe: str, studio_root: str) -> list[str]:
    entry = str(Path(studio_root) / "server" / "index.ts")
    return [node_exe, entry]


def build_launch_env(base_env: dict[str, str] | None = None) -> dict[str, str]:
    env = dict(os.environ if base_env is None else base_env)
    ps = getattr(PromptServer, "instance", None)
    comfy_port = getattr(ps, "port", 8190) or 8190
    lora_dirs = folder_paths.get_folder_paths("loras") or []
    env["COMFYSTUDIO_PORT"] = str(STUDIO_PORT)
    env["COMFYSTUDIO_HOST"] = "127.0.0.1"
    env["COMFYUI_URL"] = f"http://127.0.0.1:{comfy_port}"
    env["COMFYSTUDIO_PYTHON"] = sys.executable
    if lora_dirs:
        env["COMFYUI_LORAS_DIR"] = str(lora_dirs[0])
        env.setdefault("COMFYUI_MODELS_DIR", str(Path(lora_dirs[0]).parent))
    return env


_DIRECT_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _is_http_ready() -> bool:
    for suffix in ("api/ping", "api/apps"):
        try:
            req = urllib.request.Request(f"{STUDIO_URL}{suffix}", method="GET")
            with _DIRECT_OPENER.open(req, timeout=0.6) as resp:
                if resp.status == 200:
                    return True
        except urllib.error.HTTPError as err:
            if err.code == 404:
                continue
            return False
        except Exception:
            return False
    return False


def _is_port_in_use(port: int, host: str = "127.0.0.1") -> bool:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.settimeout(0.25)
            return sock.connect_ex((host, port)) == 0
    except OSError:
        return False


def _create_kill_on_close_job():
    if sys.platform != "win32":
        return None
    try:
        windll = getattr(ctypes, "windll", None)
        if not windll:
            return None
        kernel32 = windll.kernel32

        class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
            _fields_ = [
                ("PerProcessUserTimeLimit", wintypes.LARGE_INTEGER),
                ("PerJobUserTimeLimit", wintypes.LARGE_INTEGER),
                ("LimitFlags", wintypes.DWORD),
                ("MinimumWorkingSetSize", ctypes.c_size_t),
                ("MaximumWorkingSetSize", ctypes.c_size_t),
                ("ActiveProcessLimit", wintypes.DWORD),
                ("Affinity", ctypes.c_size_t),
                ("PriorityClass", wintypes.DWORD),
                ("SchedulingClass", wintypes.DWORD),
            ]

        class IO_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("ReadOperationCount", ctypes.c_uint64),
                ("WriteOperationCount", ctypes.c_uint64),
                ("OtherOperationCount", ctypes.c_uint64),
                ("ReadTransferCount", ctypes.c_uint64),
                ("WriteTransferCount", ctypes.c_uint64),
                ("OtherTransferCount", ctypes.c_uint64),
            ]

        class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
            _fields_ = [
                ("BasicLimitInformation", JOBOBJECT_BASIC_LIMIT_INFORMATION),
                ("IoCounters", IO_COUNTERS),
                ("ProcessMemoryLimit", ctypes.c_size_t),
                ("JobMemoryLimit", ctypes.c_size_t),
                ("PeakProcessMemoryLimit", ctypes.c_size_t),
                ("PeakJobMemoryLimit", ctypes.c_size_t),
            ]

        job = kernel32.CreateJobObjectW(None, None)
        if not job:
            return None

        info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
        info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        ok = kernel32.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info))
        return job if ok else None
    except Exception:
        return None


def _start_studio() -> dict:
    global _proc, _job_handle, _last_error
    with _lock:
        if _proc is not None and _proc.poll() is None:
            return {"started": False, "already_running": _is_http_ready(), "starting": True}

        if _is_http_ready():
            print(f"[ComfyUI-ComfyStudio] Already ready on {STUDIO_URL}")
            return {"started": False, "already_running": True}

        if _is_port_in_use(STUDIO_PORT):
            return {"started": False, "already_running": False, "starting": True}

        CREATE_NO_WINDOW = 0x08000000
        try:
            studio_root = resolve_studio_root()
            node_exe = resolve_node_exe()
            cmd = build_launch_cmd(node_exe, studio_root)
            env = build_launch_env()
            log_dir = Path(studio_root) / "data"
            log_dir.mkdir(parents=True, exist_ok=True)
            log_file = open(log_dir / "studio-desktop.log", "a", encoding="utf-8")
            _proc = subprocess.Popen(
                cmd,
                cwd=studio_root,
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=log_file,
                stderr=log_file,
                creationflags=CREATE_NO_WINDOW if sys.platform == "win32" else 0,
            )
            log_file.close()
            _job_handle = _create_kill_on_close_job()
            proc_handle = getattr(_proc, "_handle", None)
            windll = getattr(ctypes, "windll", None)
            if _job_handle and proc_handle and windll:
                windll.kernel32.AssignProcessToJobObject(_job_handle, int(proc_handle))
            _last_error = None
            print(f"[ComfyUI-ComfyStudio] Started native Windows server (PID: {_proc.pid})")
            return {"started": True, "pid": _proc.pid}
        except Exception as exc:
            _last_error = str(exc)
            print(f"[ComfyUI-ComfyStudio] Failed to start: {exc}")
            return {"started": False, "error": _last_error}


def _cleanup() -> None:
    global _proc, _job_handle
    with _lock:
        proc = _proc
        _proc = None
        job = _job_handle
        _job_handle = None
    if proc and proc.poll() is None:
        try:
            proc.terminate()
            proc.wait(timeout=3.0)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass
    if job and sys.platform == "win32":
        try:
            windll = getattr(ctypes, "windll", None)
            if windll:
                windll.kernel32.CloseHandle(job)
        except Exception:
            pass


def _restart_studio() -> dict:
    _cleanup()
    for _ in range(30):
        if not _is_port_in_use(STUDIO_PORT):
            break
        time.sleep(0.1)
    if _is_port_in_use(STUDIO_PORT):
        return {
            "restarted": False,
            "started": False,
            "error": f"127.0.0.1:{STUDIO_PORT} is still held by an external process.",
        }
    result = _start_studio()
    return {"restarted": bool(result.get("started")), **result}


routes = PromptServer.instance.routes


@routes.get("/api/comfystudio/status")
async def studio_status(_request: web.Request) -> web.Response:
    ready, port_open = await asyncio.gather(
        asyncio.to_thread(_is_http_ready),
        asyncio.to_thread(_is_port_in_use, STUDIO_PORT),
    )
    owned = _proc is not None and _proc.poll() is None
    return web.json_response(
        {
            "running": ready,
            "port_open": port_open or ready,
            "owned": owned,
            "starting": (owned or port_open) and not ready,
            "url": STUDIO_URL,
            "port": STUDIO_PORT,
            "error": _last_error,
        }
    )


@routes.post("/api/comfystudio/start")
async def studio_start(_request: web.Request) -> web.Response:
    result = await asyncio.to_thread(_start_studio)
    return web.json_response(result)


@routes.post("/api/comfystudio/restart")
async def studio_restart(_request: web.Request) -> web.Response:
    result = await asyncio.to_thread(_restart_studio)
    return web.json_response(result)


atexit.register(_cleanup)
threading.Thread(target=_start_studio, name="comfystudio-autostart", daemon=True).start()
