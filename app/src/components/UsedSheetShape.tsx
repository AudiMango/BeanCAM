import { useId } from 'react';
import type { Stock } from '../lib/model';

/** Shades the parts of the stock rectangle a used sheet does not cover: outside its outline and
 * inside its old cutouts. Drawn in stock mm with Y up, inside the sheet's flipped group. */
export default function UsedSheetShape({ stock }: { stock: Stock }) {
  const id = 'used-sheet-' + useId().replace(/:/g, '');
  const u = stock.usedSheet;
  if (!u) return null;
  const ring = (r: number[][]) => 'M' + r.map((p) => p.join(',')).join('L') + 'Z';
  return (
    <g className="used-sheet-shape" aria-hidden="true">
      <clipPath id={id}>
        <rect width={stock.w} height={stock.h} />
      </clipPath>
      <path
        clipPath={`url(#${id})`}
        fillRule="evenodd"
        d={`M0,0H${stock.w}V${stock.h}H0Z` + [u.outline, ...u.holes].map(ring).join('')}
      />
      <path
        clipPath={`url(#${id})`}
        className="used-sheet-edge"
        d={[u.outline, ...u.holes].map(ring).join('')}
        vectorEffect="non-scaling-stroke"
      />
    </g>
  );
}
