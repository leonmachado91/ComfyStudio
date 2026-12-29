import type { LoraCategory } from "../types.ts";

export const CATEGORY_LABELS: Record<LoraCategory, string> = {
  style: "Estilos",
  concept: "Conceitos",
  utility: "Utilitários",
  motion: "Movimento",
  technical: "Técnicos",
};

export const FAMILY_LABELS: Record<string, string> = {
  krea2: "Krea 2",
  "minimax-h3": "MiniMax H3",
  "ideogram-4.6": "Ideogram 4.6",
  "qwen-image-2.1": "Qwen 2.1",
  flux3: "Flux.3 Klein",
  misc: "Outros",
};

export const FAMILIES_LIST = [
  { value: "krea2", label: "Krea 2" },
  { value: "minimax-h3", label: "MiniMax H3" },
  { value: "ideogram-4.6", label: "Ideogram 4.6" },
  { value: "qwen-image-2.1", label: "Qwen 2.1" },
  { value: "flux3", label: "Flux.3 Klein" },
];

export const CATEGORIES_LIST: Array<{ value: LoraCategory; label: string }> = [
  { value: "style", label: "Estilos" },
  { value: "concept", label: "Conceitos" },
  { value: "utility", label: "Utilitários" },
  { value: "motion", label: "Movimento" },
  { value: "technical", label: "Técnicos (oculto)" },
];

/** Exact CivitAI baseModel parameter groups matching real API values. */
export const CIVITAI_BASE_FILTERS: Array<{
  key: string;
  label: string;
  apiValues: string[];
  localFamily?: string;
}> = [
  { key: "all", label: "Todas as bases", apiValues: [] },
  { key: "krea2", label: "Krea 2", apiValues: ["Krea 2", "Krea 2 Turbo"], localFamily: "krea2" },
  { key: "minimax-h3", label: "MiniMax H3", apiValues: ["MiniMax H3", "MiniMax H3 Image"], localFamily: "minimax-h3" },
  { key: "ideogram-4.6", label: "Ideogram 4", apiValues: ["Ideogram 4.0"], localFamily: "ideogram-4.6" },
  { key: "qwen-image-2.1", label: "Qwen 2.1", apiValues: ["Qwen 2.1", "Qwen 2.1 Turbo", "Qwen"], localFamily: "qwen-image-2.1" },
  { key: "flux3", label: "Flux.3 Klein", apiValues: ["Flux.3 Klein"], localFamily: "flux3" },
  { key: "Flux.1 D", label: "Flux.1 D", apiValues: ["Flux.1 D"] },
  { key: "Flux.2 D", label: "Flux.2 D", apiValues: ["Flux.2 D"] },
  { key: "SDXL 1.0", label: "SDXL 1.0", apiValues: ["SDXL 1.0"] },
  { key: "Illustrious", label: "Illustrious", apiValues: ["Illustrious"] },
  { key: "Pony", label: "Pony", apiValues: ["Pony"] },
  { key: "NoobAI", label: "NoobAI", apiValues: ["NoobAI"] },
  { key: "Anima", label: "Anima", apiValues: ["Anima"] },
  { key: "MOSS Image", label: "MOSS Image", apiValues: ["MOSS Image"] },
  { key: "ZImageTurbo", label: "ZImageTurbo", apiValues: ["ZImageTurbo"] },
  { key: "Wan Video", label: "Wan Video", apiValues: ["Wan Video"] },
];

export const CIVITAI_MODEL_TYPES = ["LORA", "LoCon", "DoRA"] as const;

export const CIVITAI_SORTS = [
  { value: "Highest Rated", label: "Mais curtidos" },
  { value: "Most Downloaded", label: "Mais baixados" },
  { value: "Newest", label: "Mais recentes" },
] as const;

export const CIVITAI_PERIODS = [
  { value: "AllTime", label: "Todo período" },
  { value: "Year", label: "Ano" },
  { value: "Month", label: "Mês" },
  { value: "Week", label: "Semana" },
  { value: "Day", label: "Hoje" },
] as const;

