import React from 'react';
import { Copy, Sliders, Trash2, Wrench } from 'lucide-react';
import { makeBox } from '../data/presets';
import {
  BackboneHandleType,
  BaseType,
  DepthUnit,
  DrawerBoxConfig,
  LayerConfig,
  PegboardType,
  RoofType,
  StackConfig,
  SustainerInterior,
  TopHandleType,
  WidthFamily,
} from '../types/vault';

interface StackModsPanelProps {
  stack: StackConfig;
  onChange: (updated: StackConfig) => void;
  onDuplicateStack?: () => void;
  onDeleteStack?: () => void;
}

export const StackModsPanel: React.FC<StackModsPanelProps> = ({
  stack,
  onChange,
  onDuplicateStack,
  onDeleteStack,
}) => {
  const update = (patch: Partial<StackConfig>) => onChange({ ...stack, ...patch });

  return (
    <div className="space-y-4 text-xs">
      {/* Stack Identity & Quick Actions */}
      <div className="space-y-2 pb-3 border-b border-zinc-800">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[11px] text-zinc-400">Stack Name</label>
          <div className="flex items-center gap-1">
            {onDuplicateStack && (
              <button
                onClick={onDuplicateStack}
                className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-300 text-[11px]"
                title="Duplicate this stack"
              >
                <Copy className="w-3 h-3" /> Duplicate
              </button>
            )}
            {onDeleteStack && (
              <button
                onClick={onDeleteStack}
                className="flex items-center gap-1 px-2 py-1 rounded bg-red-950/50 border border-red-900/60 hover:bg-red-900/60 text-red-300 text-[11px]"
                title="Delete this stack (Ctrl+Z to undo)"
              >
                <Trash2 className="w-3 h-3" /> Delete Stack
              </button>
            )}
          </div>
        </div>
        <input
          type="text"
          value={stack.name}
          onChange={(e) => update({ name: e.target.value })}
          className="w-full bg-zinc-900 border border-zinc-800 rounded-md px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-[#E8742F]"
          placeholder="Stack name"
        />
      </div>

      {/* Footprint Width & Depth */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          <Sliders className="w-3.5 h-3.5 text-[#E8742F]" />
          <span>Stack Footprint</span>
        </div>

        <div>
          <label className="text-[11px] text-zinc-400 block mb-1">Width Family</label>
          <div className="grid grid-cols-4 gap-1">
            {(['S', 'M', 'L', 'XL'] as WidthFamily[]).map((wf) => (
              <button
                key={wf}
                onClick={() => {
                  const sanitizeBox = (b: DrawerBoxConfig, targetH: 1 | 2 | 4, bayW: WidthFamily): DrawerBoxConfig => {
                    let handles = b.baseplateHandles;
                    if (bayW === 'L' || bayW === 'XL') handles = 0;
                    else if (bayW === 'M' && handles === 1) handles = 0;
                    const div =
                      targetH === 1 && b.dividers?.heightMm === '82.5'
                        ? { ...b.dividers, heightMm: '34.5' as const }
                        : b.dividers;
                    return { ...b, height: targetH, baseplateHandles: handles, dividers: div };
                  };
                  const sanitizeSust = (st?: SustainerInterior, bayW?: WidthFamily): SustainerInterior | undefined =>
                    st === 'sealed' && (bayW === 'S' || bayW === 'M') ? 'dividers' : st;

                  const sanitizedLayers: LayerConfig[] = stack.layers.map((l) => {
                    let layout = l.layout;
                    let height = wf === 'XL' ? (1 as const) : l.height;
                    let boxes = l.boxes;
                    let boxesLeft = l.boxesLeft;
                    let boxesRight = l.boxesRight;

                    if (wf === 'S' || wf === 'M') {
                      if (layout !== 'whole') {
                        const firstBox =
                          l.boxesLeft?.[0] ||
                          l.leftModules?.[0]?.boxes?.[0] ||
                          l.boxes?.[0] ||
                          makeBox(height, '');
                        layout = 'whole';
                        boxes = [sanitizeBox(firstBox, height, wf)];
                      } else {
                        boxes = (boxes || []).map((b) => sanitizeBox(b, b.height, wf));
                      }
                    } else if (wf === 'L') {
                      if (layout === 'xl2') layout = 'l2';
                      boxes = (boxes || []).map((b) => sanitizeBox(b, b.height, layout === 'l2' ? 'S' : 'L'));
                      if (boxesLeft) boxesLeft = boxesLeft.map((b) => sanitizeBox(b, b.height, 'S'));
                      if (boxesRight) boxesRight = boxesRight.map((b) => sanitizeBox(b, b.height, 'S'));
                    } else if (wf === 'XL') {
                      height = 1;
                      if (layout === 'l2') layout = 'xl2';
                      boxes = (boxes?.length ? [boxes[0]] : [makeBox(1, '')]).map((b) => sanitizeBox(b, 1, 'XL'));
                      if (boxesLeft) boxesLeft = [sanitizeBox(boxesLeft[0], 1, layout === 'xl2' ? 'M' : 'S')];
                      if (boxesRight) boxesRight = [sanitizeBox(boxesRight[0], 1, 'S')];
                    }
                    return {
                      ...l,
                      layout,
                      height,
                      boxes,
                      boxesLeft,
                      boxesRight,
                      sustainerType: sanitizeSust(l.sustainerType, wf),
                      leftModules: l.leftModules
                        ? (wf === 'XL' ? [l.leftModules[0]] : l.leftModules).map((sm) => {
                            const smh = wf === 'XL' ? (1 as const) : sm.height;
                            return {
                              ...sm,
                              height: smh,
                              sustainerType: sanitizeSust(sm.sustainerType, 'S'),
                              boxes: (sm.boxes || [makeBox(smh, '')]).map((b) =>
                                sanitizeBox(b, wf === 'XL' ? 1 : b.height, 'S')
                              ),
                            };
                          })
                        : l.leftModules,
                      rightModules: l.rightModules
                        ? (wf === 'XL' ? [l.rightModules[0]] : l.rightModules).map((sm) => {
                            const smh = wf === 'XL' ? (1 as const) : sm.height;
                            const rightW: WidthFamily = wf === 'XL' ? 'M' : 'S';
                            return {
                              ...sm,
                              height: smh,
                              sustainerType: sanitizeSust(sm.sustainerType, rightW),
                              boxes: (sm.boxes || [makeBox(smh, '')]).map((b) =>
                                sanitizeBox(b, wf === 'XL' ? 1 : b.height, rightW)
                              ),
                            };
                          })
                        : l.rightModules,
                    };
                  });
                  const nextRoof =
                    (wf === 'S' || wf === 'M') && stack.roof === 'heavyweight' ? 'grid' : stack.roof;
                  update({
                    widthFamily: wf,
                    layers: sanitizedLayers,
                    roof: nextRoof,
                    topHandle: nextRoof === 'grid' ? stack.topHandle : 'none',
                  });
                }}
                className={`py-1.5 rounded-md font-semibold border transition ${
                  stack.widthFamily === wf
                    ? 'bg-[#E8742F] text-zinc-950 border-[#E8742F]'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                }`}
              >
                {wf}
              </button>
            ))}
          </div>
          <div className="text-[10px] text-zinc-500 mt-1">
            S = 165mm · M = 254mm · L = 330mm (S+S) · XL = 419mm (S+M, 1F only)
          </div>
        </div>

        <div>
          <label className="text-[11px] text-zinc-400 block mb-1">Depth (Gridfinity Units)</label>
          <div className="grid grid-cols-5 gap-1">
            {([3, 4, 5, 6, 7] as DepthUnit[]).map((d) => (
              <button
                key={d}
                onClick={() => update({ depth: d })}
                className={`py-1.5 rounded-md font-mono font-semibold border transition ${
                  stack.depth === d
                    ? 'bg-[#E8742F] text-zinc-950 border-[#E8742F]'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                }`}
              >
                x{d}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Roof & Top Handle */}
      <div className="border-t border-zinc-800 pt-3 space-y-2.5">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Roof & Top Handle</div>
        <div>
          <label className="text-[11px] text-zinc-400 block mb-1">Roof Type</label>
          <select
            value={stack.roof}
            onChange={(e) => {
              const nextRoof = e.target.value as RoofType;
              update({
                roof: nextRoof,
                topHandle: nextRoof === 'grid' ? stack.topHandle : 'none',
                ...(nextRoof === 'under_table'
                  ? {
                      base: 'none',
                      wallMount: false,
                      backboneHandle: stack.backboneHandle === 'pullout' ? 'none' : stack.backboneHandle,
                    }
                  : {}),
              });
            }}
            className="w-full bg-zinc-900 border border-zinc-800 rounded-md px-2.5 py-1.5 text-zinc-100"
          >
            <option value="grid">Gridfinity Roof</option>
            <option value="table">Table Flat Roof</option>
            <option value="bowl">Bowl Tray Roof</option>
            {(stack.widthFamily === 'L' || stack.widthFamily === 'XL') && (
              <option value="heavyweight">Heavyweight Carry Roof</option>
            )}
            <option value="under_table">Under-Table Desk Mount Roof</option>
            <option value="none">No Roof</option>
          </select>
        </div>

        {stack.roof === 'grid' && (
          <div>
            <label className="text-[11px] text-zinc-400 block mb-1">Top Carry Handle</label>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  ['none', 'None'],
                  ['standard', 'Standard'],
                  ['taller', 'Taller'],
                ] as [TopHandleType, string][]
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  onClick={() => update({ topHandle: val })}
                  className={`py-1.5 rounded-md border text-[11px] font-medium ${
                    stack.topHandle === val
                      ? 'bg-[#E8742F]/20 border-[#E8742F] text-[#E8742F]'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-300'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Modifications: Base, Backbone, Wall Mount */}
      <div className="border-t border-zinc-800 pt-3 space-y-2.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          <Wrench className="w-3.5 h-3.5 text-[#E8742F]" />
          <span>Modifications</span>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] text-zinc-400">Under Stack (Base)</label>
            {(stack.roof === 'under_table' || stack.wallMount) && (
              <span className="text-[10px] text-zinc-500">
                {stack.roof === 'under_table' ? 'Fixed under desk' : 'Disabled with Wall Mount'}
              </span>
            )}
          </div>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                ['none', 'Stationary'],
                ['wheels', 'TPU Wheels'],
                ['casters', 'M8 Casters'],
              ] as [BaseType, string][]
            ).map(([val, lbl]) => {
              const dis = val !== 'none' && (stack.roof === 'under_table' || stack.wallMount);
              return (
                <button
                  key={val}
                  disabled={dis}
                  onClick={() =>
                    update({
                      base: val,
                      wallMount: val !== 'none' ? false : stack.wallMount,
                    })
                  }
                  className={`py-1.5 rounded-md border text-[11px] font-medium disabled:opacity-35 disabled:cursor-not-allowed ${
                    stack.base === val
                      ? 'bg-[#E8742F]/20 border-[#E8742F] text-[#E8742F]'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-300'
                  }`}
                >
                  {lbl}
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex items-center justify-between bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-2 cursor-pointer">
          <div>
            <div className="font-medium text-zinc-200">Rear Backbone Spine</div>
            <div className="text-[10px] text-zinc-500">Reinforces stack & mounts handles/pegboards</div>
          </div>
          <input
            type="checkbox"
            checked={stack.backbone}
            onChange={(e) =>
              update(
                e.target.checked
                  ? { backbone: true, wallMount: false }
                  : { backbone: false, backboneHandle: 'none', pegboard: 'none' }
              )
            }
            className="accent-[#E8742F]"
          />
        </label>

        {stack.backbone && (
          <div className="pl-2 border-l-2 border-[#E8742F]/50 space-y-2">
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1">Backbone Handle</label>
              <select
                value={stack.roof === 'under_table' && stack.backboneHandle === 'pullout' ? 'none' : stack.backboneHandle}
                onChange={(e) => update({ backboneHandle: e.target.value as BackboneHandleType })}
                className="w-full bg-zinc-900 border border-zinc-800 rounded-md px-2 py-1.5 text-zinc-100"
              >
                <option value="none">No Handle</option>
                <option value="stationary">Stationary Rear Handle</option>
                {stack.roof !== 'under_table' && (
                  <option value="pullout">Telescoping Pull-Out Trolley Handle</option>
                )}
              </select>
            </div>
            <div>
              <label className="text-[11px] text-zinc-400 block mb-1">Rear Pegboard Attachment</label>
              <select
                value={stack.pegboard}
                onChange={(e) => update({ pegboard: e.target.value as PegboardType })}
                className="w-full bg-zinc-900 border border-zinc-800 rounded-md px-2 py-1.5 text-zinc-100"
              >
                <option value="none">No Pegboard</option>
                <option value="skadis">IKEA Skadis Pegboard</option>
                <option value="ussa">USSA Pegboard</option>
              </select>
            </div>
          </div>
        )}

        <label
          className={`flex items-center justify-between bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-2 ${
            stack.roof === 'under_table' || stack.base !== 'none'
              ? 'opacity-45 cursor-not-allowed'
              : 'cursor-pointer'
          }`}
        >
          <div>
            <div className="font-medium text-zinc-200">Wall Mount Cleats</div>
            <div className="text-[10px] text-zinc-500">
              {stack.roof === 'under_table'
                ? 'Unavailable with Under-Table Roof'
                : stack.base !== 'none'
                ? 'Requires Stationary Base'
                : 'Hang stack directly on wall'}
            </div>
          </div>
          <input
            type="checkbox"
            disabled={stack.roof === 'under_table' || stack.base !== 'none'}
            checked={stack.wallMount}
            onChange={(e) =>
              update({
                wallMount: e.target.checked,
                ...(e.target.checked ? { backbone: false, backboneHandle: 'none', pegboard: 'none', base: 'none' } : {}),
              })
            }
            className="accent-[#E8742F]"
          />
        </label>
      </div>

      {/* Archive / Slicer Options */}
      <div className="border-t border-zinc-800 pt-3 space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Archive Part Variants</div>
        <label className="flex items-center justify-between text-zinc-300 cursor-pointer">
          <span>Use Updated Boxes (`Upd`, thicker supports)</span>
          <input
            type="checkbox"
            checked={stack.useUpdatedBoxes}
            onChange={(e) => update({ useUpdatedBoxes: e.target.checked })}
            className="accent-[#E8742F]"
          />
        </label>
        <label className="flex items-center justify-between text-zinc-300 cursor-pointer">
          <span>Include Manual Support STLs (`x3..x7`)</span>
          <input
            type="checkbox"
            checked={stack.manualSupports}
            onChange={(e) => update({ manualSupports: e.target.checked })}
            className="accent-[#E8742F]"
          />
        </label>
      </div>
    </div>
  );
};
