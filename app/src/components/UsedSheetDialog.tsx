'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { UsedSheet } from '../lib/model';
import {
  refineQuad,
  calibrate,
  topView,
  applyH,
  invertH,
  drawnOutline,
  frameSheet,
  type Photo,
  type Pt,
  type Quad,
  type Calibration,
  type TopView,
  type StraightEdge,
} from '../lib/photo-trace';
import { DEFAULT_PHOTO_ALLOWANCE, validUsedSheet } from '../lib/used-sheet';
import { length, unitScale, inputDigits, type Unit } from '../lib/units';
import NumberField from './NumberField';

type Tool = 'area' | 'cutout' | 'square' | 'bottom' | 'left';
/** The area to use and the old cutouts inside it, as clicked, in photo pixels: they stay put when
 * the tilt correction changes. `square` lists the area's corners known to be right angles. */
type Drawn = { outline: Pt[] | null; holes: Pt[][]; square: number[] };
const REFERENCE_KEY = 'beancam-reference-block-mm';
const same = (a: Pt, b: Pt) => a[0] === b[0] && a[1] === b[1];

/** Photo of a partly used sheet → the area to use, placed at a work origin the user picks.
 * Everything is marked by hand: the corners of a flat rectangle of known size give the scale,
 * then the corners of the area are clicked and joined by straight lines. Nothing is uploaded. */
