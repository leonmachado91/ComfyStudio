export interface JustifiedItem<T> {
  item: T;
  ratio: number;
}

export interface JustifiedRow<T> {
  items: Array<{ item: T; width: number; ratio: number }>;
  height: number;
}

/**
 * Computes edge-to-edge justified gallery rows that preserve natural aspect ratios,
 * matching the Doop v4 editorial rhythm without ragged trailing whitespace.
 */
export function buildJustifiedRows<T>(
  entries: JustifiedItem<T>[],
  containerWidth: number,
  targetHeight = 232,
  gap = 12,
): JustifiedRow<T>[] {
  if (entries.length === 0 || containerWidth <= 0) return [];
  const rows: JustifiedRow<T>[] = [];
  let current: JustifiedItem<T>[] = [];
  let ratioSum = 0;

  for (const entry of entries) {
    const safeRatio = Number.isFinite(entry.ratio) && entry.ratio > 0.25 && entry.ratio < 4 ? entry.ratio : 1;
    current.push({ item: entry.item, ratio: safeRatio });
    ratioSum += safeRatio;

    const avail = Math.max(100, containerWidth - gap * (current.length - 1));
    const estWidth = ratioSum * targetHeight;

    if (estWidth >= avail) {
      const minH = Math.min(110, targetHeight * 0.65);
      const rowHeight = Math.max(minH, Math.min(320, avail / ratioSum));
      rows.push({
        height: Math.round(rowHeight),
        items: current.map((c) => ({
          item: c.item,
          ratio: c.ratio,
          width: c.ratio * rowHeight,
        })),
      });
      current = [];
      ratioSum = 0;
    }
  }

  if (current.length > 0) {
    const avail = Math.max(100, containerWidth - gap * (current.length - 1));
    const naturalH = avail / Math.max(ratioSum, 0.5);
    const fillRatio = naturalH / targetHeight;
    // Justify gently if the last row fills most of the width; otherwise keep clean target height.
    const rowHeight = fillRatio <= 1.32 ? Math.min(300, naturalH) : targetHeight;
    rows.push({
      height: Math.round(rowHeight),
      items: current.map((c) => ({
        item: c.item,
        ratio: c.ratio,
        width: c.ratio * rowHeight,
      })),
    });
  }

  return rows;
}
