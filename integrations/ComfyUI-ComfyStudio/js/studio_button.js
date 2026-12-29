import { app } from "../../scripts/app.js";

let studioPort = 3100;

function getStudioUrl() {
  const host = window.location.hostname || "127.0.0.1";
  const protocol = window.location.protocol === "https:" ? "https:" : "http:";
  return `${protocol}//${host}:${studioPort}/`;
}

function getStudioOrigin() {
  return new URL(getStudioUrl()).origin;
}

const OVERLAY_ID = "comfystudio-overlay";

let overlay = null;
let iframe = null;
let statusEl = null;
let pollTimer = null;
let loadedOnce = false;

function ensureStyles() {
  if (document.getElementById("comfystudio-style")) return;
  const style = document.createElement("style");
  style.id = "comfystudio-style";
  style.textContent = `
    #${OVERLAY_ID} {
      position: fixed;
      inset: 0;
      z-index: 99990;
      display: none;
      flex-direction: column;
      background: #0d0b0a;
      color: #ebdbb2;
      font-family: Manrope, Inter, system-ui, -apple-system, sans-serif;
    }
    #${OVERLAY_ID}.open {
      display: flex;
    }
    #${OVERLAY_ID}.cs-ready .cs-bar {
      display: none;
    }
    #${OVERLAY_ID} .cs-bar {
      height: 38px;
      flex: none;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 12px;
      background: #151210;
      border-bottom: 1px solid rgba(232, 224, 212, 0.12);
      font-size: 12px;
      user-select: none;
    }
    #${OVERLAY_ID} .cs-brand {
      display: flex;
      align-items: center;
      gap: 8px;
      font-weight: 600;
      letter-spacing: 0.01em;
    }
    #${OVERLAY_ID} .cs-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #a9c292;
      box-shadow: 0 0 8px rgba(169, 194, 146, 0.55);
    }
    #${OVERLAY_ID} .cs-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    #${OVERLAY_ID} .cs-btn {
      appearance: none;
      border: 1px solid rgba(232, 224, 212, 0.16);
      background: rgba(25, 22, 19, 0.9);
      color: #e8e0d4;
      border-radius: 999px;
      padding: 5px 12px;
      font: inherit;
      font-size: 11.5px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      transition: background 0.15s, border-color 0.15s;
    }
    #${OVERLAY_ID} .cs-btn:hover {
      background: rgba(38, 33, 29, 0.95);
      border-color: rgba(169, 194, 146, 0.45);
    }
    #${OVERLAY_ID} .cs-btn.primary {
      background: rgba(169, 194, 146, 0.18);
      color: #a9c292;
      border-color: rgba(169, 194, 146, 0.45);
      font-weight: 600;
    }
    #${OVERLAY_ID} .cs-stage {
      position: relative;
      flex: 1;
      min-height: 0;
      background: #0d0b0a;
    }
    #${OVERLAY_ID} iframe {
      width: 100%;
      height: 100%;
      border: 0;
      display: block;
      background: #0d0b0a;
    }
    #${OVERLAY_ID} .cs-wait {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      background: #0d0b0a;
      color: #a89984;
      font-size: 13px;
    }
    #${OVERLAY_ID} .cs-wait.hidden {
      display: none;
    }
  `;
  document.head.appendChild(style);
}

