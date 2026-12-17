import React, { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Download, Plus, Search, Trash2, Wrench, X } from 'lucide-react';
import { searchArchiveStls } from '../api/client';
import { makeId } from '../data/presets';
import { ExtraPartConfig, PlanResponse } from '../types/vault';

interface BomViewProps {
  plan: PlanResponse | null;
  extraParts: ExtraPartConfig[];
  onChangeExtraParts: (next: ExtraPartConfig[]) => void;
  checkedBomKeys: string[];
  onToggleBomKey: (key: string) => void;
}

export const BomView: React.FC<BomViewProps> = ({
  plan,
  extraParts,
  onChangeExtraParts,
  checkedBomKeys,
  onToggleBomKey,
}) => {
  const [subTab, setSubTab] = useState<'parts' | 'hardware'>('parts');
  const [filterText, setFilterText] = useState('');
  const [showAddExtra, setShowAddExtra] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [searchResults, setSearchResults] = useState<
    { relPath: string; name: string; triangles: number; sizeMb: number; dims: number[] | null }[]
  >([]);
  const [copiedMsg, setCopiedMsg] = useState('');

  useEffect(() => {
    if (!showAddExtra) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowAddExtra(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showAddExtra]);

  const bom = plan?.bom ?? [];
  const hardware = plan?.hardware ?? [];

  const filteredBom = bom.filter(
    (b) =>
      b.name.toLowerCase().includes(filterText.toLowerCase()) ||
      b.relPath.toLowerCase().includes(filterText.toLowerCase())
  );

  const runSearch = async (q: string) => {
    setSearchQ(q);
    const res = await searchArchiveStls(q);
    setSearchResults(res);
  };

  const copyHardware = () => {
    const text = hardware.map((h) => `- ${h.qty}x ${h.name} (${h.note})`).join('\n');
    navigator.clipboard.writeText(text);
    setCopiedMsg('Hardware list copied!');
    setTimeout(() => setCopiedMsg(''), 2000);
  };

  const downloadCsv = (rows: string[][], filename: string) => {
    const csv = rows
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4 bg-zinc-950">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 bg-zinc-900 border border-zinc-800 rounded-lg p-1">
          <button
            onClick={() => setSubTab('parts')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
              subTab === 'parts' ? 'bg-[#E8742F] text-zinc-950' : 'text-zinc-400 hover:text-white'
            }`}
          >
            3D Printed Parts ({plan?.stats.totalParts ?? 0})
          </button>
          <button
            onClick={() => setSubTab('hardware')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
              subTab === 'hardware' ? 'bg-[#E8742F] text-zinc-950' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Hardware Shopping List ({plan?.stats.hardwareCount ?? 0})
          </button>
        </div>

        <div className="flex items-center gap-2">
          {copiedMsg && <span className="text-xs text-emerald-400 font-medium">{copiedMsg}</span>}
          {subTab === 'parts' ? (
            <>
              <input
                type="text"
                placeholder="Filter parts or STL paths…"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                className="bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-1.5 text-xs text-zinc-100 w-56"
              />
              <button
                onClick={() => {
                  setShowAddExtra(true);
                  runSearch(searchQ);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5 text-[#E8742F]" /> Add Spare/Extra STL
              </button>
              <button
                onClick={() =>
                  downloadCsv(
                    [
                      ['Qty', 'Part', 'STL Path', 'Dimensions mm', 'Grams Each', 'Supports', 'Label Text'],
                      ...bom.map((b) => [
                        String(b.qty),
                        b.name,
                        b.relPath,
                        b.dims ? b.dims.join('x') : '',
                        String(b.gramsEach),
                        b.supportMode,
                        b.labelText,
                      ]),
                    ],
                    `${plan?.projectName || 'vault'}_printlist.csv`
                  )
                }
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
            </>
          ) : (
            <>
              <button
                onClick={copyHardware}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium"
              >
                <Copy className="w-3.5 h-3.5" /> Copy List
              </button>
              <button
                onClick={() =>
                  downloadCsv(
                    [
                      ['Category', 'Hardware Item', 'Qty', 'Used For'],
                      ...hardware.map((h) => [h.category, h.name, String(h.qty), h.note]),
                    ],
                    `${plan?.projectName || 'vault'}_hardware.csv`
                  )
                }
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
            </>
          )}
        </div>
      </div>

      {/* Extra Parts Banner if any */}
      {subTab === 'parts' && extraParts.length > 0 && (
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-3 space-y-2">
          <div className="text-xs font-semibold text-zinc-300">Extra / Spare STLs Added ({extraParts.length})</div>
          <div className="flex flex-wrap gap-2">
            {extraParts.map((ep) => (
              <div
                key={ep.id}
                className="flex items-center gap-2 bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1 text-xs"
              >
                <span className="font-mono text-[#E8742F]">{ep.qty}×</span>
                <span className="text-zinc-200">{ep.name}</span>
                <button
                  onClick={() => onChangeExtraParts(extraParts.filter((x) => x.id !== ep.id))}
                  className="text-zinc-500 hover:text-red-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'parts' ? (
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-zinc-950 text-zinc-400 border-b border-zinc-800">
              <tr>
                <th className="p-3 w-10">Done</th>
                <th className="p-3 w-14">Qty</th>
                <th className="p-3">Part & Archive STL Path</th>
                <th className="p-3">Color</th>
                <th className="p-3">Size (mm)</th>
                <th className="p-3">Weight</th>
                <th className="p-3">Settings</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {filteredBom.map((item) => {
                const done = checkedBomKeys.includes(item.key);
                return (
                  <tr key={item.key} className={`hover:bg-zinc-800/30 ${done ? 'opacity-50' : ''}`}>
                    <td className="p-3">
                      <input
                        type="checkbox"
                        checked={done}
                        onChange={() => onToggleBomKey(item.key)}
                        className="accent-[#E8742F]"
                      />
                    </td>
                    <td className="p-3 font-mono font-bold text-zinc-100">{item.qty}×</td>
                    <td className="p-3">
                      <div className="font-semibold text-zinc-100 flex items-center gap-2">
                        <span>{item.name}</span>
                        {!item.missing ? (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-950/60 border border-emerald-800/50 text-emerald-300">
                            Found
                          </span>
                        ) : (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-red-950/60 border border-red-800/50 text-red-300">
                            Missing
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-zinc-500 truncate max-w-xl">{item.relPath}</div>
                      {item.autoSplitNote && (
                        <div className="text-[10px] text-amber-400 mt-0.5">{item.autoSplitNote}</div>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-zinc-600"
                          style={{ backgroundColor: item.colorHex }}
                        />
                        <span className="text-[11px] capitalize text-zinc-300">{item.role}</span>
                      </div>
                    </td>
                    <td className="p-3 font-mono text-[11px] text-zinc-300">
                      {item.dims ? `${item.dims[0]} × ${item.dims[1]} × ${item.dims[2]}` : '—'}
                    </td>
                    <td className="p-3 font-mono text-[11px] text-zinc-300">
                      ~{(item.gramsEach * item.qty).toFixed(1)}g
                    </td>
                    <td className="p-3 text-[11px] text-zinc-400">
                      {item.wallLoops}w
                      {item.supportMode !== 'none' && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-950/60 text-amber-300">
                          {item.supportMode}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {['Bolts', 'M16 Rods', 'Wheels & Casters', 'Hardware'].map((cat) => {
            const rows = hardware.filter((h) => h.category === cat);
            if (!rows.length) return null;
            return (
              <div key={cat} className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-zinc-300 border-b border-zinc-800 pb-2">
                  <Wrench className="w-4 h-4 text-[#E8742F]" />
                  <span>{cat}</span>
                </div>
                <div className="space-y-2">
                  {rows.map((h) => (
                    <div key={h.id} className="flex items-center justify-between text-xs bg-zinc-950/70 rounded-lg p-2.5 border border-zinc-800/80">
                      <div>
                        <div className="font-semibold text-zinc-100">{h.name}</div>
                        <div className="text-[11px] text-zinc-500">{h.note}</div>
                      </div>
                      <span className="font-mono font-bold text-sm text-[#E8742F] px-2">{h.qty}×</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
          {hardware.length === 0 && (
            <div className="col-span-2 text-center py-12 text-zinc-500 text-xs">
              No bolts or hardware required yet.
            </div>
          )}
        </div>
      )}

      {/* Archive Extra STL Picker Modal */}
      {showAddExtra && (
        <div
          className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowAddExtra(false)}
        >
          <div
            className="bg-zinc-900 border border-zinc-700 rounded-xl w-full max-w-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <Search className="w-4 h-4 text-[#E8742F]" /> Browse All 792 Archive STLs
              </div>
              <button onClick={() => setShowAddExtra(false)} className="text-zinc-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <input
                type="text"
                autoFocus
                placeholder="Search e.g. 'latch', 'L4 Baseplate', 'Skadis', '20MM'…"
                value={searchQ}
                onChange={(e) => runSearch(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-100"
              />
              <div className="max-h-80 overflow-y-auto divide-y divide-zinc-800 border border-zinc-800 rounded-lg">
                {searchResults.map((r) => (
                  <div key={r.relPath} className="flex items-center justify-between p-2.5 hover:bg-zinc-800/40 text-xs">
                    <div className="min-w-0 pr-2">
                      <div className="font-medium text-zinc-100 truncate">{r.name}</div>
                      <div className="text-[10px] font-mono text-zinc-500 truncate">{r.relPath}</div>
                    </div>
                    <button
                      onClick={() => {
                        onChangeExtraParts([
                          ...extraParts,
                          {
                            id: makeId('extra'),
                            relPath: r.relPath,
                            name: r.name.replace(/\.stl$/i, ''),
                            qty: 1,
                            role: 'shell',
                            supportMode: r.name.toLowerCase().includes('support') ? 'normal' : 'none',
                          },
                        ]);
                        setShowAddExtra(false);
                      }}
                      className="shrink-0 px-2.5 py-1 rounded bg-[#E8742F] text-zinc-950 font-semibold text-[11px]"
                    >
                      + Add
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
