import * as THREE from 'three';
import { createStage, type StageView } from './three-stage';
import { MOVE_AIR, MOVE_PLUNGE, MOVE_RAPID, segmentsDone } from './nc-toolpath';
import { locate, type Program } from './toolpath-timeline';
import type { Mesh } from './model';
import { screwSelected } from './screw-selection';
import {
  contourOwners,
  contourSupportRatio,
  supportTriangles,
  type ContourSupport,
} from './contour-support';

export const stageColors: Record<string, string> = {
  bores: '#c2364b',
  'pocket-roughing': '#2563c9',
  'pocket-finishing': '#7a44c9',
  'internal-contours': '#0d8a78',
  'outside-contours': '#d07a0c',
  other: '#1f8f80',
};
export const plungeColor = '#d6338f',
  rapidColor = '#7f8b8f',
  /** No-go screw holes on the dark stage; the viewer legend names them too. */
  noGoColor = '#ff5a5f';
/** Screws through bored holes, shown from the screw-installation stop (`from`, seconds). */
export type SceneScrews = {
  from: number;
  headDiameter: number;
  headHeight: number;
  holes: {
    placement: string;
    x: number;
    y: number;
    diameter: number;
    safe: boolean;
    selected?: boolean;
  }[];
  plans: { placement: string; supportRadius?: number }[];
};
export type SceneParts = { meshes: Mesh[]; matrices: number[][]; placements: string[] }[];
export type SceneExtrusions = {
  triangles: number[][];
  t: number;
  matrices: number[][];
  placements: string[];
}[];
type Layer = {
  program: number;
  map: Uint32Array;
  ends: Float64Array;
  done: THREE.LineSegments;
  todo: THREE.LineSegments;
  rapid: boolean;
};
export type ToolShape = {
  diameter: number;
  fluteLength: number;
  shankDiameter: number;
  length: number;
};
export type ToolpathScene = {
  setTime: (t: number) => void;
  setVisible: (program: number, visible: boolean) => void;
  setOptions: (o: {
    rapids?: boolean;
    remaining?: boolean;
    parts?: boolean;
    stock?: boolean;
    screws?: boolean;
  }) => void;
  setTool: (shape: ToolShape | null) => void;
  setView: (view: StageView) => void;
  fit: () => void;
  fitSheet: () => void;
  zoom: (f: number) => void;
  dispose: () => void;
};

function lineGeometry(attrs: Record<string, THREE.BufferAttribute>) {
  const g = new THREE.BufferGeometry();
  for (const [k, v] of Object.entries(attrs)) g.setAttribute(k, v);
  return g;
}

const supportColors = ['#40c878', '#f2d34f', '#f06458'].map((c) => new THREE.Color(c));
/** Fixed qualitative bands in cubic support demand: green <= 0.65³, yellow at
 * 1.25³, red >= 2³. They are visual concern bands, not allowable deflections. */
export function contourColor(ratio: number) {
  const demand = ratio ** 3,
    green = 0.65 ** 3,
    yellow = 1.25 ** 3,
    red = 2 ** 3;
  return ratio <= 1.25
    ? supportColors[0]
        .clone()
        .lerp(supportColors[1], THREE.MathUtils.clamp((demand - green) / (yellow - green), 0, 1))
    : supportColors[1]
        .clone()
        .lerp(supportColors[2], THREE.MathUtils.clamp((demand - yellow) / (red - yellow), 0, 1));
}

/** Display-only subdivision: preserve the posted moves, source-line picking and
 * estimated playback times while sampling long G1 edges as well as arc chords. */
