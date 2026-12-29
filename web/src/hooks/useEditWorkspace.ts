import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { api } from "../api";
import type { MaskCanvasHandle } from "../components/edit/MaskCanvas";
import type { ActiveView } from "../components/Rail";
import type { EditHistoryItem } from "../pages/EditWorkspace";
import { defaultsForApp } from "../state/draftStore";
import type { MediaRef, OutputArtifact, StudioApp } from "../types";

interface UseEditWorkspaceOptions {
  apps: StudioApp[];
  setValuesByApp: Dispatch<SetStateAction<Record<string, Record<string, unknown>>>>;
  setDraftByApp: Dispatch<SetStateAction<Record<string, { draft: string; refined: string }>>>;
  setActiveView: (view: ActiveView) => void;
  setActiveAppId: (id: string) => void;
  clearPreview: () => void;
  showError: (msg: string) => void;
}

export function useEditWorkspace({
  apps,
  setValuesByApp,
  setDraftByApp,
  setActiveView,
  setActiveAppId,
  clearPreview,
  showError,
}: UseEditWorkspaceOptions) {
  const [editHistory, setEditHistory] = useState<EditHistoryItem[]>([]);
  const [editSelectedId, setEditSelectedId] = useState<string | null>(null);
  const [editCompareOpen, setEditCompareOpen] = useState(false);
  const [editHasMask, setEditHasMask] = useState(false);
  const [editPendingMaskUrl, setEditPendingMaskUrl] = useState<string | null>(null);
  const editParentUrlByJobIdRef = useRef<Map<string, string>>(new Map());
  const prevActiveEditIdRef = useRef<string | null>(null);
  const maskCanvasRef = useRef<MaskCanvasHandle | null>(null);

  const activeEditItem = useMemo(() => {
    if (editHistory.length === 0) return null;
    return editHistory.find((h) => h.id === editSelectedId) ?? editHistory[editHistory.length - 1];
  }, [editHistory, editSelectedId]);

  const activeEditBaseRef: MediaRef | null = useMemo(() => {
    if (!activeEditItem) return null;
    return {
      id: activeEditItem.id,
      fileName: activeEditItem.uploadRef?.fileName ?? activeEditItem.fileName,
      mimeType: activeEditItem.uploadRef?.mimeType ?? activeEditItem.mimeType,
      width: activeEditItem.uploadRef?.width ?? activeEditItem.width,
      height: activeEditItem.uploadRef?.height ?? activeEditItem.height,
      role: "source",
      url: activeEditItem.url,
    };
  }, [activeEditItem]);

  useEffect(() => {
    const nextId = activeEditItem?.id ?? null;
    const prevId = prevActiveEditIdRef.current;
    prevActiveEditIdRef.current = nextId;
    if (!nextId || !prevId || prevId === nextId) return;
    const oldToken = `[[ref:${prevId}]]`;
    const newToken = `[[ref:${nextId}]]`;
    const editIds = apps.filter((a) => a.group === "image-edit").map((a) => a.id);
    if (editIds.length === 0) return;
    setValuesByApp((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of editIds) {
        const entry = next[id];
        const prompt = typeof entry?.prompt === "string" ? entry.prompt : "";
        if (prompt.includes(oldToken)) {
          next[id] = { ...entry, prompt: prompt.replaceAll(oldToken, newToken) };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    setDraftByApp((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of editIds) {
        const entry = next[id];
        if (!entry) continue;
        if (entry.draft.includes(oldToken) || entry.refined.includes(oldToken)) {
          next[id] = {
            draft: entry.draft.replaceAll(oldToken, newToken),
            refined: entry.refined.replaceAll(oldToken, newToken),
          };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activeEditItem?.id, apps, setValuesByApp, setDraftByApp]);

  const resetEditDraftForApps = useCallback(
    (appsList: StudioApp[]) => {
      const editIds = appsList.filter((a) => a.group === "image-edit").map((a) => a.id);
      if (editIds.length === 0) return;
      setValuesByApp((prev) => {
        const next = { ...prev };
        for (const id of editIds) {
          const app = appsList.find((a) => a.id === id);
          const cur = next[id] ?? (app ? defaultsForApp(app) : {});
          next[id] = { ...cur, prompt: "", media_refs: [] };
        }
        return next;
      });
      setDraftByApp((prev) => {
        const next = { ...prev };
        for (const id of editIds) delete next[id];
        return next;
      });
    },
    [setValuesByApp, setDraftByApp],
  );

  const startEditSessionWithUpload = useCallback(
    (upload: MediaRef, options?: { clearDraft?: boolean }) => {
      const sourceRef: MediaRef = { ...upload, role: "source" };
      setEditHistory([
        {
          id: upload.id,
          kind: "initial",
          label: "Base",
          url: upload.url ?? `/api/uploads/${upload.id}/file`,
          fileName: upload.fileName,
          mimeType: upload.mimeType,
          uploadRef: sourceRef,
          width: upload.width,
          height: upload.height,
        },
      ]);
      setEditSelectedId(upload.id);
      prevActiveEditIdRef.current = upload.id;
      setEditCompareOpen(false);
      setEditHasMask(false);
      setEditPendingMaskUrl(null);
      if (options?.clearDraft !== false) {
        resetEditDraftForApps(apps);
      }
    },
    [apps, resetEditDraftForApps],
  );

  const clearEditSession = useCallback(() => {
    setEditHistory([]);
    setEditSelectedId(null);
    setEditCompareOpen(false);
    setEditHasMask(false);
    setEditPendingMaskUrl(null);
    resetEditDraftForApps(apps);
  }, [apps, resetEditDraftForApps]);

  const appendEditOutput = useCallback((withUrl: OutputArtifact) => {
    const parentUrl = editParentUrlByJobIdRef.current.get(withUrl.jobId);
    editParentUrlByJobIdRef.current.delete(withUrl.jobId);
    setEditHistory((prev) => {
      if (prev.some((h) => h.id === withUrl.id)) return prev;
      const editCount = prev.filter((h) => h.kind === "result").length + 1;
      const fallbackParent = prev[prev.length - 1]?.url;
      return [
        ...prev,
        {
          id: withUrl.id,
          kind: "result",
          label: `#${editCount}`,
          url: withUrl.url,
          fileName: withUrl.fileName,
          mimeType: withUrl.mimeType,
          output: withUrl,
          width: withUrl.width,
          height: withUrl.height,
          parentUrl: parentUrl ?? fallbackParent,
        },
      ];
    });
    setEditSelectedId(withUrl.id);
    setEditCompareOpen(true);
  }, []);

  const ensureEditItemUploadRef = async (item: EditHistoryItem): Promise<MediaRef> => {
    if (item.uploadRef) return { ...item.uploadRef, role: "source" };
    const res = await fetch(item.url);
    const blob = await res.blob();
    const { upload } = await api.uploadFile(blob, item.fileName, item.mimeType);
    const sourceRef: MediaRef = { ...upload, role: "source" };
    setEditHistory((prev) =>
      prev.map((h) => (h.id === item.id ? { ...h, uploadRef: sourceRef } : h)),
    );
    return sourceRef;
  };

  const handleEditOutput = async (output: OutputArtifact) => {
    const editApp = apps.find((a) => a.group === "image-edit");
    if (!editApp) {
      showError("Nenhum app de edição está ativo.");
      return;
    }
    try {
      const res = await fetch(output.url);
      const blob = await res.blob();
      const { upload } = await api.uploadFile(blob, output.fileName, output.mimeType);
      clearPreview();
      startEditSessionWithUpload(upload, { clearDraft: true });
      setActiveView("image-edit");
      setActiveAppId(editApp.id);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUploadEditSource = async (file: File) => {
    try {
      const { upload } = await api.uploadFile(file, file.name, file.type || "image/png");
      startEditSessionWithUpload(upload);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePickUploadEditSource = (upload: MediaRef) => {
    startEditSessionWithUpload(upload, { clearDraft: true });
    setActiveView("image-edit");
  };

  return {
    editHistory,
    editSelectedId,
    setEditSelectedId,
    editCompareOpen,
    setEditCompareOpen,
    editHasMask,
    setEditHasMask,
    editPendingMaskUrl,
    setEditPendingMaskUrl,
    editParentUrlByJobIdRef,
    maskCanvasRef,
    activeEditItem,
    activeEditBaseRef,
    startEditSessionWithUpload,
    clearEditSession,
    appendEditOutput,
    ensureEditItemUploadRef,
    handleEditOutput,
    handleUploadEditSource,
    handlePickUploadEditSource,
  };
}
