import { Film, Volume2, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { MediaRef } from "../types";

export interface MentionOption {
  ref: MediaRef;
  kind: "image" | "video" | "audio";
  label: string;
  thumbUrl?: string;
}

const MENTION_TOKEN_RE = /(\[\[ref:[A-Za-z0-9._-]+\]\])/g;
const MENTION_ID_RE = /^\[\[ref:([A-Za-z0-9._-]+)\]\]$/;

function refKind(ref: MediaRef): "image" | "video" | "audio" {
  const mime = (ref.mimeType ?? "").toLowerCase();
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "image";
}

export function buildMentionOptions(refs: MediaRef[]): MentionOption[] {
  const rank = (role: MediaRef["role"]): number => {
    if (role === "source") return 0;
    if (role === "style_ref") return 2;
    return 1;
  };
  const ordered = refs
    .filter((r) => r.role !== "mask")
    .sort((a, b) => rank(a.role) - rank(b.role));
  const counts = { image: 0, video: 0, audio: 0 };
  return ordered.map((ref) => {
    const kind = refKind(ref);
    counts[kind] += 1;
    return {
      ref,
      kind,
      label: `${kind}${counts[kind]}`,
      thumbUrl: kind === "image" ? (ref.url ?? `/api/uploads/${ref.id}/file`) : undefined,
    };
  });
}

function makeChipElement(opt: MentionOption | undefined, refId: string): HTMLSpanElement {
  const chip = document.createElement("span");
  chip.className = "mention-chip";
  chip.contentEditable = "false";
  chip.dataset.refId = refId;

  if (opt?.thumbUrl) {
    const img = document.createElement("img");
    img.src = opt.thumbUrl;
    img.alt = "";
    img.draggable = false;
    chip.appendChild(img);
  } else if (opt?.kind === "video") {
    const icon = document.createElement("span");
    icon.className = "mention-chip-kind";
    icon.textContent = "V";
    chip.appendChild(icon);
  } else if (opt?.kind === "audio") {
    const icon = document.createElement("span");
    icon.className = "mention-chip-kind";
    icon.textContent = "A";
    chip.appendChild(icon);
  }

  const label = document.createElement("span");
  label.className = "mention-chip-label";
  label.textContent = opt ? opt.label : "ref";
  chip.appendChild(label);
  return chip;
}

function serializeEditor(root: HTMLElement): string {
  let out = "";
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.textContent ?? "";
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.dataset.refId) {
      out += `[[ref:${el.dataset.refId}]]`;
      return;
    }
    if (el.tagName === "BR") {
      out += "\n";
      return;
    }
    const isBlock = el.tagName === "DIV" || el.tagName === "P";
    if (isBlock && out.length > 0 && !out.endsWith("\n")) {
      out += "\n";
    }
    el.childNodes.forEach(walk);
  };
  root.childNodes.forEach(walk);
  return out.replace(/\u200B/g, "");
}

const PLAIN_MENTION_RE = /<Picture\s+(\d+)>|<Video\s+(\d+)>|<Audio\s+(\d+)>|\b(image|picture|video|audio)\s*(\d+)\b/gi;

export function normalizePlainMentions(
  value: string,
  options: MentionOption[],
): string {
  if (!value || options.length === 0) return value;
  const byKindIdx = new Map<string, MentionOption>();
  for (const opt of options) {
    byKindIdx.set(opt.label.toLowerCase(), opt);
  }
  const segments = value.split(MENTION_TOKEN_RE);
  return segments
    .map((seg) => {
      if (MENTION_ID_RE.test(seg)) return seg;
      return seg.replace(
        PLAIN_MENTION_RE,
        (full, picN?: string, vidN?: string, audN?: string, wordKind?: string, wordN?: string) => {
          let key = "";
          if (picN) key = `image${picN}`;
          else if (vidN) key = `video${vidN}`;
          else if (audN) key = `audio${audN}`;
          else if (wordKind && wordN) {
            const normKind = wordKind.toLowerCase() === "picture" ? "image" : wordKind.toLowerCase();
            key = `${normKind}${wordN}`;
          }
          const matched = key ? byKindIdx.get(key) : undefined;
          return matched ? `[[ref:${matched.ref.id}]]` : full;
        },
      );
    })
    .join("");
}

