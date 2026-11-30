'use client';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { createStage } from '../lib/three-stage';
import type { CadMesh } from '../lib/cad-geometry';

export default function CadScene({ meshes }: { meshes: CadMesh[] }) {
  const host = useRef<HTMLDivElement>(null),
    actions = useRef<{ fit: () => void } | undefined>(undefined);
  const [top, setTop] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    if (!host.current) return;
    const container = host.current;
    const model = new THREE.Group();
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
      model.add(new THREE.Mesh(geometry, material));
      if (item.edges) {
        for (const edge of item.edges)
          model.add(
            new THREE.LineSegments(
              new THREE.BufferGeometry().setAttribute(
                'position',
                new THREE.Float32BufferAttribute(edge.positions, 3),
              ),
              new THREE.LineBasicMaterial({ color: 0x385a5c }),
            ),
          );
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
    const stage = createStage(container, {
      radius,
      perspective: false,
      view: top ? 'top' : 'iso',
      label: 'Interactive 3D CAD model',
      onLost: () =>
        setError(
          '3D graphics were interrupted. Close and reopen the preview, or download the STEP.',
        ),
    });
    if (!stage) {
      setError('3D graphics are unavailable in this browser. Download the STEP to view it in CAD.');
      return;
    }
    stage.scene.add(model);
    stage.render();
    actions.current = { fit: stage.fit };
    return () => {
      stage.dispose();
      actions.current = undefined;
    };
  }, [meshes, top]);
  return (
    <>
      <div
        className="cad-canvas"
        ref={host}
        title="Drag to rotate · Right-drag to pan · Scroll to zoom"
      />
      <div className="cad-view-controls">
        <button onClick={() => actions.current?.fit()}>Fit</button>
        <button onClick={() => setTop(!top)}>{top ? '3D' : 'Top'}</button>
      </div>
      {!top && (
        <div className="cad-axes" aria-hidden="true">
          <span>Z ↑</span>
          <span>Y ↖ &nbsp; X ↗</span>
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
