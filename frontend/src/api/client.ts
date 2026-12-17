import { PackOptions, PlanResponse, PrintSettings, PrinterInfo, VaultProject } from '../types/vault';

const API_BASE = '';

export interface HealthResponse {
  ok: boolean;
  bambuStudioAvailable: boolean;
  bambuStudioPath: string | null;
  archive: {
    exists: boolean;
    archiveRoot: string;
    stlCount: number;
    totalGb: number;
    manualPdfAvailable: boolean;
    cachedMetricsCount: number;
  };
}

export interface DesignMapItem {
  stackId: string;
  relPath: string;
  name: string;
  role: string;
  category: string;
  qty: number;
  thetaAlignDeg?: number;
  canonDims?: [number, number, number];
  rawDims?: [number, number, number];
}

export interface AiStatusResponse {
  activeEngine: 'builtin' | 'ollama' | 'lmstudio' | 'openai_compat';
  availableModels: string[];
  ollamaModels: string[];
  lmStudioModels: string[];
  config: {
    mode: string;
    ollamaUrl: string;
    lmStudioUrl: string;
    customUrl: string;
    apiKey: string;
    model: string;
  };
}

export interface AiChatResponse {
  reply: string;
  summary: {
    widthMm: number;
    depthMm: number;
    heightMm: number;
    floors: number;
    layerCount: number;
    familyCode: string;
    printerName: string;
  };
  proposedProject: VaultProject;
  quickReplies: string[];
  engineUsed: string;
  updatedState: Record<string, unknown>;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API_BASE}/api/health`);
  if (!res.ok) throw new Error('Backend unreachable');
  return res.json();
}

export async function fetchPrinters(): Promise<PrinterInfo[]> {
  const res = await fetch(`${API_BASE}/api/printers`);
  if (!res.ok) throw new Error('Failed to load printers');
  const data = await res.json();
  return data.printers;
}

export async function updateArchiveRoot(archiveRoot?: string) {
  const res = await fetch(`${API_BASE}/api/archive/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(archiveRoot ? { archiveRoot } : {}),
  });
  return res.json();
}

export async function searchArchiveStls(query: string): Promise<{ relPath: string; name: string; triangles: number; sizeMb: number; dims: number[] | null }[]> {
  const res = await fetch(`${API_BASE}/api/archive/search?q=${encodeURIComponent(query)}&limit=60`);
  if (!res.ok) return [];
  const data = await res.json();
  return data.results || [];
}

export async function fetchDesignMap(
  project: VaultProject,
  printerId: string,
  signal?: AbortSignal
): Promise<{ items: DesignMapItem[]; meta: Record<string, { thetaAlignDeg: number; canonDims: number[]; rawDims: number[] }> }> {
  const res = await fetch(`${API_BASE}/api/mesh/design-map`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, printerId }),
    signal,
  });
  if (!res.ok) throw new Error('Failed to resolve design STLs');
  return res.json();
}

export async function computePlan(
  project: VaultProject,
  printerIds: string[],
  customBed: { bedW: number; bedD: number; bedH: number },
  packOptions: PackOptions,
  printSettings: PrintSettings,
  signal?: AbortSignal
): Promise<PlanResponse> {
  const printerId = printerIds[0] || 'bambu_h2s';
  const res = await fetch(`${API_BASE}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, printerId, printerIds, customBed, packOptions, printSettings }),
    signal,
  });
  if (!res.ok) throw new Error('Failed to compute Vault print plan');
  return res.json();
}

export async function download3mf(
  project: VaultProject,
  printerIds: string[],
  customBed: { bedW: number; bedD: number; bedH: number },
  packOptions: PackOptions,
  printSettings: PrintSettings,
  plateIds?: number[],
  targetPrinterId?: string
): Promise<void> {
  const printerId = printerIds[0] || 'bambu_h2s';
  const res = await fetch(`${API_BASE}/api/export/3mf`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      project,
      printerId,
      printerIds,
      customBed,
      packOptions,
      printSettings,
      plateIds,
      targetPrinterId,
    }),
  });
  if (!res.ok) throw new Error(await res.text());
  const blob = await res.blob();
  const disp = res.headers.get('Content-Disposition') || '';
  const m = disp.match(/filename="?([^"]+)"?/i);
  const filename = m ? m[1] : `${project.name || 'vault'}.3mf`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export interface OpenBambuResult {
  ok: boolean;
  filename: string;
  path: string;
  sizeBytes: number;
  exports?: {
    printerId: string;
    printerName: string;
    shortName: string;
    plateCount: number;
    filename: string;
    path: string;
    sizeBytes: number;
  }[];
}

export async function openInBambuStudio(
  project: VaultProject,
  printerIds: string[],
  customBed: { bedW: number; bedD: number; bedH: number },
  packOptions: PackOptions,
  printSettings: PrintSettings,
  plateIds?: number[],
  targetPrinterId?: string
): Promise<OpenBambuResult> {
  const printerId = printerIds[0] || 'bambu_h2s';
  const res = await fetch(`${API_BASE}/api/export/open-bambu`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      project,
      printerId,
      printerIds,
      customBed,
      packOptions,
      printSettings,
      plateIds,
      targetPrinterId,
    }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function revealExportPath(path?: string): Promise<void> {
  await fetch(`${API_BASE}/api/export/reveal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  });
}

export async function downloadStlZip(
  project: VaultProject,
  printerIds: string[],
  customBed: { bedW: number; bedD: number; bedH: number },
  packOptions: PackOptions,
  printSettings: PrintSettings
): Promise<void> {
  const printerId = printerIds[0] || 'bambu_h2s';
  const res = await fetch(`${API_BASE}/api/export/zip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, printerId, printerIds, customBed, packOptions, printSettings }),
  });
  if (!res.ok) throw new Error(await res.text());
  const blob = await res.blob();
  const disp = res.headers.get('Content-Disposition') || '';
  const m = disp.match(/filename="?([^"]+)"?/i);
  const filename = m ? m[1] : `${project.name || 'vault'}_STLs.zip`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export async function fetchAiStatus(): Promise<AiStatusResponse> {
  const res = await fetch(`${API_BASE}/api/ai/status`);
  if (!res.ok) throw new Error('Failed to load AI status');
  return res.json();
}

export async function updateAiConfig(patch: Record<string, string>): Promise<AiStatusResponse> {
  const res = await fetch(`${API_BASE}/api/ai/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return res.json();
}

export async function sendAiChat(
  messages: { role: 'user' | 'assistant'; content: string }[],
  state: Record<string, unknown>,
  printerId: string
): Promise<AiChatResponse> {
  const res = await fetch(`${API_BASE}/api/ai/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, state, printerId }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}
