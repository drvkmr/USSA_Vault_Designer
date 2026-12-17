import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Box,
  Copy,
  Expand,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { DEPTH_MM, makeBox, makeId, STARTER_TEMPLATES, WIDTH_MM } from '../data/presets';
import { HardwareFinish, LookMode, VaultScene } from '../three/VaultScene';
import { LayerConfig, PlanResponse, SelectionTarget, StackConfig, VaultProject } from '../types/vault';
import { ColorPalettePanel } from './ColorPalettePanel';
import { ModuleInspector } from './ModuleInspector';
import { StackModsPanel } from './StackModsPanel';

interface DesignWorkspaceProps {
  project: VaultProject;
  onChangeProject: (next: VaultProject) => void;
  selection: SelectionTarget;
  onSelect: (target: SelectionTarget) => void;
  plan: PlanResponse | null;
  dark: boolean;
  aiOpen?: boolean;
  onOpenAi?: () => void;
}

type InspectorTab = 'module' | 'stack' | 'colors';

export const DesignWorkspace: React.FC<DesignWorkspaceProps> = ({
  project,
  onChangeProject,
  selection,
  onSelect,
  plan,
  dark,
  aiOpen = false,
  onOpenAi,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<VaultScene | null>(null);

  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('module');
  const [exploded, setExploded] = useState(false);
  const [openAll, setOpenAll] = useState(false);
  const [hideRoof, setHideRoof] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [hwFinish, setHwFinish] = useState<HardwareFinish>('zinc');
  const [lookMode, setLookMode] = useState<LookMode>('plain');
  const [meshProgress, setMeshProgress] = useState<{ loaded: number; total: number } | null>(null);

  const activeStack =
    project.stacks.find((s) => s.id === selection.stackId) || project.stacks[0];
  const activeLayer =
    activeStack?.layers.find((l) => l.id === selection.layerId) || activeStack?.layers[0];

  // Mount Three.js scene once
  useEffect(() => {
    if (!viewportRef.current) return;
    const sc = new VaultScene(
      viewportRef.current,
      (target) => {
        onSelect(target);
      },
      (loaded, total) => {
        setMeshProgress(loaded < total ? { loaded, total } : null);
      }
    );
    sceneRef.current = sc;
    return () => {
      sc.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    sceneRef.current?.setTheme(dark);
  }, [dark]);

  useEffect(() => {
    sceneRef.current?.rebuild(project, selection);
  }, [project]);

  useEffect(() => {
    sceneRef.current?.updateSelection(selection);
  }, [selection]);

  const updateStack = (updated: StackConfig) => {
    onChangeProject({
      ...project,
      stacks: project.stacks.map((s) => (s.id === updated.id ? updated : s)),
    });
  };

  const addStack = () => {
    const newId = makeId('stack');
    const lId = makeId('layer');
    const newStack: StackConfig = {
      id: newId,
      name: `Stack ${project.stacks.length + 1}`,
      widthFamily: 'M',
      depth: 4,
      roof: 'grid',
      topHandle: 'none',
      base: 'none',
      backbone: false,
      pegboard: 'none',
      backboneHandle: 'none',
      wallMount: false,
      useUpdatedBoxes: true,
      manualSupports: false,
      layers: [{ id: lId, layout: 'whole', kind: 'drawer', height: 1, boxes: [makeBox(1, '')] }],
    };
    onChangeProject({ ...project, stacks: [...project.stacks, newStack] });
    onSelect({ stackId: newId, layerId: lId });
  };

  const duplicateStack = (stack: StackConfig) => {
    const copy: StackConfig = JSON.parse(JSON.stringify(stack));
    copy.id = makeId('stack');
    copy.name = `${stack.name} Copy`;
    copy.layers = copy.layers.map((l) => ({
      ...l,
      id: makeId('layer'),
      boxes: (l.boxes || []).map((b) => ({ ...b, id: makeId('box') })),
      boxesLeft: l.boxesLeft?.map((b) => ({ ...b, id: makeId('box') })),
      boxesRight: l.boxesRight?.map((b) => ({ ...b, id: makeId('box') })),
      leftModules: l.leftModules?.map((sm) => ({
        ...sm,
        id: makeId('sub'),
        boxes: (sm.boxes || []).map((b) => ({ ...b, id: makeId('box') })),
      })),
      rightModules: l.rightModules?.map((sm) => ({
        ...sm,
        id: makeId('sub'),
        boxes: (sm.boxes || []).map((b) => ({ ...b, id: makeId('box') })),
      })),
    }));
    onChangeProject({ ...project, stacks: [...project.stacks, copy] });
    onSelect({ stackId: copy.id, layerId: copy.layers[0]?.id || '' });
  };

  const deleteStack = (stackId: string) => {
    const idx = project.stacks.findIndex((s) => s.id === stackId);
    if (idx < 0) return;
    const nextStacks = project.stacks.filter((s) => s.id !== stackId);
    onChangeProject({ ...project, stacks: nextStacks });
    if (nextStacks.length > 0) {
      const nextSt = nextStacks[Math.min(idx, nextStacks.length - 1)];
      onSelect({ stackId: nextSt.id, layerId: nextSt.layers[0]?.id || '' });
    } else {
      onSelect({ stackId: '', layerId: '' });
    }
  };

  const addLayer = (kind: 'drawer' | 'sustainer', layout: 'whole' | 'split' = 'whole') => {
    if (!activeStack) return;
    const lId = makeId('layer');
    const h = activeStack.widthFamily === 'XL' ? 1 : 1;
    const layer: LayerConfig =
      layout === 'split'
        ? {
            id: lId,
            layout: 'split',
            kind: 'drawer',
            height: h,
            boxes: [],
            leftModules: [{ id: makeId('sub'), kind: 'drawer', height: h, boxes: [makeBox(h, 'Left')] }],
            rightModules: [{ id: makeId('sub'), kind: 'drawer', height: h, boxes: [makeBox(h, 'Right')] }],
          }
        : {
            id: lId,
            layout: 'whole',
            kind,
            height: h,
            boxes: kind === 'drawer' ? [makeBox(h, '')] : [],
            sustainerType: 'flat',
            labelEnabled: true,
            labelText: '',
          };
    updateStack({ ...activeStack, layers: [...activeStack.layers, layer] });
    onSelect({ stackId: activeStack.id, layerId: lId });
  };

  const moveLayer = (idx: number, dir: -1 | 1) => {
    if (!activeStack) return;
    const target = idx + dir;
    if (target < 0 || target >= activeStack.layers.length) return;
    const arr = [...activeStack.layers];
    [arr[idx], arr[target]] = [arr[target], arr[idx]];
    updateStack({ ...activeStack, layers: arr });
  };

  const duplicateLayer = (layer: LayerConfig) => {
    if (!activeStack) return;
    const copy: LayerConfig = JSON.parse(JSON.stringify(layer));
    copy.id = makeId('layer');
    copy.boxes = (copy.boxes || []).map((b) => ({ ...b, id: makeId('box') }));
    updateStack({ ...activeStack, layers: [...activeStack.layers, copy] });
    onSelect({ stackId: activeStack.id, layerId: copy.id });
  };

  const deleteLayer = (id: string) => {
    if (!activeStack || activeStack.layers.length <= 1) return;
    const nextLayers = activeStack.layers.filter((l) => l.id !== id);
    updateStack({ ...activeStack, layers: nextLayers });
    onSelect({ stackId: activeStack.id, layerId: nextLayers[nextLayers.length - 1].id });
  };

  const liveDims = activeStack
    ? (() => {
        const floors = activeStack.layers.reduce(
          (acc, l) => acc + (activeStack.widthFamily === 'XL' ? 1 : l.height),
          0
        );
        const roofH =
          activeStack.roof === 'under_table' ? 15 : activeStack.roof !== 'none' ? 22 : 9;
        const baseH =
          activeStack.base === 'wheels' ? 55 : activeStack.base === 'casters' ? 45 : 0;
        return {
          widthMm: WIDTH_MM[activeStack.widthFamily],
          depthMm: DEPTH_MM[activeStack.depth],
          heightMm: Math.round((floors * 48 + roofH + baseH) * 10) / 10,
          floors,
        };
      })()
    : null;

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden">
      {/* LEFT PANEL: Templates, Stack Switcher, Vertical Layer Tree */}
      <aside className="w-72 shrink-0 border-r border-zinc-800/80 bg-zinc-950 flex flex-col min-h-0">
        {/* Starter Templates */}
        <div className="p-3 border-b border-zinc-800/80">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-[#E8742F]" /> Quick Templates
            </span>
          </div>
          <select
            value=""
            onChange={(e) => {
              const tpl = STARTER_TEMPLATES.find((t) => t.id === e.target.value);
              if (!tpl) return;
              const cloned: VaultProject = JSON.parse(JSON.stringify(tpl.project));
              onChangeProject(cloned);
              onSelect({
                stackId: cloned.stacks[0].id,
                layerId: cloned.stacks[0].layers[0].id,
              });
            }}
            className="w-full bg-zinc-900 border border-zinc-800 rounded-md px-2 py-1.5 text-xs text-zinc-200 cursor-pointer"
          >
            <option value="">Load starter build…</option>
            {STARTER_TEMPLATES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} — {t.subtitle}
              </option>
            ))}
          </select>
        </div>

        {/* Stack Tabs */}
        <div className="p-3 border-b border-zinc-800/80 space-y-2">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Stacks ({project.stacks.length})
            </span>
            <div className="flex items-center gap-1">
              {activeStack && (
                <button
                  onClick={() => deleteStack(activeStack.id)}
                  className="flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded bg-red-950/50 border border-red-900/50 hover:bg-red-900/60 text-red-300"
                  title={`Delete ${activeStack.name} (Ctrl+Z to undo)`}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
              <button
                onClick={addStack}
                className="flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
              >
                <Plus className="w-3 h-3" /> Stack
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {project.stacks.map((st) => {
              const isAct = activeStack?.id === st.id;
              return (
                <div
                  key={st.id}
                  onClick={() =>
                    onSelect({
                      stackId: st.id,
                      layerId: st.layers[0]?.id || '',
                    })
                  }
                  className={`group px-2 py-1 rounded text-xs font-medium border transition flex items-center gap-1.5 cursor-pointer ${
                    isAct
                      ? 'bg-[#E8742F]/20 border-[#E8742F] text-[#E8742F]'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <span>{st.name}</span>
                  <span className="text-[10px] font-mono opacity-75">
                    {st.widthFamily}
                    {st.depth}
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteStack(st.id);
                    }}
                    className={`p-0.5 rounded hover:bg-red-950/80 hover:text-red-300 transition ${
                      isAct ? 'opacity-80 hover:opacity-100' : 'opacity-0 group-hover:opacity-80'
                    }`}
                    title={`Delete ${st.name}`}
                    aria-label={`Delete ${st.name}`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
            {project.stacks.length === 0 && (
              <div className="text-[11px] text-zinc-500 italic">No stacks in project.</div>
            )}
          </div>
          {liveDims && (
            <div className="text-[11px] font-mono text-zinc-400 bg-zinc-900/70 rounded px-2 py-1 border border-zinc-800/80">
              {liveDims.widthMm} × {liveDims.depthMm} × {liveDims.heightMm} mm ({liveDims.floors}F)
            </div>
          )}
        </div>

        {/* Layer Tree (Top of Stack -> Bottom) */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            <span>Modules (Top → Bottom)</span>
          </div>

          {activeStack &&
            [...activeStack.layers].reverse().map((layer) => {
              const realIdx = activeStack.layers.findIndex((l) => l.id === layer.id);
              const selected = activeLayer?.id === layer.id;
              const hLabel = `${activeStack.widthFamily === 'XL' ? 1 : layer.height}F`;
              const title =
                layer.layout === 'l2'
                  ? `L² Twin Drawer (${hLabel})`
                  : layer.layout === 'xl2'
                  ? `XL² Twin Drawer (1F)`
                  : layer.layout === 'split'
                  ? `${activeStack.widthFamily === 'XL' ? 'S + M' : 'S + S'} Split (${hLabel})`
                  : `${activeStack.widthFamily}${activeStack.depth} ${
                      layer.kind === 'sustainer' ? 'Sustainer' : 'Drawer'
                    } (${hLabel})`;
              const subtitle =
                layer.layout === 'whole' && layer.kind === 'drawer'
                  ? layer.boxes.map((b) => b.labelText || `${b.height}F`).join(' · ')
                  : layer.layout === 'whole'
                  ? layer.labelText || layer.sustainerType || 'Flat'
                  : layer.layout === 'split'
                  ? `${layer.leftModules?.length || 1}L / ${layer.rightModules?.length || 1}R`
                  : 'Twin Bay';

              return (
                <div
                  key={layer.id}
                  onClick={() => onSelect({ stackId: activeStack.id, layerId: layer.id })}
                  className={`group rounded-lg border p-2 cursor-pointer transition ${
                    selected
                      ? 'bg-[#E8742F]/15 border-[#E8742F]'
                      : 'bg-zinc-900/70 border-zinc-800 hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-zinc-100 truncate">{title}</div>
                      <div className="text-[10px] text-zinc-400 truncate">{subtitle}</div>
                    </div>
                    <div className="flex items-center gap-0.5 opacity-80 group-hover:opacity-100">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          moveLayer(realIdx, 1);
                        }}
                        className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white"
                        title="Move Up"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          moveLayer(realIdx, -1);
                        }}
                        className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white"
                        title="Move Down"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          duplicateLayer(layer);
                        }}
                        className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white"
                        title="Duplicate"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      {activeStack.layers.length > 1 && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteLayer(layer.id);
                          }}
                          className="p-1 rounded hover:bg-red-950/60 text-zinc-400 hover:text-red-400"
                          title="Delete Layer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
        </div>

        {/* Add Layer Buttons */}
        {activeStack && (
          <div className="p-3 border-t border-zinc-800/80 grid grid-cols-2 gap-1.5">
            <button
              onClick={() => addLayer('drawer')}
              className="flex items-center justify-center gap-1 py-2 rounded-lg bg-[#E8742F] hover:bg-[#f08342] text-zinc-950 text-xs font-bold"
            >
              <Plus className="w-3.5 h-3.5" /> Drawer
            </button>
            <button
              onClick={() => addLayer('sustainer')}
              className="flex items-center justify-center gap-1 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" /> Sustainer
            </button>
            {(activeStack.widthFamily === 'L' || activeStack.widthFamily === 'XL') && (
              <button
                onClick={() => addLayer('drawer', 'split')}
                className="col-span-2 flex items-center justify-center gap-1 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-[11px] font-medium"
              >
                <Plus className="w-3 h-3 text-[#E8742F]" />
                {activeStack.widthFamily === 'L' ? 'S + S Split Layer' : 'S + M Split Layer'}
              </button>
            )}
          </div>
        )}
      </aside>

      {/* CENTER: 3D Interactive Viewport */}
      <main className={`flex-1 relative min-w-0 transition-colors ${dark ? 'bg-[#4b5055]' : 'bg-[#eae9e5]'}`}>
        <div ref={viewportRef} className="w-full h-full" />

        {/* Top-Left Camera & View Controls */}
        <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1 bg-zinc-950/85 backdrop-blur border border-zinc-800 rounded-lg p-1 shadow-lg">
          {(['iso', 'front', 'side', 'back', 'top'] as const).map((cam) => (
            <button
              key={cam}
              onClick={() => sceneRef.current?.setCameraPreset(cam)}
              className="px-2 py-1 rounded text-[11px] font-medium uppercase text-zinc-300 hover:bg-zinc-800 hover:text-white"
            >
              {cam}
            </button>
          ))}
          <div className="w-px h-4 bg-zinc-800 mx-0.5" />
          <button
            onClick={() => sceneRef.current?.setCameraPreset('reset')}
            className="p-1 rounded text-zinc-400 hover:text-white hover:bg-zinc-800"
            title="Reset Camera"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => {
              const next = !autoRotate;
              setAutoRotate(next);
              sceneRef.current?.setAutoRotate(next);
            }}
            className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium ${
              autoRotate ? 'bg-[#E8742F] text-zinc-950 font-bold' : 'text-zinc-300 hover:bg-zinc-800'
            }`}
            title="Slow Turntable Rotate"
          >
            <RefreshCw className="w-3 h-3" /> Rotate
          </button>
          <button
            onClick={() => {
              const next = !exploded;
              setExploded(next);
              sceneRef.current?.setExploded(next);
            }}
            className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium ${
              exploded ? 'bg-[#E8742F] text-zinc-950 font-bold' : 'text-zinc-300 hover:bg-zinc-800'
            }`}
          >
            <Expand className="w-3 h-3" /> Explode
          </button>
          <button
            onClick={() => {
              const next = !openAll;
              setOpenAll(next);
              sceneRef.current?.setOpenAll(next);
            }}
            className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium ${
              openAll ? 'bg-[#E8742F] text-zinc-950 font-bold' : 'text-zinc-300 hover:bg-zinc-800'
            }`}
          >
            <Eye className="w-3 h-3" /> Open All
          </button>
          <button
            onClick={() => {
              const next = !hideRoof;
              setHideRoof(next);
              sceneRef.current?.setHideRoof(next);
            }}
            className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium ${
              hideRoof ? 'bg-[#E8742F] text-zinc-950 font-bold' : 'text-zinc-300 hover:bg-zinc-800'
            }`}
            title="Hide Roof"
          >
            <EyeOff className="w-3 h-3" /> Roof
          </button>
          <div className="w-px h-4 bg-zinc-800 mx-0.5" />
          <div className="flex items-center gap-0.5 px-1" title="Bolt Finish">
            <span className="text-[10px] text-zinc-400 mr-0.5">Bolts</span>
            {(['zinc', 'black'] as HardwareFinish[]).map((fin) => (
              <button
                key={fin}
                onClick={() => {
                  setHwFinish(fin);
                  sceneRef.current?.setHwFinish(fin);
                }}
                className={`w-4 h-4 rounded-full border ${
                  hwFinish === fin ? 'border-[#E8742F] scale-110' : 'border-zinc-700 opacity-70 hover:opacity-100'
                }`}
                style={{ backgroundColor: fin === 'zinc' ? '#b4b9be' : '#2b2d30' }}
                title={fin === 'zinc' ? 'Zinc / Stainless Bolts' : 'Raw Black Steel Bolts'}
              />
            ))}
          </div>
          <div className="w-px h-4 bg-zinc-800 mx-0.5" />
          {(['plain', 'ink', 'halftone'] as LookMode[]).map((lm) => (
            <button
              key={lm}
              onClick={() => {
                setLookMode(lm);
                sceneRef.current?.setLookMode(lm);
              }}
              className={`px-2 py-1 rounded text-[11px] font-medium capitalize ${
                lookMode === lm ? 'bg-zinc-700 text-white' : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800'
              }`}
              title={`3D Look Mode: ${lm}`}
            >
              {lm}
            </button>
          ))}
        </div>

        {meshProgress && (
          <div className="absolute top-3 right-3 text-[11px] font-mono bg-zinc-950/85 border border-zinc-700 text-zinc-200 px-2.5 py-1 rounded-md backdrop-blur pointer-events-none">
            Simplifying STLs ({meshProgress.loaded}/{meshProgress.total})…
          </div>
        )}

        {/* Empty Stack State Overlay */}
        {project.stacks.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="pointer-events-auto bg-zinc-950/90 border border-zinc-700/80 rounded-2xl p-6 max-w-sm text-center space-y-3 shadow-2xl backdrop-blur">
              <div className="text-sm font-bold text-zinc-100">Empty Workspace</div>
              <p className="text-xs text-zinc-400">
                Add a new stack, choose a Quick Template on the left, or press <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200 font-mono">Ctrl+Z</kbd> to undo.
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  onClick={addStack}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E8742F] hover:bg-[#f08342] text-zinc-950 text-xs font-bold"
                >
                  <Plus className="w-3.5 h-3.5" /> New Stack
                </button>
                {onOpenAi && (
                  <button
                    onClick={onOpenAi}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#E8742F]" /> AI Architect
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Bottom-Left Interaction Hint */}
        <div className="absolute bottom-3 left-3 text-[11px] text-zinc-400 bg-zinc-950/75 backdrop-blur border border-zinc-800/80 rounded-md px-2.5 py-1 pointer-events-none">
          Drag to orbit · Scroll to zoom · Click module to edit · <span className="text-[#E8742F]">Double-click</span> drawer/lid to open
        </div>

        {/* Bottom-Right Live Warnings (clear of top toolbar & bottom-left hint) */}
        {plan && plan.warnings.length > 0 && (
          <div className="absolute bottom-12 right-3 max-w-xs space-y-1 pointer-events-none">
            {plan.warnings.map((w, idx) => (
              <div
                key={idx}
                className="text-[11px] px-3 py-1.5 rounded-lg bg-amber-950/90 border border-amber-700/70 text-amber-200 backdrop-blur shadow"
              >
                {w.message}
              </div>
            ))}
          </div>
        )}
      </main>

      {/* RIGHT PANEL: Contextual Inspector */}
      <aside
        className={`w-80 shrink-0 border-l border-zinc-800/80 bg-zinc-950 flex-col min-h-0 overflow-hidden ${
          aiOpen ? 'hidden 2xl:flex' : 'flex'
        }`}
      >
        <div className="grid grid-cols-3 border-b border-zinc-800/80 p-1 gap-1 bg-zinc-950">
          {(
            [
              ['module', 'Module'],
              ['stack', 'Stack & Mods'],
              ['colors', 'Colors & Text'],
            ] as [InspectorTab, string][]
          ).map(([id, lbl]) => (
            <button
              key={id}
              onClick={() => setInspectorTab(id)}
              className={`py-1.5 rounded-md text-xs font-medium transition ${
                inspectorTab === id
                  ? 'bg-zinc-800 text-white font-semibold'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          {inspectorTab === 'module' && activeStack && activeLayer && (
            <ModuleInspector
              stack={activeStack}
              layer={activeLayer}
              selection={selection}
              onSelectTarget={onSelect}
              onChangeLayer={(updatedLayer) => {
                const interiorSig = (l: LayerConfig) =>
                  JSON.stringify({
                    st: l.sustainerType,
                    b: (l.boxes || []).map((x) => [x.interior, x.baseplateHandles, x.dividers]),
                    bl: (l.boxesLeft || []).map((x) => [x.interior, x.baseplateHandles, x.dividers]),
                    br: (l.boxesRight || []).map((x) => [x.interior, x.baseplateHandles, x.dividers]),
                    lm: (l.leftModules || []).map((m) => [m.sustainerType, (m.boxes || []).map((x) => [x.interior, x.baseplateHandles, x.dividers])]),
                    rm: (l.rightModules || []).map((m) => [m.sustainerType, (m.boxes || []).map((x) => [x.interior, x.baseplateHandles, x.dividers])]),
                  });
                if (interiorSig(activeLayer) !== interiorSig(updatedLayer)) {
                  sceneRef.current?.openLayerDrawers(activeStack.id, updatedLayer.id);
                }
                updateStack({
                  ...activeStack,
                  layers: activeStack.layers.map((l) => (l.id === updatedLayer.id ? updatedLayer : l)),
                });
              }}
            />
          )}
          {inspectorTab === 'stack' && activeStack && (
            <StackModsPanel
              stack={activeStack}
              onChange={updateStack}
              onDuplicateStack={() => duplicateStack(activeStack)}
              onDeleteStack={() => deleteStack(activeStack.id)}
            />
          )}
          {inspectorTab === 'colors' && (
            <ColorPalettePanel
              palette={project.palette}
              onChangePalette={(palette) => onChangeProject({ ...project, palette })}
              labelOptions={project.labelOptions}
              onChangeLabelOptions={(labelOptions) => onChangeProject({ ...project, labelOptions })}
            />
          )}
        </div>
      </aside>
    </div>
  );
};
