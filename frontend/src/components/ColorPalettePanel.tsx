import React from 'react';
import { Palette, Type } from 'lucide-react';
import { BAMBU_SWATCHES, PALETTE_PRESETS } from '../data/presets';
import { LabelOptions, PaletteColors } from '../types/vault';

interface ColorPalettePanelProps {
  palette: PaletteColors;
  onChangePalette: (palette: PaletteColors) => void;
  labelOptions: LabelOptions;
  onChangeLabelOptions: (opts: LabelOptions) => void;
}

const COLOR_SLOTS: { key: keyof PaletteColors; label: string; hint: string }[] = [
  { key: 'shell', label: 'Outer Shell & Roofs', hint: 'Modules, facades, roofs, bases' },
  { key: 'interior', label: 'Boxes & Mechanics', hint: 'Drawer boxes, runners, locks, hinges' },
  { key: 'accent', label: 'Accents & Latches', hint: 'Latches, springs, geared rails, stoppers' },
  { key: 'label', label: 'Label Plates', hint: 'Base plate for drawer/sustainer labels' },
  { key: 'labelText', label: '3D Raised Label Text', hint: 'AMS filament for embossed text' },
  { key: 'tpu', label: 'TPU Tyres', hint: 'Printed separately in TPU 95A' },
];

export const ColorPalettePanel: React.FC<ColorPalettePanelProps> = ({
  palette,
  onChangePalette,
  labelOptions,
  onChangeLabelOptions,
}) => {
  return (
    <div className="space-y-4 text-xs">
      {/* Presets */}
      <div>
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-2">
          <Palette className="w-3.5 h-3.5 text-[#E8742F]" />
          <span>Curated Bambu Palettes</span>
        </div>
        <div className="grid grid-cols-1 gap-1.5">
          {PALETTE_PRESETS.map((pr) => (
            <button
              key={pr.id}
              onClick={() => onChangePalette(pr.palette)}
              className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-[#E8742F]/70 transition text-left"
            >
              <span className="font-medium text-zinc-200">{pr.name}</span>
              <div className="flex items-center gap-1">
                {(['shell', 'interior', 'accent', 'label', 'labelText'] as (keyof PaletteColors)[]).map((k) => (
                  <span
                    key={k}
                    className="w-4 h-4 rounded-full border border-zinc-700"
                    style={{ backgroundColor: pr.palette[k] }}
                  />
                ))}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Individual Slot Pickers */}
      <div className="space-y-2.5 border-t border-zinc-800 pt-3">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          AMS Filament Slots
        </div>
        {COLOR_SLOTS.map((slot) => (
          <div key={slot.key} className="bg-zinc-900/70 border border-zinc-800 rounded-lg p-2 space-y-1.5">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-medium text-zinc-200">{slot.label}</div>
                <div className="text-[10px] text-zinc-500">{slot.hint}</div>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[10px] text-zinc-400">{palette[slot.key].toUpperCase()}</span>
                <input
                  type="color"
                  value={palette[slot.key]}
                  onChange={(e) => onChangePalette({ ...palette, [slot.key]: e.target.value })}
                  className="w-7 h-7 rounded cursor-pointer bg-transparent border-0"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-1">
              {BAMBU_SWATCHES.map((sw) => (
                <button
                  key={sw.hex}
                  title={sw.name}
                  onClick={() => onChangePalette({ ...palette, [slot.key]: sw.hex })}
                  className={`w-4 h-4 rounded-sm border transition ${
                    palette[slot.key].toUpperCase() === sw.hex.toUpperCase()
                      ? 'border-white scale-110'
                      : 'border-zinc-700 hover:scale-110'
                  }`}
                  style={{ backgroundColor: sw.hex }}
                />
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* 3D Text Extrusion Settings */}
      <div className="border-t border-zinc-800 pt-3 space-y-2.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          <Type className="w-3.5 h-3.5 text-[#E8742F]" />
          <span>3D Raised Label Mesh</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[11px] text-zinc-400 block mb-1">Font</label>
            <select
              value={labelOptions.font}
              onChange={(e) =>
                onChangeLabelOptions({ ...labelOptions, font: e.target.value as LabelOptions['font'] })
              }
              className="w-full bg-zinc-900 border border-zinc-800 rounded-md px-2 py-1.5 text-zinc-100"
            >
              <option value="sans">Segoe UI Bold</option>
              <option value="bold">Arial Bold</option>
              <option value="mono">Consolas Mono</option>
              <option value="industrial">Calibri Bold</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] text-zinc-400 block mb-1">
              Raise Height ({labelOptions.raiseMm.toFixed(2)} mm)
            </label>
            <input
              type="range"
              min="0.4"
              max="1.2"
              step="0.05"
              value={labelOptions.raiseMm}
              onChange={(e) =>
                onChangeLabelOptions({ ...labelOptions, raiseMm: parseFloat(e.target.value) })
              }
              className="w-full accent-[#E8742F]"
            />
          </div>
        </div>
        <p className="text-[10px] text-zinc-500">
          Labels with text are automatically exported as 2-part multi-color objects into Bambu Studio.
        </p>
      </div>
    </div>
  );
};