export function toolpathAttributes(
  program: Program,
  rapid: boolean,
  owners = new Map<number, ContourSupport>(),
) {
  const path = program.path,
    subdivisions = (i: number) => {
      const part = owners.get(i),
        k = i * 6;
      return part
        ? Math.min(
            128,
            Math.max(
              1,
              Math.ceil(
                Math.hypot(
                  path.positions[k + 3] - path.positions[k],
                  path.positions[k + 4] - path.positions[k + 1],
                ) / Math.min(10, part.radius! / 8),
              ),
            ),
          )
        : 1;
    };
  let n = 0;
  for (let i = 0; i < path.segmentCount; i++)
    if ((path.kinds[i] === MOVE_RAPID) === rapid) n += subdivisions(i);
  const positions = new Float32Array(n * 6),
    colors = new Float32Array(n * 6),
    map = new Uint32Array(n),
    ends = new Float64Array(n),
    color = new THREE.Color();
  let j = 0;
  for (let i = 0; i < path.segmentCount; i++) {
    const kind = path.kinds[i];
    if ((kind === MOVE_RAPID) !== rapid) continue;
    const part = owners.get(i),
      count = subdivisions(i),
      stage = path.sectionList[path.sections[i]]?.stage || 'other';
    color.set(
      rapid
        ? rapidColor
        : kind === MOVE_PLUNGE
          ? plungeColor
          : stageColors[stage] || stageColors.other,
    );
    if (kind === MOVE_AIR) color.lerp(new THREE.Color('#ffffff'), 0.45);
    for (let piece = 0; piece < count; piece++, j++) {
      map[j] = i;
      ends[j] =
        path.startTimes[i] + ((path.endTimes[i] - path.startTimes[i]) * (piece + 1)) / count;
      for (const o of [0, 3]) {
        const u = (piece + o / 3) / count;
        for (let axis = 0; axis < 3; axis++)
          positions[j * 6 + o + axis] =
            path.positions[i * 6 + axis] +
            u * (path.positions[i * 6 + axis + 3] - path.positions[i * 6 + axis]);
        const c = part
          ? contourColor(contourSupportRatio(part, positions[j * 6 + o], positions[j * 6 + o + 1]))
          : color;
        colors.set([c.r, c.g, c.b], j * 6 + o);
      }
    }
  }
  return { positions, colors, map, ends };
}
function extrusion(triangles: number[][], t: number) {
  // Top and bottom faces plus walls on boundary edges (edges used once).
  // Projected STEP triangles mix windings and repeat top/bottom faces: normalise
  // to counter-clockwise and drop duplicates so no false edges or walls appear.
  const pos: number[] = [],
    edges = new Map<string, [number, number, number, number, number]>(),
    seen = new Set<string>();
  const key = (x: number, y: number) => x.toFixed(4) + ',' + y.toFixed(4);
  for (const raw of triangles) {
    const area = (raw[2] - raw[0]) * (raw[5] - raw[1]) - (raw[4] - raw[0]) * (raw[3] - raw[1]);
    if (Math.abs(area) < 1e-9) continue;
    const tri = area > 0 ? raw : [raw[0], raw[1], raw[4], raw[5], raw[2], raw[3]],
      id = [key(tri[0], tri[1]), key(tri[2], tri[3]), key(tri[4], tri[5])].sort().join('|');
    if (seen.has(id)) continue;
    seen.add(id);
    pos.push(
      tri[0],
      tri[1],
      t,
      tri[2],
      tri[3],
      t,
      tri[4],
      tri[5],
      t,
      tri[0],
      tri[1],
      0,
      tri[4],
      tri[5],
      0,
      tri[2],
      tri[3],
      0,
    );
    for (let i = 0; i < 3; i++) {
      const a = [tri[i * 2], tri[i * 2 + 1]],
        b = [tri[((i + 1) % 3) * 2], tri[((i + 1) % 3) * 2 + 1]],
        k = [key(a[0], a[1]), key(b[0], b[1])].sort().join('|');
      const seen = edges.get(k);
      if (seen) seen[4]++;
      else edges.set(k, [a[0], a[1], b[0], b[1], 1]);
    }
  }
  for (const [x1, y1, x2, y2, n] of edges.values())
    if (n === 1) pos.push(x1, y1, 0, x2, y2, 0, x2, y2, t, x1, y1, 0, x2, y2, t, x1, y1, t);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Work-coordinate box around placed parts and all non-rapid NC moves. */
export function machinedBounds(input: {
  parts: SceneParts;
  extrusions: SceneExtrusions;
  programs: Program[];
}) {
  const box = new THREE.Box3(),
    point = new THREE.Vector3(),
    matrix = new THREE.Matrix4();
  const corners = (min: number[], max: number[], matrices: number[][]) => {
    for (const m of matrices) {
      matrix.set(
        ...(m as [
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
        ]),
      );
      for (let i = 0; i < 8; i++)
        box.expandByPoint(
          point
            .set(i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2])
            .applyMatrix4(matrix),
        );
    }
  };
  for (const part of input.parts)
    for (const mesh of part.meshes) {
      const min = [Infinity, Infinity, Infinity],
        max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < mesh.positions.length; i++) {
        const k = i % 3;
        min[k] = Math.min(min[k], mesh.positions[i]);
        max[k] = Math.max(max[k], mesh.positions[i]);
      }
      if (min.every(Number.isFinite)) corners(min, max, part.matrices);
    }
  for (const part of input.extrusions) {
    const min = [Infinity, Infinity, 0],
      max = [-Infinity, -Infinity, part.t];
    for (const t of part.triangles)
      for (let i = 0; i < 6; i += 2) {
        min[0] = Math.min(min[0], t[i]);
        max[0] = Math.max(max[0], t[i]);
        min[1] = Math.min(min[1], t[i + 1]);
        max[1] = Math.max(max[1], t[i + 1]);
      }
    if (Number.isFinite(min[0])) corners(min, max, part.matrices);
  }
  for (const { path } of input.programs)
    for (let i = 0; i < path.segmentCount; i++)
      if (path.kinds[i] !== MOVE_RAPID)
        for (const o of [0, 3])
          box.expandByPoint(
            point.set(
              path.positions[i * 6 + o],
              path.positions[i * 6 + o + 1],
              path.positions[i * 6 + o + 2],
            ),
          );
  return box;
}

