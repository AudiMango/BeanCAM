'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { UsedSheet } from '../lib/model';
import {
  findBlocks,
  refineQuad,
  calibrate,
  topView,
  findSheet,
  traceOutline,
  frameSheet,
  type Photo,
  type Pt,
  type Quad,
  type Calibration,
  type TopView,
  type SheetMask,
  type SheetOutline,
  type StraightEdge,
} from '../lib/photo-trace';
import { DEFAULT_PHOTO_ALLOWANCE, validUsedSheet } from '../lib/used-sheet';
import { length, unitScale, inputDigits, type Unit } from '../lib/units';
import NumberField from './NumberField';

type Tool = 'bottom' | 'left' | 'add' | 'remove' | 'line';
type Traced = { sheet: SheetMask; outline: SheetOutline };
const BLOCK_KEY = 'beancam-reference-block-mm';
const middle = (e: StraightEdge): Pt => [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2];
/** The same physical edge after the outline was traced again, if it is still there. */
const sameEdge = (previous: StraightEdge | null, edges: StraightEdge[]) =>
  (previous &&
    edges.find(
      (e) =>
        Math.hypot(middle(e)[0] - middle(previous)[0], middle(e)[1] - middle(previous)[1]) < 12 &&
        Math.abs(e.length - previous.length) < 0.2 * previous.length,
    )) ||
  null;