export function inferFamilyFromCivitaiBase(base: string): string {
  const b = (base || "").toLowerCase();
  if (b.includes("minimax") || b.includes("h3")) return "minimax-h3";
  if (b.includes("krea")) return "krea2";
  if (b.includes("ideogram")) return "ideogram-4.6";
  if (b.includes("qwen")) return "qwen-image-2.1";
  if (b.includes("flux.3") || b.includes("flux3") || b.includes("klein")) return "flux3";
  return "krea2";
}

export function inferCategoryFromCivitaiTags(tags: string[]): LoraCategory {
  const joined = tags.join(" ").toLowerCase();
  if (joined.includes("motion") || joined.includes("action")) return "motion";
  if (
    joined.includes("utility") ||
    joined.includes("slider") ||
    joined.includes("detail") ||
    joined.includes("realism") ||
    joined.includes("enhancer")
  ) {
    return "utility";
  }
  if (
    joined.includes("concept") ||
    joined.includes("pose") ||
    joined.includes("character") ||
    joined.includes("nsfw")
  ) {
    return "concept";
  }
  return "style";
}

export function formatCompactNumber(n: number | undefined): string {
  if (!n || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(".", ",")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1).replace(".", ",")}k`;
  return String(n);
}

export function formatFileSize(bytesOrKB: number | undefined, isKB = false): string {
  if (!bytesOrKB || bytesOrKB <= 0) return "";
  const mb = isKB ? bytesOrKB / 1024 : bytesOrKB / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${Math.round(mb)} MB`;
}

export function sanitizeRichHtml(raw: string): string {
  if (!raw) return "";
  if (typeof DOMParser === "undefined") {
    return raw
      .replace(/<(script|style|iframe|object|embed|svg|math|base|meta|link|template)[\s\S]*?<\/\1>/gi, "")
      .replace(/<(script|style|iframe|object|embed|svg|math|base|meta|link|template)[^>]*\/?>/gi, "")
      .replace(/\s+on\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/\s+(href|src)\s*=\s*["']\s*(?:javascript|vbscript|data):[^"']*["']/gi, "");
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(raw, "text/html");
  const blocked = new Set([
    "SCRIPT",
    "STYLE",
    "IFRAME",
    "OBJECT",
    "EMBED",
    "FORM",
    "INPUT",
    "BUTTON",
    "SVG",
    "MATH",
    "BASE",
    "META",
    "LINK",
    "TEMPLATE",
  ]);
  const isSafeUrl = (value: string, attr: string): boolean => {
    const trimmed = value.trim();
    if (!trimmed) return false;
    if (trimmed.startsWith("#") || trimmed.startsWith("/")) return true;
    try {
      const parsed = new URL(trimmed, "https://example.invalid");
      if (attr === "src") {
        return parsed.protocol === "https:" || parsed.protocol === "http:";
      }
      return parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:";
    } catch {
      return false;
    }
  };
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as HTMLElement;
        if (blocked.has(el.tagName)) {
          el.remove();
          continue;
        }
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          if (name.startsWith("on") || name === "style" || name === "srcdoc" || name === "formaction") {
            el.removeAttribute(attr.name);
          } else if ((name === "href" || name === "src" || name === "xlink:href") && !isSafeUrl(attr.value, name)) {
            el.removeAttribute(attr.name);
          }
        }
        if (el.tagName === "A") {
          el.setAttribute("target", "_blank");
          el.setAttribute("rel", "noreferrer noopener");
        }
        walk(el);
      }
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}

export function civitaiThumbUrl(url: string | null | undefined, width = 450): string | null {
  if (!url) return null;
  if (url.includes("image.civitai.com/") && url.includes("/original=true/")) {
    return url.replace("/original=true/", `/width=${width}/`);
  }
  return url;
}

export function stripHtmlPlain(text: string | undefined): string {
  if (!text) return "";
  const cleaned = text.replace(/<[^>]+>/g, " ");
  if (typeof DOMParser !== "undefined") {
    const decoded = new DOMParser().parseFromString(cleaned, "text/html").body.textContent ?? cleaned;
    return decoded
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/\*{1,2}([^*]+)\*{1,2}/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
  }
  return cleaned.replace(/\s+/g, " ").trim();
}
