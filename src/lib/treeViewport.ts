import { getGeneration, type AppSettings, type Person } from './familyData';

export interface TreeView {
  x: number;
  y: number;
  scale: number;
}
export interface ViewportSize {
  w: number;
  h: number;
}
export interface TreeBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export const DEFAULT_MIN_ZOOM = 0.2;
export const MAX_TREE_ZOOM = 3;

export function getGenerationOverride(settings: AppSettings, generation: number) {
  const overrides = settings.generationOverrides;
  if (!overrides) return null;
  // JSON/JSONB may contain string generation keys.
  return (
    overrides[generation] ??
    Object.entries(overrides).find(([key]) => Number(key) === generation)?.[1] ??
    null
  );
}

export function getNodeDimensions(
  person: Person,
  settings: AppSettings,
  personMap: Map<string, Person>
) {
  const override =
    settings.generationOverrides && Object.keys(settings.generationOverrides).length
      ? getGenerationOverride(settings, getGeneration(person.id, personMap))
      : null;
  const baseFontSize = override?.fontSize ?? person.cardFontSize ?? settings.baseFontSize;
  const scale = override?.scale ?? person.nodeScale ?? 1;
  const fs = baseFontSize * scale;
  const w = Math.max(
    0,
    person.cardWidth
      ? person.cardWidth * scale
      : Math.max(50 * scale, person.name.length * baseFontSize * 0.55 * scale + 20 * scale)
  );
  const h = Math.max(
    0,
    person.cardHeight ? person.cardHeight * scale : (baseFontSize + 20) * scale
  );
  return { w, h, fs, scale };
}

export function getNodeBounds(
  person: Person,
  dimensions: ReturnType<typeof getNodeDimensions>
): TreeBounds {
  // Custom cards can be narrower than their text. Keep a conservative text
  // extent as well, so long names cannot disappear while their card is offscreen.
  const halfWidth = Math.max(dimensions.w / 2, (person.name.length * dimensions.fs) / 2);
  const halfHeight = Math.max(dimensions.h / 2, dimensions.fs);
  return {
    left: person.manualX - halfWidth,
    top: person.manualY - halfHeight,
    right: person.manualX + halfWidth,
    bottom: person.manualY + halfHeight,
    width: halfWidth * 2,
    height: halfHeight * 2,
  };
}

export function getTreeBounds(
  persons: Person[],
  settings: AppSettings,
  personMap: Map<string, Person>
): TreeBounds | null {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const person of persons) {
    const bounds = getNodeBounds(person, getNodeDimensions(person, settings, personMap));
    if (![bounds.left, bounds.top, bounds.right, bounds.bottom].every(Number.isFinite)) continue;
    left = Math.min(left, bounds.left);
    top = Math.min(top, bounds.top);
    right = Math.max(right, bounds.right);
    bottom = Math.max(bottom, bounds.bottom);
  }
  return Number.isFinite(left)
    ? {
        left,
        top,
        right,
        bottom,
        width: Math.max(1, right - left),
        height: Math.max(1, bottom - top),
      }
    : null;
}

export function getFitView(bounds: TreeBounds | null, viewport: ViewportSize): TreeView {
  const w = Math.max(1, Number.isFinite(viewport.w) ? viewport.w : 1);
  const h = Math.max(1, Number.isFinite(viewport.h) ? viewport.h : 1);
  if (!bounds) return { x: w / 2, y: h / 2, scale: 0.5 };
  // Leave room for outlines, shadows and the floating controls on small screens.
  const padding = Math.min(48, w * 0.1, h * 0.1);
  const scale = Math.min((w - padding * 2) / bounds.width, (h - padding * 2) / bounds.height, 0.5);
  return {
    x: w / 2 - (bounds.left / 2 + bounds.right / 2) * scale,
    y: h / 2 - (bounds.top / 2 + bounds.bottom / 2) * scale,
    scale,
  };
}

export function getMinimumZoom(bounds: TreeBounds | null, viewport: ViewportSize): number {
  // Permit one further factor of two beyond the full-tree fit. No fixed floor
  // can accommodate trees whose width increases as more branches are added.
  return bounds
    ? Math.min(DEFAULT_MIN_ZOOM, getFitView(bounds, viewport).scale / 2)
    : DEFAULT_MIN_ZOOM;
}

