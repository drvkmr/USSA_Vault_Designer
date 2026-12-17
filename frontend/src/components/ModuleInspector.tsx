import React, { useState } from 'react';
import { Box, Grid, Layers, Lock, Tag } from 'lucide-react';
import { makeBox, makeId } from '../data/presets';
import {
  DrawerBoxConfig,
  HeightF,
  InteriorType,
  LayerConfig,
  LayerLayout,
  ModuleKind,
  SelectionTarget,
  StackConfig,
  SubModuleConfig,
  SustainerInterior,
  WidthFamily,
} from '../types/vault';
import { DividerEditorModal } from './DividerEditorModal';

interface ModuleInspectorProps {
  stack: StackConfig;
  layer: LayerConfig;
  selection: SelectionTarget;
  onChangeLayer: (updated: LayerConfig) => void;
  onSelectTarget: (target: SelectionTarget) => void;
}

const BOX_SPLIT_PATTERNS: Record<HeightF, { id: string; label: string; heights: HeightF[] }[]> = {
  1: [{ id: '1', label: '1 × 1F', heights: [1] }],
  2: [
    { id: '2', label: '1 × 2F', heights: [2] },
    { id: '1+1', label: '2 × 1F', heights: [1, 1] },
  ],
  4: [
    { id: '4', label: '1 × 4F', heights: [4] },
    { id: '2+2', label: '2 + 2', heights: [2, 2] },
    { id: '2+1+1', label: '2 + 1 + 1', heights: [2, 1, 1] },
    { id: '1+2+1', label: '1 + 2 + 1', heights: [1, 2, 1] },
    { id: '1+1+2', label: '1 + 1 + 2', heights: [1, 1, 2] },
    { id: '1+1+1+1', label: '4 × 1F', heights: [1, 1, 1, 1] },
  ],
};

function resizeBoxes(prev: DrawerBoxConfig[], heights: HeightF[]): DrawerBoxConfig[] {
  return heights.map((h, i) => {
    const existing = prev[i];
    if (existing) {
      const clampedDiv =
        h === 1 && existing.dividers?.heightMm === '82.5'
          ? { ...existing.dividers, heightMm: '34.5' as const }
          : existing.dividers;
      return { ...existing, height: h, gearedRails: heights.length > 1 || existing.gearedRails, dividers: clampedDiv };
    }
    return { ...makeBox(h, ''), gearedRails: heights.length > 1 };
  });
}

