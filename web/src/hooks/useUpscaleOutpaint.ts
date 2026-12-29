import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { api } from "../api";
import type { ActiveView } from "../components/Rail";
import type { OutpaintPads, OutpaintSource } from "../pages/OutpaintWorkspace";
import type { UpscaleSource } from "../pages/UpscaleWorkspace";
import { pickPreferredApp } from "../state/appOrdering";
import { defaultsForApp } from "../state/draftStore";
import type { LatentCatalog, MediaRef, OutputArtifact, StudioApp, StudioLatentEntry } from "../types";

interface UseUpscaleOutpaintOptions {
  apps: StudioApp[];
  activeView: ActiveView;
  activeApp?: StudioApp;
  setActiveView: (view: ActiveView) => void;
  setActiveAppId: (id: string) => void;
  setValuesByApp: Dispatch<SetStateAction<Record<string, Record<string, unknown>>>>;
  clearPreview: () => void;
  showError: (msg: string) => void;
}

const ZERO_PADS: OutpaintPads = {
  padLeft: 0,
  padRight: 0,
  padTop: 0,
  padBottom: 0,
  rotateDeg: 0,
};

function loadOutpaintDims(url: string, fallbackW = 1024, fallbackH = 1024) {
  return new Promise<{ width: number; height: number }>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || fallbackW, height: img.naturalHeight || fallbackH });
    img.onerror = () => resolve({ width: fallbackW, height: fallbackH });
    img.src = url;
  });
}

