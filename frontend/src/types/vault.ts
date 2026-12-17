export type WidthFamily = 'S' | 'M' | 'L' | 'XL';
export type DepthUnit = 3 | 4 | 5 | 6 | 7;
export type HeightF = 1 | 2 | 4;
export type ModuleKind = 'drawer' | 'sustainer';
export type LayerLayout = 'whole' | 'l2' | 'xl2' | 'split';
export type InteriorType = 'empty' | 'gridfinity' | 'dividers';
export type SustainerInterior = 'flat' | 'gridfinity' | 'dividers' | 'sealed';
export type RoofType = 'none' | 'grid' | 'table' | 'bowl' | 'heavyweight' | 'under_table';
export type TopHandleType = 'none' | 'standard' | 'taller';
export type BaseType = 'none' | 'wheels' | 'casters';
export type PegboardType = 'none' | 'skadis' | 'ussa';
export type BackboneHandleType = 'none' | 'stationary' | 'pullout';

export interface DividerPieceSpec {
  code: number;
  qty: number;
  edge: 'none' | 'straight' | 'rounded';
}

export interface DrawerDividersConfig {
  heightMm: '20' | '34.5' | '82.5';
  fullWidthCount: number;
  fullDepthCount: number;
  pinFit: 'tight' | 'loose';
  boltCover: boolean;
  customPieces?: DividerPieceSpec[];
  // Visual grid lines for interactive editor
  hLines?: number[];
  vLines?: number[];
}

export interface SustainerDividersConfig {
  depthCount: number;
  widthCount: number;
  sealCount: number;
}

export interface DrawerBoxConfig {
  id: string;
  height: HeightF;
  lockType: 'key' | 'hidden';
  interior: InteriorType;
  baseplateHandles: 0 | 1 | 2;
  gearedRails: boolean;
  labelEnabled: boolean;
  labelText: string;
  dividers?: DrawerDividersConfig;
}

export interface SubModuleConfig {
  id: string;
  kind: ModuleKind;
  height: HeightF;
  boxes: DrawerBoxConfig[];
  sustainerType?: SustainerInterior;
  sustainerDividers?: SustainerDividersConfig;
  labelEnabled?: boolean;
  labelText?: string;
}

export interface LayerConfig {
  id: string;
  layout: LayerLayout;
  kind: ModuleKind;
  height: HeightF;
  boxes: DrawerBoxConfig[];
  // Used for L² / XL² dual-bay drawers
  boxesLeft?: DrawerBoxConfig[];
  boxesRight?: DrawerBoxConfig[];
  // Used for 'split' (S+S on L, or S+M on XL)
  leftModules?: SubModuleConfig[];
  rightModules?: SubModuleConfig[];
  sustainerType?: SustainerInterior;
  sustainerDividers?: SustainerDividersConfig;
  labelEnabled?: boolean;
  labelText?: string;
}

export interface PaletteColors {
  shell: string;
  interior: string;
  accent: string;
  label: string;
  labelText: string;
  tpu: string;
}

export interface StackConfig {
  id: string;
  name: string;
  widthFamily: WidthFamily;
  depth: DepthUnit;
  layers: LayerConfig[];
  roof: RoofType;
  topHandle: TopHandleType;
  base: BaseType;
  backbone: boolean;
  pegboard: PegboardType;
  backboneHandle: BackboneHandleType;
  wallMount: boolean;
  useUpdatedBoxes: boolean;
  manualSupports: boolean;
  paletteOverride?: Partial<PaletteColors> | null;
}

export interface ExtraPartConfig {
  id: string;
  relPath: string;
  name: string;
  qty: number;
  role: 'shell' | 'interior' | 'accent' | 'label' | 'tpu';
  supportMode: 'none' | 'normal' | 'tree';
  labelText?: string;
}

export interface LabelOptions {
  font: 'sans' | 'bold' | 'mono' | 'industrial';
  raiseMm: number;
}

export interface VaultProject {
  name: string;
  palette: PaletteColors;
  labelOptions: LabelOptions;
  stacks: StackConfig[];
  extraParts: ExtraPartConfig[];
}

