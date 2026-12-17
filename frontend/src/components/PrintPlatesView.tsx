import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Box,
  CheckCircle2,
  Clock,
  Download,
  FileArchive,
  FolderOpen,
  Grid,
  Maximize2,
  Printer,
  Rocket,
  RotateCcw,
  Settings2,
  X,
  Zap,
} from 'lucide-react';
import { Plates3DScene } from '../three/Plates3DScene';
import {
  PackOptions,
  PlanPlate,
  PlanPlateItem,
  PlanResponse,
  PrintSettings,
  PrinterInfo,
} from '../types/vault';
import { PlateCanvasSVG } from './PlateCanvasSVG';

function formatMins(mins?: number): string {
  if (!mins || mins <= 0) return '~0m';
  const m = Math.round(mins);
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h > 0 ? `~${h}h ${rem}m` : `~${rem}m`;
}

interface PrintPlatesViewProps {
  plan: PlanResponse | null;
  printers: PrinterInfo[];
  printerIds: string[];
  onSelectPrinters: (ids: string[]) => void;
  onToggleFleetPrinter: (id: string) => void;
  customBed: { bedW: number; bedD: number; bedH: number };
  onCustomBedChange: (bed: { bedW: number; bedD: number; bedH: number }) => void;
  packOptions: PackOptions;
  onPackOptionsChange: (opts: PackOptions) => void;
  printSettings: PrintSettings;
  onPrintSettingsChange: (ps: PrintSettings) => void;
  selectedPlateIds: number[];
  onTogglePlateSelect: (plateId: number) => void;
  onSelectAllPlates: (all: boolean) => void;
  printedPlateIds: number[];
  onTogglePrinted: (plateId: number) => void;
  bambuAvailable: boolean;
  exporting: boolean;
  lastExportPath: string | null;
  labelFont: string;
  labelRaiseMm: number;
  onOpenBambu: (plateIds?: number[], targetPrinterId?: string) => void;
  onDownload3mf: (plateIds?: number[], targetPrinterId?: string) => void;
  onDownloadZip: () => void;
  onRevealExport: (path?: string) => void;
}

const OVERRIDE_CATEGORIES: { key: string; label: string; defaultWalls: number }[] = [
  { key: 'module_shell', label: 'Module Shells', defaultWalls: 2 },
  { key: 'drawer_box', label: 'Drawer Boxes', defaultWalls: 2 },
  { key: 'facade', label: 'Facades (Supports)', defaultWalls: 3 },
  { key: 'runner', label: 'Runner Guides & Slides', defaultWalls: 3 },
  { key: 'lock', label: 'Key Locks', defaultWalls: 3 },
  { key: 'hinge_lock', label: 'Sustainer Hinges & Locks', defaultWalls: 3 },
  { key: 'mechanics', label: 'Latches, Springs & Rails', defaultWalls: 2 },
  { key: 'roof', label: 'Roofs & Lids', defaultWalls: 2 },
  { key: 'handle', label: 'Handles', defaultWalls: 3 },
  { key: 'backbone', label: 'Backbone & Pegboards', defaultWalls: 3 },
];