export function useUpscaleOutpaint({
  apps,
  activeView,
  activeApp,
  setActiveView,
  setActiveAppId,
  setValuesByApp,
  clearPreview,
  showError,
}: UseUpscaleOutpaintOptions) {
  const [upscaleSource, setUpscaleSource] = useState<UpscaleSource | null>(null);
  const [upscaleResult, setUpscaleResult] = useState<OutputArtifact | null>(null);
  const [upscaleCompareOpen, setUpscaleCompareOpen] = useState(true);
  const [outpaintSource, setOutpaintSource] = useState<OutpaintSource | null>(null);
  const [outpaintPads, setOutpaintPads] = useState<OutpaintPads>(ZERO_PADS);
  const [outpaintResult, setOutpaintResult] = useState<OutputArtifact | null>(null);
  const [latentCatalog, setLatentCatalog] = useState<LatentCatalog>({ studioOutputs: [], comfyFiles: [] });

  const refreshLatents = useCallback(() => {
    api.latents().then(setLatentCatalog).catch(() => {});
  }, []);

  useEffect(() => {
    if (activeView === "upscale") refreshLatents();
  }, [activeView, refreshLatents]);

  const handlePickUploadUpscaleVideo = (upload: MediaRef) => {
    setUpscaleSource({
      kind: "video",
      id: upload.id,
      label: upload.fileName,
      videoUrl: upload.url ?? `/api/uploads/${upload.id}/file`,
      fileName: upload.fileName,
      mimeType: upload.mimeType,
      width: upload.width,
      height: upload.height,
    });
    setUpscaleResult(null);
    if (activeApp?.has_upscale_latent) {
      const videoUpApp = pickPreferredApp(apps, (a) => Boolean(a.has_upscale_video));
      if (videoUpApp) setActiveAppId(videoUpApp.id);
    }
  };

  const handleUploadUpscaleVideo = async (file: File) => {
    try {
      const { upload } = await api.uploadFile(file, file.name, file.type || "video/mp4");
      setUpscaleSource({
        kind: "video",
        id: upload.id,
        label: file.name,
        videoUrl: upload.url ?? `/api/uploads/${upload.id}/file`,
        fileName: upload.fileName,
        mimeType: upload.mimeType,
        width: upload.width,
        height: upload.height,
        uploadFile: file,
      });
      setUpscaleResult(null);
      if (activeApp?.has_upscale_latent) {
        const videoUpApp = pickPreferredApp(apps, (a) => Boolean(a.has_upscale_video));
        if (videoUpApp) setActiveAppId(videoUpApp.id);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePickUploadUpscaleImage = (upload: MediaRef) => {
    setUpscaleSource({
      kind: "image",
      id: upload.id,
      label: upload.fileName,
      imageUrl: upload.url ?? `/api/uploads/${upload.id}/file`,
      fileName: upload.fileName,
      mimeType: upload.mimeType,
      width: upload.width,
      height: upload.height,
    });
    setUpscaleResult(null);
    if (activeApp && !activeApp.has_upscale_image) {
      const imgUpApp = pickPreferredApp(apps, (a) => Boolean(a.has_upscale_image));
      if (imgUpApp) setActiveAppId(imgUpApp.id);
    }
  };

  const handleUploadUpscaleImage = async (file: File) => {
    try {
      const { upload } = await api.uploadFile(file, file.name, file.type || "image/png");
      setUpscaleSource({
        kind: "image",
        id: upload.id,
        label: file.name,
        imageUrl: upload.url ?? `/api/uploads/${upload.id}/file`,
        fileName: upload.fileName,
        mimeType: upload.mimeType,
        width: upload.width,
        height: upload.height,
        uploadFile: file,
      });
      setUpscaleResult(null);
      if (activeApp && !activeApp.has_upscale_image) {
        const imgUpApp = pickPreferredApp(apps, (a) => Boolean(a.has_upscale_image));
        if (imgUpApp) setActiveAppId(imgUpApp.id);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSendToUpscale = async (output: OutputArtifact, mode: "video" | "latent" | "image") => {
    clearPreview();
    setUpscaleResult(null);
    if (mode === "image") {
      try {
        const res = await fetch(output.url);
        const blob = await res.blob();
        const { upload } = await api.uploadFile(blob, output.fileName, output.mimeType || "image/png");
        setUpscaleSource({
          kind: "image",
          id: upload.id,
          label: output.fileName,
          imageUrl: output.url,
          fileName: upload.fileName,
          mimeType: upload.mimeType,
          width: output.width,
          height: output.height,
        });
        const imgApp =
          (activeApp?.group === "image-upscale" ? activeApp : undefined) ??
          pickPreferredApp(apps, (a) => Boolean(a.has_upscale_image));
        if (imgApp) setActiveAppId(imgApp.id);
        setActiveView("image-upscale");
      } catch (err) {
        showError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (mode === "latent" && output.latentRef) {
      setUpscaleSource({
        kind: "latent",
        id: output.id,
        label: output.latentRef,
        latentRef: output.latentRef,
        videoUrl: output.url,
        width: output.width,
        height: output.height,
      });
      const latApp =
        (activeApp?.has_upscale_latent ? activeApp : undefined) ??
        pickPreferredApp(apps, (a) => Boolean(a.has_upscale_latent));
      if (latApp) {
        setActiveAppId(latApp.id);
        setValuesByApp((prev) => ({
          ...prev,
          [latApp.id]: { ...(prev[latApp.id] ?? defaultsForApp(latApp)), latent_ref: output.latentRef },
        }));
      }
      setActiveView("upscale");
      return;
    }
    try {
      const res = await fetch(output.url);
      const blob = await res.blob();
      const { upload } = await api.uploadFile(blob, output.fileName, output.mimeType);
      setUpscaleSource({
        kind: "video",
        id: upload.id,
        label: output.fileName,
        videoUrl: output.url,
        fileName: upload.fileName,
        mimeType: upload.mimeType,
        width: output.width,
        height: output.height,
      });
      const vidApp =
        (activeApp?.has_upscale_video ? activeApp : undefined) ??
        pickPreferredApp(apps, (a) => Boolean(a.has_upscale_video));
      if (vidApp) setActiveAppId(vidApp.id);
      setActiveView("upscale");
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePickLatentEntry = (entry: StudioLatentEntry) => {
    setUpscaleSource({
      kind: "latent",
      id: entry.outputId,
      label: entry.latentRef,
      latentRef: entry.latentRef,
      videoUrl: entry.videoUrl,
      width: entry.width,
      height: entry.height,
    });
    setUpscaleResult(null);
    if (activeApp?.has_upscale_latent) {
      setValuesByApp((prev) => ({
        ...prev,
        [activeApp.id]: { ...(prev[activeApp.id] ?? defaultsForApp(activeApp)), latent_ref: entry.latentRef },
      }));
    }
  };

  const handlePickComfyLatent = (latentRef: string) => {
    setUpscaleSource({ kind: "latent", id: latentRef, label: latentRef, latentRef });
    setUpscaleResult(null);
    if (activeApp?.has_upscale_latent) {
      setValuesByApp((prev) => ({
        ...prev,
        [activeApp.id]: { ...(prev[activeApp.id] ?? defaultsForApp(activeApp)), latent_ref: latentRef },
      }));
    }
  };

  const resetOutpaintFrame = useCallback(() => {
    setOutpaintPads(ZERO_PADS);
    setOutpaintResult(null);
  }, []);

  const applyOutpaintAspect = (targetRatio: number) => {
    if (!outpaintSource) return;
    const deg = Math.abs(outpaintPads.rotateDeg);
    const rad = (deg * Math.PI) / 180;
    const rotW =
      deg < 0.01
        ? outpaintSource.width
        : Math.ceil(outpaintSource.width * Math.cos(rad) + outpaintSource.height * Math.sin(rad));
    const rotH =
      deg < 0.01
        ? outpaintSource.height
        : Math.ceil(outpaintSource.width * Math.sin(rad) + outpaintSource.height * Math.cos(rad));
    const curRatio = rotW / rotH;
    let targetW = rotW;
    let targetH = rotH;
    if (targetRatio > curRatio) targetW = Math.ceil(rotH * targetRatio);
    else targetH = Math.ceil(rotW / targetRatio);
    const extraX = Math.max(0, targetW - rotW);
    const extraY = Math.max(0, targetH - rotH);
    const left = Math.round(extraX / 2);
    const top = Math.round(extraY / 2);
    setOutpaintPads((prev) => ({
      ...prev,
      padLeft: left,
      padRight: extraX - left,
      padTop: top,
      padBottom: extraY - top,
    }));
    setOutpaintResult(null);
  };

  const applyOutpaintUniformPct = (pct: number) => {
    if (!outpaintSource) return;
    const frac = Math.max(0, pct) / 100;
    const addX = Math.round(outpaintSource.width * frac * 0.5);
    const addY = Math.round(outpaintSource.height * frac * 0.5);
    setOutpaintPads((prev) => ({
      ...prev,
      padLeft: addX,
      padRight: addX,
      padTop: addY,
      padBottom: addY,
    }));
    setOutpaintResult(null);
  };

  const handleUploadOutpaintImage = async (file: File) => {
    try {
      const { upload } = await api.uploadFile(file, file.name, file.type || "image/png");
      const url = upload.url ?? `/api/uploads/${upload.id}/file`;
      const dims = upload.width && upload.height ? { width: upload.width, height: upload.height } : await loadOutpaintDims(url);
      setOutpaintSource({
        id: upload.id,
        label: upload.fileName,
        imageUrl: url,
        fileName: upload.fileName,
        mimeType: upload.mimeType,
        width: dims.width,
        height: dims.height,
      });
      resetOutpaintFrame();
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePickUploadOutpaintImage = async (upload: MediaRef) => {
    const url = upload.url ?? `/api/uploads/${upload.id}/file`;
    const dims = upload.width && upload.height ? { width: upload.width, height: upload.height } : await loadOutpaintDims(url);
    setOutpaintSource({
      id: upload.id,
      label: upload.fileName,
      imageUrl: url,
      fileName: upload.fileName,
      mimeType: upload.mimeType,
      width: dims.width,
      height: dims.height,
    });
    resetOutpaintFrame();
  };

  const handleSendToOutpaint = async (output: OutputArtifact) => {
    clearPreview();
    try {
      const res = await fetch(output.url);
      const blob = await res.blob();
      const { upload } = await api.uploadFile(blob, output.fileName, output.mimeType || "image/png");
      const dims =
        output.width && output.height
          ? { width: output.width, height: output.height }
          : await loadOutpaintDims(output.url);
      setOutpaintSource({
        id: upload.id,
        label: output.fileName,
        imageUrl: output.url,
        fileName: upload.fileName,
        mimeType: upload.mimeType,
        width: dims.width,
        height: dims.height,
      });
      resetOutpaintFrame();
      const outApp = pickPreferredApp(apps, (a) => Boolean(a.has_outpaint));
      if (outApp) setActiveAppId(outApp.id);
      setActiveView("image-outpaint");
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  return {
    upscaleSource,
    setUpscaleSource,
    upscaleResult,
    setUpscaleResult,
    upscaleCompareOpen,
    setUpscaleCompareOpen,
    outpaintSource,
    setOutpaintSource,
    outpaintPads,
    setOutpaintPads,
    outpaintResult,
    setOutpaintResult,
    latentCatalog,
    handlePickUploadUpscaleVideo,
    handleUploadUpscaleVideo,
    handlePickUploadUpscaleImage,
    handleUploadUpscaleImage,
    handleSendToUpscale,
    handlePickLatentEntry,
    handlePickComfyLatent,
    resetOutpaintFrame,
    applyOutpaintAspect,
    applyOutpaintUniformPct,
    handleUploadOutpaintImage,
    handlePickUploadOutpaintImage,
    handleSendToOutpaint,
  };
}
