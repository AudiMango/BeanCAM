'use client';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api-client';
export type Removal = {
  kind: 'job' | 'setup' | 'part';
  id: string;
  name: string;
  files?: string[];
};
export default function RemoveDialog({
  item,
  close,
  removed,
}: {
  item: Removal;
  close: () => void;
  removed: () => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    cancel = useRef<HTMLButtonElement>(null),
    done = useRef(false);
  const [checked, Check] = useState(false),
    [busy, Busy] = useState(false),
    [error, ErrorText] = useState('');
  // Start on Cancel; after a removal the opening button is gone, so focus returns to the page heading.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = ref.current;
    dialog?.showModal();
    cancel.current?.focus();
    return () => {
      dialog?.close();
      (done.current ? document.querySelector<HTMLElement>('main h1') : previous)?.focus();
    };
  }, []);
  async function remove() {
    if (!checked || busy) return;
    Busy(true);
    ErrorText('');
    try {
      await api('/api/remove', { kind: item.kind, id: item.id, confirmed: checked });
      done.current = true;
      await removed();
      close();
    } catch (e) {
      ErrorText((e as Error).message);
    } finally {
      Busy(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="remove-dialog"
      aria-labelledby="remove-title"
      aria-describedby="remove-description"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <h2 id="remove-title">
        Remove {item.kind === 'job' ? 'job' : item.kind === 'part' ? 'STEP file' : 'saved setup'}?
      </h2>
      <p>
        <strong>{item.name}</strong>
      </p>
      <p id="remove-description">
        {item.kind === 'job'
          ? 'This deletes the job and its CAM files. STEP files and saved setups are kept.'
          : item.kind === 'setup'
            ? 'This deletes the saved setup. STEP files and CAM files are kept.'
            : 'This deletes the STEP file. Finished jobs keep their CAM files.'}
      </p>
      {!!item.files?.length && (
        <details open>
          <summary>Files to remove ({item.files.length})</summary>
          <ul>
            {item.files.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </details>
      )}
      <label className="remove-check">
        <input
          type="checkbox"
          checked={checked}
          disabled={busy}
          onChange={(e) => Check(e.target.checked)}
        />
        I understand this can't be undone.
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="remove-actions">
        <button ref={cancel} disabled={busy} onClick={close}>
          Cancel
        </button>
        <button className="danger" disabled={!checked || busy} onClick={remove}>
          {busy ? 'Removing…' : 'Remove permanently'}
        </button>
      </div>
    </dialog>
  );
}