export const ModuleInspector: React.FC<ModuleInspectorProps> = ({
  stack,
  layer,
  selection,
  onChangeLayer,
  onSelectTarget,
}) => {
  const [editingBoxDividers, setEditingBoxDividers] = useState<{
    boxIndex: number;
    baySide?: 'left' | 'right';
    widthFam: WidthFamily;
    box: DrawerBoxConfig;
  } | null>(null);

  const isXL = stack.widthFamily === 'XL';
  const effectiveLayerH: HeightF = isXL ? 1 : layer.height;

  // Layout switcher
  const availableLayouts: { id: LayerLayout; label: string }[] = [{ id: 'whole', label: `Whole ${stack.widthFamily}` }];
  if (stack.widthFamily === 'L') {
    availableLayouts.push({ id: 'l2', label: 'L² Twin Shell' });
    availableLayouts.push({ id: 'split', label: 'S + S Columns' });
  } else if (stack.widthFamily === 'XL') {
    availableLayouts.push({ id: 'xl2', label: 'XL² Twin Shell' });
    availableLayouts.push({ id: 'split', label: 'S + M Columns' });
  }

  const handleLayoutChange = (layout: LayerLayout) => {
    if (layout === layer.layout) return;
    if (layout === 'l2' || layout === 'xl2') {
      onChangeLayer({
        ...layer,
        layout,
        kind: 'drawer',
        boxesLeft: layer.boxesLeft?.length ? layer.boxesLeft : [makeBox(effectiveLayerH, 'Left')],
        boxesRight: layer.boxesRight?.length ? layer.boxesRight : [makeBox(effectiveLayerH, 'Right')],
      });
    } else if (layout === 'split') {
      onChangeLayer({
        ...layer,
        layout: 'split',
        leftModules: layer.leftModules?.length
          ? layer.leftModules
          : [{ id: makeId('sub'), kind: 'drawer', height: effectiveLayerH, boxes: [makeBox(effectiveLayerH, 'Left')] }],
        rightModules: layer.rightModules?.length
          ? layer.rightModules
          : [{ id: makeId('sub'), kind: 'drawer', height: effectiveLayerH, boxes: [makeBox(effectiveLayerH, 'Right')] }],
      });
    } else {
      onChangeLayer({
        ...layer,
        layout: 'whole',
        boxes: layer.boxes?.length ? layer.boxes : [makeBox(effectiveLayerH, '')],
      });
    }
  };

  const handleLayerHeightChange = (h: HeightF) => {
    if (isXL) return;
    if (layer.layout === 'l2') {
      onChangeLayer({
        ...layer,
        height: h,
        boxesLeft: [makeBox(h, layer.boxesLeft?.[0]?.labelText || '')],
        boxesRight: [makeBox(h, layer.boxesRight?.[0]?.labelText || '')],
      });
    } else if (layer.layout === 'split') {
      onChangeLayer({
        ...layer,
        height: h,
        leftModules: [{ id: makeId('sub'), kind: 'drawer', height: h, boxes: [makeBox(h, 'Left')] }],
        rightModules: [{ id: makeId('sub'), kind: 'drawer', height: h, boxes: [makeBox(h, 'Right')] }],
      });
    } else {
      onChangeLayer({
        ...layer,
        height: h,
        boxes: [makeBox(h, layer.boxes?.[0]?.labelText || '')],
      });
    }
  };

  const renderBoxListEditor = (
    boxes: DrawerBoxConfig[],
    bayHeight: HeightF,
    bayWidth: WidthFamily,
    onBoxesChange: (next: DrawerBoxConfig[]) => void,
    baySide?: 'left' | 'right'
  ) => {
    const patterns = BOX_SPLIT_PATTERNS[bayHeight];
    const currPattern = boxes.map((b) => b.height).join('+');

    return (
      <div className="space-y-2.5">
        {bayHeight >= 2 && bayWidth !== 'XL' && (
          <div>
            <label className="text-[11px] text-zinc-400 block mb-1">Drawer Sub-Box Split</label>
            <div className="grid grid-cols-3 gap-1">
              {patterns.map((pt) => (
                <button
                  key={pt.id}
                  onClick={() => onBoxesChange(resizeBoxes(boxes, pt.heights))}
                  className={`py-1 px-1.5 rounded border text-[11px] font-mono ${
                    currPattern === pt.id
                      ? 'bg-[#E8742F] text-zinc-950 border-[#E8742F] font-bold'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  {pt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {boxes.map((box, bIdx) => (
          <div key={box.id} className="bg-zinc-900/90 border border-zinc-800 rounded-lg p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-zinc-200 flex items-center gap-1.5">
                <Box className="w-3.5 h-3.5 text-[#E8742F]" />
                Drawer {boxes.length > 1 ? `#${bIdx + 1} (${box.height}F)` : `(${bayWidth}${stack.depth} · ${box.height}F)`}
              </span>
              <label className="flex items-center gap-1 text-[10px] text-zinc-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={box.gearedRails}
                  onChange={(e) => {
                    const next = [...boxes];
                    next[bIdx] = { ...box, gearedRails: e.target.checked };
                    onBoxesChange(next);
                  }}
                  className="accent-[#E8742F]"
                />
                Geared Rails
              </label>
            </div>

            {/* Label */}
            <div className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={box.labelEnabled}
                onChange={(e) => {
                  const next = [...boxes];
                  next[bIdx] = { ...box, labelEnabled: e.target.checked };
                  onBoxesChange(next);
                }}
                className="accent-[#E8742F]"
                title="Include Label"
              />
              <Tag className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              <input
                type="text"
                disabled={!box.labelEnabled}
                placeholder="3D label text (e.g. M3 Bolts)"
                value={box.labelText}
                onChange={(e) => {
                  const next = [...boxes];
                  next[bIdx] = { ...box, labelText: e.target.value };
                  onBoxesChange(next);
                }}
                className="flex-1 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-100 disabled:opacity-40 focus:outline-none focus:border-[#E8742F]"
              />
            </div>

            {/* Interior & Lock */}
            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label className="text-[10px] text-zinc-500 block mb-0.5">Interior</label>
                <select
                  value={box.interior}
                  onChange={(e) => {
                    const next = [...boxes];
                    next[bIdx] = { ...box, interior: e.target.value as InteriorType };
                    onBoxesChange(next);
                  }}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-[11px] text-zinc-200"
                >
                  <option value="gridfinity">Gridfinity Base</option>
                  <option value="dividers">Grid Dividers</option>
                  <option value="empty">Empty Tray</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] text-zinc-500 block mb-0.5 flex items-center gap-1">
                  <Lock className="w-2.5 h-2.5" /> Lock Style
                </label>
                <select
                  value={box.lockType}
                  onChange={(e) => {
                    const next = [...boxes];
                    next[bIdx] = { ...box, lockType: e.target.value as 'key' | 'hidden' };
                    onBoxesChange(next);
                  }}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-[11px] text-zinc-200"
                >
                  <option value="key">Standard Key Knob</option>
                  <option value="hidden">Hidden Flush Key</option>
                </select>
              </div>
            </div>

            {box.interior === 'gridfinity' && (bayWidth === 'S' || bayWidth === 'M') && (
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>Baseplate Handles</span>
                <select
                  value={box.baseplateHandles}
                  onChange={(e) => {
                    const next = [...boxes];
                    next[bIdx] = { ...box, baseplateHandles: Number(e.target.value) as 0 | 1 | 2 };
                    onBoxesChange(next);
                  }}
                  className="bg-zinc-950 border border-zinc-800 rounded px-1.5 py-0.5 text-[11px] text-zinc-200"
                >
                  <option value={0}>No Handles</option>
                  {bayWidth === 'S' && <option value={1}>1 Handle</option>}
                  <option value={2}>2 Handles</option>
                </select>
              </div>
            )}

            {box.interior === 'dividers' && (
              <button
                onClick={() =>
                  setEditingBoxDividers({
                    boxIndex: bIdx,
                    baySide,
                    widthFam: bayWidth,
                    box,
                  })
                }
                className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-medium border border-zinc-700"
              >
                <Grid className="w-3.5 h-3.5 text-[#E8742F]" />
                <span>
                  Edit Divider Grid ({box.dividers?.fullWidthCount ?? 1}W × {box.dividers?.fullDepthCount ?? 1}D)
                </span>
              </button>
            )}
          </div>
        ))}
      </div>
    );
  };

  const renderSustainerEditor = (
    sustWidth: WidthFamily,
    interior: SustainerInterior,
    labelEnabled: boolean,
    labelText: string,
    dividers: { depthCount: number; widthCount: number; sealCount: number },
    onPatch: (p: Partial<{ sustainerType: SustainerInterior; labelEnabled: boolean; labelText: string; sustainerDividers: { depthCount: number; widthCount: number; sealCount: number } }>) => void
  ) => {
    const supportsSealed = sustWidth === 'L' || sustWidth === 'XL';
    const opts: [SustainerInterior, string][] = [
      ['flat', 'Flat Case'],
      ['gridfinity', 'Gridfinity'],
      ['dividers', 'Dividers'],
      ...(supportsSealed ? ([['sealed', 'Sealed Dividers']] as [SustainerInterior, string][]) : []),
    ];
    return (
    <div className="bg-zinc-900/90 border border-zinc-800 rounded-lg p-2.5 space-y-2.5">
      <div>
        <label className="text-[11px] text-zinc-400 block mb-1">Sustainer Interior Style</label>
        <div className="grid grid-cols-2 gap-1">
          {opts.map(([val, lbl]) => (
            <button
              key={val}
              onClick={() => onPatch({ sustainerType: val })}
              className={`py-1.5 rounded border text-[11px] font-medium ${
                interior === val
                  ? 'bg-[#E8742F]/20 border-[#E8742F] text-[#E8742F]'
                  : 'bg-zinc-950 border-zinc-800 text-zinc-300'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {(interior === 'dividers' || (supportsSealed && interior === 'sealed')) && (
        supportsSealed ? (
        <div className={`grid ${interior === 'sealed' ? 'grid-cols-3' : 'grid-cols-2'} gap-1.5 text-[11px]`}>
          <div>
            <label className="text-zinc-500 block">Depth Divs</label>
            <input
              type="number"
              min={0}
              max={6}
              value={dividers.depthCount}
              onChange={(e) => onPatch({ sustainerDividers: { ...dividers, depthCount: Number(e.target.value) } })}
              className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-zinc-100"
            />
          </div>
          <div>
            <label className="text-zinc-500 block">Width Divs</label>
            <input
              type="number"
              min={0}
              max={6}
              value={dividers.widthCount}
              onChange={(e) => onPatch({ sustainerDividers: { ...dividers, widthCount: Number(e.target.value) } })}
              className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-zinc-100"
            />
          </div>
          {interior === 'sealed' && (
            <div>
              <label className="text-zinc-500 block">Seal Divs</label>
              <input
                type="number"
                min={0}
                max={6}
                value={dividers.sealCount}
                onChange={(e) => onPatch({ sustainerDividers: { ...dividers, sealCount: Number(e.target.value) } })}
                className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-zinc-100"
              />
            </div>
          )}
        </div>
        ) : (
        <div className="flex items-center justify-between text-[11px]">
          <label className="text-zinc-400">Dividers Count ({sustWidth})</label>
          <input
            type="number"
            min={0}
            max={6}
            value={Math.max(1, dividers.depthCount)}
            onChange={(e) =>
              onPatch({ sustainerDividers: { depthCount: Number(e.target.value), widthCount: 0, sealCount: 0 } })
            }
            className="w-20 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-zinc-100"
          />
        </div>
        )
      )}

      <div className="flex items-center gap-1.5">
        <input
          type="checkbox"
          checked={labelEnabled}
          onChange={(e) => onPatch({ labelEnabled: e.target.checked })}
          className="accent-[#E8742F]"
        />
        <Tag className="w-3.5 h-3.5 text-zinc-500" />
        <input
          type="text"
          disabled={!labelEnabled}
          placeholder="Sustainer label text..."
          value={labelText}
          onChange={(e) => onPatch({ labelText: e.target.value })}
          className="flex-1 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-100 disabled:opacity-40"
        />
      </div>
    </div>
    );
  };

  // Determine active sub-module for split layout
  const activeCol = selection.column || 'left';
  const colModules: SubModuleConfig[] =
    activeCol === 'right' ? layer.rightModules || [] : layer.leftModules || [];
  const activeSubIdx = Math.min(selection.subIndex ?? 0, Math.max(0, colModules.length - 1));
  const activeSub = colModules[activeSubIdx];

  const updateColumnModules = (col: 'left' | 'right', nextMods: SubModuleConfig[]) => {
    if (col === 'left') onChangeLayer({ ...layer, leftModules: nextMods });
    else onChangeLayer({ ...layer, rightModules: nextMods });
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Layout & Height */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          <Layers className="w-3.5 h-3.5 text-[#E8742F]" />
          <span>Layer Layout & Height</span>
        </div>

        {availableLayouts.length > 1 && (
          <div className="grid grid-cols-3 gap-1">
            {availableLayouts.map((ly) => (
              <button
                key={ly.id}
                onClick={() => handleLayoutChange(ly.id)}
                className={`py-1.5 px-1 rounded-md border text-[11px] font-medium ${
                  layer.layout === ly.id
                    ? 'bg-[#E8742F] text-zinc-950 border-[#E8742F] font-semibold'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                }`}
              >
                {ly.label}
              </button>
            ))}
          </div>
        )}

        <div>
          <label className="text-[11px] text-zinc-400 block mb-1">
            Layer Height {isXL && <span className="text-zinc-500">(XL is 1F only)</span>}
          </label>
          <div className="grid grid-cols-3 gap-1">
            {([1, 2, 4] as HeightF[]).map((h) => (
              <button
                key={h}
                disabled={isXL && h > 1}
                onClick={() => handleLayerHeightChange(h)}
                className={`py-1.5 rounded-md font-mono font-semibold border disabled:opacity-30 ${
                  effectiveLayerH === h
                    ? 'bg-[#E8742F]/20 border-[#E8742F] text-[#E8742F]'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-300'
                }`}
              >
                {h}F ({h * 48}mm)
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* WHOLE MODE */}
      {layer.layout === 'whole' && (
        <div className="border-t border-zinc-800 pt-3 space-y-3">
          <div className="grid grid-cols-2 gap-1">
            {(['drawer', 'sustainer'] as ModuleKind[]).map((k) => (
              <button
                key={k}
                onClick={() =>
                  onChangeLayer({
                    ...layer,
                    kind: k,
                    boxes:
                      k === 'drawer'
                        ? layer.boxes?.length
                          ? layer.boxes
                          : [makeBox(effectiveLayerH, layer.labelText || '')]
                        : layer.boxes,
                    sustainerType: k === 'sustainer' ? layer.sustainerType || 'flat' : layer.sustainerType,
                  })
                }
                className={`py-1.5 rounded-md border font-medium capitalize ${
                  layer.kind === k
                    ? 'bg-zinc-800 border-[#E8742F] text-white'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                }`}
              >
                {k === 'drawer' ? 'Front Drawer' : 'Top Sustainer'}
              </button>
            ))}
          </div>

          {layer.kind === 'drawer'
            ? renderBoxListEditor(layer.boxes, effectiveLayerH, stack.widthFamily, (boxes) =>
                onChangeLayer({ ...layer, boxes })
              )
            : renderSustainerEditor(
                stack.widthFamily,
                layer.sustainerType || 'flat',
                layer.labelEnabled ?? true,
                layer.labelText || '',
                layer.sustainerDividers || { depthCount: 1, widthCount: 1, sealCount: 0 },
                (p) => onChangeLayer({ ...layer, ...p })
              )}
        </div>
      )}

      {/* L² / XL² TWIN SHELL MODE */}
      {(layer.layout === 'l2' || layer.layout === 'xl2') && (
        <div className="border-t border-zinc-800 pt-3 space-y-3">
          <div className="text-[11px] text-zinc-400">
            Unified {layer.layout === 'l2' ? 'L² (S + S)' : 'XL² (M + S)'} dual-bay module shell.
          </div>
          <div className="space-y-3">
            <div className="text-[11px] font-semibold text-zinc-300">
              Left Bay ({layer.layout === 'xl2' ? 'M' : 'S'})
            </div>
            {renderBoxListEditor(
              layer.boxesLeft || [makeBox(effectiveLayerH, 'Left')],
              effectiveLayerH,
              layer.layout === 'xl2' ? 'M' : 'S',
              (boxesLeft) => onChangeLayer({ ...layer, boxesLeft }),
              'left'
            )}
            <div className="text-[11px] font-semibold text-zinc-300 pt-2 border-t border-zinc-800">
              Right Bay (S)
            </div>
            {renderBoxListEditor(
              layer.boxesRight || [makeBox(effectiveLayerH, 'Right')],
              effectiveLayerH,
              'S',
              (boxesRight) => onChangeLayer({ ...layer, boxesRight }),
              'right'
            )}
          </div>
        </div>
      )}

      {/* SPLIT COLUMNS (S+S on L, S+M on XL) */}
      {layer.layout === 'split' && (
        <div className="border-t border-zinc-800 pt-3 space-y-3">
          <div className="grid grid-cols-2 gap-1">
            {(['left', 'right'] as const).map((col) => {
              const colW = col === 'left' ? 'S' : stack.widthFamily === 'XL' ? 'M' : 'S';
              return (
                <button
                  key={col}
                  onClick={() => onSelectTarget({ ...selection, column: col, subIndex: 0 })}
                  className={`py-1.5 rounded-md border font-medium ${
                    activeCol === col
                      ? 'bg-[#E8742F] text-zinc-950 border-[#E8742F] font-semibold'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-300'
                  }`}
                >
                  {col === 'left' ? `Left (${colW})` : `Right (${colW})`}
                </button>
              );
            })}
          </div>

          {/* Column split pattern (for 2F/4F layer) */}
          {effectiveLayerH >= 2 && (
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1">Column Stack Split</label>
              <div className="grid grid-cols-3 gap-1">
                {BOX_SPLIT_PATTERNS[effectiveLayerH].map((pt) => {
                  const pat = colModules.map((m) => m.height).join('+');
                  return (
                    <button
                      key={pt.id}
                      onClick={() => {
                        const nextMods: SubModuleConfig[] = pt.heights.map((h, i) => ({
                          id: colModules[i]?.id || makeId('sub'),
                          kind: colModules[i]?.kind || 'drawer',
                          height: h,
                          boxes: [makeBox(h, colModules[i]?.boxes?.[0]?.labelText || '')],
                          sustainerType: colModules[i]?.sustainerType || 'flat',
                          labelEnabled: true,
                          labelText: colModules[i]?.labelText || '',
                        }));
                        updateColumnModules(activeCol, nextMods);
                        onSelectTarget({ ...selection, column: activeCol, subIndex: 0 });
                      }}
                      className={`py-1 rounded border text-[11px] font-mono ${
                        pat === pt.id
                          ? 'bg-zinc-800 border-[#E8742F] text-[#E8742F]'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                      }`}
                    >
                      {pt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Select which sub-module inside this column */}
          {colModules.length > 1 && (
            <div className="flex gap-1">
              {colModules.map((sm, idx) => (
                <button
                  key={sm.id}
                  onClick={() => onSelectTarget({ ...selection, column: activeCol, subIndex: idx })}
                  className={`flex-1 py-1 rounded border text-[11px] ${
                    activeSubIdx === idx
                      ? 'bg-zinc-800 border-[#E8742F] text-white font-semibold'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                  }`}
                >
                  #{idx + 1} ({sm.height}F)
                </button>
              ))}
            </div>
          )}

          {activeSub && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-1">
                {(['drawer', 'sustainer'] as ModuleKind[]).map((k) => (
                  <button
                    key={k}
                    onClick={() => {
                      const next = [...colModules];
                      next[activeSubIdx] = {
                        ...activeSub,
                        kind: k,
                        boxes:
                          k === 'drawer'
                            ? activeSub.boxes?.length
                              ? activeSub.boxes
                              : [makeBox(activeSub.height, activeSub.labelText || '')]
                            : activeSub.boxes,
                        sustainerType: k === 'sustainer' ? activeSub.sustainerType || 'flat' : activeSub.sustainerType,
                      };
                      updateColumnModules(activeCol, next);
                    }}
                    className={`py-1.5 rounded-md border font-medium capitalize ${
                      activeSub.kind === k
                        ? 'bg-zinc-800 border-[#E8742F] text-white'
                        : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                    }`}
                  >
                    {k}
                  </button>
                ))}
              </div>
              {activeSub.kind === 'drawer'
                ? renderBoxListEditor(
                    activeSub.boxes,
                    activeSub.height,
                    activeCol === 'right' && stack.widthFamily === 'XL' ? 'M' : 'S',
                    (boxes) => {
                      const next = [...colModules];
                      next[activeSubIdx] = { ...activeSub, boxes };
                      updateColumnModules(activeCol, next);
                    }
                  )
                : renderSustainerEditor(
                    activeCol === 'right' && stack.widthFamily === 'XL' ? 'M' : 'S',
                    activeSub.sustainerType || 'flat',
                    activeSub.labelEnabled ?? true,
                    activeSub.labelText || '',
                    activeSub.sustainerDividers || { depthCount: 1, widthCount: 1, sealCount: 0 },
                    (p) => {
                      const next = [...colModules];
                      next[activeSubIdx] = { ...activeSub, ...p };
                      updateColumnModules(activeCol, next);
                    }
                  )}
            </div>
          )}
        </div>
      )}

      {editingBoxDividers && (
        <DividerEditorModal
          widthFamily={editingBoxDividers.widthFam}
          depth={stack.depth}
          boxHeight={editingBoxDividers.box.height}
          initial={
            editingBoxDividers.box.dividers || {
              heightMm: editingBoxDividers.box.height === 1 ? '34.5' : '82.5',
              fullWidthCount: 1,
              fullDepthCount: 1,
              pinFit: 'tight',
              boltCover: false,
            }
          }
          onClose={() => setEditingBoxDividers(null)}
          onSave={(cfg) => {
            const idx = editingBoxDividers.boxIndex;
            if (editingBoxDividers.baySide === 'left') {
              const next = [...(layer.boxesLeft || [])];
              next[idx] = { ...next[idx], dividers: cfg };
              onChangeLayer({ ...layer, boxesLeft: next });
            } else if (editingBoxDividers.baySide === 'right') {
              const next = [...(layer.boxesRight || [])];
              next[idx] = { ...next[idx], dividers: cfg };
              onChangeLayer({ ...layer, boxesRight: next });
            } else if (layer.layout === 'split' && activeSub) {
              const nextBoxes = [...activeSub.boxes];
              nextBoxes[idx] = { ...nextBoxes[idx], dividers: cfg };
              const nextCols = [...colModules];
              nextCols[activeSubIdx] = { ...activeSub, boxes: nextBoxes };
              updateColumnModules(activeCol, nextCols);
            } else {
              const next = [...layer.boxes];
              next[idx] = { ...next[idx], dividers: cfg };
              onChangeLayer({ ...layer, boxes: next });
            }
            setEditingBoxDividers(null);
          }}
        />
      )}
    </div>
  );
};
