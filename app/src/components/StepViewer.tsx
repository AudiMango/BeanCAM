'use client';
import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type { Part } from '../lib/model';
import { geometry } from '../lib/domain';
import { length, type Unit } from '../lib/units';
const CadScene = dynamic(() => import('./CadScene'), {
  ssr: false,
  loading: () => (
    <div className="cad-status" role="status">
      Starting 3D viewer…
    </div>
  ),
});
export default function StepViewer({
  part,
  close,
  unit,
}: {
  part: Part;
  close: () => void;
  unit: Unit;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    [expanded, expand] = useState(false),
    [ready, setReady] = useState(false);
  const g = geometry(part);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    setReady(true);
    return () => {
      element.close();
      previous?.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={`step-viewer cad-modal ${expanded ? 'cad-expanded' : ''}`}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) {
          const b = dialog.current.getBoundingClientRect();
          if (
            e.clientX < b.left ||
            e.clientX > b.right ||
            e.clientY < b.top ||
            e.clientY > b.bottom
          )
            close();
        }
      }}
      aria-labelledby="step-viewer-title"
    >
      <div className="viewer-header">
        <div>
          <h2 id="step-viewer-title">{part.name.replace(/\.(step|stp)$/i, '')}</h2>
        </div>
        <button aria-label="Close 3D preview" onClick={close}>
          ×
        </button>
      </div>
      <div className="viewer-body">
        <div className="cad-heading">
          <div>
            <strong>
              {length(g.t, unit, unit === 'in' ? 3 : 2)} {unit} thick
            </strong>
          </div>
          <div className="cad-actions">
            <button onClick={() => expand(!expanded)}>{expanded ? 'Restore' : 'Expand'}</button>
            <a
              className="primary button"
              href={'/api/processing?part=' + encodeURIComponent(part.id)}
            >
              Download STEP
            </a>
          </div>
        </div>
        <div className="cad-stage">
          {ready ? (
            <CadScene key={part.id} meshes={part.meshes} />
          ) : (
            <div className="cad-status" role="status">
              Opening preview…
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