export const PrintPlatesView: React.FC<PrintPlatesViewProps> = ({
  plan,
  printers,
  printerIds,
  onSelectPrinters,
  onToggleFleetPrinter,
  customBed,
  onCustomBedChange,
  packOptions,
  onPackOptionsChange,
  printSettings,
  onPrintSettingsChange,
  selectedPlateIds,
  onTogglePlateSelect,
  onSelectAllPlates,
  printedPlateIds,
  onTogglePrinted,
  bambuAvailable,
  exporting,
  lastExportPath,
  labelFont,
  labelRaiseMm,
  onOpenBambu,
  onDownload3mf,
  onDownloadZip,
  onRevealExport,
}) => {
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [slotFilter, setSlotFilter] = useState<number | 'all'>('all');
  const [printerFilter, setPrinterFilter] = useState<string>('all');
  const [showPrintSettings, setShowPrintSettings] = useState(false);
  const [zoomPlate, setZoomPlate] = useState<PlanPlate | null>(null);
  const [focusedPlateId, setFocusedPlateId] = useState<number | null>(null);
  const [plateInkLook, setPlateInkLook] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<{ plate: PlanPlate; item?: PlanPlateItem } | null>(null);

  const canvas3dRef = useRef<HTMLDivElement | null>(null);
  const scene3dRef = useRef<Plates3DScene | null>(null);

  const plates = plan?.plates ?? [];
  const fleetStats = plan?.fleetStats;
  const isMultiPrinter = Boolean(fleetStats?.isMultiPrinter && (fleetStats?.perPrinter?.length || 0) > 1);
  const pinCount = Object.keys(packOptions.printerPins || {}).length;

  useEffect(() => {
    if (printerFilter !== 'all' && !printerIds.includes(printerFilter)) {
      setPrinterFilter('all');
    }
  }, [printerIds, printerFilter]);

  useEffect(() => {
    if (!zoomPlate) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomPlate(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomPlate]);

  const filteredPlates = useMemo(
    () =>
      plates.filter((p) => {
        if (slotFilter !== 'all' && p.filamentSlot !== slotFilter) return false;
        if (printerFilter !== 'all' && (p.printerId || plan?.printer.id) !== printerFilter) return false;
        return true;
      }),
    [plates, slotFilter, printerFilter, plan]
  );

  const movePlateToPrinter = (plate: PlanPlate, targetPid: string) => {
    const nextPins = { ...(packOptions.printerPins || {}) };
    for (const it of plate.items) {
      nextPins[it.relPath] = targetPid;
    }
    onPackOptionsChange({ ...packOptions, printerPins: nextPins });
  };

  const resetAutoSplitPins = () => {
    onPackOptionsChange({ ...packOptions, printerPins: {} });
  };

  // Mount/unmount 3D Bambu Plates scene
  useEffect(() => {
    if (viewMode !== '3d' || !canvas3dRef.current) return;
    const sc = new Plates3DScene(
      canvas3dRef.current,
      (hit) => setHoverInfo(hit),
      (pid) => setFocusedPlateId(pid)
    );
    scene3dRef.current = sc;
    return () => {
      sc.dispose();
      scene3dRef.current = null;
    };
  }, [viewMode]);

  useEffect(() => {
    if (viewMode === '3d' && scene3dRef.current && plan) {
      scene3dRef.current.setPlates(
        filteredPlates,
        plan.printer,
        printedPlateIds,
        focusedPlateId,
        labelFont,
        labelRaiseMm
      );
    }
  }, [viewMode, filteredPlates, plan, printedPlateIds, focusedPlateId, labelFont, labelRaiseMm]);

  const selectedCount = selectedPlateIds.length;
  const allSelected = plates.length > 0 && selectedCount === plates.length;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-zinc-950">
      {/* Top Toolbar */}
      <div className="shrink-0 border-b border-zinc-800/80 bg-zinc-900/80 px-4 py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* 3D vs 2D Mode Toggle */}
            <div className="flex items-center bg-zinc-950 border border-zinc-800 rounded-lg p-0.5">
              <button
                onClick={() => setViewMode('3d')}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition ${
                  viewMode === '3d' ? 'bg-[#E8742F] text-zinc-950' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Box className="w-3.5 h-3.5" /> 3D Bambu Plates
              </button>
              <button
                onClick={() => setViewMode('2d')}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition ${
                  viewMode === '2d' ? 'bg-[#E8742F] text-zinc-950' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Grid className="w-3.5 h-3.5" /> 2D Blueprint
              </button>
            </div>

            {/* Active Printers / Multi-Printer Fleet */}
            <div className="flex flex-wrap items-center gap-1.5 bg-zinc-950 border border-zinc-800 rounded-lg px-2 py-1">
              <Printer className="w-3.5 h-3.5 text-[#E8742F] shrink-0" />
              {printers
                .filter((p) => ['bambu_h2s', 'bambu_a1', 'bambu_p1s', 'bambu_x1c'].includes(p.id) || printerIds.includes(p.id))
                .map((p) => {
                  const active = printerIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      onClick={() => onToggleFleetPrinter(p.id)}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold border transition ${
                        active
                          ? p.id === 'bambu_a1' && isMultiPrinter
                            ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                            : 'bg-[#E8742F]/20 border-[#E8742F] text-[#E8742F]'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                      title={`Click to ${active ? 'remove' : 'add'} ${p.name} (${p.bed_w}×${p.bed_d} mm)`}
                    >
                      {p.short_name || p.name.replace('Bambu Lab ', '')}
                    </button>
                  );
                })}
              {!(printerIds.includes('bambu_h2s') && printerIds.includes('bambu_a1')) && (
                <button
                  onClick={() => onSelectPrinters(['bambu_h2s', 'bambu_a1'])}
                  className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-[#E8742F] text-zinc-950 hover:bg-[#f08342] transition"
                  title="Split plates across Bambu Lab H2S + Bambu Lab A1"
                >
                  <Zap className="w-3 h-3" /> Split H2S + A1
                </button>
              )}
              <select
                value=""
                onChange={(e) => {
                  const v = e.target.value;
                  if (!v) return;
                  if (v === 'custom') onSelectPrinters(['custom']);
                  else onToggleFleetPrinter(v);
                }}
                className="bg-zinc-900 border border-zinc-800 rounded px-1.5 py-0.5 text-[11px] text-zinc-300 cursor-pointer"
                title="Add or toggle another printer model"
              >
                <option value="">+ Printer…</option>
                {printers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {printerIds.includes(p.id) ? '✓ ' : '+ '}
                    {p.name} ({p.bed_w}×{p.bed_d})
                  </option>
                ))}
                <option value="custom">Custom Bed Dimensions…</option>
              </select>
            </div>

            {printerIds[0] === 'custom' && (
              <div className="flex items-center gap-1 text-xs">
                {(['bedW', 'bedD', 'bedH'] as const).map((k) => (
                  <input
                    key={k}
                    type="number"
                    min={100}
                    max={600}
                    value={customBed[k]}
                    onChange={(e) => onCustomBedChange({ ...customBed, [k]: Number(e.target.value) })}
                    className="w-14 bg-zinc-950 border border-zinc-700 rounded px-1.5 py-1 text-xs font-mono text-zinc-100"
                    title={k}
                  />
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <label className="flex items-center gap-1.5 text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={packOptions.isolateSupportPlates}
                  onChange={(e) => onPackOptionsChange({ ...packOptions, isolateSupportPlates: e.target.checked })}
                  className="accent-[#E8742F]"
                />
                <span>Isolate Supports</span>
              </label>
              <label className="flex items-center gap-1.5 text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={packOptions.separateLabelsPlate}
                  onChange={(e) => onPackOptionsChange({ ...packOptions, separateLabelsPlate: e.target.checked })}
                  className="accent-[#E8742F]"
                />
                <span>Labels Plate</span>
              </label>
              <label className="flex items-center gap-1.5 text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={packOptions.autoSplit}
                  onChange={(e) => onPackOptionsChange({ ...packOptions, autoSplit: e.target.checked })}
                  className="accent-[#E8742F]"
                />
                <span>Auto-Split</span>
              </label>
            </div>
          </div>

          {/* Export Action Cluster */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setShowPrintSettings(!showPrintSettings)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium ${
                showPrintSettings
                  ? 'bg-zinc-800 border-[#E8742F] text-white'
                  : 'bg-zinc-950 border-zinc-700 text-zinc-300 hover:text-white'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" /> Settings
            </button>

            <button
              onClick={onDownloadZip}
              disabled={exporting || !plan || plates.length === 0}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium disabled:opacity-40"
            >
              <FileArchive className="w-3.5 h-3.5" /> STL ZIP
            </button>

            <button
              onClick={() => onDownload3mf(allSelected ? undefined : selectedPlateIds)}
              disabled={exporting || selectedCount === 0}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-100 text-xs font-semibold disabled:opacity-40"
              title={isMultiPrinter ? 'Download ZIP containing separate .3MF projects per printer' : 'Download multi-plate .3MF'}
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {isMultiPrinter
                  ? `.3MF Bundle (${allSelected ? 'All' : selectedCount})`
                  : `.3MF (${allSelected ? 'All' : selectedCount})`}
              </span>
            </button>

            {lastExportPath && (
              <button
                onClick={() => onRevealExport(lastExportPath)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 hover:border-zinc-500 text-zinc-200 text-xs"
                title="Show exported .3mf in Windows Explorer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-[#E8742F]" /> Reveal
              </button>
            )}

            {bambuAvailable && (
              <button
                onClick={() => onOpenBambu(allSelected ? undefined : selectedPlateIds)}
                disabled={exporting || selectedCount === 0}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#E8742F] hover:bg-[#f08342] text-zinc-950 text-xs font-bold shadow-lg shadow-orange-950/40 disabled:opacity-40"
              >
                <Rocket className="w-3.5 h-3.5" />
                <span>
                  {exporting
                    ? 'Building .3MF…'
                    : isMultiPrinter
                    ? `Launch All (${fleetStats?.perPrinter.filter((p) => p.plateCount > 0).length}) in Bambu`
                    : 'Open in Bambu Studio'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Print Settings */}
        {showPrintSettings && (
          <div className="border-t border-zinc-800 pt-3 space-y-2.5">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <div>
                <label className="text-[11px] text-zinc-400 mr-2">Layer Height:</label>
                <select
                  value={printSettings.layerHeight}
                  onChange={(e) => onPrintSettingsChange({ ...printSettings, layerHeight: Number(e.target.value) })}
                  className="bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
                >
                  <option value={0.16}>0.16 mm Optimal</option>
                  <option value={0.2}>0.20 mm Standard</option>
                  <option value={0.24}>0.24 mm Draft</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] text-zinc-400 mr-2">Infill %:</label>
                <input
                  type="number"
                  min={5}
                  max={100}
                  value={printSettings.infillPercent}
                  onChange={(e) => onPrintSettingsChange({ ...printSettings, infillPercent: Number(e.target.value) })}
                  className="w-16 bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100 font-mono"
                />
              </div>
              <div>
                <label className="text-[11px] text-zinc-400 mr-2">Default Walls:</label>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={printSettings.defaultWalls}
                  onChange={(e) => onPrintSettingsChange({ ...printSettings, defaultWalls: Number(e.target.value) })}
                  className="w-16 bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100 font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-[11px]">
              {OVERRIDE_CATEGORIES.map((cat) => {
                const curr = printSettings.categoryOverrides[cat.key] || {};
                const walls = curr.wallLoops ?? cat.defaultWalls;
                return (
                  <div key={cat.key} className="bg-zinc-950 border border-zinc-800 rounded-lg p-2 flex items-center justify-between gap-2">
                    <span className="text-zinc-300 truncate">{cat.label}</span>
                    <input
                      type="number"
                      min={1}
                      max={8}
                      value={walls}
                      onChange={(e) =>
                        onPrintSettingsChange({
                          ...printSettings,
                          categoryOverrides: {
                            ...printSettings.categoryOverrides,
                            [cat.key]: { ...curr, wallLoops: Number(e.target.value) },
                          },
                        })
                      }
                      className="w-11 bg-zinc-900 border border-zinc-700 rounded px-1.5 py-0.5 text-center font-mono text-zinc-100"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Multi-Printer Fleet Breakdown Strip */}
        {isMultiPrinter && fleetStats && (
          <div className="border-t border-zinc-800 pt-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/50 border border-emerald-700/60 text-emerald-300 font-semibold">
                  <Clock className="w-3.5 h-3.5" />
                  Parallel Print: {formatMins(fleetStats.parallelMinutes)} vs {formatMins(fleetStats.singlePrinterMinutes)} sequential
                  {fleetStats.timeSavedPercent > 0 && ` (${fleetStats.timeSavedPercent}% faster)`}
                </span>
                {printerFilter !== 'all' && (
                  <button
                    onClick={() => setPrinterFilter('all')}
                    className="text-[11px] px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                  >
                    Show All Printers
                  </button>
                )}
              </div>
              {pinCount > 0 && (
                <button
                  onClick={resetAutoSplitPins}
                  className="flex items-center gap-1 text-[11px] px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700"
                >
                  <RotateCcw className="w-3 h-3 text-[#E8742F]" /> Reset Auto-Split ({pinCount} pinned)
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
              {fleetStats.perPrinter.map((st, idx) => {
                const isFiltered = printerFilter === st.printerId;
                const isAccent = idx === 0;
                return (
                  <div
                    key={st.printerId}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 transition ${
                      isFiltered
                        ? isAccent
                          ? 'bg-[#E8742F]/15 border-[#E8742F]'
                          : 'bg-sky-500/15 border-sky-400'
                        : 'bg-zinc-950/80 border-zinc-800'
                    }`}
                  >
                    <button
                      onClick={() => setPrinterFilter(isFiltered ? 'all' : st.printerId)}
                      className="text-left min-w-0 flex-1"
                      title="Click to filter 3D/2D plates to this printer"
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            isAccent ? 'bg-[#E8742F]/20 text-[#E8742F]' : 'bg-sky-500/20 text-sky-300'
                          }`}
                        >
                          {st.shortName}
                        </span>
                        <span className="text-xs font-semibold text-zinc-100 truncate">{st.printerName}</span>
                        <span className="text-[10px] font-mono text-zinc-500">
                          {st.bedW}×{st.bedD}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-zinc-400 mt-0.5">
                        {st.plateCount} plates · {st.partCount} parts · ~{st.totalGrams}g · {formatMins(st.estimatedMinutes)}
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => onDownload3mf(undefined, st.printerId)}
                        disabled={exporting || st.plateCount === 0}
                        className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-semibold disabled:opacity-35"
                        title={`Download ${st.printerName} .3MF`}
                      >
                        .3MF
                      </button>
                      {bambuAvailable && (
                        <button
                          onClick={() => onOpenBambu(undefined, st.printerId)}
                          disabled={exporting || st.plateCount === 0}
                          className={`px-2 py-1 rounded text-[11px] font-bold disabled:opacity-35 transition ${
                            isAccent
                              ? 'bg-[#E8742F] hover:bg-[#f08342] text-zinc-950'
                              : 'bg-sky-400 hover:bg-sky-300 text-zinc-950'
                          }`}
                          title={`Open ${st.printerName} project in Bambu Studio`}
                        >
                          Bambu
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Filament Filters */}
        {plan && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => setSlotFilter('all')}
                className={`px-2.5 py-1 rounded-full text-xs font-medium border ${
                  slotFilter === 'all'
                    ? 'bg-zinc-100 text-zinc-950 border-zinc-100'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                }`}
              >
                All Plates ({plates.length}) · ~{plan.stats.totalGrams}g
              </button>
              {plan.filaments.map((fl) => (
                <button
                  key={fl.slot}
                  onClick={() => setSlotFilter(fl.slot)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                    slotFilter === fl.slot
                      ? 'bg-zinc-800 border-[#E8742F] text-white'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  <span className="w-3 h-3 rounded-full border border-zinc-600" style={{ backgroundColor: fl.colorHex }} />
                  <span>{fl.name}</span>
                  <span className="text-[10px] font-mono text-zinc-400">
                    {fl.type} · ~{fl.grams}g
                  </span>
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 text-xs">
              <button
                onClick={() => onSelectAllPlates(!allSelected)}
                className="text-zinc-400 hover:text-zinc-100 underline"
              >
                {allSelected ? 'Deselect all' : 'Select all'}
              </button>
              <span className="text-zinc-500 font-mono">
                Printed: {printedPlateIds.length}/{plates.length}
              </span>
            </div>
          </div>
        )}

        {plan && plan.oversizedParts.length > 0 && (
          <div className="bg-amber-950/50 border border-amber-700/60 rounded-lg px-3 py-2 text-xs text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              {plan.oversizedParts.length} part(s) exceed {plan.printer.name} bed:{' '}
              {plan.oversizedParts.map((o) => `${o.name} (${o.dims[0]}×${o.dims[1]}mm)`).join(', ')}
            </span>
          </div>
        )}
      </div>

      {/* MAIN CONTENT: 3D Bambu Plates OR 2D Blueprint Grid */}
      {viewMode === '3d' ? (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* 3D Multi-Plate Canvas */}
          <div className="flex-1 relative min-w-0 bg-[#363a40]">
            <div ref={canvas3dRef} className="w-full h-full" />

            <div className="absolute top-3 left-3 flex items-center gap-1.5 bg-zinc-950/80 backdrop-blur border border-zinc-800 rounded-lg p-1 shadow-lg">
              <button
                onClick={() => {
                  setFocusedPlateId(null);
                  scene3dRef.current?.fitAllPlates();
                }}
                className="px-2.5 py-1 rounded text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
              >
                Fit All Plates
              </button>
              <button
                onClick={() => scene3dRef.current?.setTopView()}
                className="px-2.5 py-1 rounded text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
              >
                Top View
              </button>
              <div className="w-px h-4 bg-zinc-800 mx-0.5" />
              <button
                onClick={() => {
                  const next = !plateInkLook;
                  setPlateInkLook(next);
                  scene3dRef.current?.setInkMode(next);
                }}
                className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                  plateInkLook ? 'bg-zinc-700 text-white' : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800'
                }`}
              >
                Ink Edges
              </button>
            </div>

            {hoverInfo && (
              <div className="absolute bottom-3 left-3 bg-zinc-950/90 border border-zinc-700 rounded-lg px-3 py-2 text-xs backdrop-blur shadow-lg max-w-md pointer-events-none">
                <div className="font-bold text-zinc-100">
                  {hoverInfo.item ? hoverInfo.item.name : hoverInfo.plate.name}
                </div>
                <div className="text-[11px] font-mono text-zinc-400">
                  {hoverInfo.item
                    ? `${hoverInfo.item.w} × ${hoverInfo.item.d} × ${hoverInfo.item.z} mm · ${hoverInfo.item.angleDeg}° · ~${hoverInfo.item.grams}g${
                        hoverInfo.item.supportMode !== 'none' ? ` · ${hoverInfo.item.supportMode}` : ''
                      }`
                    : `${hoverInfo.plate.partCount} parts · ~${hoverInfo.plate.estimatedGrams}g`}
                </div>
              </div>
            )}

            <div className="absolute bottom-3 right-3 text-[11px] text-zinc-400 bg-zinc-950/75 border border-zinc-800 rounded-md px-2.5 py-1 pointer-events-none">
              Drag to orbit · Right-drag to pan · Double-click any plate to focus
            </div>
          </div>

          {/* Right Plate List Strip */}
          <aside className="w-72 shrink-0 border-l border-zinc-800 bg-zinc-950 overflow-y-auto p-3 space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Plates ({filteredPlates.length})
            </div>
            {filteredPlates.map((plate) => {
              const isSelected = selectedPlateIds.includes(plate.plateId);
              const isPrinted = printedPlateIds.includes(plate.plateId);
              const isFocused = focusedPlateId === plate.plateId;
              return (
                <div
                  key={plate.plateId}
                  onClick={() => {
                    setFocusedPlateId(plate.plateId);
                    scene3dRef.current?.focusPlate(plate.plateId);
                  }}
                  className={`rounded-lg border p-2.5 space-y-2 cursor-pointer transition ${
                    isFocused
                      ? 'bg-[#E8742F]/15 border-[#E8742F]'
                      : isPrinted
                      ? 'bg-emerald-950/20 border-emerald-800/50'
                      : 'bg-zinc-900/70 border-zinc-800 hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => onTogglePlateSelect(plate.plateId)}
                        className="mt-0.5 accent-[#E8742F] cursor-pointer"
                        title="Include in .3MF export"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {isMultiPrinter && plate.printerShortName && (
                            <span
                              className={`text-[9px] font-bold px-1.5 py-0.2 rounded shrink-0 ${
                                plate.printerId === printerIds[0]
                                  ? 'bg-[#E8742F]/20 text-[#E8742F]'
                                  : 'bg-sky-500/20 text-sky-300'
                              }`}
                            >
                              {plate.printerShortName}
                            </span>
                          )}
                          <div className="text-xs font-semibold text-zinc-100 truncate">{plate.name}</div>
                        </div>
                        <div className="text-[10px] font-mono text-zinc-400">
                          {plate.partCount} parts · ~{plate.estimatedGrams}g
                          {plate.estimatedMinutes ? ` · ${formatMins(plate.estimatedMinutes)}` : ''}
                        </div>
                      </div>
                    </div>
                    <span
                      className="w-3.5 h-3.5 rounded-full border border-zinc-600 shrink-0 mt-0.5"
                      style={{ backgroundColor: plate.colorHex }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePrinted(plate.plateId);
                      }}
                      className={`flex items-center gap-1 px-2 py-0.5 rounded border ${
                        isPrinted
                          ? 'bg-emerald-950/60 border-emerald-700 text-emerald-300'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      {isPrinted ? 'Printed' : 'Mark Printed'}
                    </button>

                    <div className="flex items-center gap-1">
                      {isMultiPrinter &&
                        (plate.compatiblePrinterIds || [])
                          .filter((cid) => cid !== (plate.printerId || plan?.printer.id))
                          .map((cid) => {
                            const tp = printers.find((p) => p.id === cid);
                            if (!tp) return null;
                            return (
                              <button
                                key={cid}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  movePlateToPrinter(plate, cid);
                                }}
                                className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-sky-500/25 border border-zinc-700 hover:border-sky-400 text-zinc-300 hover:text-sky-200 transition"
                                title={`Move all parts on this plate to ${tp.name}`}
                              >
                                <ArrowRightLeft className="w-2.5 h-2.5" />
                                {tp.short_name || tp.name.replace('Bambu Lab ', '')}
                              </button>
                            );
                          })}

                      {bambuAvailable && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenBambu([plate.plateId]);
                          }}
                          disabled={exporting}
                          className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-[#E8742F] hover:text-zinc-950 text-zinc-200 font-semibold transition"
                          title={`Open just this single plate on ${plate.printerName || 'printer'} in Bambu Studio`}
                        >
                          Send Plate
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </aside>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-4 md:p-6">
          {plan && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {filteredPlates.map((plate) => {
                const isSelected = selectedPlateIds.includes(plate.plateId);
                const isPrinted = printedPlateIds.includes(plate.plateId);
                return (
                  <div
                    key={plate.plateId}
                    className={`bg-zinc-900 border rounded-xl p-3 space-y-2.5 transition ${
                      isPrinted
                        ? 'border-emerald-700/60 opacity-75'
                        : isSelected
                        ? 'border-zinc-700'
                        : 'border-zinc-800/60 opacity-65'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <label className="flex items-start gap-2 cursor-pointer min-w-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => onTogglePlateSelect(plate.plateId)}
                          className="mt-0.5 accent-[#E8742F]"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-zinc-100 truncate">{plate.name}</div>
                          <div className="text-[10px] font-mono text-zinc-400">
                            {plate.partCount} parts · ~{plate.estimatedGrams}g · {plate.filamentType}
                          </div>
                        </div>
                      </label>
                      <button
                        onClick={() => setZoomPlate(plate)}
                        className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white shrink-0"
                        title="Inspect Plate"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <PlateCanvasSVG plate={plate} printer={plan.printer} marginMm={packOptions.marginMm} />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {zoomPlate && plan && (
        <div
          className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setZoomPlate(null)}
        >
          <div
            className="bg-zinc-900 border border-zinc-700 rounded-xl w-full max-w-3xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-zinc-100">{zoomPlate.name}</h3>
                <p className="text-xs text-zinc-400 font-mono">
                  {zoomPlate.partCount} parts · ~{zoomPlate.estimatedGrams}g · Slot #{zoomPlate.filamentSlot} ({zoomPlate.filamentType})
                </p>
              </div>
              <button
                onClick={() => setZoomPlate(null)}
                aria-label="Close plate preview"
                title="Close"
                className="p-1 text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <PlateCanvasSVG plate={zoomPlate} printer={plan.printer} marginMm={packOptions.marginMm} large />
          </div>
        </div>
      )}
    </div>
  );
};
