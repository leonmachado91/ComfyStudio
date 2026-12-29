import { History } from "lucide-react";
import type { OutputArtifact } from "../types";
import { MediaSourcePicker } from "./MediaSourcePicker";

interface ComparePickerProps {
  galleryOutputs: OutputArtifact[];
  excludeId?: string;
  defaultLabel?: string;
  defaultUrl?: string;
  placement?: "below" | "above";
  onPickUrl: (url: string, label: string) => void;
  onClose: () => void;
}

export function ComparePicker({
  galleryOutputs,
  excludeId,
  defaultLabel,
  defaultUrl,
  onPickUrl,
  onClose,
}: ComparePickerProps) {
  const filtered = excludeId
    ? galleryOutputs.filter((o) => o.id !== excludeId)
    : galleryOutputs;

  return (
    <MediaSourcePicker
      kind="image"
      title="Comparar com"
      outputs={filtered}
      extraHeaderAction={
        defaultUrl ? (
          <button
            type="button"
            className="pill pill-sm"
            onClick={() => {
              onPickUrl(defaultUrl, defaultLabel ?? "Base anterior");
              onClose();
            }}
          >
            <History size={12} />
            <span>{defaultLabel ?? "Base anterior"}</span>
          </button>
        ) : undefined
      }
      onUploadFile={(file) => {
        const objUrl = URL.createObjectURL(file);
        onPickUrl(objUrl, file.name);
      }}
      onPickOutput={(output) => {
        onPickUrl(output.url, output.fileName);
      }}
      onPickUpload={(upload) => {
        onPickUrl(upload.url ?? `/api/uploads/${upload.id}/file`, upload.fileName);
      }}
      onClose={onClose}
    />
  );
}
