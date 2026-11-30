'use client';
import { useEffect, useRef, useState } from 'react';
import type { ScrewSummary } from '../lib/screw-workholding';

/** A finished job whose screw plan is risky waits here for one decision: approve it with the
 * risk acknowledged, or cancel the job. NC files stay hidden until then. */
export default function ScrewRiskDialog({
  name,
  screws,
  busy,
  view,
  later,
  decide,
}: {
  name: string;
  screws: ScrewSummary;
  busy: boolean;
  view: () => void;
  later: () => void;
  decide: (approve: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [understood, Understood] = useState(false);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
      previous?.focus();
    };
  }, []);
  const parts = screws.unsafeParts;
  return (
    <dialog
      ref={ref}
      className="remove-dialog screw-risk"
      aria-labelledby="screw-risk-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) later();
      }}
    >
      <h2 id="screw-risk-title">Review screw placement</h2>
      <p>
        <strong>{name}</strong>
      </p>
      <ul className="screw-risk-parts">
        {parts.map((p) => (
          <li key={p.placement}>
            <span className="badge failed">
              {p.plan?.fallback ? 'Selected no-go' : 'Check workholding'}
            </span>{' '}
            {p.name.replace(/\.(step|stp)$/i, '')} · Sheet {p.sheet} ·{' '}
            {p.plan
              ? `${p.plan.selected} screws selected. ${p.plan.issues.join(' ')}`
              : p.holes
                ? `${p.holes} no-go ${p.holes === 1 ? 'hole' : 'holes'}`
                : 'no bored holes'}
          </li>
        ))}
      </ul>
      <button onClick={view}>View toolpaths</button>
      <label className="remove-check">
        <input
          type="checkbox"
          checked={understood}
          disabled={busy}
          onChange={(e) => Understood(e.target.checked)}
        />
        I understand the listed screw collision or workholding risks
      </label>
      <div className="remove-actions">
        <button disabled={busy} onClick={later}>
          Decide later
        </button>
        <button className="danger" disabled={busy} onClick={() => decide(false)}>
          Cancel job
        </button>
        <button className="primary" disabled={busy || !understood} onClick={() => decide(true)}>
          Approve
        </button>
      </div>
    </dialog>
  );
}