function renderValueIntoEditor(
  root: HTMLElement,
  value: string,
  byId: Map<string, MentionOption>,
) {
  root.innerHTML = "";
  if (!value) return;
  const parts = value.split(MENTION_TOKEN_RE);
  for (const part of parts) {
    if (!part) continue;
    const match = part.match(MENTION_ID_RE);
    if (match) {
      const refId = match[1];
      root.appendChild(makeChipElement(byId.get(refId), refId));
      continue;
    }
    const lines = part.split("\n");
    lines.forEach((line, idx) => {
      if (idx > 0) root.appendChild(document.createElement("br"));
      if (line) root.appendChild(document.createTextNode(line));
    });
  }
}

interface PromptEditorProps {
  value: string;
  placeholder: string;
  mentionRefs: MediaRef[];
  expanded?: boolean;
  autoFocus?: boolean;
  onChange: (next: string) => void;
  onSubmit: () => void;
  onFocus?: () => void;
  onUploadImageFile?: (file: File) => void;
  onUnsupportedDrop?: () => void;
}

export function PromptEditor({
  value,
  placeholder,
  mentionRefs,
  expanded = false,
  autoFocus = false,
  onChange,
  onSubmit,
  onFocus,
  onUploadImageFile,
  onUnsupportedDrop,
}: PromptEditorProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const lastSerializedRef = useRef<string | null>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const [atQuery, setAtQuery] = useState<string | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const [swapChipEl, setSwapChipEl] = useState<HTMLElement | null>(null);
  const [swapPos, setSwapPos] = useState<{ left: number; bottom: number }>({ left: 0, bottom: 0 });
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const mentionOptions = useMemo(() => buildMentionOptions(mentionRefs), [mentionRefs]);
  const optionById = useMemo(() => {
    const map = new Map<string, MentionOption>();
    for (const opt of mentionOptions) map.set(opt.ref.id, opt);
    return map;
  }, [mentionOptions]);

  const filteredOptions = useMemo(() => {
    if (atQuery === null) return [];
    const q = atQuery.toLowerCase();
    return mentionOptions.filter(
      (opt) => opt.label.toLowerCase().includes(q) || opt.ref.fileName.toLowerCase().includes(q),
    );
  }, [atQuery, mentionOptions]);

  // Sync external value changes (refine, model switch, recreate) into DOM and auto-convert plain mentions
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const normalized = normalizePlainMentions(value, mentionOptions);
    if (normalized !== value) {
      lastSerializedRef.current = normalized;
      renderValueIntoEditor(el, normalized, optionById);
      onChange(normalized);
      return;
    }
    if (value !== lastSerializedRef.current) {
      renderValueIntoEditor(el, value, optionById);
      lastSerializedRef.current = value;
    }
  }, [value, mentionOptions, optionById, onChange]);

  // Rebuild chips completely when attachment metadata arrives or order changes (fixes stale "ref" label/missing thumb)
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    el.querySelectorAll<HTMLElement>(".mention-chip").forEach((chip) => {
      const refId = chip.dataset.refId;
      if (!refId) return;
      const opt = optionById.get(refId);
      if (!opt) return;
      const curLabel = chip.querySelector(".mention-chip-label")?.textContent ?? "";
      const curImg = chip.querySelector("img");
      const needsThumb = Boolean(opt.thumbUrl) && (!curImg || curImg.getAttribute("src") !== opt.thumbUrl);
      if (curLabel !== opt.label || needsThumb) {
        chip.replaceWith(makeChipElement(opt, refId));
      }
    });
  }, [optionById]);

  useEffect(() => {
    if (autoFocus && editorRef.current) {
      editorRef.current.focus();
      const range = document.createRange();
      range.selectNodeContents(editorRef.current);
      range.collapse(false);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  }, [autoFocus]);

  useEffect(() => {
    if (!swapChipEl) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest(".mention-swap-pop") || target?.closest(".mention-chip")) return;
      setSwapChipEl(null);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [swapChipEl]);

  const emitChange = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const serialized = serializeEditor(el);
    lastSerializedRef.current = serialized;
    onChange(serialized);
  }, [onChange]);

  const detectAtTrigger = () => {
    if (mentionOptions.length === 0) {
      setAtQuery(null);
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) {
      setAtQuery(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (range.startContainer.nodeType !== Node.TEXT_NODE) {
      setAtQuery(null);
      return;
    }
    const textBefore = (range.startContainer.textContent ?? "").slice(0, range.startOffset);
    const match = textBefore.match(/(^|[\s,.;:!?(\[])@([a-zA-Z0-9_]*)$/);
    if (match) {
      savedRangeRef.current = range.cloneRange();
      setAtQuery(match[2]);
      setActiveIdx(0);
    } else {
      setAtQuery(null);
    }
  };

  const insertMention = (opt: MentionOption) => {
    const el = editorRef.current;
    if (!el) return;
    const sel = window.getSelection();
    const range = savedRangeRef.current ?? (sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null);
    if (range && range.startContainer.nodeType === Node.TEXT_NODE) {
      const node = range.startContainer as Text;
      const before = node.data.slice(0, range.startOffset);
      const match = before.match(/(^|[\s,.;:!?(\[])@([a-zA-Z0-9_]*)$/);
      if (match) {
        const removeLen = 1 + match[2].length;
        const startOffset = range.startOffset - removeLen;
        range.setStart(node, startOffset);
        range.deleteContents();
      }
      const chip = makeChipElement(opt, opt.ref.id);
      const space = document.createTextNode(" ");
      range.insertNode(space);
      range.insertNode(chip);
      range.setStartAfter(space);
      range.collapse(true);
      sel?.removeAllRanges();
      sel?.addRange(range);
    } else {
      const chip = makeChipElement(opt, opt.ref.id);
      const space = document.createTextNode(" ");
      el.appendChild(chip);
      el.appendChild(space);
    }
    setAtQuery(null);
    savedRangeRef.current = null;
    el.focus();
    emitChange();
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (atQuery !== null && filteredOptions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIdx((prev) => (prev + 1) % filteredOptions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIdx((prev) => (prev - 1 + filteredOptions.length) % filteredOptions.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        insertMention(filteredOptions[activeIdx] ?? filteredOptions[0]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setAtQuery(null);
        return;
      }
    }
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      if (serializeEditor(e.currentTarget).trim()) onSubmit();
    }
  };

  const handlePaste = (e: ReactClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items;
    if (items && onUploadImageFile) {
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            onUploadImageFile(file);
            return;
          }
        }
      }
    }
    const text = e.clipboardData.getData("text/plain");
    if (text) {
      e.preventDefault();
      const normalized = normalizePlainMentions(text, mentionOptions);
      if (normalized !== text && editorRef.current) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const range = sel.getRangeAt(0);
          range.deleteContents();
          const frag = document.createDocumentFragment();
          const parts = normalized.split(MENTION_TOKEN_RE);
          let lastNode: Node | null = null;
          for (const part of parts) {
            if (!part) continue;
            const match = part.match(MENTION_ID_RE);
            if (match) {
              lastNode = makeChipElement(optionById.get(match[1]), match[1]);
              frag.appendChild(lastNode);
              continue;
            }
            const lines = part.split("\n");
            lines.forEach((line, idx) => {
              if (idx > 0) {
                lastNode = document.createElement("br");
                frag.appendChild(lastNode);
              }
              if (line) {
                lastNode = document.createTextNode(line);
                frag.appendChild(lastNode);
              }
            });
          }
          range.insertNode(frag);
          if (lastNode) {
            range.setStartAfter(lastNode);
            range.collapse(true);
            sel.removeAllRanges();
            sel.addRange(range);
          }
        }
        emitChange();
      } else {
        document.execCommand("insertText", false, text);
      }
    }
  };

  const handleEditorClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const chip = (e.target as HTMLElement).closest(".mention-chip") as HTMLElement | null;
    if (!chip || !wrapRef.current) {
      setSwapChipEl(null);
      return;
    }
    e.preventDefault();
    const chipRect = chip.getBoundingClientRect();
    const wrapRect = wrapRef.current.getBoundingClientRect();
    setSwapPos({
      left: Math.max(0, Math.min(wrapRect.width - 196, chipRect.left - wrapRect.left)),
      bottom: wrapRect.bottom - chipRect.top + 8,
    });
    setSwapChipEl(chip);
  };

  const handleSwapChip = (opt: MentionOption) => {
    if (!swapChipEl) return;
    const replacement = makeChipElement(opt, opt.ref.id);
    swapChipEl.replaceWith(replacement);
    setSwapChipEl(null);
    emitChange();
  };

  const handleRemoveChip = () => {
    if (!swapChipEl) return;
    swapChipEl.remove();
    setSwapChipEl(null);
    emitChange();
  };

  const isEmpty = value.trim().length === 0;

  return (
    <div className={`prompt-editor-wrap ${expanded ? "expanded" : ""}`} ref={wrapRef}>
      {atQuery !== null && filteredOptions.length > 0 && (
        <div className="mention-menu surface" role="listbox" aria-label="Mencionar referência">
          {filteredOptions.map((opt, idx) => (
            <button
              key={opt.ref.id}
              type="button"
              className={`mention-opt ${idx === activeIdx ? "active" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                insertMention(opt);
              }}
            >
              <span className="mention-opt-thumb">
                {opt.thumbUrl ? (
                  <img src={opt.thumbUrl} alt="" />
                ) : opt.kind === "video" ? (
                  <Film size={13} />
                ) : (
                  <Volume2 size={13} />
                )}
              </span>
              <span className="mention-opt-meta">
                <span className="mention-opt-label">{opt.label}</span>
                <span className="mention-opt-name">
                  {opt.ref.role === "source" ? "Imagem base" : opt.ref.fileName}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

      {swapChipEl && (
        <div
          className="mention-swap-pop surface"
          style={{ left: swapPos.left, bottom: swapPos.bottom }}
          role="menu"
          aria-label="Trocar referência"
        >
          {mentionOptions.map((opt) => (
            <button
              key={opt.ref.id}
              type="button"
              className={`mention-opt ${swapChipEl.dataset.refId === opt.ref.id ? "active" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                handleSwapChip(opt);
              }}
            >
              <span className="mention-opt-thumb">
                {opt.thumbUrl ? (
                  <img src={opt.thumbUrl} alt="" />
                ) : opt.kind === "video" ? (
                  <Film size={13} />
                ) : (
                  <Volume2 size={13} />
                )}
              </span>
              <span className="mention-opt-label">{opt.label}</span>
            </button>
          ))}
          <button
            type="button"
            className="mention-opt danger"
            onMouseDown={(e) => {
              e.preventDefault();
              handleRemoveChip();
            }}
          >
            <X size={13} />
            <span className="mention-opt-label">Remover menção</span>
          </button>
        </div>
      )}

      {isEmpty && (
        <span className="prompt-editor-placeholder" aria-hidden="true">
          {placeholder}
        </span>
      )}

      <div
        ref={editorRef}
        className={`composer-input prompt-rich-input ${expanded ? "expanded" : ""}`}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={placeholder}
        onFocus={() => {
          onFocus?.();
        }}
        onInput={() => {
          emitChange();
          detectAtTrigger();
        }}
        onKeyUp={(e) => {
          if (["ArrowLeft", "ArrowRight", "Backspace", "Delete"].includes(e.key)) {
            detectAtTrigger();
          }
        }}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const imageFiles = Array.from(e.dataTransfer?.files ?? []).filter((f) =>
            f.type.startsWith("image/"),
          );
          if (imageFiles.length > 0) {
            if (onUploadImageFile) {
              for (const file of imageFiles.slice(0, 4)) onUploadImageFile(file);
            } else {
              onUnsupportedDrop?.();
            }
            return;
          }
          const plain = e.dataTransfer?.getData("text/plain");
          if (plain && !e.dataTransfer?.getData("text/html")?.includes("<img")) {
            editorRef.current?.focus();
            document.execCommand("insertText", false, plain);
            emitChange();
          }
        }}
        onClick={handleEditorClick}
        onBlur={() => {
          setTimeout(() => setAtQuery(null), 120);
        }}
      />
    </div>
  );
}
