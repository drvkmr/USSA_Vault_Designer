import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Bot,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Download,
  FolderOpen,
  Layers,
  Moon,
  Printer,
  Redo2,
  Rocket,
  Save,
  Sun,
  Undo2,
  Zap,
} from 'lucide-react';
import { PlanResponse, PrinterInfo } from '../types/vault';
import { HealthResponse } from '../api/client';

export type AppTab = 'design' | 'plates' | 'bom' | 'assembly';

interface HeaderBarProps {
  projectName: string;
  onProjectNameChange: (name: string) => void;
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  printers: PrinterInfo[];
  printerIds: string[];
  onSelectPrinters: (ids: string[]) => void;
  onToggleFleetPrinter: (id: string) => void;
  plan: PlanResponse | null;
  planLoading: boolean;
  health: HealthResponse | null;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onSaveFile: () => void;
  onLoadFile: () => void;
  dark: boolean;
  onToggleTheme: () => void;
  onOpenBambu: () => void;
  onExport3mf: () => void;
  exporting: boolean;
  aiOpen: boolean;
  onToggleAi: () => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  projectName,
  onProjectNameChange,
  activeTab,
  onTabChange,
  printers,
  printerIds,
  onSelectPrinters,
  onToggleFleetPrinter,
  plan,
  planLoading,
  health,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onSaveFile,
  onLoadFile,
  dark,
  onToggleTheme,
  onOpenBambu,
  onExport3mf,
  exporting,
  aiOpen,
  onToggleAi,
}) => {
  const oversizedCount = plan?.oversizedParts.length ?? 0;
  const stlCount = health?.archive.stlCount ?? 0;
  const [fleetOpen, setFleetOpen] = useState(false);
  const fleetRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (fleetRef.current && !fleetRef.current.contains(e.target as Node)) {
        setFleetOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFleetOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const activePrinters = printerIds
    .map((id) => printers.find((p) => p.id === id))
    .filter((p): p is PrinterInfo => Boolean(p));

  const printerLabel =
    printerIds.length > 1 && activePrinters.length > 1
      ? `${activePrinters.length} Printers · ${activePrinters.map((p) => p.short_name || p.name.replace('Bambu Lab ', '')).join(' + ')}`
      : printerIds[0] === 'custom'
      ? 'Custom Bed'
      : activePrinters[0]
      ? `${activePrinters[0].name} (${activePrinters[0].bed_w}×${activePrinters[0].bed_d})`
      : 'Bambu Lab H2S';

  const tabs: { id: AppTab; label: string; icon: React.ReactNode; badge?: number | string }[] = [
    { id: 'design', label: 'Design 3D', icon: <Boxes className="w-4 h-4" /> },
    {
      id: 'plates',
      label: 'Print Plates',
      icon: <Layers className="w-4 h-4" />,
      badge: plan ? plan.stats.plateCount : undefined,
    },
    {
      id: 'bom',
      label: 'BOM & Hardware',
      icon: <ClipboardList className="w-4 h-4" />,
      badge: plan ? plan.stats.totalParts : undefined,
    },
    { id: 'assembly', label: 'Assemble', icon: <BookOpen className="w-4 h-4" /> },
  ];

  return (
    <header className="relative z-50 h-14 shrink-0 border-b border-zinc-800/80 bg-zinc-950/95 backdrop-blur flex items-center justify-between px-3 gap-3 select-none">
      {/* Left: Brand + Project Name + Archive Status */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#E8742F] to-amber-600 flex items-center justify-center font-black text-zinc-950 text-xs shadow-lg shadow-orange-950/40">
            V
          </div>
          <div className="leading-tight hidden 2xl:block">
            <div className="text-xs font-extrabold tracking-widest text-zinc-100">VAULT STUDIO</div>
            <div className="text-[10px] text-zinc-500">USSA Designer & Bambu Exporter</div>
          </div>
        </div>

        <input
          type="text"
          value={projectName}
          onChange={(e) => onProjectNameChange(e.target.value)}
          className="bg-zinc-900/90 border border-zinc-800 rounded-md px-2 py-1 text-xs font-medium text-zinc-100 w-32 2xl:w-40 shrink-0 focus:outline-none focus:border-[#E8742F]"
          title="Project Name"
        />

        {health && (
          <div
            className={`hidden 2xl:flex items-center gap-1.5 text-[11px] px-2 py-1 rounded-full border shrink-0 ${
              health.archive.exists
                ? 'bg-emerald-950/40 border-emerald-800/50 text-emerald-300'
                : 'bg-red-950/40 border-red-800/50 text-red-300'
            }`}
            title={health.archive.archiveRoot}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{stlCount} STLs ready</span>
          </div>
        )}
      </div>

      {/* Center: Primary Navigation Tabs */}
      <nav className="flex items-center bg-zinc-900/90 border border-zinc-800 rounded-lg p-0.5 gap-0.5 shrink-0">
        {tabs.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => onTabChange(t.id)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-all ${
                active
                  ? 'bg-[#E8742F] text-zinc-950 font-semibold shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/60'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              {t.badge !== undefined && (
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                    active ? 'bg-zinc-950/25 text-zinc-950' : 'bg-zinc-800 text-zinc-300'
                  }`}
                >
                  {t.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Right: Printer Fleet Picker + Fit Pill + Undo/Redo + Save/Load + Bambu CTA */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div ref={fleetRef} className="relative">
          <button
            onClick={() => setFleetOpen((o) => !o)}
            className={`flex items-center gap-1.5 bg-zinc-900 border rounded-lg px-2.5 py-1 text-xs font-medium transition ${
              printerIds.length > 1
                ? 'border-[#E8742F]/70 text-zinc-100'
                : 'border-zinc-800 hover:border-zinc-700 text-zinc-100'
            }`}
            title="Choose single printer or split across multiple printers"
          >
            <Printer className="w-3.5 h-3.5 text-[#E8742F] shrink-0" />
            <span className="max-w-[165px] 2xl:max-w-[230px] truncate">{printerLabel}</span>
            <ChevronDown className="w-3 h-3 text-zinc-400 shrink-0" />
          </button>

          {fleetOpen && (
            <div className="absolute right-0 mt-1.5 w-80 bg-zinc-950 border border-zinc-700/90 rounded-xl shadow-2xl p-2.5 z-50 space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Printer Fleet (Parallel Split)
                </span>
                <button
                  onClick={() => {
                    onSelectPrinters(['bambu_h2s', 'bambu_a1']);
                    setFleetOpen(false);
                  }}
                  className="flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-[#E8742F]/20 border border-[#E8742F]/60 text-[#E8742F] hover:bg-[#E8742F] hover:text-zinc-950 transition"
                >
                  <Zap className="w-3 h-3" /> H2S + A1 Split
                </button>
              </div>
              <div className="max-h-64 overflow-y-auto space-y-1">
                {printers.map((p) => {
                  const checked = printerIds.includes(p.id);
                  return (
                    <div
                      key={p.id}
                      className={`flex items-center justify-between px-2 py-1.5 rounded-lg border text-xs transition ${
                        checked
                          ? 'bg-[#E8742F]/12 border-[#E8742F]/50 text-zinc-100'
                          : 'bg-zinc-900/60 border-zinc-800/80 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => onToggleFleetPrinter(p.id)}
                          className="accent-[#E8742F]"
                        />
                        <span className="truncate font-medium">{p.name}</span>
                        <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                          {p.bed_w}×{p.bed_d}
                        </span>
                      </label>
                      <button
                        onClick={() => {
                          onSelectPrinters([p.id]);
                          setFleetOpen(false);
                        }}
                        className="ml-2 px-1.5 py-0.5 rounded text-[10px] bg-zinc-800 hover:bg-zinc-700 text-zinc-300 shrink-0"
                        title={`Use only ${p.name}`}
                      >
                        Only
                      </button>
                    </div>
                  );
                })}
                <button
                  onClick={() => {
                    onSelectPrinters(['custom']);
                    setFleetOpen(false);
                  }}
                  className={`w-full text-left px-2 py-1.5 rounded-lg border text-xs ${
                    printerIds[0] === 'custom'
                      ? 'bg-[#E8742F]/15 border-[#E8742F] text-[#E8742F]'
                      : 'bg-zinc-900/60 border-zinc-800/80 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Custom Bed Dimensions…
                </button>
              </div>
              {plan?.fleetStats?.isMultiPrinter && (
                <div className="px-2 py-1.5 rounded-lg bg-emerald-950/40 border border-emerald-800/50 text-[11px] text-emerald-300">
                  Parallel split active — {plan.fleetStats.timeSavedPercent}% faster (~
                  {Math.round(plan.fleetStats.parallelMinutes / 60)}h vs ~
                  {Math.round(plan.fleetStats.singlePrinterMinutes / 60)}h on 1 printer)
                </div>
              )}
            </div>
          )}
        </div>

        <div
          className={`hidden 2xl:flex items-center gap-1 text-[11px] px-2 py-1 rounded-md border font-medium whitespace-nowrap ${
            planLoading
              ? 'border-zinc-700 text-zinc-400 bg-zinc-900'
              : oversizedCount > 0
              ? 'border-amber-600/60 bg-amber-950/40 text-amber-300'
              : 'border-emerald-700/50 bg-emerald-950/30 text-emerald-300'
          }`}
          title={oversizedCount > 0 ? `${oversizedCount} part(s) exceed printer bed` : 'All parts fit printer bed'}
        >
          {oversizedCount > 0 ? (
            <>
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{oversizedCount} oversized</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{planLoading ? 'Syncing…' : 'Fits bed'}</span>
            </>
          )}
        </div>

        <div className="hidden lg:flex items-center border-l border-zinc-800 pl-1.5 gap-0.5">
          <button
            onClick={onUndo}
            disabled={!canUndo}
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 disabled:opacity-30"
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onRedo}
            disabled={!canRedo}
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 disabled:opacity-30"
            title="Redo (Ctrl+Y)"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onSaveFile}
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"
            title="Save .vault.json"
          >
            <Save className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onLoadFile}
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"
            title="Load .vault.json"
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onToggleTheme}
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"
            title="Toggle 3D Backdrop Theme"
          >
            {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>

        <button
          onClick={onExport3mf}
          disabled={exporting || !plan || plan.plates.length === 0}
          className="hidden 2xl:flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium whitespace-nowrap disabled:opacity-40"
          title="Download multi-plate .3mf"
        >
          <Download className="w-3.5 h-3.5" />
          <span>.3MF</span>
        </button>

        <button
          onClick={onToggleAi}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap transition ${
            aiOpen
              ? 'bg-[#E8742F]/20 border-[#E8742F] text-[#E8742F]'
              : 'bg-zinc-900 border-zinc-700 hover:border-[#E8742F] text-zinc-100'
          }`}
          title="Open Vault AI Architect (Design via natural language)"
        >
          <Bot className="w-3.5 h-3.5 text-[#E8742F]" />
          <span className="hidden md:inline">AI Architect</span>
        </button>

        {health?.bambuStudioAvailable && (
          <button
            onClick={onOpenBambu}
            disabled={exporting || !plan || plan.plates.length === 0}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#E8742F] hover:bg-[#f08342] text-zinc-950 text-xs font-bold whitespace-nowrap shadow-md shadow-orange-950/40 disabled:opacity-40 transition"
          >
            <Rocket className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden 2xl:inline">{exporting ? 'Exporting…' : 'Open in Bambu Studio'}</span>
            <span className="2xl:hidden">{exporting ? 'Exporting…' : 'Bambu'}</span>
          </button>
        )}
      </div>
    </header>
  );
};
