import {
  Download,
  ExternalLink,
  Heart,
  Lock,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import type { HfModelDetail, HfModelSummary, LoraCategory, LoraFavorite, LoraItem } from "../types";
import {
  CATEGORIES_LIST,
  FAMILIES_LIST,
  formatCompactNumber,
  formatFileSize,
  inferFamilyFromCivitaiBase,
} from "./loraUtils";

interface HfDetailModalProps {
  repo: HfModelSummary;
  localMatch?: LoraItem;
  isFavorite?: boolean;
  onToggleFavorite?: (payload: Omit<Partial<LoraFavorite>, "createdAt"> & { label: string }) => void;
  onClose: () => void;
  onError: (msg: string) => void;
  onStartDownload: (payload: {
    fileName: string;
    downloadUrl: string;
    baseFamily?: string;
    category?: LoraCategory;
    replaceRelativeName?: string;
    previewUrl?: string | null;
    metadata?: Record<string, unknown>;
  }) => Promise<void>;
}

export function HfDetailModal({
  repo,
  localMatch,
  isFavorite = false,
  onToggleFavorite,
  onClose,
  onError,
  onStartDownload,
}: HfDetailModalProps) {
  const [detail, setDetail] = useState<HfModelDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedFileIdx, setSelectedFileIdx] = useState(0);
  const [mediaIdx, setMediaIdx] = useState(0);
  const [dlFamily, setDlFamily] = useState(() =>
    localMatch?.baseFamily ?? inferFamilyFromCivitaiBase(repo.baseModel),
  );
  const [dlCategory, setDlCategory] = useState<LoraCategory>(
    () => localMatch?.category ?? "style",
  );

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setSelectedFileIdx(0);
    setMediaIdx(0);
    api
      .hfRepoDetail(repo.id)
      .then((res) => {
        if (!alive) return;
        setDetail(res.model);
        if (!localMatch && res.model.baseModel) {
          setDlFamily(inferFamilyFromCivitaiBase(res.model.baseModel));
        }
      })
      .catch((err) => {
        if (alive) onError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [repo.id, localMatch, onError]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const gallery = useMemo(() => detail?.images ?? (repo.previewUrl ? [{ url: repo.previewUrl, type: "image" as const }] : []), [detail, repo.previewUrl]);
  const safeIdx = gallery.length > 0 ? Math.min(mediaIdx, gallery.length - 1) : 0;
  const activeMedia = gallery[safeIdx] ?? null;
  const files = detail?.files ?? [];
  const selectedFile = files[selectedFileIdx] ?? files[0] ?? null;

  const handleInstall = async () => {
    if (!selectedFile) {
      onError("Nenhum arquivo .safetensors encontrado neste repositório.");
      return;
    }
    const baseName = selectedFile.rfilename.split("/").pop() || selectedFile.rfilename;
    await onStartDownload({
      fileName: baseName,
      downloadUrl: selectedFile.downloadUrl,
      baseFamily: dlFamily,
      category: dlCategory,
      replaceRelativeName: localMatch?.name,
      previewUrl: detail?.previewUrl ?? repo.previewUrl,
      metadata: {
        model_name: localMatch?.label || repo.id.split("/")[1] || repo.id,
        base_model: detail?.baseModel || repo.baseModel || dlFamily,
        base_family: dlFamily,
        category: dlCategory,
        catalog_hidden: dlCategory === "technical",
        description: (detail?.readme || "").slice(0, 1200),
        trained_words: detail?.trainedWords ?? localMatch?.trainedWords ?? [],
        sample_urls: (detail?.images ?? []).filter((i) => i.type === "image").map((i) => i.url),
        sample_media: detail?.images ?? [],
        source: "huggingface",
        huggingface: {
          repo_id: repo.id,
          filename: selectedFile.rfilename,
          revision: "main",
          latest_revision: detail?.sha || null,
          latest_sha256: selectedFile.sha256 ?? null,
          latest_download_url: selectedFile.downloadUrl,
          url: `https://huggingface.co/${repo.id}`,
          author: repo.author,
          downloads: detail?.downloads ?? repo.downloads,
          likes: detail?.likes ?? repo.likes,
          tags: detail?.tags ?? repo.tags,
          gated: repo.gated,
          update_available: false,
          last_checked_at: new Date().toISOString(),
        },
      },
    });
  };

  return createPortal(
    <div className="modal-backdrop lora-modal-backdrop" onClick={onClose}>
      <div
        className="lora-detail-modal surface"
        role="dialog"
        aria-modal="true"
        aria-label={repo.id}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ldm-media">
          {activeMedia ? (
            <div className="ldm-stage">
              {activeMedia.type === "video" ? (
                <video
                  key={activeMedia.url}
                  src={activeMedia.url}
                  controls
                  loop
                  autoPlay
                  muted
                  playsInline
                  className="ldm-main-media"
                />
              ) : (
                <img src={activeMedia.url} alt={repo.id} className="ldm-main-media" />
              )}
              <div className="ldm-stage-bar">
                <span className="lora-pill is-hf">Hugging Face</span>
                <span className="lora-pill">
                  {safeIdx + 1} / {gallery.length}
                </span>
              </div>
            </div>
          ) : (
            <div className="ldm-stage ldm-empty">
              <span>{loading ? "Carregando repositório…" : "Sem imagem de preview no repo"}</span>
            </div>
          )}

          {gallery.length > 1 && (
            <div className="ldm-strip">
              {gallery.map((m, idx) => (
                <button
                  key={m.url}
                  type="button"
                  className={`ldm-thumb ${idx === safeIdx ? "active" : ""}`}
                  onClick={() => setMediaIdx(idx)}
                >
                  {m.type === "video" ? (
                    <video src={`${m.url}#t=0.05`} muted preload="metadata" />
                  ) : (
                    <img src={m.url} alt="" />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="ldm-info">
          <header className="ldm-head">
            <div className="ldm-head-text">
              <h2 className="ldm-title">{repo.id}</h2>
              <div className="ldm-sub">
                <span>@{repo.author}</span>
                <span>
                  <Download size={12} /> {formatCompactNumber(detail?.downloads ?? repo.downloads)}
                </span>
                <span>
                  <Heart size={12} /> {formatCompactNumber(detail?.likes ?? repo.likes)}
                </span>
                {repo.gated && (
                  <span style={{ color: "#fabd2f" }}>
                    <Lock size={11} /> Gated
                  </span>
                )}
              </div>
            </div>
            <div className="ldm-head-actions">
              {onToggleFavorite && (
                <button
                  type="button"
                  className={`icon-chip ${isFavorite ? "active" : ""}`}
                  title={isFavorite ? "Remover dos favoritos" : "Favoritar (mantém salvo mesmo se excluir do disco)"}
                  aria-label={isFavorite ? "Remover dos favoritos" : "Favoritar repositório"}
                  onClick={() =>
                    onToggleFavorite({
                      source: "huggingface",
                      hfRepo: repo.id,
                      hfFilename: selectedFile?.rfilename ?? null,
                      localName: localMatch?.name ?? null,
                      label: repo.id.split("/")[1] || repo.id,
                      baseModel: detail?.baseModel || repo.baseModel || null,
                      baseFamily: dlFamily,
                      category: dlCategory,
                      creator: repo.author || null,
                      description: (detail?.readme || "").slice(0, 1200) || null,
                      trainedWords: detail?.trainedWords ?? [],
                      previewUrl: detail?.previewUrl ?? repo.previewUrl ?? null,
                      sourceUrl: `https://huggingface.co/${repo.id}`,
                      downloadUrl: selectedFile?.downloadUrl ?? null,
                      fileName: selectedFile?.rfilename.split("/").pop() ?? null,
                      fileSizeBytes: selectedFile?.sizeBytes ?? null,
                    })
                  }
                >
                  <Heart size={14} fill={isFavorite ? "currentColor" : "none"} />
                </button>
              )}
              <a
                href={`https://huggingface.co/${repo.id}`}
                target="_blank"
                rel="noreferrer"
                className="icon-chip"
                title="Abrir no Hugging Face"
                aria-label="Abrir no Hugging Face"
              >
                <ExternalLink size={14} />
              </a>
              <button type="button" className="icon-chip" onClick={onClose} aria-label="Fechar">
                <X size={15} />
              </button>
            </div>
          </header>

          <div className="ldm-scroll">
            <div className="lora-meta-strip">
              <span className="lora-pill is-hf">Hugging Face</span>
              {localMatch && <span className="lora-pill is-local">Vinculado localmente</span>}
              {(detail?.baseModel || repo.baseModel) && (
                <span className="pill pill-sm">{detail?.baseModel || repo.baseModel}</span>
              )}
            </div>

            <div className="ldm-section">
              <span className="meta-k">
                Arquivos do repositório ({files.length}){loading ? " · carregando…" : ""}
              </span>
              {files.length === 0 && !loading ? (
                <div className="queue-sub">Nenhum arquivo .safetensors encontrado.</div>
              ) : (
                <div className="ldm-versions" style={{ maxHeight: 180, overflowY: "auto" }}>
                  {files.map((f, idx) => (
                    <button
                      key={f.rfilename}
                      type="button"
                      className={`ldm-ver-pill ${idx === selectedFileIdx ? "active" : ""}`}
                      onClick={() => setSelectedFileIdx(idx)}
                      style={{ width: "100%" }}
                    >
                      <span style={{ wordBreak: "break-all", textAlign: "left" }}>{f.rfilename}</span>
                      <small>{f.sizeBytes ? formatFileSize(f.sizeBytes) : "tamanho desconhecido"}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="ldm-dest-grid">
              <label className="field-row">
                <span className="meta-k">Família</span>
                <select className="text-input" value={dlFamily} onChange={(e) => setDlFamily(e.target.value)}>
                  {FAMILIES_LIST.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field-row">
                <span className="meta-k">Categoria</span>
                <select
                  className="text-input"
                  value={dlCategory}
                  onChange={(e) => setDlCategory(e.target.value as LoraCategory)}
                >
                  {CATEGORIES_LIST.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="ldm-section">
              <span className="meta-k">README</span>
              <pre className="ldm-readme-pre">
                {detail?.readme || (loading ? "Carregando…" : "Sem README no repositório.")}
              </pre>
            </div>
          </div>

          <footer className="ldm-foot">
            <button
              type="button"
              className="primary-btn"
              style={{ flex: 1 }}
              disabled={!selectedFile || loading}
              onClick={() => void handleInstall()}
            >
              <Download size={15} />
              <span>
                {localMatch
                  ? "Baixar e substituir versão local"
                  : `Baixar para ${dlFamily}/${dlCategory}`}
              </span>
            </button>
          </footer>
        </div>
      </div>
    </div>,
    document.body,
  );
}
