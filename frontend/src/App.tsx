import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  computePlan,
  download3mf,
  downloadStlZip,
  fetchHealth,
  fetchPrinters,
  HealthResponse,
  openInBambuStudio,
  revealExportPath,
} from './api/client';
import { AiArchitectDrawer } from './components/AiArchitectDrawer';
import { AssemblyGuideView } from './components/AssemblyGuideView';
import { BomView } from './components/BomView';
import { DesignWorkspace } from './components/DesignWorkspace';
import { AppTab, HeaderBar } from './components/HeaderBar';
import { PrintPlatesView } from './components/PrintPlatesView';
import { STARTER_TEMPLATES } from './data/presets';
import {
  PackOptions,
  PlanResponse,
  PrintSettings,
  PrinterInfo,
  SelectionTarget,
  VaultProject,
} from './types/vault';

const STORAGE_KEY = 'vault_studio_state_v1';
const PRINTERS_STORAGE_KEY = 'vault_studio_printers_v1';

function loadInitialPrinters(): string[] {
  try {
    const raw = localStorage.getItem(PRINTERS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore
  }
  return ['bambu_h2s'];
}

function loadInitialProject(): VaultProject {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.stacks) && parsed.stacks.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return JSON.parse(JSON.stringify(STARTER_TEMPLATES[0].project));
}

