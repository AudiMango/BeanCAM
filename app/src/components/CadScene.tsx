'use client';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  formatMeasurement,
  type CadMesh,
  type CadFace,
  type CadMeasurement,
} from '../lib/cad-geometry';

export default function CadScene({
  meshes,
  measuring = false,
}: {
  meshes: CadMesh[];
  measuring?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null),
    actions = useRef<
      { fit: () => void; zoom: (factor: number) => void; clear: () => void } | undefined
    >(undefined),
    measureMode = useRef(measuring);
  const [selection, setSelection] = useState<{
    measurement?: CadMeasurement;
    entity: 'face' | 'edge';
  }>();
  const [perspective, setPerspective] = useState(false),
    [top, setTop] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    measureMode.current = measuring;
    actions.current?.clear();
  }, [measuring]);
  useEffect(() => {
    if (!host.current) return;
    const container = host.current;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setError('3D graphics are unavailable in this browser. Download the STEP to view it in CAD.');
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setClearColor(0x111718, 0);
    renderer.domElement.setAttribute('aria-label', 'Interactive 3D CAD model');
    renderer.domElement.setAttribute('role', 'img');
    container.appendChild(renderer.domElement);
    const scene = new THREE.Scene(),
      model = new THREE.Group();
    const surfaces: THREE.Mesh[] = [],
      edges: THREE.LineSegments[] = [];
    type Pick = {
      object: THREE.Mesh | THREE.LineSegments;
      face?: CadFace;
      measurement?: CadMeasurement;
    };
    let selected: Pick | undefined, hovered: Pick | undefined;
    setSelection(undefined);
    scene.add(model);
    for (const item of meshes) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(item.positions, 3));
      geometry.setIndex(item.indices);
      if (item.normals)
        geometry.setAttribute('normal', new THREE.Float32BufferAttribute(item.normals, 3));
      else geometry.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({
        color: 0xbad0d0,
        roughness: 0.65,
        metalness: 0.22,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      const surface = new THREE.Mesh(geometry, material);
      surface.userData.faces = item.faces;
      surfaces.push(surface);
      model.add(surface);
      if (item.edges) {
        for (const edge of item.edges) {
          const line = new THREE.LineSegments(
            new THREE.BufferGeometry().setAttribute(
              'position',
              new THREE.Float32BufferAttribute(edge.positions, 3),
            ),
            new THREE.LineBasicMaterial({ color: 0x385a5c }),
          );
          line.userData.measurement = edge.measurement;
          edges.push(line);
          model.add(line);
        }
      } else
        model.add(
          new THREE.LineSegments(
            new THREE.EdgesGeometry(geometry, 25),
            new THREE.LineBasicMaterial({ color: 0x385a5c, transparent: true, opacity: 0.8 }),
          ),
        );
    }
    const box = new THREE.Box3().setFromObject(model),
      center = box.getCenter(new THREE.Vector3()),
      radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.001);
    model.position.sub(center);
    scene.add(new THREE.HemisphereLight(0xe6ffff, 0x314143, 2.8));
    const light = new THREE.DirectionalLight(0xffffff, 3);
    light.position.set(2, 3, 5);
    scene.add(light);
    const fill = new THREE.DirectionalLight(0x74cbc4, 1.4);
    fill.position.set(-3, -1, 1);
    scene.add(fill);
    const camera = perspective
      ? new THREE.PerspectiveCamera(35, 1, radius / 1000, radius * 100)
      : new THREE.OrthographicCamera(-radius, radius, radius, -radius, radius / 1000, radius * 100);
    camera.up.set(0, 0, 1);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    controls.minDistance = radius * 0.05;
    controls.maxDistance = radius * 30;
    controls.minZoom = 0.1;
    controls.maxZoom = 30;
    controls.screenSpacePanning = true;
    const render = () => renderer.render(scene, camera);
    // Highlight only the selected B-rep face/edge, never a display triangle.
    const highlights = new THREE.Group();
    model.add(highlights);
    const paint = () => {
      for (const object of [...highlights.children]) {
        const item = object as THREE.Mesh;
        item.geometry.dispose();
        (item.material as THREE.Material).dispose();
        highlights.remove(item);
      }
      for (const [pick, color] of [
        [selected, 0x62f5ca],
        [hovered, 0xf6d188],
      ] as const) {
        if (
          !pick ||
          (pick === hovered && pick.object === selected?.object && pick.face === selected?.face)
        )
          continue;
        const geometry = pick.object.geometry.clone();
        if (pick.face) geometry.setDrawRange(pick.face.start, pick.face.count);
        const highlight =
          pick.object instanceof THREE.LineSegments
            ? new THREE.LineSegments(
                geometry,
                new THREE.LineBasicMaterial({ color, depthFunc: THREE.LessEqualDepth }),
              )
            : new THREE.Mesh(
                geometry,
                new THREE.MeshBasicMaterial({
                  color,
                  side: THREE.DoubleSide,
                  transparent: true,
                  opacity: 0.45,
                  depthWrite: false,
                  polygonOffset: true,
                  polygonOffsetFactor: -1,
                  polygonOffsetUnits: -1,
                }),
              );
        highlights.add(highlight);
      }
      render();
    };
    const clear = () => {
      selected = hovered = undefined;
      setSelection(undefined);
      paint();
    };
    const ray = new THREE.Raycaster();
    const pickAt = (event: PointerEvent): Pick | undefined => {
      const rect = renderer.domElement.getBoundingClientRect();
      const pointer = new THREE.Vector2(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        (-(event.clientY - rect.top) / rect.height) * 2 + 1,
      );
      ray.setFromCamera(pointer, camera);
      const surface = ray.intersectObjects(surfaces, false)[0];
      const perPixel =
        camera instanceof THREE.OrthographicCamera
          ? (camera.top - camera.bottom) / camera.zoom / rect.height
          : (2 *
              camera.position.distanceTo(controls.target) *
              Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) /
            rect.height;
      const tolerance = event.pointerType === 'touch' ? 12 : 8;
      ray.params.Line.threshold = perPixel * tolerance;
      const screenDistance = (point: THREE.Vector3) => {
        const p = point.clone().project(camera);
        return Math.hypot(
          ((p.x - pointer.x) * rect.width) / 2,
          ((p.y - pointer.y) * rect.height) / 2,
        );
      };
      const hits = ray
        .intersectObjects(edges, false)
        .sort((a, b) => screenDistance(a.point) - screenDistance(b.point));
      // Screen-space tolerance stays useful at every zoom. Reject hidden edges by
      // checking the surface in front of the actual edge point, not the cursor.
      for (const hit of hits) {
        const projected = hit.point.clone().project(camera);
        if (
          Math.hypot(
            ((projected.x - pointer.x) * rect.width) / 2,
            ((projected.y - pointer.y) * rect.height) / 2,
          ) > tolerance
        )
          continue;
        const visibility = new THREE.Raycaster();
        visibility.setFromCamera(new THREE.Vector2(projected.x, projected.y), camera);
        const front = visibility.intersectObjects(surfaces, false)[0];
        if (
          front &&
          front.distance + radius * 0.00005 < visibility.ray.origin.distanceTo(hit.point)
        )
          continue;
        return {
          object: hit.object as THREE.LineSegments,
          measurement: hit.object.userData.measurement,
        };
      }
      if (!surface) return;
      const face = (surface.object.userData.faces as CadFace[] | undefined)?.find(
        (f) => surface.faceIndex! * 3 >= f.start && surface.faceIndex! * 3 < f.start + f.count,
      );
      return face
        ? { object: surface.object as THREE.Mesh, face, measurement: face.measurement }
        : undefined;
    };
    let down: { x: number; y: number; id: number; dragged: boolean } | undefined;
    const pointers = new Set<number>();
    const pointerDown = (event: PointerEvent) => {
      pointers.add(event.pointerId);
      if (pointers.size > 1) {
        if (down) down.dragged = true;
        return;
      }
      if (event.button === 0)
        down = { x: event.clientX, y: event.clientY, id: event.pointerId, dragged: false };
    };
    const pointerMove = (event: PointerEvent) => {
      if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5)
        down.dragged = true;
      if (!measureMode.current || event.buttons || event.pointerType === 'touch') return;
      const next = pickAt(event);
      if (next?.object !== hovered?.object || next?.face !== hovered?.face) {
        hovered = next;
        renderer.domElement.style.cursor = next ? 'pointer' : '';
        paint();
      }
    };
    const pointerUp = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      if (
        measureMode.current &&
        down?.id === event.pointerId &&
        !down.dragged &&
        event.button === 0
      ) {
        const next = pickAt(event);
        selected =
          next?.object === selected?.object && next?.face === selected?.face ? undefined : next;
        hovered = undefined;
        setSelection(
          selected
            ? { measurement: selected.measurement, entity: selected.face ? 'face' : 'edge' }
            : undefined,
        );
        paint();
      }
      if (down?.id === event.pointerId) down = undefined;
    };
    const pointerCancel = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      down = undefined;
    };
    const pointerLeave = () => {
      hovered = undefined;
      renderer.domElement.style.cursor = '';
      paint();
    };
    renderer.domElement.addEventListener('pointerdown', pointerDown);
    renderer.domElement.addEventListener('pointermove', pointerMove);
    renderer.domElement.addEventListener('pointerup', pointerUp);
    renderer.domElement.addEventListener('pointercancel', pointerCancel);
    renderer.domElement.addEventListener('pointerleave', pointerLeave);
    let fitted = false;
    const resize = () => {
      const width = container.clientWidth,
        height = container.clientHeight,
        aspect = width / Math.max(height, 1);
      if (width <= 0 || height <= 0) return;
      renderer.setSize(width, height);
      if (camera instanceof THREE.PerspectiveCamera) camera.aspect = aspect;
      else {
        camera.left = -radius * 1.2 * Math.max(aspect, 1);
        camera.right = -camera.left;
        camera.top = radius * 1.2 * Math.max(1 / aspect, 1);
        camera.bottom = -camera.top;
      }
      camera.updateProjectionMatrix();
      if (!fitted) fit();
      render();
    };
    const fit = () => {
      if (container.clientWidth <= 0 || container.clientHeight <= 0) return;
      fitted = true;
      const aspect = container.clientWidth / container.clientHeight;
      const distance = (radius * 4.2) / Math.min(aspect, 1);
      camera.position.copy(
        new THREE.Vector3(...((top ? [0, -0.00001, 1] : [1, -1, 0.85]) as [number, number, number]))
          .normalize()
          .multiplyScalar(distance),
      );
      camera.zoom = 1;
      controls.target.set(0, 0, 0);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
      controls.update();
      render();
    };
    actions.current = {
      fit,
      clear,
      zoom: (factor) => {
        if (camera instanceof THREE.OrthographicCamera) {
          camera.zoom = THREE.MathUtils.clamp(camera.zoom * factor, 0.1, 30);
          camera.updateProjectionMatrix();
        } else {
          const delta = camera.position.clone().sub(controls.target);
          delta.multiplyScalar(1 / factor);
          delta.clampLength(radius * 0.05, radius * 30);
          camera.position.copy(controls.target).add(delta);
        }
        controls.update();
        render();
      },
    };
    controls.addEventListener('change', render);
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    fit();
    const lost = (event: Event) => {
      event.preventDefault();
      setError('3D graphics were interrupted. Close and reopen the preview, or download the STEP.');
    };
    renderer.domElement.addEventListener('webglcontextlost', lost);
    return () => {
      observer.disconnect();
      controls.dispose();
      model.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
          object.geometry.dispose();
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach((m) => m.dispose());
        }
      });
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.removeEventListener('webglcontextlost', lost);
      renderer.domElement.removeEventListener('pointerdown', pointerDown);
      renderer.domElement.removeEventListener('pointermove', pointerMove);
      renderer.domElement.removeEventListener('pointerup', pointerUp);
      renderer.domElement.removeEventListener('pointercancel', pointerCancel);
      renderer.domElement.removeEventListener('pointerleave', pointerLeave);
      renderer.domElement.remove();
      actions.current = undefined;
    };
  }, [meshes, perspective, top]);
  return (
    <>
      <div className="cad-canvas" ref={host} />
      <div className="cad-view-controls">
        <button onClick={() => actions.current?.fit()}>Fit</button>
        <button onClick={() => setTop(!top)}>{top ? 'Isometric' : 'Top'}</button>
        <button onClick={() => setPerspective(!perspective)}>
          {perspective ? 'Orthographic' : 'Perspective'}
        </button>
        <button aria-label="Zoom in" onClick={() => actions.current?.zoom(1.25)}>
          +
        </button>
        <button aria-label="Zoom out" onClick={() => actions.current?.zoom(0.8)}>
          −
        </button>
      </div>
      {!measuring && (
        <div className="cad-axes" aria-hidden="true">
          <span>Z ↑</span>
          <span>Y ↖ &nbsp; X ↗</span>
        </div>
      )}
      <div className={`cad-help ${measuring ? 'cad-measuring-help' : ''}`}>
        Drag to rotate · Right-drag to pan · Scroll to zoom
        <span>Touch: drag to rotate · Two fingers to pan / zoom</span>
      </div>
      {measuring && (
        <div
          className="cad-measurement"
          role="status"
          aria-live="polite"
          data-entity={selection?.entity}
        >
          <div>
            <small>STEP measure</small>
            <strong>
              {selection
                ? selection.measurement
                  ? formatMeasurement(selection.measurement)
                  : 'Select an edge for length'
                : 'Select an edge or circular face'}
            </strong>
          </div>
          {selection && (
            <button
              aria-label="Clear measurement"
              title="Clear measurement"
              onClick={() => actions.current?.clear()}
            >
              <span aria-hidden="true">×</span>
            </button>
          )}
        </div>
      )}
      {error && (
        <div className="cad-status" role="alert">
          {error}
        </div>
      )}
    </>
  );
}
