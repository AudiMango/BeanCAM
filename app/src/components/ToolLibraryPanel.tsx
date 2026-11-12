'use client';
import { useState } from 'react';
import type { LibraryTool } from '../lib/tool-library';
import NumberField from './NumberField';
export type ToolCatalog = { id: string; name: string; tools: LibraryTool[] };
export default function ToolLibraryPanel({
  catalogs,
  material: stockMaterial,
  upload,
  useDiameter,
  busy,
  overrides,
  saveNumbers,
}: {
  catalogs: ToolCatalog[];
  material: string;
  upload: (form: FormData) => void;
  useDiameter: (tool: LibraryTool) => void;
  busy: boolean;
  overrides: Record<string, Record<string, number>>;
  saveNumbers: (library: string, numbers: Record<string, number>) => void;
}) {
  const [material, setMaterial] = useState(stockMaterial),
    [library, Library] = useState(''),
    [selected, Selected] = useState(''),
    [draft, Draft] = useState<Record<string, Record<string, number>>>({});
  const catalog = catalogs.find((c) => c.id === library) || catalogs[0],
    tools =
      catalog?.tools.filter((t) => [4, 5, 6].some((d) => Math.abs(t.diameter - d) < 0.01)) || [],
    tool = tools.find((t) => t.id === selected) || tools[0];
  const numbers = catalog
    ? draft[catalog.id] ||
      overrides[catalog.id] ||
      Object.fromEntries(tools.map((t, i) => [t.id, i + 1]))
    : {};
  const target = /7075/.test(material)
    ? '7075'
    : /6061/.test(material)
      ? '6061'
      : /polycarbonate/i.test(material)
        ? 'polycarbonate'
        : null;
  const presets = tool?.presets.filter((p) => p.material === target) || [];
  return (
    <section className="tool-library-panel">
      <div className="section-heading">
        <h2>Imported tool libraries</h2>
        <span className="badge">4 / 5 / 6 mm</span>
      </div>
      <label>
        Import Fusion library
        <input
          type="file"
          accept=".tools,.json"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              const f = new FormData();
              f.append('kind', 'tools');
              f.append('file', file);
              upload(f);
            }
            e.target.value = '';
          }}
        />
      </label>
      {catalog && (
        <>
          <label>
            Library
            <select
              value={catalog.id}
              onChange={(e) => {
                Library(e.target.value);
                Selected('');
              }}
            >
              {catalogs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Cutter reference
            <select value={tool?.id || ''} onChange={(e) => Selected(e.target.value)}>
              {tools.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.diameter} mm · T{numbers[t.id] ?? t.number} · {t.name}
                </option>
              ))}
            </select>
          </label>
          {!tools.length && <p>No 4, 5 or 6 mm cutters found in this library.</p>}
          <h3>Editable tool numbers</h3>
          {tools.map((t) => (
            <label key={t.id}>
              {t.diameter} mm cutter
              <NumberField
                min="1"
                max="999"
                digits={0}
                disabled={busy}
                value={numbers[t.id] ?? t.number}
                valid={(n) => Number.isInteger(n) && n >= 1 && n <= 999}
                onValue={(n) => {
                  if (n !== null) Draft({ ...draft, [catalog.id]: { ...numbers, [t.id]: n } });
                }}
              />
            </label>
          ))}
          <button disabled={busy} onClick={() => saveNumbers(catalog.id, numbers)}>
            Save tool numbers
          </button>
          {tool && (
            <>
              <p>
                {tool.flutes} flute(s) · Assigned T{numbers[tool.id] ?? tool.number} · Original
                library T{tool.number}
              </p>
              <button
                disabled={busy}
                onClick={() => useDiameter({ ...tool, number: numbers[tool.id] ?? tool.number })}
              >
                Use {tool.diameter} mm for outside clearance
              </button>
              <label>
                Material reference
                <select value={material} onChange={(e) => setMaterial(e.target.value)}>
                  {!['Polycarbonate', '6061 aluminum', '7075 aluminum'].includes(material) && (
                    <option value={material}>{material}</option>
                  )}
                  <option value="Polycarbonate">Polycarbonate</option>
                  <option value="6061 aluminum">6061 aluminum</option>
                  <option value="7075 aluminum">7075 aluminum</option>
                </select>
              </label>
              <h3>Presets for {material}</h3>
              {!presets.length ? (
                <p className="notice">No {material} preset for this cutter.</p>
              ) : (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Library preset</th>
                        <th>RPM</th>
                        <th>Feed / mm/min</th>
                        <th>Stepdown / mm</th>
                        <th>Stepover / mm</th>
                      </tr>
                    </thead>
                    <tbody>
                      {presets.map((p) => (
                        <tr key={p.id}>
                          <td>
                            {p.name}
                            <small>{p.coolant}</small>
                          </td>
                          <td>{p.rpm ?? 'Unset'}</td>
                          <td>{p.feed ?? 'Unset'}</td>
                          <td>{p.stepdown ?? 'Unset'}</td>
                          <td>{p.stepover ?? 'Unset'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