export default function App() {
  const [project, setProject] = useState<VaultProject>(loadInitialProject);
  const [history, setHistory] = useState<VaultProject[]>([]);
  const [future, setFuture] = useState<VaultProject[]>([]);

  const [selection, setSelection] = useState<SelectionTarget>(() => ({
    stackId: project.stacks[0]?.id || 'stack-1',
    layerId: project.stacks[0]?.layers[0]?.id || 'layer-1',
  }));

  const [activeTab, setActiveTab] = useState<AppTab>('design');
  const [dark, setDark] = useState(true);
  const [aiOpen, setAiOpen] = useState(false);
  const [printerIds, setPrinterIds] = useState<string[]>(loadInitialPrinters);
  const printerId = printerIds[0] || 'bambu_h2s';
  const [customBed, setCustomBed] = useState({ bedW: 256, bedD: 256, bedH: 256 });
  const [printers, setPrinters] = useState<PrinterInfo[]>([]);
  const [health, setHealth] = useState<HealthResponse | null>(null);

  const [packOptions, setPackOptions] = useState<PackOptions>({
    isolateSupportPlates: true,
    separateLabelsPlate: true,
    autoSplit: true,
    marginMm: 5,
    spacingMm: 5,
    printerPins: {},
  });

  const [printSettings, setPrintSettings] = useState<PrintSettings>({
    layerHeight: 0.2,
    infillPercent: 15,
    defaultWalls: 2,
    categoryOverrides: {},
  });

  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [selectedPlateIds, setSelectedPlateIds] = useState<number[]>([]);
  const [printedPlateIds, setPrintedPlateIds] = useState<number[]>([]);
  const [checkedBomKeys, setCheckedBomKeys] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  const [lastExportPath, setLastExportPath] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; kind: 'ok' | 'err'; revealPath?: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const notify = useCallback((text: string, kind: 'ok' | 'err' = 'ok', revealPath?: string) => {
    setToast({ text, kind, revealPath });
    setTimeout(() => setToast(null), 6500);
  }, []);

  useEffect(() => {
    fetchHealth().then(setHealth).catch(() => {});
    fetchPrinters().then(setPrinters).catch(() => {});
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
    } catch {
      // ignore
    }
  }, [project]);

  useEffect(() => {
    try {
      localStorage.setItem(PRINTERS_STORAGE_KEY, JSON.stringify(printerIds));
    } catch {
      // ignore
    }
  }, [printerIds]);

  const handleToggleFleetPrinter = useCallback((id: string) => {
    setPrinterIds((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev;
        const next = prev.filter((x) => x !== id);
        return next;
      }
      if (id === 'custom') return ['custom'];
      const cleaned = prev.filter((x) => x !== 'custom');
      return [...cleaned, id];
    });
    setPackOptions((po) => ({ ...po, printerPins: {} }));
  }, []);

  const handleSelectPrinters = useCallback((ids: string[]) => {
    const clean = ids.filter(Boolean);
    if (!clean.length) return;
    setPrinterIds(clean);
    setPackOptions((po) => ({ ...po, printerPins: {} }));
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (abortRef.current) abortRef.current.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      setPlanLoading(true);
      computePlan(project, printerIds, customBed, packOptions, printSettings, ac.signal)
        .then((res) => {
          setPlan(res);
          setSelectedPlateIds(res.plates.map((p) => p.plateId));
        })
        .catch((err) => {
          if (err?.name !== 'AbortError') console.error(err);
        })
        .finally(() => {
          if (!ac.signal.aborted) setPlanLoading(false);
        });
    }, 280);
    return () => clearTimeout(timer);
  }, [project, printerIds, customBed, packOptions, printSettings]);

  const commitProject = useCallback(
    (next: VaultProject) => {
      setHistory((h) => [...h.slice(-29), project]);
      setFuture([]);
      setProject(next);
    },
    [project]
  );

  const syncSelectionToProject = useCallback((proj: VaultProject) => {
    setSelection((cur) => {
      const st = proj.stacks.find((s) => s.id === cur.stackId) || proj.stacks[0];
      if (!st) return { stackId: '', layerId: '' };
      const ly = st.layers.find((l) => l.id === cur.layerId) || st.layers[0];
      return { stackId: st.id, layerId: ly?.id || '' };
    });
  }, []);

  const undo = useCallback(() => {
    if (!history.length) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFuture((f) => [project, ...f]);
    setProject(prev);
    syncSelectionToProject(prev);
  }, [history, project, syncSelectionToProject]);

  const redo = useCallback(() => {
    if (!future.length) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setHistory((h) => [...h, project]);
    setProject(next);
    syncSelectionToProject(next);
  }, [future, project, syncSelectionToProject]);

  useEffect(() => {
    const isTypingTarget = () => {
      const tag = document.activeElement?.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (!isTypingTarget()) {
          e.preventDefault();
          undo();
        }
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        if (!isTypingTarget()) {
          e.preventDefault();
          redo();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  const handleSaveFile = () => {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(project.name || 'vault_project').replace(/\s+/g, '_')}.vault.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Saved project file');
  };

  const handleLoadFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    file.text().then((txt) => {
      try {
        const loaded = JSON.parse(txt) as VaultProject;
        if (loaded.stacks?.length) {
          commitProject(loaded);
          setSelection({
            stackId: loaded.stacks[0].id,
            layerId: loaded.stacks[0].layers[0]?.id || '',
          });
          notify(`Loaded ${file.name}`);
        }
      } catch {
        notify('Invalid .vault.json file', 'err');
      }
    });
    e.target.value = '';
  };

  const handleOpenBambu = async (plateIds?: number[], targetPrinterId?: string) => {
    setExporting(true);
    notify('Generating Bambu Studio .3MF & launching…');
    try {
      const res = await openInBambuStudio(
        project,
        printerIds,
        customBed,
        packOptions,
        printSettings,
        plateIds,
        targetPrinterId
      );
      setLastExportPath(res.path);
      if (res.exports && res.exports.length > 1) {
        const summary = res.exports.map((e) => `${e.shortName} (${e.plateCount}p)`).join(' + ');
        notify(
          `Launched ${res.exports.length} Bambu Studio projects: ${summary} — large files may take 10–20s to finish loading.`,
          'ok',
          res.path
        );
      } else {
        notify(
          `Launched Bambu Studio (${res.filename}, ${(res.sizeBytes / 1e6).toFixed(1)} MB) — large multi-plate files may take 10–20s to finish loading.`,
          'ok',
          res.path
        );
      }
    } catch (err: any) {
      notify(err?.message || 'Failed to launch Bambu Studio', 'err');
    } finally {
      setExporting(false);
    }
  };

  const handleDownload3mf = async (plateIds?: number[], targetPrinterId?: string) => {
    setExporting(true);
    try {
      await download3mf(
        project,
        printerIds,
        customBed,
        packOptions,
        printSettings,
        plateIds,
        targetPrinterId
      );
      notify(
        printerIds.length > 1 && !targetPrinterId && (!plateIds || plateIds.length > 1)
          ? 'Downloaded multi-printer .3MF Fleet Bundle (.zip)!'
          : 'Downloaded Bambu Studio .3MF project!'
      );
    } catch (err: any) {
      notify(err?.message || 'Failed to generate .3MF', 'err');
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadZip = async () => {
    setExporting(true);
    try {
      await downloadStlZip(project, printerIds, customBed, packOptions, printSettings);
      notify('Downloaded organized STL Pack (.zip)');
    } catch (err: any) {
      notify(err?.message || 'Failed to generate ZIP', 'err');
    } finally {
      setExporting(false);
    }
  };

  const handleApplyAiProject = (proj: VaultProject) => {
    commitProject(proj);
    setSelection({
      stackId: proj.stacks[0]?.id || 'stack-1',
      layerId: proj.stacks[0]?.layers[0]?.id || '',
    });
    setActiveTab('design');
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-zinc-950 text-zinc-100 overflow-hidden">
      <HeaderBar
        projectName={project.name}
        onProjectNameChange={(name) => commitProject({ ...project, name })}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        printers={printers}
        printerIds={printerIds}
        onSelectPrinters={handleSelectPrinters}
        onToggleFleetPrinter={handleToggleFleetPrinter}
        plan={plan}
        planLoading={planLoading}
        health={health}
        canUndo={history.length > 0}
        canRedo={future.length > 0}
        onUndo={undo}
        onRedo={redo}
        onSaveFile={handleSaveFile}
        onLoadFile={() => fileInputRef.current?.click()}
        dark={dark}
        onToggleTheme={() => setDark(!dark)}
        onOpenBambu={() => handleOpenBambu()}
        onExport3mf={() => handleDownload3mf()}
        exporting={exporting}
        aiOpen={aiOpen}
        onToggleAi={() => setAiOpen(!aiOpen)}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.vault.json"
        className="hidden"
        onChange={handleLoadFile}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 flex min-w-0 min-h-0 overflow-hidden">
          {activeTab === 'design' && (
            <DesignWorkspace
              project={project}
              onChangeProject={commitProject}
              selection={selection}
              onSelect={setSelection}
              plan={plan}
              dark={dark}
              aiOpen={aiOpen}
              onOpenAi={() => setAiOpen(true)}
            />
          )}

          {activeTab === 'plates' && (
            <PrintPlatesView
              plan={plan}
              printers={printers}
              printerIds={printerIds}
              onSelectPrinters={handleSelectPrinters}
              onToggleFleetPrinter={handleToggleFleetPrinter}
              customBed={customBed}
              onCustomBedChange={setCustomBed}
              packOptions={packOptions}
              onPackOptionsChange={setPackOptions}
              printSettings={printSettings}
              onPrintSettingsChange={setPrintSettings}
              selectedPlateIds={selectedPlateIds}
              onTogglePlateSelect={(pid) =>
                setSelectedPlateIds((prev) => (prev.includes(pid) ? prev.filter((x) => x !== pid) : [...prev, pid]))
              }
              onSelectAllPlates={(all) =>
                setSelectedPlateIds(all && plan ? plan.plates.map((p) => p.plateId) : [])
              }
              printedPlateIds={printedPlateIds}
              onTogglePrinted={(pid) =>
                setPrintedPlateIds((prev) => (prev.includes(pid) ? prev.filter((x) => x !== pid) : [...prev, pid]))
              }
              bambuAvailable={Boolean(health?.bambuStudioAvailable)}
              exporting={exporting}
              lastExportPath={lastExportPath}
              labelFont={project.labelOptions?.font || 'sans'}
              labelRaiseMm={project.labelOptions?.raiseMm ?? 0.65}
              onOpenBambu={handleOpenBambu}
              onDownload3mf={handleDownload3mf}
              onDownloadZip={handleDownloadZip}
              onRevealExport={(p) => revealExportPath(p)}
            />
          )}

          {activeTab === 'bom' && (
            <BomView
              plan={plan}
              extraParts={project.extraParts}
              onChangeExtraParts={(extraParts) => commitProject({ ...project, extraParts })}
              checkedBomKeys={checkedBomKeys}
              onToggleBomKey={(k) =>
                setCheckedBomKeys((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]))
              }
            />
          )}

          {activeTab === 'assembly' && <AssemblyGuideView plan={plan} />}
        </div>

        <AiArchitectDrawer
          open={aiOpen}
          onClose={() => setAiOpen(false)}
          printerId={printerId}
          onApplyProject={handleApplyAiProject}
        />
      </div>

      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-[90] px-4 py-2.5 rounded-xl border text-xs font-semibold shadow-2xl flex items-center gap-3 max-w-lg ${
            toast.kind === 'err'
              ? 'bg-red-950/95 border-red-700 text-red-200'
              : 'bg-zinc-900/95 border-[#E8742F] text-zinc-100'
          }`}
        >
          <span>{toast.text}</span>
          {toast.revealPath && (
            <button
              onClick={() => revealExportPath(toast.revealPath)}
              className="shrink-0 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-[#E8742F] text-[11px]"
            >
              Show File
            </button>
          )}
        </div>
      )}
    </div>
  );
}