export default function UsedSheetDialog({
  unit,
  allowance: initialAllowance,
  close,
  apply,
}: {
  unit: Unit;
  allowance?: number;
  close: () => void;
  apply: (sheet: { w: number; h: number; usedSheet: UsedSheet }) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    photoCanvas = useRef<HTMLCanvasElement>(null),
    viewCanvas = useRef<HTMLCanvasElement>(null);
  const [referenceLength, ReferenceLength] = useState(50),
    [referenceWidth, ReferenceWidth] = useState(50),
    [photo, setPhoto] = useState<Photo | null>(null),
    [references, References] = useState<Quad[]>([]),
    [corners, Corners] = useState<Pt[]>([]),
    [stage, Stage] = useState<'photo' | 'sheet'>('photo'),
    [calibration, setCalibration] = useState<Calibration | null>(null),
    [view, setView] = useState<TopView | null>(null),
    [tool, Tool] = useState<Tool>('area'),
    [drawn, Drawn] = useState<Drawn>({ outline: null, holes: [], square: [] }),
    [draft, Draft] = useState<Pt[]>([]),
    [bottom, Bottom] = useState<[Pt, Pt] | null>(null),
    [left, Left] = useState<[Pt, Pt] | null>(null),
    [measured, Measured] = useState<number | null>(null),
    [allowance, Allowance] = useState(initialAllowance ?? DEFAULT_PHOTO_ALLOWANCE),
    [busy, Busy] = useState(false),
    [error, setError] = useState('');
  const dragging = useRef<{ ring: number; index: number; pointer: number } | null>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null,
      dialog = ref.current;
    dialog?.showModal();
    const saved = (localStorage.getItem(REFERENCE_KEY) || '').split('x').map(Number);
    if (saved[0] > 0 && saved[0] <= 1000) {
      ReferenceLength(saved[0]);
      ReferenceWidth(saved[1] > 0 && saved[1] <= 1000 ? saved[1] : saved[0]);
    }
    return () => {
      dialog?.close();
      previous?.focus();
    };
  }, []);

  async function choose(file: File | undefined) {
    if (!file) return;
    Busy(true);
    setError('');
    try {
      const bitmap = await createImageBitmap(file),
        scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height)),
        canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = context.getImageData(0, 0, canvas.width, canvas.height);
      setPhoto({ width: data.width, height: data.height, data: data.data });
      References([]);
      Corners([]);
    } catch {
      setError('This photo could not be opened. Choose a JPEG or PNG.');
    } finally {
      Busy(false);
    }
  }
  useEffect(() => {
    const canvas = photoCanvas.current;
    if (!canvas || !photo || stage !== 'photo') return;
    canvas.width = photo.width;
    canvas.height = photo.height;
    canvas
      .getContext('2d')!
      .putImageData(
        new ImageData(new Uint8ClampedArray(photo.data), photo.width, photo.height),
        0,
        0,
      );
  }, [photo, stage]);
  useEffect(() => {
    const canvas = viewCanvas.current;
    if (!canvas || !view || stage !== 'sheet') return;
    canvas.width = view.width;
    canvas.height = view.height;
    canvas
      .getContext('2d')!
      .putImageData(new ImageData(new Uint8ClampedArray(view.data), view.width, view.height), 0, 0);
  }, [view, stage]);

  function svgPoint(e: {
    currentTarget: SVGSVGElement;
    clientX: number;
    clientY: number;
  }): Pt | null {
    const matrix = e.currentTarget.getScreenCTM();
    if (!matrix) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    return [p.x, p.y];
  }
  /** Four clicks mark one reference; its sides are then moved onto the object's real edges. */
  function referenceCorner(e: PointerEvent<SVGSVGElement>) {
    if (!photo) return;
    const p = svgPoint(e);
    if (!p) return;
    const next = [...corners, p];
    if (next.length < 4) return Corners(next);
    const cx = next.reduce((s, c) => s + c[0], 0) / 4,
      cy = next.reduce((s, c) => s + c[1], 0) / 4;
    next.sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
    References([...references, refineQuad(photo, next as Quad, true)]);
    Corners([]);
  }
  /** Works out scale and tilt again, using the area's corners marked as square. */
  function measure(next: Drawn) {
    if (!photo) return false;
    try {
      const outline = next.outline || [],
        n = outline.length,
        c = calibrate(
          photo,
          references,
          referenceLength,
          referenceWidth,
          next.square.map((i) => [outline[i], outline[(i + n - 1) % n], outline[(i + 1) % n]]),
        );
      setView(topView(photo, c));
      setCalibration(c);
      setError('');
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }
  function flatten() {
    if (!photo) return;
    const empty = { outline: null, holes: [], square: [] };
    if (measure(empty)) {
      localStorage.setItem(REFERENCE_KEY, referenceLength + 'x' + referenceWidth);
      Drawn(empty);
      Draft([]);
      Bottom(null);
      Left(null);
      Measured(null);
      Tool('area');
      Stage('sheet');
    }
  }

  /** mm on the sheet (y up) → top-view pixels. */
  const px = (p: Pt | number[]): Pt =>
    view ? [(p[0] - view.x0) * view.pxPerMm, (-p[1] - view.y0) * view.pxPerMm] : [0, 0];
  const inverse = useMemo(() => calibration && invertH(calibration.homography), [calibration]);
  /** Photo pixels → mm on the sheet (y up), and a top-view click → photo pixels. */
  const mm = (p: Pt): Pt => {
    if (!calibration) return p;
    const m = applyH(calibration.homography, p);
    return [m[0], -m[1]];
  };
  const photoPoint = (p: Pt): Pt =>
    view && inverse
      ? applyH(inverse, [view.x0 + p[0] / view.pxPerMm, view.y0 + p[1] / view.pxPerMm])
      : p;
  /** Photo pixels → top-view pixels. */
  const show = (p: Pt) => px(mm(p));
  const shape = useMemo(() => {
    try {
      return drawn.outline && calibration
        ? drawnOutline(
            drawn.outline.map(mm),
            drawn.holes.map((h) => h.map(mm)),
          )
        : null;
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawn, calibration]);
  /** The chosen edges follow their corners when those are dragged; the longest side is the
   * bottom edge until another is picked. */
  const edgeOf = (ends: [Pt, Pt] | null) =>
    (ends && shape?.edges.find((e) => same(e.a, mm(ends[0])) && same(e.b, mm(ends[1])))) || null;
  /** A side's two ends in photo pixels. */
  const ends = (e: StraightEdge): [Pt, Pt] | null => {
    const i = shape?.outline.findIndex((p) => same(p, e.a)) ?? -1,
      o = drawn.outline;
    return o && i >= 0 ? [o[i], o[(i + 1) % o.length]] : null;
  };
  const bottomEdge = edgeOf(bottom) || shape?.edges[0] || null,
    leftEdge = edgeOf(left);
  const scale = bottomEdge && measured ? measured / bottomEdge.length : 1;
  const framed = useMemo(() => {
    if (!shape || !bottomEdge) return null;
    try {
      return frameSheet(shape, bottomEdge, leftEdge === bottomEdge ? null : leftEdge, scale);
    } catch {
      return null;
    }
  }, [shape, bottomEdge, leftEdge, scale]);
  const usable = framed && framed.w > 0 && framed.h > 0 && framed.w <= 10000 && framed.h <= 10000;

  /** Each click adds a corner; clicking the first corner again closes the shape. */
  function areaCorner(e: PointerEvent<SVGSVGElement>) {
    if (!view || (tool !== 'area' && tool !== 'cutout')) return;
    const p = svgPoint(e);
    if (!p) return;
    if (draft.length >= 3) {
      const first = show(draft[0]);
      if (Math.hypot(first[0] - p[0], first[1] - p[1]) < view.width / 50) {
        if (tool === 'area') {
          Drawn({ outline: draft, holes: [], square: [] });
          if (drawn.square.length) measure({ outline: draft, holes: [], square: [] });
          Bottom(null);
          Left(null);
          Measured(null);
          Tool('bottom');
        } else Drawn({ ...drawn, holes: [...drawn.holes, draft] });
        Draft([]);
        return;
      }
    }
    Draft([...draft, photoPoint(p)]);
  }
  function dragCorner(e: PointerEvent<SVGSVGElement>) {
    const d = dragging.current;
    if (!d || d.pointer !== e.pointerId || !drawn.outline) return;
    const p = svgPoint(e);
    if (!p) return;
    const to = photoPoint(p),
      from = (d.ring < 0 ? drawn.outline : drawn.holes[d.ring])[d.index],
      move = (ring: Pt[]) => ring.map((c, i) => (i === d.index ? to : c)),
      follow = (ends: [Pt, Pt] | null) =>
        ends && (ends.map((c) => (same(c, from) ? to : c)) as [Pt, Pt]);
    Drawn(
      d.ring < 0
        ? { ...drawn, outline: move(drawn.outline) }
        : { ...drawn, holes: drawn.holes.map((h, i) => (i === d.ring ? move(h) : h)) },
    );
    if (d.ring < 0) {
      Bottom(follow);
      Left(follow);
    }
  }
  /** Dragging a corner of an area with square corners changes the tilt correction. */
  function endDrag() {
    if (dragging.current && drawn.square.length) measure(drawn);
    dragging.current = null;
  }
  function toggleSquare(index: number) {
    const square = drawn.square.includes(index)
        ? drawn.square.filter((i) => i !== index)
        : [...drawn.square, index],
      next = { ...drawn, square };
    if (measure(next)) Drawn(next);
  }
  function pickEdge(edge: StraightEdge) {
    if (tool === 'bottom') {
      Bottom(ends(edge));
      Measured(null);
      if (leftEdge === edge) Left(null);
    } else if (tool === 'left' && edge !== bottomEdge && shape && bottomEdge) {
      if (leftEdge === edge) return Left(null);
      // X zero is on the left edge, so it has to be at the left end of the bottom edge.
      if (frameSheet(shape, bottomEdge, edge).w < 1)
        return setError(
          'That side is at the right end of the bottom edge. Pick the side at its left end.',
        );
      setError('');
      Left(ends(edge));
    }
  }
  function use() {
    if (!framed || !usable) return;
    const usedSheet = { outline: framed.outline, holes: framed.holes, allowance };
    try {
      validUsedSheet(usedSheet);
    } catch {
      return setError('This area could not be kept. Draw it again with fewer corners.');
    }
    apply({ w: framed.w, h: framed.h, usedSheet });
  }
  const line = (e: StraightEdge) => {
    const a = px(e.a),
      b = px(e.b);
    return { x1: a[0], y1: a[1], x2: b[0], y2: b[1] };
  };
  const ring = (r: number[][]) => 'M' + r.map((p) => px(p).join(',')).join('L') + 'Z';
  const fit = (w: number, h: number) => ({
    aspectRatio: `${w}/${h}`,
    maxWidth: `calc(64vh * ${w / h})`,
  });
  const drawing = tool === 'area' || tool === 'cutout';
  const axis = framed && view ? Math.max(40, 60 / view.pxPerMm) : 0;
  return (
    <dialog
      ref={ref}
      className="remove-dialog used-sheet-dialog"
      aria-labelledby="used-sheet-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <h2 id="used-sheet-title">Used sheet from a photo</h2>
      {stage === 'photo' ? (
        <>
          <div className="used-sheet-controls">
            {(
              [
                ['Reference length', referenceLength, ReferenceLength],
                ['Reference width', referenceWidth, ReferenceWidth],
              ] as const
            ).map(([label, value, set]) => (
              <label
                key={label}
                title="A flat rectangle of known size lying on the sheet, such as a sheet of paper. Measure it with a ruler"
              >
                {label} ({unit})
                <NumberField
                  value={value}
                  scale={unitScale(unit)}
                  digits={inputDigits(unit)}
                  valid={(n) => n >= 5 && n <= 1000}
                  onValue={(n) => {
                    if (n !== null) set(n);
                  }}
                />
              </label>
            ))}
            <label
              className="button"
              title="Photograph the whole sheet from straight above with the reference lying flat on it"
            >
              {photo ? 'Choose another photo' : 'Choose photo'}
              <input
                type="file"
                accept="image/*"
                className="visually-hidden"
                disabled={busy}
                onChange={(e) => {
                  choose(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>
            {corners.length > 0 && <button onClick={() => Corners([])}>Clear corners</button>}
          </div>
          {photo && (
            <>
              <div className="used-sheet-stage" style={fit(photo.width, photo.height)}>
                <canvas ref={photoCanvas} />
                <svg
                  viewBox={`0 0 ${photo.width} ${photo.height}`}
                  className="picking"
                  onPointerDown={referenceCorner}
                  aria-label="Photo. Click the four corners of the reference"
                >
                  {references.map((q, i) => (
                    <polygon
                      key={i}
                      className="used-sheet-block"
                      points={q.map((p) => p.join(',')).join(' ')}
                      vectorEffect="non-scaling-stroke"
                      role="button"
                      tabIndex={0}
                      aria-label={`Remove reference ${i + 1}`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        References(references.filter((_, j) => j !== i));
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ')
                          References(references.filter((_, j) => j !== i));
                      }}
                    >
                      <title>Remove this reference</title>
                    </polygon>
                  ))}
                  {corners.map((p, i) => (
                    <circle
                      key={i}
                      cx={p[0]}
                      cy={p[1]}
                      r={photo.width / 200}
                      className="used-sheet-corner"
                    />
                  ))}
                </svg>
              </div>
              <p role="status" className="notice">
                {corners.length
                  ? `Corner ${corners.length} of 4`
                  : references.length
                    ? `${references.length} ${references.length === 1 ? 'reference' : 'references'} marked`
                    : 'Click the four corners of the reference'}
              </p>
            </>
          )}
        </>
      ) : (
        view && (
          <>
            <div className="used-sheet-controls">
              <label>
                Click to
                <select
                  value={tool}
                  onChange={(e) => {
                    Tool(e.target.value as Tool);
                    Draft([]);
                  }}
                >
                  <option
                    value="area"
                    title="Click each corner of the area to use, then the first corner again. Corners can be dragged afterwards"
                  >
                    Draw the area to use
                  </option>
                  {drawn.outline && (
                    <>
                      <option
                        value="cutout"
                        title="Click each corner of an old cutout inside the area, then the first corner again"
                      >
                        Draw a cutout
                      </option>
                      <option
                        value="square"
                        title="Click each corner of the area that is a true right angle on the sheet. Corrects camera tilt; two corners on the same side work best"
                      >
                        Mark square corners
                      </option>
                      <option
                        value="bottom"
                        title="The side that lies along the machine's X axis. Y zero is on it"
                      >
                        Set bottom edge
                      </option>
                      <option
                        value="left"
                        title="The side you zero X on. Without one, X zero is the area's leftmost point"
                      >
                        Set left edge
                      </option>
                    </>
                  )}
                </select>
              </label>
              {drawing && draft.length > 0 && (
                <button onClick={() => Draft(draft.slice(0, -1))}>Undo corner</button>
              )}
              {drawn.holes.length > 0 && !draft.length && (
                <button onClick={() => Drawn({ ...drawn, holes: drawn.holes.slice(0, -1) })}>
                  Remove last cutout
                </button>
              )}
              {bottomEdge && (
                <label title="Measure this side with a ruler and type its length to correct the scale">
                  Bottom edge length ({unit})
                  <NumberField
                    key={bottomEdge.length}
                    value={measured ?? bottomEdge.length}
                    scale={unitScale(unit)}
                    digits={inputDigits(unit)}
                    valid={(n) => n > bottomEdge.length * 0.8 && n < bottomEdge.length * 1.25}
                    onValue={(n) => {
                      if (n !== null) Measured(n);
                    }}
                  />
                </label>
              )}
              <label title="Extra distance parts keep from the area's sides and old cutouts, on top of the stock edge margin, to cover errors in the photo and the clicks">
                Photo allowance ({unit})
                <NumberField
                  min="0"
                  value={allowance}
                  scale={unitScale(unit)}
                  digits={inputDigits(unit)}
                  valid={(n) => n >= 0 && n <= 100}
                  onValue={(n) => {
                    if (n !== null) Allowance(n);
                  }}
                />
              </label>
            </div>
            <div className="used-sheet-stage" style={fit(view.width, view.height)}>
              <canvas ref={viewCanvas} />
              <svg
                viewBox={`0 0 ${view.width} ${view.height}`}
                className={drawing ? 'painting' : undefined}
                aria-label="Sheet seen from above"
                onPointerDown={areaCorner}
                onPointerMove={dragCorner}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                {shape && (
                  <path
                    className="used-sheet-outline used-sheet-area"
                    fillRule="evenodd"
                    d={[shape.outline, ...shape.holes].map(ring).join('')}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {(tool === 'bottom' || tool === 'left') &&
                  shape?.edges.map((e, i) => (
                    <line
                      key={i}
                      {...line(e)}
                      className="used-sheet-pick"
                      vectorEffect="non-scaling-stroke"
                      role="button"
                      tabIndex={0}
                      aria-label={`Side, ${length(e.length * scale, unit)} ${unit}`}
                      onPointerDown={() => pickEdge(e)}
                      onKeyDown={(k) => {
                        if (k.key === 'Enter' || k.key === ' ') pickEdge(e);
                      }}
                    />
                  ))}
                {leftEdge && leftEdge !== bottomEdge && (
                  <line
                    {...line(leftEdge)}
                    className="used-sheet-left"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {bottomEdge && (
                  <line
                    {...line(bottomEdge)}
                    className="used-sheet-bottom"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {draft.length > 0 && (
                  <>
                    <polyline
                      className="used-sheet-outline"
                      points={draft.map((p) => show(p).join(',')).join(' ')}
                      vectorEffect="non-scaling-stroke"
                    />
                    {draft.map((p, i) => (
                      <circle
                        key={i}
                        cx={show(p)[0]}
                        cy={show(p)[1]}
                        r={view.width / (i ? 220 : 110)}
                        className="used-sheet-corner"
                      />
                    ))}
                  </>
                )}
                {!draft.length &&
                  [drawn.outline || [], ...drawn.holes].map((points, r) =>
                    points.map((p, i) => (
                      <circle
                        key={r + ':' + i}
                        cx={show(p)[0]}
                        cy={show(p)[1]}
                        r={view.width / (r === 0 && drawn.square.includes(i) ? 90 : 130)}
                        className={
                          'used-sheet-corner used-sheet-handle' +
                          (r === 0 && drawn.square.includes(i) ? ' used-sheet-square' : '')
                        }
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          if (tool === 'square') {
                            if (r === 0) toggleSquare(i);
                            return;
                          }
                          dragging.current = { ring: r - 1, index: i, pointer: e.pointerId };
                          e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId);
                        }}
                      >
                        <title>
                          {tool === 'square'
                            ? 'Click if this corner is a right angle on the sheet'
                            : 'Drag to move this corner'}
                        </title>
                      </circle>
                    )),
                  )}
                {framed &&
                  (() => {
                    const o = px(framed.origin),
                      x = px([
                        framed.origin[0] + framed.xAxis[0] * axis,
                        framed.origin[1] + framed.xAxis[1] * axis,
                      ]),
                      y = px([
                        framed.origin[0] - framed.xAxis[1] * axis,
                        framed.origin[1] + framed.xAxis[0] * axis,
                      ]);
                    return (
                      <g className="used-sheet-origin">
                        <line
                          x1={o[0]}
                          y1={o[1]}
                          x2={x[0]}
                          y2={x[1]}
                          vectorEffect="non-scaling-stroke"
                        />
                        <line
                          x1={o[0]}
                          y1={o[1]}
                          x2={y[0]}
                          y2={y[1]}
                          vectorEffect="non-scaling-stroke"
                        />
                        <circle cx={o[0]} cy={o[1]} r={view.width / 150} />
                        <text x={x[0]} y={x[1]} fontSize={view.width / 45}>
                          X
                        </text>
                        <text x={y[0]} y={y[1]} fontSize={view.width / 45}>
                          Y
                        </text>
                      </g>
                    );
                  })()}
              </svg>
            </div>
            <p role="status" className="notice">
              {framed && usable ? (
                <>
                  Area {length(framed.w, unit)} × {length(framed.h, unit)} {unit}
                  {drawn.holes.length > 0 &&
                    ` · ${drawn.holes.length} ${drawn.holes.length === 1 ? 'cutout' : 'cutouts'}`}
                  {framed.corner !== null && ` · corner ${framed.corner.toFixed(1)}°`}
                </>
              ) : draft.length >= 3 ? (
                'Click the first corner again to finish'
              ) : (
                'Click each corner of the area to use'
              )}
              {calibration?.flat && ' · tilt not corrected (one small reference)'}
              {calibration &&
                calibration.squared > 0 &&
                ` · tilt corrected from ${calibration.squared} square ${calibration.squared === 1 ? 'corner' : 'corners'}`}
              {calibration && calibration.blocks.length > 1 && (
                <> · references agree within {length(calibration.fitError, 'mm', 2)} mm</>
              )}
            </p>
          </>
        )
      )}
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      <div className="remove-actions">
        {stage === 'sheet' && <button onClick={() => Stage('photo')}>Back</button>}
        <button onClick={close}>Cancel</button>
        {stage === 'photo' ? (
          <button
            className="primary"
            disabled={!photo || !references.length || corners.length > 0}
            onClick={flatten}
          >
            Next
          </button>
        ) : (
          <button className="primary" disabled={!usable} onClick={use}>
            Use this area
          </button>
        )}
      </div>
    </dialog>
  );
}
