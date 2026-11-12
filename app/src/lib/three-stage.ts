import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/** Shared renderer, lights, Z-up camera and orbit controls for BeanCAM 3D views. */
export type StageView = 'top' | 'iso' | 'front';
export type Stage = {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  camera: () => THREE.OrthographicCamera | THREE.PerspectiveCamera;
  controls: () => OrbitControls;
  render: () => void;
  fit: () => void;
  /** Frame the optional outer extent (e.g. the whole sheet). */
  fitOuter: () => void;
  setView: (view: StageView) => void;
  zoom: (factor: number) => void;
  /** World units per CSS pixel at the orbit target; used for pick tolerances. */
  perPixel: () => number;
  pointer: (event: PointerEvent) => THREE.Vector2;
  listen: {
    <K extends keyof HTMLElementEventMap>(
      type: K,
      handler: (event: HTMLElementEventMap[K]) => void,
    ): void;
    (type: string, handler: (event: Event) => void): void;
  };
  dispose: () => void;
};
type Options = {
  /** Content is assumed centred at the origin, within this radius. */
  radius: number;
  perspective?: boolean;
  view?: StageView;
  /** Larger extent the user can frame or zoom out to (stage coordinates). */
  outer?: { center: [number, number, number]; radius: number };
  label: string;
  onLost?: () => void;
};
const directions: Record<StageView, [number, number, number]> = {
  top: [0, -0.00001, 1],
  iso: [1, -1, 0.85],
  front: [0, -1, 0.00001],
};

/** Returns null when WebGL is unavailable. Rendering waits until the host has size. */
export function createStage(container: HTMLElement, options: Options): Stage | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    return null;
  }
  const radius = Math.max(options.radius, 0.001);
  const outer = options.outer,
    reach = Math.max(radius, outer ? Math.hypot(...outer.center) + outer.radius : 0);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0x111718, 0);
  renderer.domElement.setAttribute('aria-label', options.label);
  renderer.domElement.setAttribute('role', 'img');
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xe6ffff, 0x314143, 2.8));
  const light = new THREE.DirectionalLight(0xffffff, 3);
  light.position.set(2, 3, 5);
  scene.add(light);
  const fill = new THREE.DirectionalLight(0x74cbc4, 1.4);
  fill.position.set(-3, -1, 1);
  scene.add(fill);
  const camera = options.perspective
    ? new THREE.PerspectiveCamera(35, 1, radius / 1000, reach * 100)
    : new THREE.OrthographicCamera(-radius, radius, radius, -radius, radius / 1000, reach * 100);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = false;
  controls.minDistance = radius * 0.05;
  controls.maxDistance = reach * 30;
  controls.minZoom = Math.min(0.1, (radius / reach) * 0.3);
  // Scroll zoom moves toward the cursor so any area can be inspected closely.
  controls.zoomToCursor = true;
  controls.maxZoom = 60;
  controls.screenSpacePanning = true;
  // Never render into a hidden (zero-size) host: camera fitting needs real size.
  const render = () => {
    if (container.clientWidth > 0 && container.clientHeight > 0) renderer.render(scene, camera);
  };
  const listeners: [string, EventListener][] = [];
  let fitted = false,
    view: StageView = options.view || 'iso';
  let framed: { center: THREE.Vector3; r: number } = { center: new THREE.Vector3(), r: radius };
  const frame = (center: THREE.Vector3, r: number) => {
    framed = { center, r };
    if (container.clientWidth <= 0 || container.clientHeight <= 0) return;
    fitted = true;
    const aspect = container.clientWidth / container.clientHeight;
    // Orthographic framing uses zoom; keep the camera outside everything it can show.
    const distance =
      ((camera instanceof THREE.PerspectiveCamera ? r : Math.max(r, reach)) * 4.2) /
      Math.min(aspect, 1);
    camera.position.copy(
      new THREE.Vector3(...directions[view]).normalize().multiplyScalar(distance).add(center),
    );
    camera.zoom = camera instanceof THREE.OrthographicCamera ? radius / r : 1;
    controls.target.copy(center);
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    controls.update();
    render();
  };
  const fit = () => frame(new THREE.Vector3(), radius);
  const fitOuter = () =>
    outer ? frame(new THREE.Vector3(...outer.center), Math.max(outer.radius, 0.001)) : fit();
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
    if (!fitted) frame(framed.center, framed.r);
    render();
  };
  const listen = ((type: string, handler: EventListener) => {
    renderer.domElement.addEventListener(type, handler);
    listeners.push([type, handler]);
  }) as Stage['listen'];
  listen('webglcontextlost', (event) => {
    event.preventDefault();
    options.onLost?.();
  });
  controls.addEventListener('change', render);
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();
  fit();
  return {
    scene,
    renderer,
    camera: () => camera,
    controls: () => controls,
    render,
    fit,
    fitOuter,
    setView: (next) => {
      view = next;
      frame(framed.center, framed.r);
    },
    zoom: (factor) => {
      if (camera instanceof THREE.OrthographicCamera) {
        camera.zoom = THREE.MathUtils.clamp(camera.zoom * factor, controls.minZoom, 60);
        camera.updateProjectionMatrix();
      } else {
        const delta = camera.position.clone().sub(controls.target);
        delta.multiplyScalar(1 / factor);
        delta.clampLength(radius * 0.05, reach * 30);
        camera.position.copy(controls.target).add(delta);
      }
      controls.update();
      render();
    },
    perPixel: () => {
      const height = Math.max(renderer.domElement.getBoundingClientRect().height, 1);
      return camera instanceof THREE.OrthographicCamera
        ? (camera.top - camera.bottom) / camera.zoom / height
        : (2 *
            camera.position.distanceTo(controls.target) *
            Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) /
            height;
    },
    pointer: (event) => {
      const rect = renderer.domElement.getBoundingClientRect();
      return new THREE.Vector2(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        (-(event.clientY - rect.top) / rect.height) * 2 + 1,
      );
    },
    listen,
    dispose: () => {
      observer.disconnect();
      controls.dispose();
      scene.traverse((object) => {
        if (
          object instanceof THREE.Mesh ||
          object instanceof THREE.LineSegments ||
          object instanceof THREE.Line
        ) {
          object.geometry.dispose();
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach((m) => m.dispose());
        }
      });
      renderer.dispose();
      renderer.forceContextLoss();
      for (const [type, handler] of listeners)
        renderer.domElement.removeEventListener(type, handler);
      renderer.domElement.remove();
    },
  };
}
