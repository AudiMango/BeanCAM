'use client';
import PartSilhouette from './PartSilhouette';
import { useState } from 'react';
import type { Part, Placement, Stock } from '../lib/model';
import type { geometry } from '../lib/domain';
import { rotated } from '../lib/shapes';
import { length, type Unit } from '../lib/units';
import { minimumStock } from '../lib/minimum-stock';
import UsedSheetShape from './UsedSheetShape';
type Props = {
  parts: Part[];
  placed: Placement[];
  stock: Stock;
  sheets: number;
  geo: Record<string, ReturnType<typeof geometry>>;
  busy: boolean;
  canPreview: boolean;
  preview: () => void;
  unit: Unit;
};
export default function LayoutPreview({
  parts,
  placed,
  stock,
  sheets,
  geo,
  busy,
  canPreview,
  preview,
  unit,
}: Props) {
  const [active, Active] = useState(1),
    [selected, Select] = useState('');
  const sheet = Math.min(active, sheets),
    picked = placed.find((p) => p.id === selected);
  // The smallest blank this sheet's layout needs, measured from the lower-left origin.
  // A used sheet is what it is: no smaller rectangle is suggested for it.
  const blank = stock.usedSheet
    ? undefined
    : minimumStock(
        stock,
        placed,
        parts.filter((p) => geo[p.id]).map((p) => ({ id: p.id, geometry: geo[p.id] })),
      )?.find((b) => b.sheet === sheet);
  const name = (id: string) =>
    parts.find((p) => p.id === id)?.name.replace(/\.(step|stp)$/i, '') || id;
  return (
    <section className="layout-preview-panel" aria-label="Stock layout preview">
      <div className="section-heading">
        <div>
          <h2>Layout preview</h2>
        </div>
        <button disabled={busy || !canPreview} onClick={preview}>
          {placed.length ? 'Update preview' : 'Preview layout'}
        </button>
      </div>
      {placed.length ? (
        <>
          <nav className="sheet-tabs" aria-label="Preview sheets">
            {Array.from({ length: sheets }, (_, i) => {
              const n = placed.filter((p) => p.sheet === i + 1).length;
              return (
                <button
                  key={i}
                  aria-pressed={sheet === i + 1}
                  onClick={() => {
                    Active(i + 1);
                    Select('');
                  }}
                >
                  Sheet {i + 1}{' '}
                  <small>
                    ({n} {n === 1 ? 'part' : 'parts'})
                  </small>
                </button>
              );
            })}
          </nav>
          <div className="layout-preview-canvas">
            <svg
              viewBox={`-8 -8 ${stock.w + 16} ${stock.h + 16}`}
              style={{ aspectRatio: `${stock.w + 16}/${stock.h + 16}` }}
              aria-label={`Sheet ${sheet}, ${length(stock.w, unit)} by ${length(stock.h, unit)} ${unit}`}
            >
              <g transform={`translate(0,${stock.h}) scale(1,-1)`}>
                <rect
                  width={stock.w}
                  height={stock.h}
                  fill="var(--canvas-bg)"
                  stroke="var(--canvas-line)"
                  vectorEffect="non-scaling-stroke"
                />
                <UsedSheetShape stock={stock} />
                <rect
                  x={stock.margin}
                  y={stock.margin}
                  width={Math.max(0, stock.w - 2 * stock.margin)}
                  height={Math.max(0, stock.h - 2 * stock.margin)}
                  fill="none"
                  stroke="var(--canvas-line)"
                  strokeDasharray="4 4"
                  vectorEffect="non-scaling-stroke"
                />
                {placed
                  .filter((p) => p.sheet === sheet)
                  .map((p) => {
                    const g = geo[p.part];
                    if (!g) return null;
                    const b = rotated(g, p.rot);
                    return (
                      <g
                        key={p.id}
                        transform={`translate(${p.x - b.minX},${p.y - b.minY}) rotate(${p.rot})`}
                        role="button"
                        tabIndex={0}
                        aria-label={`${name(p.part)}, ${p.rot} degrees`}
                        aria-pressed={selected === p.id}
                        onClick={() => Select(p.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            Select(p.id);
                          }
                        }}
                      >
                        <title>
                          {name(p.part)} · {p.rot}° · X {length(p.x, unit)}, Y {length(p.y, unit)}{' '}
                          {unit}
                        </title>
                        <PartSilhouette path={g.path} selected={selected === p.id} />
                      </g>
                    );
                  })}
                <circle r="3" fill="var(--cyan)" />
              </g>
            </svg>
          </div>
          {blank && (
            <p>
              Smallest blank: {length(blank.widthMm, unit)} × {length(blank.heightMm, unit)} {unit}
            </p>
          )}
          {picked && (
            <p className="notice">
              {name(picked.part)} · X {length(picked.x, unit)} · Y {length(picked.y, unit)} {unit} ·{' '}
              {picked.rot}°
            </p>
          )}
        </>
      ) : (
        <div className="empty-state">
          <strong>No layout yet</strong>
        </div>
      )}
    </section>
  );
}
