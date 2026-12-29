import type { ComponentType } from "react";
import { api } from "../api";
import { AudioCard } from "../components/AudioCard";
import { CompareOverlay } from "../components/CompareOverlay";
import { GalleryByDate } from "../components/GalleryByDate";
import { MediaSourcePicker } from "../components/MediaSourcePicker";
import { PromptEditor } from "../components/PromptEditor";
import { RangeSlider } from "../components/RangeSlider";
import { VideoPlayer } from "../components/video/VideoPlayer";
import { VideoThumb } from "../components/VideoThumb";
import type { JobRecord, MediaRef, OutputArtifact, StudioApp } from "../types";

export interface ExtensionWorkspaceProps {
  app: StudioApp;
  appsById: Record<string, StudioApp>;
  outputs: OutputArtifact[];
  allOutputs: OutputArtifact[];
  activeJobs: JobRecord[];
  failedJobs: JobRecord[];
  values: Record<string, unknown>;
  onChange: (key: string, value: unknown) => void;
  onGenerate: () => void;
  onCancelJob: (jobId: string) => void;
  onRetryJob: (jobId: string) => void;
  onUploadFile: (file: File) => Promise<void> | void;
  onOpenPreview: (output: OutputArtifact, list?: OutputArtifact[]) => void;
  onToggleFavorite: (output: OutputArtifact) => void;
  onError: (message: string) => void;
}

export interface ExtensionComposerProps {
  app: StudioApp;
  values: Record<string, unknown>;
  activeJobs: JobRecord[];
  onChange: (key: string, value: unknown) => void;
  onGenerate: () => void;
  onUploadFile: (file: File) => void;
}

export interface ExtensionInspectorProps {
  app: StudioApp;
  values: Record<string, unknown>;
  onChange: (key: string, value: unknown) => void;
}

export interface ExtensionPreviewProps {
  app: StudioApp;
  output: OutputArtifact;
  onClose: () => void;
}

export interface AppUIExtension {
  Workspace?: ComponentType<ExtensionWorkspaceProps>;
  ComposerSlot?: ComponentType<ExtensionComposerProps>;
  InspectorSlot?: ComponentType<ExtensionInspectorProps>;
  PreviewTab?: ComponentType<ExtensionPreviewProps>;
  previewTabLabel?: string;
  hideDefaultComposer?: boolean;
}

export function defineUIExtension(ext: AppUIExtension): AppUIExtension {
  return ext;
}

/** Calls a custom server extension route mounted at `/api/apps/<appId>/ext/<subpath>`. */
export async function extFetch<T = unknown>(
  appId: string,
  subpath: string,
  init?: RequestInit,
): Promise<T> {
  const clean = subpath.replace(/^\/+/, "");
  const url = `/api/apps/${encodeURIComponent(appId)}/ext/${clean}`;
  const isJsonBody = init?.body && typeof init.body === "string";
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(isJsonBody ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  }
  return data as T;
}

export {
  api,
  AudioCard,
  CompareOverlay,
  GalleryByDate,
  MediaSourcePicker,
  PromptEditor,
  RangeSlider,
  VideoPlayer,
  VideoThumb,
};
export type { JobRecord, MediaRef, OutputArtifact, StudioApp };