export interface PackOptions {
  isolateSupportPlates: boolean;
  separateLabelsPlate: boolean;
  autoSplit: boolean;
  marginMm: number;
  spacingMm: number;
  printerPins?: Record<string, string>;
}

export interface PrintSettings {
  layerHeight: number;
  infillPercent: number;
  defaultWalls: number;
  categoryOverrides: Record<string, { wallLoops?: number; infillPercent?: number; supportMode?: string }>;
}

export interface PrinterInfo {
  id: string;
  name: string;
  short_name?: string;
  brand: string;
  bed_w: number;
  bed_d: number;
  bed_h: number;
  bed_exclude_area: number[][];
  is_bambu: boolean;
}

export interface PlanPlateItem {
  relPath: string;
  name: string;
  role: string;
  category: string;
  supportMode: string;
  wallLoops: number;
  slot: number;
  colorHex: string;
  labelText: string;
  w: number;
  d: number;
  z: number;
  x: number;
  y: number;
  angleDeg: number;
  diagonal: boolean;
  fits: boolean;
  oversized: boolean;
  grams: number;
  hull2d: number[][];
}

export interface PlanPlate {
  plateId: number;
  printerPlateIndex?: number;
  printerId?: string;
  printerName?: string;
  printerShortName?: string;
  bedW?: number;
  bedD?: number;
  bedH?: number;
  bedExcludeArea?: number[][];
  name: string;
  filamentSlot: number;
  colorHex: string;
  filamentType: string;
  filamentName: string;
  kind: string;
  hasSupports: boolean;
  hasOversized: boolean;
  estimatedGrams: number;
  estimatedMinutes?: number;
  partCount: number;
  compatiblePrinterIds?: string[];
  hasPinnedParts?: boolean;
  items: PlanPlateItem[];
}

export interface BomItem {
  key: string;
  relPath: string;
  name: string;
  qty: number;
  role: string;
  category: string;
  supportMode: string;
  wallLoops: number;
  labelText: string;
  autoSplitNote: string;
  missing: boolean;
  dims: number[] | null;
  gramsEach: number;
  fitsPrinter: boolean;
  colorHex: string;
  stackName: string;
}

export interface HardwareItem {
  id: string;
  name: string;
  category: string;
  qty: number;
  note: string;
}

export interface AssemblySection {
  id: string;
  title: string;
  manualPages: number[];
  tasks: string[];
}

export interface FleetPrinterStat {
  printerId: string;
  printerName: string;
  shortName: string;
  bedW: number;
  bedD: number;
  bedH: number;
  plateCount: number;
  partCount: number;
  totalGrams: number;
  estimatedMinutes: number;
}

export interface FleetStats {
  isMultiPrinter: boolean;
  perPrinter: FleetPrinterStat[];
  parallelMinutes: number;
  singlePrinterMinutes: number;
  timeSavedMinutes: number;
  timeSavedPercent: number;
}

export interface PlanResponse {
  projectName: string;
  printer: PrinterInfo;
  printers?: PrinterInfo[];
  fleetStats?: FleetStats;
  bom: BomItem[];
  hardware: HardwareItem[];
  plates: PlanPlate[];
  filaments: { slot: number; colorHex: string; type: string; name: string; grams: number }[];
  oversizedParts: {
    name: string;
    relPath: string;
    qty: number;
    dims: number[];
    bed: number[];
    overflowX: number;
    overflowY: number;
    overflowZ: number;
  }[];
  warnings: { severity: string; stackId?: string; message: string }[];
  stackSummaries: { stackId: string; name: string; widthMm: number; depthMm: number; heightMm: number; floors: number }[];
  assemblySteps: AssemblySection[];
  stats: {
    totalParts: number;
    uniqueStls: number;
    plateCount: number;
    totalGrams: number;
    missingFiles: number;
    hardwareCount: number;
  };
}

export interface SelectionTarget {
  stackId: string;
  layerId: string;
  column?: 'left' | 'right';
  subIndex?: number;
}