/** Photo of a partly used sheet → its outline and old cutouts, placed at a work origin the user
 * picks. Printed blocks of a known size on the sheet give the scale; nothing is uploaded. */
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
  const [blockSize, BlockSize] = useState(50),
    [blockOther, BlockOther] = useState(50),
    [photo, setPhoto] = useState<Photo | null>(null),
    [blocks, Blocks] = useState<Quad[]>([]),
    [adding, Adding] = useState<Pt[] | null>(null),
    [stage, Stage] = useState<'photo' | 'sheet'>('photo'),
    [calibration, setCalibration] = useState<Calibration | null>(null),
    [view, setView] = useState<TopView | null>(null),
    [balance, Balance] = useState(0),
    [painted, Painted] = useState(0),
    [tool, Tool] = useState<Tool>('bottom'),
    [brush, Brush] = useState(10),
    [traced, setTraced] = useState<Traced | null>(null),
    [bottom, Bottom] = useState<StraightEdge | null>(null),
    [left, Left] = useState<StraightEdge | null>(null),
    [measured, Measured] = useState<number | null>(null),
    [allowance, Allowance] = useState(initialAllowance ?? DEFAULT_PHOTO_ALLOWANCE),
    [busy, Busy] = useState(false),
    [error, setError] = useState('');
  const paint = useRef<Uint8Array | null>(null),
    stroke = useRef<number | null>(null);
  const [lineStart, LineStart] = useState<Pt | null>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null,
      dialog = ref.current;
    dialog?.showModal();
    const saved = (localStorage.getItem(BLOCK_KEY) || '').split('x').map(Number);
    if (saved[0] > 0 && saved[0] <= 1000) {
      BlockSize(saved[0]);
      BlockOther(saved[1] > 0 && saved[1] <= 1000 ? saved[1] : saved[0]);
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
      const next = { width: data.width, height: data.height, data: data.data };
      setPhoto(next);
      Blocks(findBlocks(next));
      Adding(null);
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
  function addCorner(e: PointerEvent<SVGSVGElement>) {
    if (!adding || !photo) return;
    const p = svgPoint(e);
    if (!p) return;
    const corners = [...adding, p];
    if (corners.length < 4) return Adding(corners);
    const cx = corners.reduce((s, c) => s + c[0], 0) / 4,
      cy = corners.reduce((s, c) => s + c[1], 0) / 4;
    corners.sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
    Blocks([...blocks, refineQuad(photo, corners as Quad, true)]);
    Adding(null);
  }
  function findTheSheet() {
    if (!photo) return;
    setError('');
    try {
      const c = calibrate(photo, blocks, blockSize, blockOther),
        v = topView(photo, c);
      localStorage.setItem(BLOCK_KEY, blockSize + 'x' + blockOther);
      paint.current = new Uint8Array(v.width * v.height);
      setCalibration(c);
      setView(v);
      setTraced(null);
      Bottom(null);
      Left(null);
      Measured(null);
      Balance(0);
      Stage('sheet');
    } catch (e) {
      setError((e as Error).message);
    }
  }
  // Trace again whenever the detection balance or the painted corrections change.
  useEffect(() => {
    if (!view || !calibration || stage !== 'sheet') return;
    const timer = setTimeout(() => {
      try {
        const sheet = findSheet(view, calibration.blocks, { balance, paint: paint.current }),
          outline = traceOutline(sheet, view);
        setTraced({ sheet, outline });
        Bottom((b) => sameEdge(b, outline.edges) || outline.edges[0] || null);
        Left((l) => sameEdge(l, outline.edges));
        setError(
          !outline.edges.length
            ? 'No straight edge was found on the sheet. Add or remove sheet area to correct the outline.'
            : '',
        );
      } catch (e) {
        setTraced(null);
        setError((e as Error).message);
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [view, calibration, balance, painted, stage]);
  // Top view with everything that is not sheet dimmed.
  useEffect(() => {
    const canvas = viewCanvas.current;
    if (!canvas || !view || stage !== 'sheet') return;
    canvas.width = view.width;
    canvas.height = view.height;
    const pixels = new Uint8ClampedArray(view.data),
      mask = traced?.sheet.mask;
    if (mask)
      for (let p = 0; p < mask.length; p++)
        if (!mask[p]) {
          pixels[p * 4] *= 0.3;
          pixels[p * 4 + 1] *= 0.3;
          pixels[p * 4 + 2] = pixels[p * 4 + 2] * 0.3 + 40;
          pixels[p * 4 + 3] = 255;
        }
    canvas.getContext('2d')!.putImageData(new ImageData(pixels, view.width, view.height), 0, 0);
  }, [view, traced, stage]);

  const px = (p: Pt | number[]): Pt =>
    view ? [(p[0] - view.x0) * view.pxPerMm, (-p[1] - view.y0) * view.pxPerMm] : [0, 0];
  const scale = bottom && measured ? measured / bottom.length : 1;
  const framed = useMemo(() => {
    if (!traced || !bottom) return null;
    try {
      return frameSheet(traced.outline, bottom, left, scale);
    } catch {
      return null;
    }
  }, [traced, bottom, left, scale]);
  const usable = framed && framed.w > 0 && framed.h > 0 && framed.w <= 10000 && framed.h <= 10000;

  function brushAt(e: PointerEvent<SVGSVGElement>) {
    if (!view || !paint.current || (tool !== 'add' && tool !== 'remove')) return;
    const p = svgPoint(e);
    if (!p) return;
    const r = Math.max(1, (brush / 2) * view.pxPerMm),
      value = tool === 'add' ? 1 : 2,
      context = viewCanvas.current?.getContext('2d');
    for (
      let j = Math.max(0, Math.floor(p[1] - r));
      j <= Math.min(view.height - 1, Math.ceil(p[1] + r));
      j++
    )
      for (
        let i = Math.max(0, Math.floor(p[0] - r));
        i <= Math.min(view.width - 1, Math.ceil(p[0] + r));
        i++
      )
        if (Math.hypot(i + 0.5 - p[0], j + 0.5 - p[1]) <= r)
          paint.current[j * view.width + i] = value;
    if (context) {
      context.fillStyle = tool === 'add' ? '#74cbc480' : '#00002880';
      context.beginPath();
      context.arc(p[0], p[1], r, 0, 2 * Math.PI);
      context.fill();
    }
  }
  /** Two clicks draw a straight sheet edge the photo check missed: a thin "not sheet" line. */
  function lineAt(e: PointerEvent<SVGSVGElement>) {
    if (!view || !paint.current) return;
    const p = svgPoint(e);
    if (!p) return;
    if (!lineStart) return LineStart(p);
    const steps = Math.ceil(Math.hypot(p[0] - lineStart[0], p[1] - lineStart[1]) * 2) + 1,
      r = Math.max(1.5, view.pxPerMm);
    for (let k = 0; k <= steps; k++) {
      const x = lineStart[0] + ((p[0] - lineStart[0]) * k) / steps,
        y = lineStart[1] + ((p[1] - lineStart[1]) * k) / steps;
      for (
        let j = Math.max(0, Math.floor(y - r));
        j <= Math.min(view.height - 1, Math.ceil(y + r));
        j++
      )
        for (
          let i = Math.max(0, Math.floor(x - r));
          i <= Math.min(view.width - 1, Math.ceil(x + r));
          i++
        )
          if (Math.hypot(i + 0.5 - x, j + 0.5 - y) <= r) paint.current[j * view.width + i] = 2;
    }
    LineStart(null);
    Painted((n) => n + 1);
  }
  function pickEdge(edge: StraightEdge) {
    if (tool === 'bottom') {
      Bottom(edge);
      Measured(null);
      if (left === edge) Left(null);
    } else if (tool === 'left' && edge !== bottom) Left(left === edge ? null : edge);
  }
  function use() {
    if (!framed || !usable) return;
    const usedSheet = { outline: framed.outline, holes: framed.holes, allowance };
    try {
      validUsedSheet(usedSheet);
    } catch {
      return setError(
        'The outline is too detailed to keep. Retake the photo on a plain background.',
      );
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
    maxWidth: `calc(58vh * ${w / h})`,
  });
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
            <a className="button" href="/reference-blocks.html" target="_blank" rel="noreferrer">
              Print blocks
            </a>
            {(
              [
                ['Block length', blockSize, BlockSize],
                ['Block width', blockOther, BlockOther],
              ] as const
            ).map(([label, value, set]) => (
              <label
                key={label}
                title="Measure a printed block with a ruler; printers often shrink the page slightly. Any flat rectangle of a known size works: add it by clicking its corners"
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
              title="Lay the blocks flat on the sheet, spread apart and away from its edges. Photograph the whole sheet from above with some bench showing all round"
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
            {photo && (
              <button
                aria-pressed={!!adding}
                title="Click the four corners of a block the photo check missed"
                onClick={() => Adding(adding ? null : [])}
              >
                {adding ? `Corner ${adding.length + 1} of 4` : 'Add block'}
              </button>
            )}
          </div>
          {photo && (
            <>
              <div className="used-sheet-stage" style={fit(photo.width, photo.height)}>
                <canvas ref={photoCanvas} />
                <svg
                  viewBox={`0 0 ${photo.width} ${photo.height}`}
                  className={adding ? 'picking' : undefined}
                  onPointerDown={addCorner}
                  aria-label="Photo with the reference blocks outlined"
                >
                  {blocks.map((q, i) => (
                    <polygon
                      key={i}
                      className="used-sheet-block"
                      points={q.map((p) => p.join(',')).join(' ')}
                      vectorEffect="non-scaling-stroke"
                      role="button"
                      tabIndex={0}
                      aria-label={`Remove block ${i + 1}`}
                      onPointerDown={(e) => {
                        if (adding) return;
                        e.stopPropagation();
                        Blocks(blocks.filter((_, j) => j !== i));
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ')
                          Blocks(blocks.filter((_, j) => j !== i));
                      }}
                    >
                      <title>Remove this block</title>
                    </polygon>
                  ))}
                  {adding?.map((p, i) => (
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
                {blocks.length
                  ? `${blocks.length} ${blocks.length === 1 ? 'block' : 'blocks'} found`
                  : 'No block found. Add each block by clicking its corners.'}
              </p>
            </>
          )}
        </>
      ) : (
        view && (
          <>
            <div className="used-sheet-controls">
              <label title="Slide towards Sheet when parts of the sheet are missing, towards Bench when floor or bench is taken for sheet">
                Bench ↔ Sheet
                <input
                  type="range"
                  min="-1"
                  max="1"
                  step="0.05"
                  value={balance}
                  onChange={(e) => Balance(+e.target.value)}
                />
              </label>
              <label>
                Click to
                <select
                  value={tool}
                  onChange={(e) => {
                    Tool(e.target.value as Tool);
                    LineStart(null);
                  }}
                >
                  <option
                    value="bottom"
                    title="The straight edge that lies along the machine's X axis. Y zero is on it"
                  >
                    Set bottom edge
                  </option>
                  <option
                    value="left"
                    title="The edge you zero X on. Without one, X zero is the sheet's leftmost point"
                  >
                    Set left edge
                  </option>
                  <option value="add" title="Paint over sheet that was left out">
                    Add sheet area
                  </option>
                  <option value="remove" title="Paint over floor or bench that was taken for sheet">
                    Remove sheet area
                  </option>
                  <option
                    value="line"
                    title="Click the two ends of a sheet edge the photo check missed"
                  >
                    Draw a missed edge
                  </option>
                </select>
              </label>
              {(tool === 'add' || tool === 'remove') && (
                <label>
                  Brush ({unit})
                  <NumberField
                    value={brush}
                    scale={unitScale(unit)}
                    digits={inputDigits(unit)}
                    valid={(n) => n >= 1 && n <= 200}
                    onValue={(n) => {
                      if (n !== null) Brush(n);
                    }}
                  />
                </label>
              )}
              {bottom && (
                <label title="Measure this edge with a ruler and type its length to correct the scale">
                  Bottom edge length ({unit})
                  <NumberField
                    key={bottom.length}
                    value={measured ?? bottom.length}
                    scale={unitScale(unit)}
                    digits={inputDigits(unit)}
                    valid={(n) => n > bottom.length * 0.8 && n < bottom.length * 1.25}
                    onValue={(n) => {
                      if (n !== null) Measured(n);
                    }}
                  />
                </label>
              )}
              <label title="Extra distance parts keep from the sheet's edges and old cutouts, on top of the stock edge margin, to cover errors in the photo">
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
                className={
                  tool === 'add' || tool === 'remove' || tool === 'line' ? 'painting' : undefined
                }
                aria-label="Sheet seen from above with its traced outline"
                onPointerDown={(e) => {
                  if (tool === 'line') return lineAt(e);
                  if (tool !== 'add' && tool !== 'remove') return;
                  stroke.current = e.pointerId;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  brushAt(e);
                }}
                onPointerMove={(e) => {
                  if (stroke.current === e.pointerId) brushAt(e);
                }}
                onPointerUp={(e) => {
                  if (stroke.current !== e.pointerId) return;
                  stroke.current = null;
                  Painted((n) => n + 1);
                }}
                onPointerCancel={() => {
                  if (stroke.current !== null) Painted((n) => n + 1);
                  stroke.current = null;
                }}
              >
                {traced && (
                  <path
                    className="used-sheet-outline"
                    d={[traced.outline.outline, ...traced.outline.holes].map(ring).join('')}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {(tool === 'bottom' || tool === 'left') &&
                  traced?.outline.edges.map((e, i) => (
                    <line
                      key={i}
                      {...line(e)}
                      className="used-sheet-pick"
                      vectorEffect="non-scaling-stroke"
                      role="button"
                      tabIndex={0}
                      aria-label={`Straight edge, ${length(e.length * scale, unit)} ${unit}`}
                      onPointerDown={() => pickEdge(e)}
                      onKeyDown={(k) => {
                        if (k.key === 'Enter' || k.key === ' ') pickEdge(e);
                      }}
                    />
                  ))}
                {left && (
                  <line
                    {...line(left)}
                    className="used-sheet-left"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {bottom && (
                  <line
                    {...line(bottom)}
                    className="used-sheet-bottom"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {lineStart && (
                  <circle
                    cx={lineStart[0]}
                    cy={lineStart[1]}
                    r={view.width / 200}
                    className="used-sheet-corner"
                  />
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
            {framed && usable && (
              <p role="status" className="notice">
                Sheet {length(framed.w, unit)} × {length(framed.h, unit)} {unit} ·{' '}
                {traced!.outline.holes.length} old{' '}
                {traced!.outline.holes.length === 1 ? 'cutout' : 'cutouts'}
                {framed.corner !== null && ` · corner ${framed.corner.toFixed(1)}°`}
                {calibration?.flat && ' · tilt not corrected (one small block)'}
                {calibration && calibration.blocks.length > 1 && (
                  <> · blocks agree within {length(calibration.fitError, 'mm', 2)} mm</>
                )}
              </p>
            )}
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
            disabled={!photo || !blocks.length || !!adding}
            onClick={findTheSheet}
          >
            Find sheet
          </button>
        ) : (
          <button className="primary" disabled={!usable} onClick={use}>
            Use this sheet
          </button>
        )}
      </div>
    </dialog>
  );
}
