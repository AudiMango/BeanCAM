import * as THREE from 'three';
import { createStage, type StageView } from './three-stage';
import { MOVE_AIR, MOVE_PLUNGE, MOVE_RAPID, segmentsDone } from './nc-toolpath';
import { locate, type Program } from './toolpath-timeline';
import type { Mesh } from './model';

export const stageColors: Record<string, string> = {
  bores: '#c2364b',
  'pocket-roughing': '#2563c9',
  'pocket-finishing': '#7a44c9',
  'internal-contours': '#0d8a78',
  'outside-contours': '#d07a0c',
  other: '#1f8f80',
};
export const plungeColor = '#d6338f',
  rapidColor = '#7f8b8f';
export type SceneParts = { meshes: Mesh[]; matrices: number[][] }[];
export type SceneExtrusions = { triangles: number[][]; t: number; matrices: number[][] }[];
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
  const layers: Layer[] = [],
    color = new THREE.Color();
  programs.forEach((program, index) => {
    const path = program.path,
      stageOf = (seg: number) => path.sectionList[path.sections[seg]]?.stage || 'other';
    for (const rapid of [false, true]) {
      let n = 0;
      for (let i = 0; i < path.segmentCount; i++) if ((path.kinds[i] === MOVE_RAPID) === rapid) n++;
      if (!n) continue;
      const positions = new Float32Array(n * 6),
        colors = new Float32Array(n * 6),
        map = new Uint32Array(n),
        ends = new Float64Array(n);
      let j = 0;
      for (let i = 0; i < path.segmentCount; i++) {
        const kind = path.kinds[i];
        if ((kind === MOVE_RAPID) !== rapid) continue;
        positions.set(path.positions.subarray(i * 6, i * 6 + 6), j * 6);
        map[j] = i;
        ends[j] = path.endTimes[i];
        color.set(
          rapid
            ? rapidColor
            : kind === MOVE_PLUNGE
              ? plungeColor
              : stageColors[stageOf(i)] || stageColors.other,
        );
        if (kind === MOVE_AIR) color.lerp(new THREE.Color('#ffffff'), 0.45);
        for (const o of [0, 3]) colors.set([color.r, color.g, color.b], j * 6 + o);
        j++;
      }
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
      stage.dispose();
    },
  };
}
