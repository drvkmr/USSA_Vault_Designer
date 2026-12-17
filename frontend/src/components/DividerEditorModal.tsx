import React, { useEffect, useMemo, useState } from 'react';
import { Grid, X } from 'lucide-react';
import { DepthUnit, DividerPieceSpec, DrawerDividersConfig, HeightF, WidthFamily } from '../types/vault';

interface DividerEditorModalProps {
  widthFamily: WidthFamily;
  depth: DepthUnit;
  boxHeight: HeightF;
  initial: DrawerDividersConfig;
  onSave: (cfg: DrawerDividersConfig) => void;
  onClose: () => void;
}

const WIDTH_HOLES: Record<WidthFamily, number> = { S: 10, M: 18, L: 26, XL: 32 };
const DEPTH_HOLES: Record<DepthUnit, number> = { 3: 10, 4: 14, 5: 18, 6: 22, 7: 26 };

export const DividerEditorModal: React.FC<DividerEditorModalProps> = ({
  widthFamily,
  depth,
  boxHeight,
  initial,
  onSave,
  onClose,
}) => {
  const maxCols = WIDTH_HOLES[widthFamily];
  const maxRows = DEPTH_HOLES[depth];

  const [heightMm, setHeightMm] = useState<'20' | '34.5' | '82.5'>(
    boxHeight === 1 && initial.heightMm === '82.5' ? '34.5' : initial.heightMm || (boxHeight === 1 ? '34.5' : '82.5')
  );
  const [hLines, setHLines] = useState<number[]>(initial.hLines ?? [Math.floor(maxRows / 2)]);
  const [vLines, setVLines] = useState<number[]>(initial.vLines ?? [Math.floor(maxCols / 2)]);
  const [pinFit, setPinFit] = useState<'tight' | 'loose'>(initial.pinFit || 'tight');
  const [boltCover, setBoltCover] = useState<boolean>(initial.boltCover ?? false);
  const [edgeSeal, setEdgeSeal] = useState<'rounded' | 'straight' | 'none'>('straight');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toggleH = (r: number) => {
    setHLines((prev) => (prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r].sort((a, b) => a - b)));
  };
  const toggleV = (c: number) => {
    setVLines((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c].sort((a, b) => a - b)));
  };

  const pieces = useMemo<DividerPieceSpec[]>(() => {
    const out: DividerPieceSpec[] = [];
    if (hLines.length > 0) {
      out.push({ code: maxCols, qty: hLines.length, edge: edgeSeal });
    }
    if (vLines.length > 0) {
      // If horizontal dividers exist, each span can be a full depth piece (or segmented)
      out.push({ code: maxRows, qty: vLines.length, edge: edgeSeal === 'none' ? 'none' : 'rounded' });
    }
    return out;
  }, [hLines, vLines, maxCols, maxRows, edgeSeal]);

  const handleSave = () => {
    onSave({
      heightMm,
      fullWidthCount: hLines.length,
      fullDepthCount: vLines.length,
      pinFit,
      boltCover,
      hLines,
      vLines,
      customPieces: pieces,
    });
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-zinc-900 border border-zinc-700 rounded-xl w-full max-w-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800">
          <div className="flex items-center gap-2">
            <Grid className="w-4 h-4 text-[#E8742F]" />
            <h3 className="text-sm font-semibold text-zinc-100">
              Visual Grid Divider Planner ({widthFamily}
              {depth} · {boxHeight}F Drawer)
            </h3>
          </div>
          <button onClick={onClose} className="p-1 text-zinc-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="grid grid-cols-3 gap-3 text-xs">
            <div>
              <label className="text-zinc-400 block mb-1">Divider Wall Height</label>
              <select
                value={heightMm}
                onChange={(e) => setHeightMm(e.target.value as '20' | '34.5' | '82.5')}
                className="w-full bg-zinc-950 border border-zinc-700 rounded-md px-2 py-1.5 text-zinc-100"
              >
                <option value="20">20 mm (Low profile)</option>
                <option value="34.5">34.5 mm (Full 1F height)</option>
                {boxHeight >= 2 && <option value="82.5">82.5 mm (Full 2F height)</option>}
              </select>
            </div>
            <div>
              <label className="text-zinc-400 block mb-1">Wall Seal Edge Pieces</label>
              <select
                value={edgeSeal}
                onChange={(e) => setEdgeSeal(e.target.value as 'rounded' | 'straight' | 'none')}
                className="w-full bg-zinc-950 border border-zinc-700 rounded-md px-2 py-1.5 text-zinc-100"
              >
                <option value="straight">Straight + Rounded Seal</option>
                <option value="rounded">Rounded Edge Seal</option>
                <option value="none">No Edge Pieces (tiny gap)</option>
              </select>
            </div>
            <div>
              <label className="text-zinc-400 block mb-1">Pin Tolerance</label>
              <select
                value={pinFit}
                onChange={(e) => setPinFit(e.target.value as 'tight' | 'loose')}
                className="w-full bg-zinc-950 border border-zinc-700 rounded-md px-2 py-1.5 text-zinc-100"
              >
                <option value="tight">Tight Pin (recommended)</option>
                <option value="loose">Loose Pin</option>
              </select>
            </div>
          </div>

          {/* Interactive Hole Grid */}
          <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-4">
            <div className="flex items-center justify-between text-[11px] text-zinc-400 mb-2">
              <span>Click row/column slots to toggle full-span dividers ({maxCols}×{maxRows} peg holes)</span>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    setHLines([Math.floor(maxRows / 2)]);
                    setVLines([Math.floor(maxCols / 2)]);
                  }}
                  className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                >
                  2×2 Cross
                </button>
                <button
                  onClick={() => {
                    setHLines([Math.floor(maxRows / 3), Math.floor((2 * maxRows) / 3)]);
                    setVLines([Math.floor(maxCols / 3), Math.floor((2 * maxCols) / 3)]);
                  }}
                  className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                >
                  3×3 Grid
                </button>
                <button
                  onClick={() => {
                    setHLines([]);
                    setVLines([]);
                  }}
                  className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="w-full overflow-x-auto pb-1">
              <div className="flex flex-col items-center min-w-fit mx-auto">
              {/* Top Column Buttons */}
              <div className="flex gap-1 mb-1 pl-6">
                {Array.from({ length: maxCols - 1 }, (_, i) => i + 1).map((c) => {
                  const active = vLines.includes(c);
                  return (
                    <button
                      key={c}
                      onClick={() => toggleV(c)}
                      title={`Column ${c}`}
                      className={`w-3.5 h-3.5 rounded-sm text-[8px] font-mono transition ${
                        active ? 'bg-[#E8742F] text-zinc-950 font-bold' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-500'
                      }`}
                    >
                      |
                    </button>
                  );
                })}
              </div>

              <div className="flex items-stretch gap-1">
                {/* Left Row Buttons */}
                <div className="flex flex-col justify-between py-1">
                  {Array.from({ length: maxRows - 1 }, (_, i) => i + 1).map((r) => {
                    const active = hLines.includes(r);
                    return (
                      <button
                        key={r}
                        onClick={() => toggleH(r)}
                        title={`Row ${r}`}
                        className={`w-4 h-3 rounded-sm text-[8px] leading-none transition ${
                          active ? 'bg-[#E8742F] text-zinc-950 font-bold' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-500'
                        }`}
                      >
                        —
                      </button>
                    );
                  })}
                </div>

                {/* Schematic Drawer Floor */}
                <div
                  className="relative bg-zinc-900 border-2 border-zinc-700 rounded-md overflow-hidden"
                  style={{ width: `${(maxCols - 1) * 18}px`, height: `${(maxRows - 1) * 14}px`, maxWidth: '520px' }}
                >
                  {vLines.map((c) => (
                    <div
                      key={`v-${c}`}
                      className="absolute top-0 bottom-0 w-1 bg-[#E8742F] shadow-sm shadow-orange-500/40"
                      style={{ left: `${(c / maxCols) * 100}%` }}
                    />
                  ))}
                  {hLines.map((r) => (
                    <div
                      key={`h-${r}`}
                      className="absolute left-0 right-0 h-1 bg-[#E8742F] shadow-sm shadow-orange-500/40"
                      style={{ top: `${(r / maxRows) * 100}%` }}
                    />
                  ))}
                </div>
              </div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between text-xs bg-zinc-950/70 border border-zinc-800 rounded-lg p-3">
            <label className="flex items-center gap-2 text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={boltCover}
                onChange={(e) => setBoltCover(e.target.checked)}
                className="accent-[#E8742F]"
              />
              <span>Include Box Bolt Cover STL</span>
            </label>
            <div className="text-zinc-400 font-mono">
              {hLines.length}× Width ({maxCols}) · {vLines.length}× Depth ({maxRows}) · {(hLines.length + vLines.length) * 2}× Pins
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-zinc-800 bg-zinc-950/60">
          <button onClick={onClose} className="px-3 py-1.5 rounded-md text-xs text-zinc-300 hover:bg-zinc-800">
            Cancel
          </button>
          <button
            onClick={handleSave}
            className="px-4 py-1.5 rounded-md text-xs font-semibold bg-[#E8742F] hover:bg-[#f08342] text-zinc-950"
          >
            Apply Divider Layout
          </button>
        </div>
      </div>
    </div>
  );
};
