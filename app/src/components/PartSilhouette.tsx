import { useId } from 'react';
/** Outline the union of the painted triangles, including holes, rather than a box
 * or each individual mesh triangle. geometry() normalizes projected winding. */
export default function PartSilhouette({
  path,
  transform,
  selected = false,
  invalid = false,
}: {
  path: string;
  transform?: string;
  selected?: boolean;
  invalid?: boolean;
}) {
  const id = 'part-outline-' + useId().replace(/:/g, '');
  return (
    <g transform={transform}>
      <defs>
        <filter
          id={id}
          x="-10%"
          y="-10%"
          width="120%"
          height="120%"
          colorInterpolationFilters="sRGB"
        >
          <feMorphology
            in="SourceAlpha"
            operator="dilate"
            radius={selected ? 0.55 : 0.3}
            result="border"
          />
          <feFlood
            floodColor={invalid ? '#b64d35' : selected ? '#17665b' : '#397d71'}
            result="color"
          />
          <feComposite in="color" in2="border" operator="in" result="outline" />
          <feMerge>
            <feMergeNode in="outline" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <path
        d={path}
        fillRule="nonzero"
        fill={invalid ? '#e7a08b' : selected ? '#4eaa9b' : '#83bdb6'}
        filter={`url(#${id})`}
      />
    </g>
  );
}