function buildOverlay() {
  if (overlay) return overlay;
  ensureStyles();

  overlay = document.createElement("div");
  overlay.id = OVERLAY_ID;
  overlay.innerHTML = `
    <div class="cs-bar">
      <div class="cs-brand">
        <span class="cs-dot"></span>
        <span>ComfyStudio</span>
        <span class="cs-status" style="color:#928374;font-weight:400;"></span>
      </div>
      <div class="cs-actions">
        <button type="button" class="cs-btn" data-act="reload" title="Recarregar Studio">Recarregar</button>
        <button type="button" class="cs-btn" data-act="external" title="Abrir em nova aba">Nova aba</button>
        <button type="button" class="cs-btn primary" data-act="close">Voltar ao ComfyUI</button>
      </div>
    </div>
    <div class="cs-stage">
      <div class="cs-wait">
        <span class="cs-wait-msg">Iniciando ComfyStudio...</span>
        <button type="button" class="cs-btn" data-act="retry" hidden>Tentar novamente</button>
      </div>
      <iframe allow="clipboard-read; clipboard-write; fullscreen"></iframe>
    </div>
  `;

  iframe = overlay.querySelector("iframe");
  statusEl = overlay.querySelector(".cs-status");
  const waitEl = overlay.querySelector(".cs-wait");
  const retryBtn = overlay.querySelector('[data-act="retry"]');

  iframe.addEventListener("load", () => {
    if (iframe.src && iframe.src !== "about:blank") {
      waitEl.classList.add("hidden");
    }
  });

  overlay.querySelector('[data-act="close"]').addEventListener("click", closeOverlay);
  overlay.querySelector('[data-act="external"]').addEventListener("click", () => {
    window.open(getStudioUrl(), "_blank", "noopener");
  });
  overlay.querySelector('[data-act="reload"]').addEventListener("click", () => {
    loadedOnce = false;
    overlay.classList.remove("cs-ready");
    ensureServerAndLoad(true);
  });
  retryBtn.addEventListener("click", () => {
    overlay.classList.remove("cs-ready");
    fetch("/api/comfystudio/start", { method: "POST" }).catch(() => {});
    ensureServerAndLoad(true);
  });

  window.addEventListener("message", (ev) => {
    if (ev.source !== iframe.contentWindow || ev.origin !== getStudioOrigin()) return;
    if (ev.data?.type === "comfy-studio:ready") {
      overlay.classList.add("cs-ready");
    } else if (ev.data?.type === "comfy-studio:open-comfyui") {
      closeOverlay();
    }
  });

  document.body.appendChild(overlay);
  return overlay;
}

async function ensureServerAndLoad(forceReload = false) {
  const waitEl = overlay.querySelector(".cs-wait");
  const waitMsg = overlay.querySelector(".cs-wait-msg");
  const retryBtn = overlay.querySelector('[data-act="retry"]');
  clearTimeout(pollTimer);

  try {
    let res = await fetch("/api/comfystudio/status", { cache: "no-store" });
    if (res.status === 404) {
      res = await fetch("/comfystudio/status", { cache: "no-store" });
    }
    const st = await res.json();
    if (typeof st.port === "number" && st.port > 0) {
      studioPort = st.port;
    }
    if (st.running) {
      statusEl.textContent = "• pronto";
      retryBtn.hidden = true;
      if (forceReload || !loadedOnce) {
        overlay.classList.remove("cs-ready");
        waitEl.classList.remove("hidden");
        waitMsg.textContent = "Carregando ComfyStudio...";
        iframe.src = getStudioUrl();
        loadedOnce = true;
      } else {
        waitEl.classList.add("hidden");
      }
      return;
    }

    overlay.classList.remove("cs-ready");
    if (!st.starting && !st.port_open) {
      fetch("/api/comfystudio/start", { method: "POST" }).catch(() => {});
    }
    statusEl.textContent = st.error ? "• erro" : "• iniciando...";
    waitEl.classList.remove("hidden");
    waitMsg.textContent = st.error
      ? `Erro ao iniciar ComfyStudio: ${st.error}`
      : "Iniciando servidor local do ComfyStudio...";
    retryBtn.hidden = !st.error;
  } catch {
    statusEl.textContent = "• aguardando...";
  }

  if (overlay.classList.contains("open")) {
    pollTimer = setTimeout(() => ensureServerAndLoad(false), 600);
  }
}

function openOverlay() {
  buildOverlay();
  overlay.classList.add("open");
  ensureServerAndLoad(false);
}

function closeOverlay() {
  if (!overlay) return;
  clearTimeout(pollTimer);
  overlay.classList.remove("open");
}

function toggleOverlay() {
  if (overlay && overlay.classList.contains("open")) {
    closeOverlay();
  } else {
    openOverlay();
  }
}

app.registerExtension({
  name: "ComfyStudio.LauncherButton",
  actionBarButtons: [
    {
      icon: "icon-[lucide--hexagon]",
      label: "ComfyStudio",
      tooltip: "Abrir / Fechar ComfyStudio",
      onClick: toggleOverlay,
    },
  ],
});
