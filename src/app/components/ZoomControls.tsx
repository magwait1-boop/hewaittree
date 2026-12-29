'use client';
import { Scan, TreeDeciduous, Plus, Minus } from 'lucide-react';
import React from 'react';
import { clampTreeZoom, DEFAULT_MIN_ZOOM, MAX_TREE_ZOOM } from '@/lib/treeViewport';

interface Props {
  zoom: number;
  minZoom?: number;
  onZoomChange: (zoom: number) => void;
  onRoot: () => void;
  onFit: () => void;
}

export default function ZoomControls({
  zoom,
  minZoom = DEFAULT_MIN_ZOOM,
  onZoomChange,
  onRoot,
  onFit,
}: Props) {
  const safeZoom = clampTreeZoom(zoom, minZoom);
  return (
    <div className="no-print zoom-stack" style={{ direction: 'ltr' }}>
      <button
        type="button"
        disabled={safeZoom >= MAX_TREE_ZOOM}
        onClick={() => onZoomChange(clampTreeZoom(safeZoom * 1.2, minZoom))}
        className="zoom-btn"
        aria-label="تكبير"
        title="تكبير"
      >
        <Plus />
      </button>
      <button
        type="button"
        onClick={onFit}
        className="zoom-btn text-sm"
        aria-label="ملاءمة الشجرة كاملة"
        title="ملاءمة الشجرة كاملة"
      >
        <Scan />
      </button>
      <button
        className="zoom-btn"
        title="العودة إلى الجد الأكبر"
        aria-label="العودة إلى الجد الأكبر"
        onClick={onRoot}
      >
        <TreeDeciduous />
      </button>
      <button
        type="button"
        disabled={safeZoom <= minZoom}
        onClick={() => onZoomChange(clampTreeZoom(safeZoom / 1.2, minZoom))}
        className="zoom-btn"
        aria-label="تصغير"
        title="تصغير"
      >
        <Minus />
      </button>
    </div>
  );
}