export function clampTreeZoom(value: number, minZoom = DEFAULT_MIN_ZOOM): number {
  const minimum =
    Number.isFinite(minZoom) && minZoom > 0 ? Math.min(minZoom, MAX_TREE_ZOOM) : DEFAULT_MIN_ZOOM;
  return Math.min(Math.max(Number.isFinite(value) ? value : 1, minimum), MAX_TREE_ZOOM);
}

export function zoomAtPoint(
  view: TreeView,
  zoom: number,
  point: { x: number; y: number },
  minZoom = DEFAULT_MIN_ZOOM
): TreeView {
  const scale = Number.isFinite(view.scale) && view.scale > 0 ? view.scale : 1;
  const x = Number.isFinite(view.x) ? view.x : 0;
  const y = Number.isFinite(view.y) ? view.y : 0;
  const nextScale = clampTreeZoom(zoom, minZoom);
  return {
    x: point.x - ((point.x - x) / scale) * nextScale,
    y: point.y - ((point.y - y) / scale) * nextScale,
    scale: nextScale,
  };
}

export function intersectsViewport(
  bounds: TreeBounds,
  view: TreeView,
  viewport: ViewportSize,
  padding = 300
): boolean {
  return (
    bounds.right * view.scale + view.x >= -padding &&
    bounds.left * view.scale + view.x <= viewport.w + padding &&
    bounds.bottom * view.scale + view.y >= -padding &&
    bounds.top * view.scale + view.y <= viewport.h + padding
  );
}

// World-space geometry is independent of the current camera. Reuse it for
// drawing, hit-testing and clipping, including links with both ends offscreen.
type Size = ReturnType<typeof getNodeDimensions>;
export function connection(
  parent: Person,
  child: Person,
  parentSize: Size,
  childSize: Size,
  style: AppSettings['lineStyle']
) {
  const x = parent.manualX,
    y = parent.manualY + parentSize.h / 2;
  const u = child.manualX,
    v = child.manualY - childSize.h / 2;
  const mid = (y + v) / 2;
  const path =
    style === 'straight'
      ? `M ${x} ${y} L ${u} ${v}`
      : style === 'step'
        ? `M ${x} ${y} L ${x} ${mid} L ${u} ${mid} L ${u} ${v}`
        : `M ${x} ${y} C ${x} ${mid}, ${u} ${mid}, ${u} ${v}`;
  return {
    path,
    bounds: {
      left: Math.min(x, u),
      right: Math.max(x, u),
      top: Math.min(y, v),
      bottom: Math.max(y, v),
      width: Math.abs(x - u),
      height: Math.abs(y - v),
    },
  };
}

// A bounded grid keeps typical detail queries local. Very long links stay
// in a separate list instead of being copied into thousands of grid cells.
export function spatialLookup(items: { person: Person; bounds: TreeBounds }[]) {
  const cell = (x: number) => Math.floor(x / 1024);
  const buckets = new Map<string, number[]>();
  const wide: number[] = [];
  items.forEach(({ bounds: b }, i) => {
    const x0 = cell(b.left),
      x1 = cell(b.right),
      y0 = cell(b.top),
      y1 = cell(b.bottom);
    if (
      !Number.isSafeInteger(x0) ||
      !Number.isSafeInteger(x1) ||
      !Number.isSafeInteger(y0) ||
      !Number.isSafeInteger(y1) ||
      (x1 - x0 + 1) * (y1 - y0 + 1) > 12
    ) {
      wide.push(i);
      return;
    }
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) {
        const key = x + ',' + y;
        const list = buckets.get(key);
        if (list) list.push(i);
        else buckets.set(key, [i]);
      }
  });
  return (view: TreeView, size: ViewportSize) => {
    const x0 = cell((-300 - view.x) / view.scale),
      x1 = cell((size.w + 300 - view.x) / view.scale);
    const y0 = cell((-300 - view.y) / view.scale),
      y1 = cell((size.h + 300 - view.y) / view.scale);
    const intersects = (item: (typeof items)[number]) =>
      intersectsViewport(item.bounds, view, size);
    if (![x0, x1, y0, y1].every(Number.isSafeInteger) || (x1 - x0 + 1) * (y1 - y0 + 1) > 512)
      return items.filter(intersects).map((item) => item.person);
    const found = new Set(wide);
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) {
        const group = buckets.get(x + ',' + y);
        if (group) for (const i of group) found.add(i);
      }
    return Array.from(found)
      .filter((i) => intersects(items[i]))
      .sort((a, b) => a - b)
      .map((i) => items[i].person);
  };
}