/** Imperative Three.js view; returns null when WebGL is unavailable. */
export function createToolpathScene(
  container: HTMLElement,
  input: {
    stock: { w: number; h: number; t: number };
    parts: SceneParts;
    extrusions: SceneExtrusions;
    programs: Program[];
    tools: { number: number; diameter: number }[];
    screws?: SceneScrews | null;
    onPick: (time: number) => void;
    onLost: () => void;
  },
): ToolpathScene | null {
  const { stock, programs } = input,
    content = new THREE.Group();
  // Frame what is machined (parts and cutting moves), not the whole sheet: the
  // sheet can be far larger than the parts. "Sheet" in the viewer frames the stock.
  const sheet = new THREE.Box3(
    new THREE.Vector3(0, 0, -stock.t),
    new THREE.Vector3(stock.w, stock.h, 0),
  );
  const focus = machinedBounds(input);
  if (focus.isEmpty()) focus.copy(sheet);
  focus.min.z = Math.max(focus.min.z, -stock.t - 1);
  focus.max.z = Math.min(Math.max(focus.max.z, 0), 10);
  const center = focus.getCenter(new THREE.Vector3()),
    size = focus.getSize(new THREE.Vector3()),
    radius = Math.max(
      Math.hypot(size.x, size.y) * 0.32,
      Math.max(size.x, size.y) * 0.45 * 1.08,
      size.z * 0.6,
      5,
    );
  const sheetSize = sheet.getSize(new THREE.Vector3()),
    sheetCenter = sheet.getCenter(new THREE.Vector3()).sub(center);
  content.position.sub(center);
  const stage = createStage(container, {
    radius,
    view: 'iso',
    label: '3D toolpath view of posted NC',
    onLost: input.onLost,
    outer: {
      center: [sheetCenter.x, sheetCenter.y, sheetCenter.z],
      radius: Math.max(
        Math.hypot(sheetSize.x, sheetSize.y) * 0.32,
        Math.max(sheetSize.x, sheetSize.y) * 0.45,
        1,
      ),
    },
  });
  if (!stage) return null;
  stage.scene.add(content);
  // Stock and work origin.
  const stockGroup = new THREE.Group(),
    box = new THREE.BoxGeometry(stock.w, stock.h, stock.t);
  box.translate(stock.w / 2, stock.h / 2, -stock.t / 2);
  stockGroup.add(
    new THREE.Mesh(
      box,
      new THREE.MeshStandardMaterial({
        color: 0xcfd8d4,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    ),
  );
  stockGroup.add(
    new THREE.LineSegments(
      new THREE.EdgesGeometry(box),
      new THREE.LineBasicMaterial({ color: 0x7e9993 }),
    ),
  );
  const axes = new THREE.AxesHelper(Math.max(5, Math.min(stock.w, stock.h) * 0.08));
  stockGroup.add(axes);
  content.add(stockGroup);
  // Parts, placed exactly as the runner placed them, in work coordinates.
  const partGroup = new THREE.Group(),
    partMaterial = new THREE.MeshStandardMaterial({
      color: 0x8fbfb6,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      side: THREE.DoubleSide,
      roughness: 0.7,
      metalness: 0.1,
    }),
    edgeMaterial = new THREE.LineBasicMaterial({
      color: 0x3f7a70,
      transparent: true,
      opacity: 0.55,
    });
  const place = (geometry: THREE.BufferGeometry, matrices: number[][]) => {
    const edges = new THREE.EdgesGeometry(geometry, 25);
    for (const m of matrices) {
      const matrix = new THREE.Matrix4().set(
        ...(m as [
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
        ]),
      );
      for (const object of [
        new THREE.Mesh(geometry, partMaterial),
        new THREE.LineSegments(edges, edgeMaterial),
      ]) {
        object.matrixAutoUpdate = false;
        object.matrix.copy(matrix);
        partGroup.add(object);
      }
    }
  };
  for (const part of input.parts)
    for (const mesh of part.meshes) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(mesh.positions, 3));
      g.setIndex(mesh.indices);
      g.computeVertexNormals();
      place(g, part.matrices);
    }
  for (const part of input.extrusions)
    if (part.triangles.length) place(extrusion(part.triangles, part.t), part.matrices);
  content.add(partGroup);
  // Toolpaths: per program, one feed and one rapid layer, each split into a
  // played ("done") and unplayed ("todo") object sharing the same attributes.
  const support: ContourSupport[] = [];
  const addSupport = (placement: string, triangles: number[][]) =>
    support.push({
      placement,
      triangles,
      radius: input.screws?.plans.find((p) => p.placement === placement)?.supportRadius,
      screws:
        input.screws?.holes.filter((h) => h.placement === placement && screwSelected(h)) || [],
    });
  if (input.screws?.plans.some((p) => p.supportRadius)) {
    for (const p of input.parts)
      p.matrices.forEach((m, i) => addSupport(p.placements[i], supportTriangles(p.meshes, m)));
    for (const p of input.extrusions)
      p.matrices.forEach((m, i) =>
        addSupport(
          p.placements[i],
          p.triangles.map((t) => {
            const points: number[] = [];
            for (let j = 0; j < 6; j += 2)
              points.push(
                m[0] * t[j] + m[1] * t[j + 1] + m[3],
                m[4] * t[j] + m[5] * t[j + 1] + m[7],
              );
            return points;
          }),
        ),
      );
  }
  const layers: Layer[] = [];
  programs.forEach((program, index) => {
    const owners = contourOwners(
      program,
      support,
      Object.fromEntries(input.tools.map((t) => [t.number, t.diameter])),
    );
    for (const rapid of [false, true]) {
      const { positions, colors, map, ends } = toolpathAttributes(program, rapid, owners),
        n = map.length;
      if (!n) continue;
      const attrs: Record<string, THREE.BufferAttribute> = {
        position: new THREE.BufferAttribute(positions, 3),
        color: new THREE.BufferAttribute(colors, 3),
      };
      if (rapid) {
        const distance = new Float32Array(n * 2);
        for (let k = 0; k < n; k++) {
          distance[k * 2] = 0;
          distance[k * 2 + 1] = Math.hypot(
            positions[k * 6 + 3] - positions[k * 6],
            positions[k * 6 + 4] - positions[k * 6 + 1],
            positions[k * 6 + 5] - positions[k * 6 + 2],
          );
        }
        attrs.lineDistance = new THREE.BufferAttribute(distance, 1);
      }
      const material = (opacity: number) =>
        rapid
          ? new THREE.LineDashedMaterial({
              vertexColors: true,
              dashSize: 2,
              gapSize: 1.6,
              transparent: true,
              opacity: opacity * 0.85,
              depthWrite: opacity === 1,
            })
          : new THREE.LineBasicMaterial({
              vertexColors: true,
              transparent: opacity < 1,
              opacity,
              depthWrite: opacity === 1,
            });
      const done = new THREE.LineSegments(lineGeometry(attrs), material(1)),
        todo = new THREE.LineSegments(lineGeometry(attrs), material(0.2));
      content.add(done, todo);
      layers.push({ program: index, map, ends, done, todo, rapid });
    }
  });
  // Screws: pan heads on the stock top with shanks through the part, and a ring with a cross
  // over each no-go hole.
  const screwGroup = new THREE.Group(),
    screwMaterial = new THREE.MeshStandardMaterial({
      color: 0xc9d1d4,
      metalness: 0.6,
      roughness: 0.35,
    }),
    riskScrewMaterial = new THREE.MeshStandardMaterial({ color: noGoColor, roughness: 0.5 }),
    noGoMaterial = new THREE.MeshBasicMaterial({ color: noGoColor, side: THREE.DoubleSide }),
    noGoLines = new THREE.LineBasicMaterial({ color: noGoColor }),
    screwGeometries: THREE.BufferGeometry[] = [];
  const keep = <T extends THREE.BufferGeometry>(g: T) => (screwGeometries.push(g), g);
  for (const h of input.screws?.holes || []) {
    const head = (input.screws!.headDiameter || h.diameter) / 2;
    if (screwSelected(h)) {
      const cap = keep(
        new THREE.CylinderGeometry(head, head, Math.max(0.2, input.screws!.headHeight), 24),
      );
      cap.rotateX(Math.PI / 2);
      cap.translate(h.x, h.y, Math.max(0.2, input.screws!.headHeight) / 2);
      const shank = keep(
        new THREE.CylinderGeometry(h.diameter * 0.42, h.diameter * 0.42, stock.t + 2, 12),
      );
      shank.rotateX(Math.PI / 2);
      shank.translate(h.x, h.y, -(stock.t + 2) / 2);
      const material = h.safe ? screwMaterial : riskScrewMaterial;
      screwGroup.add(new THREE.Mesh(cap, material), new THREE.Mesh(shank, material));
    }
    if (!h.safe) {
      const ring = keep(new THREE.RingGeometry(head, head + 0.8, 32));
      ring.translate(h.x, h.y, 0.05);
      const r = head * 0.7,
        cross = keep(
          new THREE.BufferGeometry().setFromPoints(
            [
              [-r, -r],
              [r, r],
              [-r, r],
              [r, -r],
            ].map(([dx, dy]) => new THREE.Vector3(h.x + dx, h.y + dy, 0.05)),
          ),
        );
      screwGroup.add(new THREE.Mesh(ring, noGoMaterial), new THREE.LineSegments(cross, noGoLines));
    }
  }
  content.add(screwGroup);
  // Tool: flute and shank, tip at the tool-centre point.
  const tool = new THREE.Group(),
    toolMaterial = new THREE.MeshStandardMaterial({
      color: 0xb8c4c8,
      metalness: 0.6,
      roughness: 0.35,
    }),
    shankMaterial = new THREE.MeshStandardMaterial({
      color: 0x5b6a70,
      metalness: 0.5,
      roughness: 0.4,
    });
  content.add(tool);
  const state = {
    time: 0,
    rapids: true,
    remaining: true,
    parts: true,
    stock: true,
    screws: true,
    visible: programs.map(() => true),
  };
  function apply() {
    for (const layer of layers) {
      const p = programs[layer.program],
        k = segmentsDone(layer.ends, state.time - p.offset),
        n = layer.ends.length,
        show = state.visible[layer.program] && (!layer.rapid || state.rapids);
      layer.done.geometry.setDrawRange(0, k * 2);
      layer.todo.geometry.setDrawRange(k * 2, (n - k) * 2);
      layer.done.visible = show && k > 0;
      layer.todo.visible = show && state.remaining && k < n;
    }
    const at = locate(programs, state.time);
    tool.visible = !!at && tool.children.length > 0;
    if (at) tool.position.set(...at.point);
    partGroup.visible = state.parts;
    screwGroup.visible = state.screws && !!input.screws && state.time >= input.screws.from - 1e-9;
    stockGroup.visible = state.stock;
    stage!.render();
  }
  // Click (not drag) on a visible path jumps the playhead to that move.
  const ray = new THREE.Raycaster();
  let down: { x: number; y: number } | null = null;
  stage.listen('pointerdown', (e) => {
    if (e.button === 0) down = { x: e.clientX, y: e.clientY };
  });
  stage.listen('pointerup', (e) => {
    const start = down;
    down = null;
    if (!start || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) return;
    const pointer = stage.pointer(e),
      tolerance = e.pointerType === 'touch' ? 12 : 7;
    ray.setFromCamera(pointer, stage.camera());
    ray.params.Line.threshold = stage.perPixel() * tolerance;
    const objects = layers.flatMap((l) => [l.done, l.todo].filter((o) => o.visible));
    const hits = ray.intersectObjects(objects, false);
    let best: { d: number; time: number } | null = null;
    for (const hit of hits) {
      const layer = layers.find((l) => l.done === hit.object || l.todo === hit.object);
      if (!layer || hit.index === undefined) continue;
      const projected = hit.point.clone().project(stage.camera()),
        rect = stage.renderer.domElement.getBoundingClientRect(),
        d = Math.hypot(
          ((projected.x - pointer.x) * rect.width) / 2,
          ((projected.y - pointer.y) * rect.height) / 2,
        );
      if (d > tolerance) continue;
      const seg = layer.map[Math.floor(hit.index / 2)],
        p = programs[layer.program];
      const time = p.offset + p.path.startTimes[seg];
      if (!best || d < best.d - 1e-6) best = { d, time };
    }
    if (best) input.onPick(best.time);
  });
  apply();
  return {
    setTime: (t) => {
      state.time = t;
      apply();
    },
    setVisible: (program, visible) => {
      state.visible[program] = visible;
      apply();
    },
    setOptions: (o) => {
      Object.assign(
        state,
        Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)),
      );
      apply();
    },
    setTool: (shape) => {
      for (const c of [...tool.children]) {
        (c as THREE.Mesh).geometry.dispose();
        tool.remove(c);
      }
      if (shape && shape.diameter > 0) {
        const flute = new THREE.CylinderGeometry(
          shape.diameter / 2,
          shape.diameter / 2,
          shape.fluteLength,
          32,
        );
        flute.rotateX(Math.PI / 2);
        flute.translate(0, 0, shape.fluteLength / 2);
        tool.add(new THREE.Mesh(flute, toolMaterial));
        const shankLength = Math.max(shape.length - shape.fluteLength, shape.diameter * 2),
          shank = new THREE.CylinderGeometry(
            shape.shankDiameter / 2,
            shape.shankDiameter / 2,
            shankLength,
            32,
          );
        shank.rotateX(Math.PI / 2);
        shank.translate(0, 0, shape.fluteLength + shankLength / 2);
        tool.add(new THREE.Mesh(shank, shankMaterial));
      }
      apply();
    },
    setView: (view) => stage.setView(view),
    fit: () => stage.fit(),
    fitSheet: () => stage.fitOuter(),
    zoom: (f) => stage.zoom(f),
    dispose: () => {
      for (const c of tool.children) (c as THREE.Mesh).geometry.dispose();
      toolMaterial.dispose();
      shankMaterial.dispose();
      for (const g of screwGeometries) g.dispose();
      for (const m of [screwMaterial, riskScrewMaterial, noGoMaterial, noGoLines]) m.dispose();
      stage.dispose();
    },
  };
}
