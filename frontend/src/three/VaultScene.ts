import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  DrawerBoxConfig,
  DrawerDividersConfig,
  LayerConfig,
  PaletteColors,
  SelectionTarget,
  StackConfig,
  VaultProject,
} from '../types/vault';
import {
  buildBufferGeometry,
  buildHardwareGeometry,
  loadPartMesh,
  loadPlacementsData,
  meshPiece,
  meshPieces,
  MotionJoint,
  MotionStep,
  PlacementHardwareTuple,
  PlacementPartTuple,
  PlacementsData,
  PlacementUnit,
  SplitPieces,
  UnitMotion,
} from './meshEngine';

export type LookMode = 'plain' | 'ink' | 'halftone';
export type HardwareFinish = 'zinc' | 'black';

const WIDTH_MM: Record<'S' | 'M' | 'L' | 'XL', number> = {
  S: 164.8,
  M: 254.2,
  L: 329.6,
  XL: 419.0,
};

const DEPTH_MM: Record<3 | 4 | 5 | 6 | 7, number> = {
  3: 146.1,
  4: 188.1,
  5: 230.1,
  6: 272.1,
  7: 314.1,
};

const CASTER_H = 70;
const SPREAD_MM = 60;
const V3_LIFT = 52 + 48 * 3;
const V3_DIR: [number, number, number] = [0.55, 0.42, 1];
const HW_COLORS: Record<HardwareFinish, string> = {
  zinc: '#b4b9be',
  black: '#2b2d30',
};
const LABEL_PART_RE = /\/Label( for Sustainers)?\.stl$/i;
const NOT_DRAWN_RE = /\/hidden key part 2/i;

const ROOF_KEY_MAP: Record<string, string> = {
  grid: 'grid',
  table: 'table',
  bowl: 'bowl',
  heavyweight: 'heavy',
  under_table: 'undertable',
};

type RoleKey =
  | 'shell'
  | 'interior'
  | 'accent'
  | 'label'
  | 'tpu'
  | 'hardware'
  | 'caster'
  | 'labelText';

interface BoxSpecLike {
  lockType: 'key' | 'hidden';
  interior: string;
  baseplateHandles: number;
  dividers?: DrawerDividersConfig;
  gearedRails: boolean;
  labelEnabled: boolean;
  labelText: string;
}

interface JointNode {
  outer: THREE.Group;
  inner: THREE.Group;
  j: MotionJoint;
  body?: string;
  axis?: THREE.Vector3;
  L?: ReturnType<typeof latchSetup>;
}

interface MoverState {
  id: string;
  side: 'left' | 'right' | null;
  tag?: string;
  level: number;
  h: number;
  drawer: THREE.Group;
  frontBox: THREE.Mesh;
  travel: number;
  run: { slide: number; guide: number } | null;
  rail: THREE.Group | null;
  slid: number;
  open: boolean;
  t: number;
  jn: Map<string, JointNode>;
  steps: MotionStep[];
  dur: number;
  boxSpec: BoxSpecLike;
}

interface FilteredPart {
  path: string;
  role: RoleKey;
  group: string;
  m: number[];
  piece?: [number, number, number];
  joint?: string;
  guide?: number;
  mvId: string | null;
  side: 'left' | 'right' | null;
  drawerIdx: number | null;
}

interface FilteredBolt {
  spec: string;
  role: RoleKey;
  group: string;
  m: number[];
  path: string;
  joint?: string;
  mvId: string | null;
  side: 'left' | 'right' | null;
}

interface UnitRuntime {
  stackId: string;
  layerId: string;
  target: SelectionTarget;
  name: string;
  key: string;
  level: number;
  x: number;
  y: number;
  w: number;
  d: number;
  h: number;
  roof?: boolean;
  stackBase?: boolean;
  column?: boolean;
  drawer?: boolean;
  on?: UnitRuntime;
  cfgColors?: Partial<PaletteColors> | null;
  g: THREE.Group;
  boxes: THREE.Group;
  parts: THREE.Group;
  drawerGrp: THREE.Group;
  frontBox: THREE.Mesh | null;
  lid: THREE.Group | null;
  rail: THREE.Group | null;
  movers: MoverState[] | null;
  splitX: number;
  sortedBySide: boolean;
  travel: number;
  run: { slide: number; guide: number } | null;
  slid: number;
  open: boolean;
  lift: number;
  lifted: number;
  t: number;
  steps: MotionStep[];
  dur: number;
  motion?: UnitMotion | null;
  jn: Map<string, JointNode>;
  loaded: number;
  boxSpec?: BoxSpecLike;
  labelTextStr?: string;
  labelEnabled?: boolean;
  filteredParts: FilteredPart[];
  filteredBolts: FilteredBolt[];
}

interface LabelBinding {
  unit: UnitRuntime;
  mvId: string;
  text: string;
  mesh: THREE.Mesh;
  overlay?: THREE.Mesh;
  k?: string;
}

// ---------- Toggle Latch 2D Linkage Solver (exact port from doooools) ----------
const rot2 = (p: [number, number], c: [number, number], deg: number): [number, number] => {
  const t = (deg * Math.PI) / 180;
  const x = p[0] - c[0];
  const y = p[1] - c[1];
  return [c[0] + x * Math.cos(t) - y * Math.sin(t), c[1] + x * Math.sin(t) + y * Math.cos(t)];
};
const ang2 = (v: [number, number]) => (Math.atan2(v[1], v[0]) * 180) / Math.PI;

function latchSetup(l: NonNullable<MotionJoint['latch']>) {
  const zy = (p: [number, number, number]): [number, number] => [p[2], p[1]];
  const A = zy(l.A),
    B0 = zy(l.B),
    C0 = zy(l.C),
    sl = zy(l.slide);
  const n = Math.hypot(sl[0], sl[1]) || 1;
  const d: [number, number] = [sl[0] / n, sl[1] / n];
  const len = Math.hypot(C0[0] - B0[0], C0[1] - B0[1]);
  const split = l.split || 0.5;
  const slid = (phi: number): number | null => {
    const B = rot2(B0, A, phi);
    const dx = C0[0] - B[0],
      dy = C0[1] - B[1];
    const du = dx * d[0] + dy * d[1];
    const disc = du * du - dx * dx - dy * dy + len * len;
    return disc < 0 ? null : -du + Math.sqrt(disc);
  };
  let phi1 = 90;
  for (let phi = 0.05; phi < 150; phi += 0.05) {
    const s = slid(phi);
    if (s === null) break;
    if (phi > 1 && s >= l.out) {
      phi1 = phi;
      break;
    }
  }
  const B1 = rot2(B0, A, phi1);
  const s1 = slid(phi1) || 0;
  const C1: [number, number] = [C0[0] + s1 * d[0], C0[1] + s1 * d[1]];
  const theta1 = ang2([C1[0] - B1[0], C1[1] - B1[1]]) - ang2([C0[0] - B0[0], C0[1] - B0[1]]);

  return {
    A,
    B0,
    C0,
    d,
    len,
    phi1,
    theta1,
    phi2: l.phi,
    theta2: l.theta,
    split,
    slid,
  };
}

function latchPose(L: ReturnType<typeof latchSetup>, s: number) {
  if (s <= L.split) {
    const phi = (L.phi1 * s) / L.split;
    const B = rot2(L.B0, L.A, phi);
    const sl = L.slid(phi) || 0;
    const C: [number, number] = [L.C0[0] + sl * L.d[0], L.C0[1] + sl * L.d[1]];
    const theta = ang2([C[0] - B[0], C[1] - B[1]]) - ang2([L.C0[0] - L.B0[0], L.C0[1] - L.B0[1]]);
    return { phi, B, theta };
  }
  const w = (s - L.split) / (1 - L.split);
  const phi = L.phi1 + (L.phi2 - L.phi1) * w;
  return { phi, B: rot2(L.B0, L.A, phi), theta: L.theta1 + (L.theta2 - L.theta1) * w };
}

function mapDooooolsRole(rawRole: string, path: string): RoleKey {
  const lower = path.toLowerCase();
  if (lower.includes('label.stl') || lower.includes('label for sustainers')) return 'label';
  if (lower.includes('baseplate')) return 'shell';
  switch (rawRole) {
    case 'body':
    case 'facade':
    case 'roof':
    case 'base':
      return 'shell';
    case 'drawer':
    case 'mech':
    case 'lock':
    case 'hinge':
    case 'fittings':
    case 'insert':
    case 'dividers':
      return 'interior';
    case 'accent':
      return 'accent';
    case 'tpu':
    case 'tire':
      return 'tpu';
    case 'hardware':
      return 'hardware';
    case 'caster':
      return 'caster';
    default:
      return 'interior';
  }
}

function boxSpecForRawUnit(box?: DrawerBoxConfig): BoxSpecLike {
  return {
    lockType: box?.lockType || 'key',
    interior: box?.interior || 'gridfinity',
    baseplateHandles: box?.baseplateHandles ?? 0,
    dividers: box?.dividers,
    gearedRails: !!box?.gearedRails,
    labelEnabled: box ? box.labelEnabled !== false : true,
    labelText: box?.labelText || '',
  };
}

function keepDrawerBaseplate(p: string, interior: string, handles: number): boolean {
  if (interior !== 'gridfinity') return false;
  if (/With 1 Handle/i.test(p)) return handles === 1;
  if (/With 2 Handles/i.test(p)) return handles === 2;
  // Plain S/M baseplate should yield when user chose a handled variant that exists in the archive
  if (handles === 2 && /\/(S|M)\d Baseplate\.stl$/i.test(p)) return false;
  if (handles === 1 && /\/S\d Baseplate\.stl$/i.test(p)) return false;
  return true;
}

function preferWholeOverSplit(parts: PlacementPartTuple[]): Set<PlacementPartTuple> {
  const wholeStems = new Set<string>();
  for (const pt of parts) {
    const m = pt[0].match(/^(.*)\s+Whole\.stl$/i);
    if (m) wholeStems.add(m[1].toLowerCase());
  }
  const skipped = new Set<PlacementPartTuple>();
  if (wholeStems.size > 0) {
    for (const pt of parts) {
      const m = pt[0].match(/^(.*)\s+Part\s+\d+\.stl$/i);
      if (m && wholeStems.has(m[1].toLowerCase())) {
        skipped.add(pt);
      }
    }
  }
  return skipped;
}

export class VaultScene {
  private container: HTMLElement;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private controls: OrbitControls;

  private lookMode: LookMode = 'plain';
  private hwFinish: HardwareFinish = 'zinc';
  private dark = true;
  private exploded = false;
  private openAll = false;
  private hideRoof = false;
  private autoRotate = false;

  private placements: PlacementsData | null = null;
  private placementsReady: Promise<PlacementsData>;

  private onSelectCallback?: (sel: SelectionTarget) => void;
  private onMeshLoadProgress?: (loaded: number, total: number) => void;

  private currentSelection: SelectionTarget | null = null;
  private currentProject: VaultProject | null = null;
  private structureKey = '';
  private framed = false;
  private rebuildVersion = 0;
  private abortCtrl: AbortController | null = null;

  private units: UnitRuntime[] = [];
  private shadows: THREE.Mesh[] = [];
  private shadowMats: THREE.Material[] = [];
  private markRings: THREE.Mesh[] = [];
  private labelBindings: LabelBinding[] = [];

  private inkLights: THREE.Light[] = [];
  private plainLights: THREE.Light[] = [];
  private rampTex: THREE.DataTexture;
  private resUniform = { value: new THREE.Vector2(1, 1) };
  private pxUniform = { value: 1 };
  private hulls!: {
    ink: THREE.ShaderMaterial;
    hover: THREE.ShaderMaterial;
    ring: THREE.ShaderMaterial;
    mask: THREE.MeshBasicMaterial;
  };
  private creaseMat: THREE.LineBasicMaterial;
  private creases = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
  private mats = new Map<string, THREE.Material>();
  private hwGeoCache = new Map<string, THREE.BufferGeometry | null>();

  private glideRaf = 0;
  private spinRaf = 0;
  private lastSpinTime = 0;
  private hoverObjs: THREE.Mesh[] = [];
  private hoverKey = '';
  private pointerDown: { x: number; y: number; t: number; b: number } | null = null;
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private resizeObs: ResizeObserver | null = null;
  private stackCenter = new THREE.Vector3(0, 120, -90);
  private stackSize = { w: 330, d: 190, h: 260 };

  constructor(
    container: HTMLElement,
    onSelect?: (sel: SelectionTarget) => void,
    onMeshLoadProgress?: (loaded: number, total: number) => void
  ) {
    this.container = container;
    this.onSelectCallback = onSelect;
    this.onMeshLoadProgress = onMeshLoadProgress;

    this.placementsReady = loadPlacementsData().then((p) => {
      this.placements = p;
      return p;
    });

    this.scene = new THREE.Scene();
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(32, w / h, 5, 25000);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, stencil: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false;
    this.controls.maxPolarAngle = Math.PI * 0.55;
    this.controls.autoRotateSpeed = 60 / 24;
    this.controls.addEventListener('change', () => this.render());

    // Exact doooools lighting setup
    const SUN = 1.7;
    const ambInk = new THREE.AmbientLight(0xffffff, 1.45);
    const dirInk = new THREE.DirectionalLight(0xffffff, SUN);
    dirInk.position.set(-0.55, 0.85, 1);
    this.inkLights = [ambInk, dirInk];

    const hemi = new THREE.HemisphereLight(0xffffff, 0x6d6f6c, 1.6);
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(0.6, 1, 0.9);
    const fill = new THREE.DirectionalLight(0xffffff, 0.6);
    fill.position.set(-1, 0.4, -0.6);
    this.plainLights = [hemi, key, fill];

    this.scene.add(...this.inkLights, ...this.plainLights);

    // 2x1 toon ramp
    this.rampTex = new THREE.DataTexture(new Uint8Array([0, 255]), 2, 1, THREE.RedFormat);
    this.rampTex.minFilter = THREE.NearestFilter;
    this.rampTex.magFilter = THREE.NearestFilter;
    this.rampTex.generateMipmaps = false;
    this.rampTex.needsUpdate = true;

    const hullMat = (col: string, wPx: number, ring = false) =>
      new THREE.ShaderMaterial({
        uniforms: {
          uCol: { value: new THREE.Color(col) },
          uW: { value: wPx },
          uRes: this.resUniform,
        },
        vertexShader: `
          attribute vec3 hullNormal;
          uniform float uW;
          uniform vec2 uRes;
          void main() {
            vec4 c = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            vec2 d = (projectionMatrix * vec4(normalize(normalMatrix * hullNormal), 0.0)).xy;
            if (length(d) > 1e-6) c.xy += normalize(d) * uW * 2.0 / uRes * c.w;
            gl_Position = c;
          }
        `,
        fragmentShader: `
          uniform vec3 uCol;
          void main() {
            gl_FragColor = vec4(uCol, 1.0);
            #include <colorspace_fragment>
          }
        `,
        side: THREE.BackSide,
        ...(!ring && { polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 8 }),
        ...(ring && {
          depthTest: false,
          depthWrite: false,
          stencilWrite: true,
          stencilRef: 1,
          stencilFunc: THREE.NotEqualStencilFunc,
          stencilZPass: THREE.KeepStencilOp,
        }),
      });

    this.hulls = {
      ink: hullMat('#111111', 2.5, false),
      hover: hullMat('#111111', 4.0, false),
      ring: hullMat('#e8742f', 4.0, true),
      mask: new THREE.MeshBasicMaterial({
        colorWrite: false,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
        stencilWrite: true,
        stencilRef: 1,
        stencilFunc: THREE.AlwaysStencilFunc,
        stencilZPass: THREE.ReplaceStencilOp,
        stencilZFail: THREE.ReplaceStencilOp,
        stencilFail: THREE.ReplaceStencilOp,
      }),
    };

    this.creaseMat = new THREE.LineBasicMaterial({ color: '#111111' });
    this.creaseMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\n\tmvPosition.xyz -= normalize(mvPosition.xyz) * 0.5;\n\tgl_Position = projectionMatrix * mvPosition;'
      );
    };

    this.applyLookVisibility();
    this.bindEvents();

    this.resizeObs = new ResizeObserver(() => this.onResize());
    this.resizeObs.observe(container);
    this.onResize();
  }

  private bindEvents() {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointerup', this.onPointerUp);
    el.addEventListener('dblclick', this.onDblClick);
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerleave', this.onPointerLeave);
  }

  public setTheme(dark: boolean) {
    this.dark = dark;
    this.render();
  }

  public setLookMode(mode: LookMode) {
    if (this.lookMode === mode) return;
    this.lookMode = mode;
    this.applyLookVisibility();
    for (const m of this.mats.values()) m.dispose();
    this.mats.clear();
    this.recolorAll();
    this.render();
  }

  public setHwFinish(finish: HardwareFinish) {
    if (this.hwFinish === finish) return;
    this.hwFinish = finish;
    for (const [k, m] of [...this.mats.entries()]) {
      if (k.startsWith('hw:')) {
        m.dispose();
        this.mats.delete(k);
      }
    }
    this.recolorAll();
    this.render();
  }

  public setHideRoof(hide: boolean) {
    this.hideRoof = hide;
    this.arrangeUnits();
    this.refreshSelectionRing();
    this.render();
  }

  public setAutoRotate(spin: boolean) {
    this.autoRotate = spin;
    this.controls.autoRotate = spin;
    if (spin && !this.spinRaf) {
      this.lastSpinTime = performance.now();
      const tick = (now: number) => {
        if (!this.autoRotate) {
          this.spinRaf = 0;
          return;
        }
        const dt = Math.min(0.05, Math.max(0, now - this.lastSpinTime) / 1000);
        this.lastSpinTime = now;
        this.controls.update(dt);
        this.spinRaf = requestAnimationFrame(tick);
      };
      this.spinRaf = requestAnimationFrame(tick);
    }
  }

  public setExploded(val: boolean) {
    this.exploded = val;
    this.arrangeUnits();
    this.refreshSelectionRing();
    this.render();
  }

  public setOpenAll(val: boolean) {
    this.openAll = val;
    for (const u of this.units) {
      if (u.movers) {
        u.movers.forEach((m) => (m.open = val));
      } else if (u.travel > 0 || u.lid) {
        u.open = val;
      }
    }
    this.startGlide();
  }

  private pendingOpenLayer: { stackId: string; layerId: string } | null = null;

  public openLayerDrawers(stackId: string, layerId: string) {
    this.pendingOpenLayer = { stackId, layerId };
    let changed = false;
    for (const u of this.units) {
      if (u.stackId === stackId && u.layerId === layerId) {
        if (u.movers) {
          u.movers.forEach((m) => {
            if (!m.open) {
              m.open = true;
              changed = true;
            }
          });
        } else if (u.travel > 0 || u.lid) {
          if (!u.open) {
            u.open = true;
            changed = true;
          }
        }
      }
    }
    if (changed) this.startGlide();
  }

  public setCameraPreset(preset: 'iso' | 'front' | 'side' | 'back' | 'top' | 'reset') {
    const dirMap: Record<typeof preset, [number, number, number]> = {
      iso: V3_DIR,
      reset: V3_DIR,
      front: [0, 0.08, 1],
      side: [1, 0.12, 0.05],
      back: [0, 0.12, -1],
      top: [0, 1, 0.08],
    };
    this.aimCamera(dirMap[preset]);
  }

  private aimCamera(dirArr: [number, number, number]) {
    let minX = Infinity,
      minY = 0,
      minZ = Infinity,
      maxX = -Infinity,
      maxY = 120,
      maxZ = -Infinity;

    for (const u of this.units) {
      if (!u.g.visible) continue;
      minX = Math.min(minX, u.x - u.w / 2);
      maxX = Math.max(maxX, u.x + u.w / 2);
      maxY = Math.max(maxY, u.g.position.y + u.h + (u.roof ? 18 : 0));
      minZ = Math.min(minZ, -u.d);
      maxZ = Math.max(maxZ, 20);
    }
    if (!Number.isFinite(minX)) {
      minX = -165;
      maxX = 165;
      minZ = -190;
      maxZ = 20;
    }

    const w = maxX - minX;
    const h = Math.max(100, maxY - minY);
    const d = maxZ - minZ;
    this.stackSize = { w, d, h };
    const target = new THREE.Vector3((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    this.stackCenter.copy(target);

    const radius = Math.hypot(w, h, d) / 2;
    const halfFovDeg = Math.min(
      this.camera.fov / 2,
      (Math.atan(Math.tan((this.camera.fov * Math.PI) / 360) * this.camera.aspect) * 180) / Math.PI
    );
    const dir = new THREE.Vector3(...dirArr).normalize();
    const dist = (radius * 1.14) / Math.sin((halfFovDeg * Math.PI) / 180);
    this.camera.position.copy(target).addScaledVector(dir, dist);
    this.controls.target.copy(target);
    this.controls.update();
    this.render();
  }

  public updateSelection(selection: SelectionTarget | null) {
    this.currentSelection = selection;
    this.refreshSelectionRing();
    this.render();
  }

  private applyLookVisibility() {
    const isInk = this.lookMode !== 'plain';
    this.inkLights.forEach((l) => (l.visible = isInk));
    this.plainLights.forEach((l) => (l.visible = !isInk));
    this.hulls.ink.visible = isInk;
    this.creaseMat.visible = isInk;
    this.updateShadowLook();
  }

  private updateShadowLook() {
    const isInk = this.lookMode !== 'plain';
    for (const s of this.shadows) {
      if (s.userData.shadowKind === 'soft') s.visible = !isInk;
      else if (s.userData.shadowKind === 'hard') s.visible = this.lookMode === 'ink';
      else if (s.userData.shadowKind === 'dot') s.visible = this.lookMode === 'halftone';
    }
  }

  private getMaterial(role: RoleKey, cfgColors?: Partial<PaletteColors> | null, hi = false): THREE.Material {
    const pal: PaletteColors = {
      ...(this.currentProject?.palette || {
        shell: '#D4D6D3',
        interior: '#3A3D3F',
        accent: '#E8742F',
        label: '#F4F1EA',
        labelText: '#1F1F1F',
        tpu: '#1F1F1F',
      }),
      ...(cfgColors || {}),
    };
    const isHw = role === 'hardware';
    let hex = pal.shell;
    if (isHw) hex = HW_COLORS[this.hwFinish];
    else if (role === 'caster') hex = '#2a2c2e';
    else if (role === 'interior') hex = pal.interior;
    else if (role === 'accent') hex = pal.accent;
    else if (role === 'label') hex = pal.label;
    else if (role === 'tpu') hex = pal.tpu;

    const k = `${isHw ? 'hw:' : ''}${this.lookMode}:${hex}:${hi ? '1' : '0'}`;
    if (this.mats.has(k)) return this.mats.get(k)!;

    const hiCol = new THREE.Color('#e8742f');
    const col = hi ? new THREE.Color(hex).lerp(hiCol, 0.5) : new THREE.Color(hex);
    const SUN = 1.7;

    let mat: THREE.Material;
    if (this.lookMode === 'plain') {
      const m = new THREE.MeshStandardMaterial({
        color: col,
        roughness: isHw ? 0.4 : 0.72,
        metalness: isHw ? 0.5 : 0,
        side: THREE.DoubleSide,
      });
      if (hi) {
        m.emissive = hiCol;
        m.emissiveIntensity = 0.18;
      }
      mat = m;
    } else if (this.lookMode === 'halftone') {
      const m = new THREE.MeshLambertMaterial({ color: col, side: THREE.DoubleSide });
      const pxU = this.pxUniform;
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uPx = pxU;
        sh.fragmentShader =
          'uniform float uPx;\n' +
          sh.fragmentShader.replace(
            '#include <opaque_fragment>',
            `{
              float nl = clamp(dot(reflectedLight.directDiffuse, vec3(1.0)) / (${(SUN / Math.PI).toFixed(4)} * max(dot(diffuseColor.rgb, vec3(1.0)), 1e-4)), 0.0, 1.0);
              float cell = 6.0 * uPx, aa = 0.75 / cell;
              float d = length(fract(mat2(0.7071, 0.7071, -0.7071, 0.7071) * gl_FragCoord.xy / cell) - 0.5);
              float grain = fract(sin(dot(floor(gl_FragCoord.xy / (2.0 * uPx)), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
              vec3 fill = diffuseColor.rgb * (1.0 + 0.08 * grain);
              if (dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)) > 0.08) {
                float r = 0.56 * sqrt(clamp((1.0 - nl - 0.3) / 0.7, 0.0, 1.0));
                outgoingLight = mix(fill, vec3(0.0056), 0.85 * (1.0 - smoothstep(r - aa, r + aa, d)));
              } else {
                float r = 0.42 * sqrt(clamp((nl - 0.2) / 0.8, 0.0, 1.0));
                outgoingLight = mix(fill, vec3(0.62, 0.6, 0.55), 0.6 * (1.0 - smoothstep(r - aa, r + aa, d)));
              }
            }
            #include <opaque_fragment>`
          );
      };
      m.customProgramCacheKey = () => 'halftone';
      mat = m;
    } else {
      const m = new THREE.MeshToonMaterial({
        color: col,
        gradientMap: this.rampTex,
        side: THREE.DoubleSide,
      });
      const pxU = this.pxUniform;
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uPx = pxU;
        sh.fragmentShader =
          'uniform float uPx;\n' +
          sh.fragmentShader.replace(
            '#include <opaque_fragment>',
            `if (dot(reflectedLight.directDiffuse, vec3(1.0)) < ${(SUN / Math.PI / 2).toFixed(3)} * max(dot(diffuseColor.rgb, vec3(1.0)), 1e-4))
              outgoingLight = mix(outgoingLight, vec3(0.0056), 0.28 * step(0.78, fract((gl_FragCoord.x + gl_FragCoord.y) / (7.0 * uPx))));
            #include <opaque_fragment>`
          );
      };
      m.customProgramCacheKey = () => 'encre';
      mat = m;
    }
    this.mats.set(k, mat);
    return mat;
  }

  private painted(geo: THREE.BufferGeometry, role: RoleKey, cfgColors?: Partial<PaletteColors> | null): THREE.Mesh {
    const m = new THREE.Mesh(geo, this.getMaterial(role, cfgColors, false));
    m.userData.role = role;
    m.userData.cfgColors = cfgColors || null;
    return m;
  }

  private hullNormals(geo: THREE.BufferGeometry) {
    if (geo.attributes.hullNormal) return;
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const P = geo.attributes.position,
      N = geo.attributes.normal;
    if (!P || !N) return;
    const n = P.count;
    const key = new Array<string>(n);
    const sum = new Map<string, [number, number, number]>();
    const out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const k = (key[i] = `${Math.round(P.getX(i) * 20)},${Math.round(P.getY(i) * 20)},${Math.round(P.getZ(i) * 20)}`);
      let a = sum.get(k);
      if (!a) sum.set(k, (a = [0, 0, 0]));
      a[0] += N.getX(i);
      a[1] += N.getY(i);
      a[2] += N.getZ(i);
    }
    for (let i = 0; i < n; i++) {
      const a = sum.get(key[i])!;
      const l = Math.hypot(a[0], a[1], a[2]) || 1;
      out[i * 3] = a[0] / l;
      out[i * 3 + 1] = a[1] / l;
      out[i * 3 + 2] = a[2] / l;
    }
    if (!geo.index) {
      const p = P.array as Float32Array;
      for (let t = 0; t + 2 < n; t += 3) {
        const a = t * 3,
          b = a + 3,
          c = a + 6;
        const ux = p[b] - p[a],
          uy = p[b + 1] - p[a + 1],
          uz = p[b + 2] - p[a + 2];
        const vx = p[c] - p[a],
          vy = p[c + 1] - p[a + 1],
          vz = p[c + 2] - p[a + 2];
        const x = uy * vz - uz * vy,
          y = uz * vx - ux * vz,
          z = ux * vy - uy * vx;
        const wx = vx - ux,
          wy = vy - uy,
          wz = vz - uz;
        if (
          x * x + y * y + z * z >=
          Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz, wx * wx + wy * wy + wz * wz)
        )
          continue;
        const mx = out[a] + out[b] + out[c],
          my = out[a + 1] + out[b + 1] + out[c + 1],
          mz = out[a + 2] + out[b + 2] + out[c + 2];
        const l = Math.hypot(mx, my, mz);
        if (l) {
          for (const i of [a, b, c]) {
            out[i] = mx / l;
            out[i + 1] = my / l;
            out[i + 2] = mz / l;
          }
        }
      }
    }
    geo.setAttribute('hullNormal', new THREE.BufferAttribute(out, 3));
  }

  private creaseLines(geo: THREE.BufferGeometry): THREE.BufferGeometry {
    if (geo.userData.ink) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(geo.userData.ink, 3));
      return g;
    }
    const P = geo.attributes.position,
      I = geo.index;
    const n = I ? I.count : P.count;
    const cos = Math.cos((30 * Math.PI) / 180);
    const at = (i: number, v: THREE.Vector3) => {
      const j = I ? I.getX(i) : i;
      return v.set(P.getX(j), P.getY(j), P.getZ(j));
    };
    const key = (v: THREE.Vector3) => `${Math.round(v.x * 100)},${Math.round(v.y * 100)},${Math.round(v.z * 100)}`;
    const edges = new Map<string, { n: THREE.Vector3; p: THREE.Vector3; q: THREE.Vector3; o: THREE.Vector3; c: number; m?: THREE.Vector3; r?: THREE.Vector3 }>();
    const out: number[] = [];
    const a = new THREE.Vector3(),
      b = new THREE.Vector3(),
      c = new THREE.Vector3(),
      u = new THREE.Vector3(),
      w = new THREE.Vector3();
    for (let f = 0; f + 2 < n; f += 3) {
      at(f, a);
      at(f + 1, b);
      at(f + 2, c);
      const nrm = u.subVectors(b, a).cross(w.subVectors(c, a));
      const area = nrm.length() / 2;
      if (area < 0.05) continue;
      nrm.divideScalar(area * 2);
      const vs = [a.clone(), b.clone(), c.clone()];
      const ks = vs.map(key);
      const nn = nrm.clone();
      for (let e = 0; e < 3; e++) {
        const k1 = ks[e],
          k2 = ks[(e + 1) % 3];
        if (k1 === k2) continue;
        const id = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
        const x = edges.get(id);
        if (!x) edges.set(id, { n: nn, p: vs[e], q: vs[(e + 1) % 3], o: vs[(e + 2) % 3], c: 1 });
        else if (++x.c === 2) {
          x.m = nn;
          x.r = vs[(e + 2) % 3];
        }
      }
    }
    const off = (nv: THREE.Vector3, o: THREE.Vector3, p: THREE.Vector3) =>
      Math.abs(nv.x * (o.x - p.x) + nv.y * (o.y - p.y) + nv.z * (o.z - p.z));
    for (const x of edges.values()) {
      if (x.c === 2 && x.m && x.r && x.n.dot(x.m) < cos && Math.min(off(x.n, x.r, x.p), off(x.m, x.o, x.p)) > 0.2) {
        out.push(x.p.x, x.p.y, x.p.z, x.q.x, x.q.y, x.q.z);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
    return g;
  }

  private ensureInked = (o: THREE.Object3D) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.userData.hull || m.userData.hullMesh || !m.userData.role || m.userData.labelText || !m.geometry.attributes.position) {
      return;
    }
    this.hullNormals(m.geometry);
    const h = new THREE.Mesh(m.geometry, this.hulls.ink);
    h.raycast = () => {};
    h.userData.hull = true;
    m.add(h);
    m.userData.hullMesh = h;

    let eg = this.creases.get(m.geometry);
    if (!eg) {
      eg = this.creaseLines(m.geometry);
      this.creases.set(m.geometry, eg);
    }
    const l = new THREE.LineSegments(eg, this.creaseMat);
    l.raycast = () => {};
    l.userData.hull = true;
    m.add(l);
  };

  private recolorAll() {
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.userData.hull || !m.userData.role) return;
      if (m.userData.labelText) return;
      m.material = this.getMaterial(m.userData.role as RoleKey, m.userData.cfgColors, false);
    });
    this.relabelAll();
  }

  private clearSceneModels() {
    for (const o of this.markRings) {
      if (o.parent) o.parent.remove(o);
    }
    this.markRings = [];
    for (const lb of this.labelBindings) {
      if (lb.overlay) {
        if (lb.overlay.parent) lb.overlay.parent.remove(lb.overlay);
        lb.overlay.geometry.dispose();
        const mat = lb.overlay.material as THREE.MeshBasicMaterial;
        mat.map?.dispose();
        mat.dispose();
      }
    }
    this.labelBindings = [];

    for (const u of this.units) {
      this.scene.remove(u.g);
      u.g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.userData.ownGeo && m.geometry) m.geometry.dispose();
        if (m.userData.ownMat && m.material) {
          const mat = m.material as THREE.MeshBasicMaterial;
          mat.map?.dispose();
          mat.dispose();
        }
      });
    }
    for (const sh of this.shadows) this.scene.remove(sh);
    for (const sm of this.shadowMats) sm.dispose();
    this.units = [];
    this.shadows = [];
    this.shadowMats = [];
  }

  public async rebuild(project: VaultProject, selection?: SelectionTarget) {
    const prevKey = this.structureKey;
    const newKey = JSON.stringify({
      stacks: project.stacks.map((s) => ({
        ...s,
        paletteOverride: undefined,
        layers: s.layers.map((l) => ({
          ...l,
          boxes: l.boxes?.map((b) => ({ ...b, labelText: '' })),
          boxesLeft: l.boxesLeft?.map((b) => ({ ...b, labelText: '' })),
          boxesRight: l.boxesRight?.map((b) => ({ ...b, labelText: '' })),
          leftModules: l.leftModules?.map((sm) => ({
            ...sm,
            labelText: '',
            boxes: sm.boxes?.map((b) => ({ ...b, labelText: '' })),
          })),
          rightModules: l.rightModules?.map((sm) => ({
            ...sm,
            labelText: '',
            boxes: sm.boxes?.map((b) => ({ ...b, labelText: '' })),
          })),
          labelText: '',
        })),
      })),
    });

    this.currentProject = project;
    if (selection) this.currentSelection = selection;

    // Fast path: only palette or label text changed -> no geometry/worker rebuild needed!
    if (prevKey === newKey && this.units.length > 0) {
      this.syncDynamicTextAndColors(project);
      this.recolorAll();
      this.refreshSelectionRing();
      this.render();
      return;
    }

    this.structureKey = newKey;
    const version = ++this.rebuildVersion;
    if (this.abortCtrl) this.abortCtrl.abort();
    this.abortCtrl = new AbortController();

    const P = this.placements || (await this.placementsReady);
    if (version !== this.rebuildVersion) return;

    // Preserve open states by stackId+layerId+target
    const openState = new Map<string, { open: boolean; t: number; movers?: Record<string, { open: boolean; t: number }> }>();
    for (const u of this.units) {
      const uk = `${u.stackId}:${u.layerId}:${u.target.column || ''}:${u.target.subIndex ?? ''}`;
      if (u.movers) {
        const mv: Record<string, { open: boolean; t: number }> = {};
        u.movers.forEach((m) => (mv[m.id] = { open: m.open, t: m.t }));
        openState.set(uk, { open: false, t: 0, movers: mv });
      } else {
        openState.set(uk, { open: u.open, t: u.t });
      }
    }

    this.clearSceneModels();

    const stackCount = project.stacks.length;
    const stackGap = 110;
    const widths = project.stacks.map((s) => WIDTH_MM[s.widthFamily]);
    const totalSpan = widths.reduce((a, b) => a + b, 0) + Math.max(0, stackCount - 1) * stackGap;
    let curX = -totalSpan / 2;

    project.stacks.forEach((stack, sIdx) => {
      const centerX = curX + widths[sIdx] / 2;
      curX += widths[sIdx] + stackGap;
      this.buildStack(stack, centerX, P, openState);
    });

    this.arrangeUnits();
    this.scene.traverse(this.ensureInked);
    this.refreshSelectionRing();

    if (this.pendingOpenLayer) {
      const target = this.pendingOpenLayer;
      this.pendingOpenLayer = null;
      for (const u of this.units) {
        if (u.stackId === target.stackId && u.layerId === target.layerId) {
          if (u.movers) u.movers.forEach((m) => (m.open = true));
          else if (u.travel > 0 || u.lid) u.open = true;
        }
      }
    }

    const needsGlide = this.units.some((u) =>
      u.movers
        ? u.movers.some((m) => (m.open && m.t < 0.99) || (!m.open && m.t > 0.01))
        : (u.open && u.t < 0.99) || (!u.open && u.t > 0.01)
    );
    if (needsGlide) this.startGlide();

    if (!this.framed) {
      this.framed = true;
      this.aimCamera(V3_DIR);
    } else {
      this.render();
    }

    // Stream real STLs asynchronously via meshoptimizer workers
    this.hydrateRealParts(version, this.abortCtrl.signal, P);
  }

  private syncDynamicTextAndColors(project: VaultProject) {
    const findLayer = (stackId: string, layerId: string) => {
      const st = project.stacks.find((s) => s.id === stackId);
      const ly = st?.layers.find((l) => l.id === layerId);
      return { st, ly };
    };
    for (const u of this.units) {
      const { st, ly } = findLayer(u.stackId, u.layerId);
      if (!st) continue;
      u.cfgColors = st.paletteOverride || null;
      u.g.traverse((o) => {
        if (o.userData.role) o.userData.cfgColors = u.cfgColors;
      });
      if (!ly) continue;
      if (ly.layout === 'whole') {
        if (ly.kind === 'drawer') {
          if (u.movers) {
            u.movers.forEach((m, i) => {
              const bx = ly.boxes?.[i];
              if (bx) m.boxSpec = boxSpecForRawUnit(bx);
            });
          } else if (ly.boxes?.[0]) {
            u.boxSpec = boxSpecForRawUnit(ly.boxes[0]);
            u.labelTextStr = ly.boxes[0].labelText || '';
            u.labelEnabled = ly.boxes[0].labelEnabled !== false;
          }
        } else {
          u.labelTextStr = ly.labelText || '';
          u.labelEnabled = ly.labelEnabled !== false;
        }
      } else if (ly.layout === 'l2' || ly.layout === 'xl2') {
        if (u.movers) {
          u.movers.forEach((m) => {
            const arr = m.side === 'left' ? ly.boxesLeft : ly.boxesRight;
            const dIdx = parseInt(m.id.replace(/^(left|right)/, ''), 10) || 0;
            const bx = arr?.[dIdx] || arr?.[0];
            if (bx) m.boxSpec = boxSpecForRawUnit(bx);
          });
        }
      } else if (ly.layout === 'split' && u.target.column && u.target.subIndex != null) {
        const sub = (u.target.column === 'left' ? ly.leftModules : ly.rightModules)?.[u.target.subIndex];
        if (sub) {
          if (sub.kind === 'drawer' && sub.boxes?.[0]) {
            u.boxSpec = boxSpecForRawUnit(sub.boxes[0]);
            u.labelTextStr = sub.boxes[0].labelText || '';
            u.labelEnabled = sub.boxes[0].labelEnabled !== false;
          } else {
            u.labelTextStr = sub.labelText || '';
            u.labelEnabled = sub.labelEnabled !== false;
          }
        }
      }
    }
  }

  private buildStack(
    stack: StackConfig,
    offsetX: number,
    P: PlacementsData,
    openState: Map<string, { open: boolean; t: number; movers?: Record<string, { open: boolean; t: number }> }>
  ) {
    const fam = stack.widthFamily;
    const bw = WIDTH_MM[fam];
    const bd = DEPTH_MM[stack.depth];
    const rise = (kind: string, h: number) =>
      kind === 'drawer' ? P.stack.first + P.stack.per_level * (h - 1) : P.stack.case?.rise?.[String(h)] || 66.4;

    let y = 0;
    const wallMountActive = !!stack.wallMount && !stack.backbone && stack.roof !== 'under_table';
    const baseMode = stack.roof === 'under_table' || wallMountActive ? 'none' : stack.base;
    const wheels = baseMode === 'wheels';
    const casters = baseMode === 'casters';
    const feet = wheels;

    if (baseMode !== 'none') {
      const sp = P.units[`stack|${fam}|${stack.depth}`];
      if (sp?.floor) {
        const f = sp.floor;
        const lift = casters
          ? -f.base + CASTER_H
          : -Math.min(f.base, wheels && f.wheels != null ? f.wheels : 0, feet && f.foot != null ? f.foot : 0);
        const rawParts = sp.parts || [];
        const keptParts = this.filterStackParts(rawParts, wheels, feet);
        const filteredParts = this.toFilteredParts(keptParts);
        const filteredBolts = this.filterMatchingBolts(rawParts, sp.hardware || [], keptParts);

        const baseTarget: SelectionTarget = { stackId: stack.id, layerId: stack.layers[0]?.id || '' };
        const baseUnit = this.createUnitRuntime({
          stack,
          layerId: '__base__',
          target: baseTarget,
          name: `${fam}${stack.depth} Base`,
          key: `stack|${fam}|${stack.depth}`,
          level: -1,
          x: offsetX,
          y: lift,
          w: bw,
          d: bd,
          h: 0,
          stackBase: true,
          drawer: false,
          pl: sp,
          filteredParts,
          filteredBolts,
        });
        if (casters) {
          const holes = sp.casters
            ? sp.casters.map((c) => (Array.isArray(c) ? { at: c } : c))
            : [
                [-1, -1],
                [1, -1],
                [-1, 1],
                [1, 1],
              ].map(([sx, sz]) => ({
                at: [sx * (bw / 2 - 30), f.base, sz < 0 ? -30 : -(bd - 30)] as [number, number, number],
              }));
          holes.forEach((h) => baseUnit.g.add(this.buildCasterMesh(h, P)));
        }
        this.units.push(baseUnit);
        y = lift;
      } else {
        y = 52.2;
      }
    }

    const baseBottom = baseMode !== 'none' ? y - 52.2 : null;
    const levelAt: { y: number; f: number; drawer: boolean }[] = [];

    stack.layers.forEach((layer, i) => {
      const isTop = i === stack.layers.length - 1;
      const effH = fam === 'XL' ? 1 : layer.height;
      const lvRise = rise(layer.kind, effH);
      levelAt.push({ y, f: effH, drawer: layer.kind === 'drawer' });

      if (layer.layout === 'split' && (fam === 'L' || fam === 'XL')) {
        const leftFam: 'S' = 'S';
        const rightFam: 'S' | 'M' = fam === 'L' ? 'S' : 'M';
        const leftW = WIDTH_MM[leftFam];
        const rightW = WIDTH_MM[rightFam];
        const colDefs: { mods: typeof layer.leftModules; colFam: 'S' | 'M'; colW: number; colX: number; side: 'left' | 'right' }[] = [
          { mods: layer.leftModules || [], colFam: leftFam, colW: leftW, colX: offsetX - bw / 2 + leftW / 2, side: 'left' },
          { mods: layer.rightModules || [], colFam: rightFam, colW: rightW, colX: offsetX + bw / 2 - rightW / 2, side: 'right' },
        ];
        for (const col of colDefs) {
          let cy = y;
          col.mods?.forEach((sub, sIdx) => {
            const subType = sub.kind === 'sustainer' ? 'case' : 'drawer';
            const sh = sub.height;
            const uKey = `${subType}|${col.colFam}|${stack.depth}|${sh}`;
            const pl = P.units[uKey];
            const ur = this.buildSubOrWholeUnit({
              stack,
              layerId: layer.id,
              target: { stackId: stack.id, layerId: layer.id, column: col.side, subIndex: sIdx },
              name: `${col.colFam}${stack.depth} ${sub.kind}`,
              key: uKey,
              level: i,
              x: col.colX,
              y: cy,
              w: col.colW,
              d: bd,
              h: rise(sub.kind, sh),
              unitH: sh,
              fam: col.colFam,
              kind: sub.kind,
              boxes: sub.boxes || [],
              sustainerType: sub.sustainerType || 'flat',
              labelEnabled: sub.labelEnabled !== false,
              labelText: sub.labelText || '',
              wallMount: wallMountActive,
              P,
              pl,
              openState,
            });
            if (ur) this.units.push(ur);
            cy += rise(sub.kind, sh);
          });
        }
      } else if ((layer.layout === 'l2' && fam === 'L') || (layer.layout === 'xl2' && fam === 'XL')) {
        const twinFam = layer.layout === 'l2' ? 'L2' : 'XL2';
        const uKey = `drawer|${twinFam}|${stack.depth}|${effH}`;
        const pl = P.units[uKey];
        const ur = this.buildTwinUnit({
          stack,
          layer,
          target: { stackId: stack.id, layerId: layer.id },
          key: uKey,
          level: i,
          x: offsetX,
          y,
          w: bw,
          d: bd,
          h: lvRise,
          unitH: effH,
          P,
          pl,
          openState,
        });
        if (ur) this.units.push(ur);
      } else {
        const uType = layer.kind === 'sustainer' ? 'case' : 'drawer';
        const uKey = `${uType}|${fam}|${stack.depth}|${effH}`;
        const pl = P.units[uKey];
        const ur = this.buildSubOrWholeUnit({
          stack,
          layerId: layer.id,
          target: { stackId: stack.id, layerId: layer.id },
          name: `${fam}${stack.depth} ${layer.kind}`,
          key: uKey,
          level: i,
          x: offsetX,
          y,
          w: bw,
          d: bd,
          h: lvRise,
          unitH: effH,
          fam,
          kind: layer.kind,
          boxes: layer.boxes || [],
          sustainerType: layer.sustainerType || 'flat',
          labelEnabled: layer.labelEnabled !== false,
          labelText: layer.labelText || '',
          wallMount: wallMountActive,
          P,
          pl,
          openState,
        });
        if (ur) {
          this.units.push(ur);
          // Case lid-attached roof? Only add roof separately if not sustainer OR attached to top sustainer lid!
        }
      }

      if (isTop && stack.roof !== 'none') {
        const rk = ROOF_KEY_MAP[stack.roof] || 'grid';
        const tryKeys =
          layer.layout === 'l2'
            ? [`roof|L2|${stack.depth}|${rk}`, `roof|L|${stack.depth}|${rk}`]
            : layer.layout === 'xl2'
            ? [`roof|XL2|${stack.depth}|${rk}`, `roof|XL|${stack.depth}|${rk}`]
            : [`roof|${fam}|${stack.depth}|${rk}`];
        if (rk === 'heavy' && fam === 'XL') tryKeys.unshift(`roof|${fam}|${stack.depth}|heavycut`);
        let rKey = tryKeys.find((k) => P.units[k]);
        if (!rKey && rk === 'heavy') rKey = `roof|${fam}|${stack.depth}|heavy`;
        const rp = rKey ? P.units[rKey] : undefined;
        if (rp) {
          const rawParts = rp.parts || [];
          const keptParts = this.filterRoofParts(rawParts, stack.roof === 'grid' ? stack.topHandle : 'none');
          const filteredParts = this.toFilteredParts(keptParts);
          const filteredBolts = this.filterMatchingBolts(rawParts, rp.hardware || [], keptParts);
          const parentTop = this.units[this.units.length - 1];
          const roofUnit = this.createUnitRuntime({
            stack,
            layerId: layer.id,
            target: { stackId: stack.id, layerId: layer.id },
            name: `${fam}${stack.depth} Roof`,
            key: rKey!,
            level: i + 1,
            x: offsetX,
            y: y + lvRise,
            w: bw,
            d: bd,
            h: 14.8,
            roof: true,
            drawer: false,
            pl: rp,
            filteredParts,
            filteredBolts,
          });
          if (parentTop && parentTop.lid && !parentTop.roof && layer.layout === 'whole') {
            roofUnit.on = parentTop;
            parentTop.lid.add(roofUnit.g);
          }
          this.units.push(roofUnit);
        }
      }
      y += lvRise;
    });

    // Backbone column at the back if enabled
    if (stack.backbone && levelAt.length > 0) {
      this.buildBackboneUnit(stack, offsetX, bw, bd, baseBottom, levelAt, P);
    }

    // Ground shadows (Soft for Plain, Hard / Dot for Ink / Halftone)
    const maxDim = Math.max(bw, bd, y);
    const shOff = maxDim * 0.06;

    const hardMat = new THREE.MeshBasicMaterial({ color: 0x000000, opacity: 0.18, transparent: true, depthWrite: false });
    const hardMesh = new THREE.Mesh(new THREE.PlaneGeometry(bw, bd), hardMat);
    hardMesh.rotation.x = -Math.PI / 2;
    hardMesh.position.set(offsetX + shOff, 0, -bd / 2 - shOff);
    hardMesh.renderOrder = -1;
    hardMesh.userData.shadowKind = 'hard';
    hardMesh.raycast = () => {};

    const dotMat = hardMat.clone();
    const pxU = this.pxUniform;
    dotMat.onBeforeCompile = (sh) => {
      sh.uniforms.uPx = pxU;
      sh.fragmentShader =
        'uniform float uPx;\n' +
        sh.fragmentShader.replace(
          '#include <opaque_fragment>',
          `{ vec2 q = mat2(0.7071, 0.7071, -0.7071, 0.7071) * gl_FragCoord.xy / (5.0 * uPx); if (length(fract(q) - 0.5) > 0.36) discard; }
          #include <opaque_fragment>`
        );
    };
    dotMat.customProgramCacheKey = () => 'dotshadow';
    const dotMesh = new THREE.Mesh(hardMesh.geometry, dotMat);
    dotMesh.rotation.copy(hardMesh.rotation);
    dotMesh.position.copy(hardMesh.position);
    dotMesh.renderOrder = -1;
    dotMesh.userData.shadowKind = 'dot';
    dotMesh.raycast = () => {};

    const shc = document.createElement('canvas');
    shc.width = shc.height = 128;
    const shx = shc.getContext('2d')!;
    const shg = shx.createRadialGradient(64, 64, 0, 64, 64, 64);
    shg.addColorStop(0, 'rgba(0,0,0,0.3)');
    shg.addColorStop(0.6, 'rgba(0,0,0,0.18)');
    shg.addColorStop(1, 'rgba(0,0,0,0)');
    shx.fillStyle = shg;
    shx.fillRect(0, 0, 128, 128);
    const softTex = new THREE.CanvasTexture(shc);
    const softMat = new THREE.MeshBasicMaterial({ map: softTex, transparent: true, depthWrite: false });
    const softMesh = new THREE.Mesh(new THREE.PlaneGeometry(bw * 1.35 + 40, bd * 1.35 + 40), softMat);
    softMesh.rotation.x = -Math.PI / 2;
    softMesh.position.set(offsetX, 0, -bd / 2);
    softMesh.renderOrder = -1;
    softMesh.userData.shadowKind = 'soft';
    softMesh.raycast = () => {};

    this.scene.add(hardMesh, dotMesh, softMesh);
    this.shadows.push(hardMesh, dotMesh, softMesh);
    this.shadowMats.push(hardMat, dotMat, softMat);
    this.updateShadowLook();
  }

  private buildCasterMesh(hole: { at: [number, number, number]; axis?: [number, number, number] }, P: PlacementsData): THREE.Group {
    const c = new THREE.Group();
    c.position.set(...hole.at);
    if (hole.axis) {
      c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...hole.axis).normalize());
    }
    const add = (geo: THREE.BufferGeometry, role: RoleKey, x: number, y: number, z: number) => {
      const m = this.painted(geo, role, null);
      m.position.set(x, y, z);
      m.userData.ownGeo = true;
      c.add(m);
    };
    add(new THREE.CylinderGeometry(18, 18, 3, 32), 'hardware', 0, -1.5, 0);
    add(new THREE.CylinderGeometry(20, 20, 6, 32), 'hardware', 0, -6, 0);
    add(new THREE.BoxGeometry(28, 3, 34), 'hardware', 0, -10.5, -6);
    for (const sx of [-1, 1]) add(new THREE.BoxGeometry(2.5, 38, 22), 'hardware', sx * 12.25, -29, -12);
    add(new THREE.CylinderGeometry(25, 25, 20, 40).rotateZ(Math.PI / 2), 'caster', 0, -CASTER_H + 25, -15);
    const bg = this.getHwGeom('M8x25 rod', P);
    if (bg) {
      const b = this.painted(bg, 'hardware', null);
      b.rotation.x = Math.PI;
      c.add(b);
    }
    return c;
  }

  private filterStackParts(rawParts: PlacementPartTuple[], wheels: boolean, feet: boolean): PlacementPartTuple[] {
    const hasWholeBase = rawParts.some(([p]) => /Base Whole\.stl$/i.test(p));
    return rawParts.filter(([p]) => {
      if (hasWholeBase && /Base Part \d+\.stl$/i.test(p)) return false;
      if (/Wheels\//i.test(p) && !wheels) return false;
      if (/Feet\//i.test(p) && !feet) return false;
      return true;
    });
  }

  private filterRoofParts(rawParts: PlacementPartTuple[], topHandle: string): PlacementPartTuple[] {
    const hasWholeRoof = rawParts.some(([p]) => /Roof Whole\.stl$/i.test(p));
    return rawParts.filter(([p]) => {
      if (hasWholeRoof && /Roof Part \d+\.stl$/i.test(p)) return false;
      if (/Taller Top Handle/i.test(p)) return topHandle === 'taller';
      if (/Top Handle \(Turn On Supports\)/i.test(p)) return topHandle === 'standard' || topHandle === 'taller';
      return true;
    });
  }

  private toFilteredParts(kept: PlacementPartTuple[]): FilteredPart[] {
    return kept.map(([path, r, group, m, o]) => ({
      path,
      role: mapDooooolsRole(r, path),
      group,
      m,
      piece: o?.piece,
      joint: o?.joint,
      guide: o?.guide,
      mvId: o?.drawer != null ? `${o.side || ''}${o.drawer}` : null,
      side: o?.side === 'left' || o?.side === 'right' ? o.side : null,
      drawerIdx: o?.drawer ?? null,
    }));
  }

  private filterMatchingBolts(
    rawParts: PlacementPartTuple[],
    rawBolts: PlacementHardwareTuple[],
    keptParts: PlacementPartTuple[]
  ): FilteredBolt[] {
    const keptSet = new Set(keptParts);
    const out: FilteredBolt[] = [];
    for (const [spec, group, m, o] of rawBolts) {
      const q = rawParts[o.part];
      if (q && keptSet.has(q)) {
        out.push({
          spec,
          role: 'hardware',
          group,
          m,
          path: q[0],
          joint: q[4]?.joint,
          mvId: q[4]?.drawer != null ? `${q[4].side || ''}${q[4].drawer}` : null,
          side: q[4]?.side === 'left' || q[4]?.side === 'right' ? q[4].side : null,
        });
      }
    }
    return out;
  }

  private buildSubOrWholeUnit(opts: {
    stack: StackConfig;
    layerId: string;
    target: SelectionTarget;
    name: string;
    key: string;
    level: number;
    x: number;
    y: number;
    w: number;
    d: number;
    h: number;
    unitH: number;
    fam: 'S' | 'M' | 'L' | 'XL';
    kind: 'drawer' | 'sustainer';
    boxes: DrawerBoxConfig[];
    sustainerType: string;
    labelEnabled: boolean;
    labelText: string;
    wallMount: boolean;
    P: PlacementsData;
    pl?: PlacementUnit;
    openState: Map<string, { open: boolean; t: number; movers?: Record<string, { open: boolean; t: number }> }>;
  }): UnitRuntime | null {
    const { stack, P, pl, kind, boxes, sustainerType, unitH, fam } = opts;
    if (!pl) return null;

    let rawParts = [...(pl.parts || [])];
    let rawBolts = [...(pl.hardware || [])];
    let motion = pl.motion;
    type ActiveLayoutDrawer = { drawer: number; h: number; level: number; open: MotionStep[] };
    let activeLayoutDrawers: ActiveLayoutDrawer[] = [];

    const layoutKey = boxes.map((b) => b.height).join(',');
    const lay = kind === 'drawer' && pl.layouts ? pl.layouts[layoutKey] || null : null;
    if (lay) {
      const keep = rawParts
        .map((q, i) => [q, i] as const)
        .filter(([q]) => q[2] !== 'drawer');
      const idxMap = new Map<number, number>();
      keep.forEach(([, oldIdx], newIdx) => idxMap.set(oldIdx, newIdx));

      const movedBolts: PlacementHardwareTuple[] = [];
      for (const b of rawBolts) {
        if (idxMap.has(b[3].part)) {
          movedBolts.push([b[0], b[1], b[2], { ...b[3], part: idxMap.get(b[3].part)! }]);
        }
      }
      for (const b of lay.hardware || []) {
        movedBolts.push([b[0], b[1], b[2], { ...b[3], part: b[3].part + keep.length }]);
      }
      rawParts = [...keep.map(([q]) => q), ...lay.parts];
      rawBolts = movedBolts;
      if (lay.motion) motion = lay.motion;
      activeLayoutDrawers = (lay as unknown as { drawers?: ActiveLayoutDrawer[] }).drawers || [];
    }

    // Wall mount cleats & plate if enabled
    if (opts.wallMount && P.units[`wall|${fam}|${unitH}`]) {
      const wp = P.units[`wall|${fam}|${unitH}`];
      const back = -(opts.d - 10);
      for (const [p, r, g, m, o] of wp.parts || []) {
        rawParts.push([p, r, g, m.map((v, k) => (k === 11 ? v + back : v)), o]);
      }
    }

    // Sustainer Gridfinity baseplate if gridfinity
    if (kind === 'sustainer' && sustainerType === 'gridfinity') {
      const cb = P.units[`casebase|${fam}|${stack.depth}`];
      if (cb) rawParts.push(...(cb.parts || []));
    }

    const skippedSplitParts = preferWholeOverSplit(rawParts);

    const keepPart = (pt: PlacementPartTuple): boolean => {
      if (skippedSplitParts.has(pt)) return false;
      const p = pt[0];
      const o = pt[4];
      if (NOT_DRAWN_RE.test(p)) return false;

      if (kind === 'sustainer') {
        if (/Flat Module\.stl$/i.test(p)) return sustainerType === 'flat' || sustainerType === 'gridfinity';
        if (/Dividers Module\.stl$/i.test(p)) return sustainerType === 'dividers';
        if (/Sealed Module\.stl$/i.test(p)) return sustainerType === 'sealed';
        if (/Baseplate\.stl$/i.test(p)) return sustainerType === 'gridfinity';
        if (LABEL_PART_RE.test(p)) return opts.labelEnabled;
        return true;
      }

      // Drawer filtering per box index
      const bxIdx = o?.drawer != null ? o.drawer : 0;
      const bx = boxes[bxIdx] || boxes[0];
      if (/Gridfinity Baseplate\/|Baseplate/i.test(p)) {
        return keepDrawerBaseplate(p, bx?.interior || 'gridfinity', bx?.baseplateHandles ?? 0);
      }
      if (/Rails\.stl$/i.test(p)) return !!bx?.gearedRails;
      if (/Hidden Key/i.test(p)) return bx?.lockType === 'hidden';
      if (/\/(Key \(|Key Cap)/i.test(p)) return bx?.lockType !== 'hidden';
      if (LABEL_PART_RE.test(p)) return bx ? bx.labelEnabled !== false : true;
      return true;
    };

    const kept = rawParts.filter(keepPart);
    const keptSet = new Set(kept);
    const filteredParts: FilteredPart[] = kept.map(([path, r, group, m, o]) => ({
      path,
      role: mapDooooolsRole(r, path),
      group,
      m,
      piece: o?.piece,
      joint: o?.joint,
      guide: o?.guide,
      mvId: o?.drawer != null ? String(o.drawer) : null,
      side: null,
      drawerIdx: o?.drawer ?? null,
    }));

    const filteredBolts: FilteredBolt[] = rawBolts
      .filter((b) => {
        const p = rawParts[b[3].part];
        return p && keptSet.has(p);
      })
      .map(([spec, group, m, o]) => {
        const q = rawParts[o.part];
        return {
          spec,
          role: 'hardware',
          group,
          m,
          path: q[0],
          joint: q[4]?.joint,
          mvId: q[4]?.drawer != null ? String(q[4].drawer) : null,
          side: null,
        };
      });

    const ur = this.createUnitRuntime({
      ...opts,
      drawer: kind === 'drawer',
      pl: { ...pl, motion },
      filteredParts,
      filteredBolts,
      layoutDrawers: activeLayoutDrawers.length
        ? activeLayoutDrawers.map((d) => ({
            ...d,
            boxSpec: boxSpecForRawUnit(boxes[d.drawer] || boxes[0]),
          }))
        : undefined,
      boxSpec: boxSpecForRawUnit(boxes[0]),
      openState: opts.openState,
    });
    return ur;
  }

  private buildTwinUnit(opts: {
    stack: StackConfig;
    layer: LayerConfig;
    target: SelectionTarget;
    key: string;
    level: number;
    x: number;
    y: number;
    w: number;
    d: number;
    h: number;
    unitH: number;
    P: PlacementsData;
    pl?: PlacementUnit;
    openState: Map<string, { open: boolean; t: number; movers?: Record<string, { open: boolean; t: number }> }>;
  }): UnitRuntime | null {
    const { layer, pl } = opts;
    if (!pl) return null;

    const boxesL = layer.boxesLeft || [];
    const boxesR = layer.boxesRight || [];
    const keyL = boxesL.map((b) => b.height).join(',');
    const keyR = boxesR.map((b) => b.height).join(',');
    const layL = pl.layouts?.[keyL] || null;
    const layR = pl.layouts?.[keyR] || null;

    let rawParts = [...(pl.parts || [])];
    let rawBolts = [...(pl.hardware || [])];
    let motion = pl.motion;
    let sortedBySide = false;
    let splitX = 0;

    type MoverDef = {
      id: string;
      side: 'left' | 'right' | null;
      tag?: string;
      level: number;
      h: number;
      open: MotionStep[];
      boxSpec: BoxSpecLike;
    };
    const moverDefs: MoverDef[] = [];

    if (layL || layR) {
      const keep = rawParts.map((q, i) => [q, i] as const).filter(([q]) => q[2] !== 'drawer');
      const idxMap = new Map<number, number>();
      keep.forEach(([, oldIdx], newIdx) => idxMap.set(oldIdx, newIdx));

      const combinedBolts: PlacementHardwareTuple[] = [];
      for (const b of rawBolts) {
        if (idxMap.has(b[3].part)) combinedBolts.push([b[0], b[1], b[2], { ...b[3], part: idxMap.get(b[3].part)! }]);
      }
      const combinedParts: PlacementPartTuple[] = [...keep.map(([q]) => q)];
      const combinedJoints: Record<string, MotionJoint> = { ...(motion?.joints || {}) };

      const appendSide = (lay: NonNullable<typeof layL>, side: 'left' | 'right', boxes: DrawerBoxConfig[]) => {
        const baseIdx = combinedParts.length;
        const sideMap = new Map<number, number>();
        lay.parts.forEach((p, idx) => {
          if (p[4]?.side === side) {
            sideMap.set(idx, combinedParts.length);
            combinedParts.push(p);
          }
        });
        for (const b of lay.hardware || []) {
          if (sideMap.has(b[3].part)) {
            combinedBolts.push([b[0], b[1], b[2], { ...b[3], part: sideMap.get(b[3].part)! }]);
          } else if (!sideMap.has(b[3].part) && lay.parts[b[3].part]?.[4]?.side === side) {
            combinedBolts.push([b[0], b[1], b[2], { ...b[3], part: baseIdx }]);
          }
        }
        if (lay.motion?.joints) Object.assign(combinedJoints, lay.motion.joints);
        const drs = (lay as unknown as { drawers?: { drawer: number; side?: string; h: number; level: number; open: MotionStep[] }[] }).drawers || [];
        drs
          .filter((d) => d.side === side)
          .forEach((d) => {
            moverDefs.push({
              id: `${side}${d.drawer}`,
              side,
              level: d.level,
              h: d.h,
              open: d.open,
              boxSpec: boxSpecForRawUnit(boxes[d.drawer] || boxes[0]),
            });
          });
      };

      if (layL) appendSide(layL, 'left', boxesL);
      if (layR) appendSide(layR, 'right', boxesR);

      rawParts = combinedParts;
      rawBolts = combinedBolts;
      motion = { ...(motion || { open: [] }), joints: combinedJoints };
    } else {
      // Single-drawer per side (e.g. L2 1F or XL2 1F) using sideDrawers
      const joints = motion?.joints || {};
      const keys = Object.entries(joints)
        .filter(([id, j]) => /^key_/.test(id) && j.turn)
        .map(([id, j]) => ({ tag: id.slice(4), x: j.turn!.origin[0] }))
        .sort((a, b) => a.x - b.x);
      if (keys.length === 2) {
        sortedBySide = true;
        splitX = 2 * keys[0].x + opts.w / 2;
        keys.forEach((k, i) => {
          const side: 'left' | 'right' = i === 0 ? 'left' : 'right';
          const ofSide = (id: string) => id === 'drawer' || id.endsWith('_' + k.tag);
          const steps = (motion?.open || [])
            .map((st) => ({ ...st, joints: st.joints.filter(ofSide) }))
            .filter((st) => st.joints.length > 0);
          moverDefs.push({
            id: side,
            side,
            tag: k.tag,
            level: 0,
            h: opts.unitH,
            open: steps,
            boxSpec: boxSpecForRawUnit((side === 'left' ? boxesL : boxesR)[0]),
          });
        });
      }
    }

    const sideFromJoint = (o?: PlacementPartTuple[4]): 'left' | 'right' | null => {
      if (o?.side === 'left' || o?.side === 'right') return o.side;
      const jd = o?.joint;
      if (!jd) return null;
      if (/_left|_S/.test(jd)) return 'left';
      if (/_right|_M/.test(jd)) return 'right';
      return null;
    };

    const boxForPart = (pt: PlacementPartTuple): BoxSpecLike => {
      const side = sideFromJoint(pt[4]);
      const arr = side === 'right' ? boxesR : boxesL;
      const idx = pt[4]?.drawer ?? 0;
      return boxSpecForRawUnit(arr[idx] || arr[0]);
    };

    const skippedSplitParts = preferWholeOverSplit(rawParts);

    const kept = rawParts.filter((pt) => {
      if (skippedSplitParts.has(pt)) return false;
      const p = pt[0];
      if (NOT_DRAWN_RE.test(p)) return false;
      const side = sideFromJoint(pt[4]);
      if (sortedBySide && !side) {
        const bL = boxSpecForRawUnit(boxesL[0]);
        const bR = boxSpecForRawUnit(boxesR[0]);
        if (/Gridfinity Baseplate\/|Baseplate/i.test(p)) {
          return (
            keepDrawerBaseplate(p, bL.interior, bL.baseplateHandles) ||
            keepDrawerBaseplate(p, bR.interior, bR.baseplateHandles)
          );
        }
        if (LABEL_PART_RE.test(p)) return bL.labelEnabled || bR.labelEnabled;
      }
      const bx = boxForPart(pt);
      if (/Gridfinity Baseplate\/|Baseplate/i.test(p)) {
        return keepDrawerBaseplate(p, bx.interior, bx.baseplateHandles);
      }
      if (/Rails\.stl$/i.test(p)) return bx.gearedRails;
      if (/Hidden Key/i.test(p)) return bx.lockType === 'hidden';
      if (/\/(Key \(|Key Cap)/i.test(p)) return bx.lockType !== 'hidden';
      if (LABEL_PART_RE.test(p)) return bx.labelEnabled;
      return true;
    });
    const keptSet = new Set(kept);

    const filteredParts: FilteredPart[] = kept.map(([path, r, group, m, o]) => {
      const s = sideFromJoint(o);
      const mvId = o?.drawer != null ? `${o.side || s || ''}${o.drawer}` : s;
      return {
        path,
        role: mapDooooolsRole(r, path),
        group,
        m,
        piece: o?.piece,
        joint: o?.joint,
        guide: o?.guide,
        mvId,
        side: s,
        drawerIdx: o?.drawer ?? null,
      };
    });

    const filteredBolts: FilteredBolt[] = rawBolts
      .filter((b) => {
        const p = rawParts[b[3].part];
        return p && keptSet.has(p);
      })
      .map(([spec, group, m, o]) => {
        const q = rawParts[o.part];
        const s = sideFromJoint(q[4]);
        return {
          spec,
          role: 'hardware',
          group,
          m,
          path: q[0],
          joint: q[4]?.joint,
          mvId: q[4]?.drawer != null ? `${q[4].side || s || ''}${q[4].drawer}` : s,
          side: s,
        };
      });

    return this.createUnitRuntime({
      stack: opts.stack,
      layerId: layer.id,
      target: opts.target,
      name: `${opts.stack.widthFamily}² Twin`,
      key: opts.key,
      level: opts.level,
      x: opts.x,
      y: opts.y,
      w: opts.w,
      d: opts.d,
      h: opts.h,
      drawer: true,
      pl: { ...pl, motion },
      filteredParts,
      filteredBolts,
      layoutDrawers: moverDefs.map((m) => ({
        drawer: 0,
        idOverride: m.id,
        side: m.side || undefined,
        tag: m.tag,
        h: m.h,
        level: m.level,
        open: m.open,
        boxSpec: m.boxSpec,
      })),
      splitX,
      sortedBySide,
      openState: opts.openState,
    });
  }

  private buildBackboneUnit(
    stack: StackConfig,
    offsetX: number,
    bw: number,
    bd: number,
    baseBottom: number | null,
    levelAt: { y: number; f: number; drawer: boolean }[],
    P: PlacementsData
  ) {
    const fam = stack.widthFamily;
    const C = P.units[`column|${fam}`];
    if (!C) return;
    const K = (C as unknown as { column?: { h1: number; h2: number; section: number; lock_h: number; rest: number; rod_x: number; rod_z: number; rod_in: number } }).column;
    if (!K) return;

    const back = -(bd - 10);
    const slots: number[] = [];
    if (baseBottom !== null) slots.push(baseBottom + 23.5);
    levelAt.forEach((lv) => {
      for (let k = 0; k < lv.f; k++) slots.push(lv.y + 28.2 + 48 * k);
    });

    // Pack 2F backbones then 1F backbone across total slots
    let remaining = slots.length;
    const pieces: number[] = [];
    while (remaining >= 2) {
      pieces.push(2);
      remaining -= 2;
    }
    if (remaining === 1) pieces.push(1);

    const parts: FilteredPart[] = [];
    const put = (q: PlacementPartTuple, dx: number, dy: number) => {
      const m = q[3];
      parts.push({
        path: q[0],
        role: mapDooooolsRole(q[1], q[0]),
        group: q[2],
        m: [m[0], m[1], m[2], m[3] + dx, m[4], m[5], m[6], m[7] + dy, m[8], m[9], m[10], m[11] + back],
        mvId: null,
        side: null,
        drawerIdx: null,
      });
    };
    const of = (what: string) => (C.parts || []).filter((q) => (q[4] as unknown as { as?: string })?.as === what);

    let slot = 0,
      top = -Infinity,
      last: { y: number; f: number } | null = null;
    for (const f of pieces) {
      const H = f === 2 ? K.h2 || K.h1 : K.h1;
      const ys = slots.slice(slot, slot + f);
      const mid = ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : top + 1 + H / 2;
      const y0 = Math.max(mid - H / 2, top + 1);
      for (const q of of(`backbone${f}`)) put(q, 0, y0);
      last = { y: y0, f };
      top = y0 + H;
      slot += f;
    }
    if (stack.backboneHandle === 'stationary' && last) {
      const y0 = last.y + (last.f === 2 ? K.section : 0);
      for (const q of of('stationary')) put(q, 0, y0);
    } else if (stack.backboneHandle === 'pullout') {
      const y0 = Math.max(slot < slots.length ? slots[slot] - K.lock_h / 2 : top + 1, top + 1);
      const rest = y0 + K.rest;
      for (const q of of('lock')) put(q, 0, y0);
      for (const q of of('pullout')) put(q, 0, rest);
    }

    const colUnit = this.createUnitRuntime({
      stack,
      layerId: stack.layers[0]?.id || '',
      target: { stackId: stack.id, layerId: stack.layers[0]?.id || '' },
      name: `${fam} Backbone Column`,
      key: `column|${fam}`,
      level: 0,
      x: offsetX,
      y: 0,
      w: bw,
      d: 40,
      h: Math.max(100, top),
      column: true,
      drawer: false,
      pl: C,
      filteredParts: parts,
      filteredBolts: [],
    });
    this.units.push(colUnit);
  }

  private createUnitRuntime(opts: {
    stack: StackConfig;
    layerId: string;
    target: SelectionTarget;
    name: string;
    key: string;
    level: number;
    x: number;
    y: number;
    w: number;
    d: number;
    h: number;
    roof?: boolean;
    stackBase?: boolean;
    column?: boolean;
    drawer?: boolean;
    pl?: PlacementUnit;
    filteredParts: FilteredPart[];
    filteredBolts: FilteredBolt[];
    layoutDrawers?: {
      drawer: number;
      idOverride?: string;
      side?: 'left' | 'right';
      tag?: string;
      h: number;
      level: number;
      open: MotionStep[];
      boxSpec: BoxSpecLike;
    }[];
    splitX?: number;
    sortedBySide?: boolean;
    boxSpec?: BoxSpecLike;
    labelEnabled?: boolean;
    labelText?: string;
    openState?: Map<string, { open: boolean; t: number; movers?: Record<string, { open: boolean; t: number }> }>;
  }): UnitRuntime {
    const g = new THREE.Group();
    const boxes = new THREE.Group();
    const parts = new THREE.Group();
    const drawerGrp = new THREE.Group();
    g.position.set(opts.x, opts.y, 0);
    g.add(boxes, parts, drawerGrp);
    this.scene.add(g);

    const cfgColors = opts.stack.paletteOverride || null;
    if (!opts.column) {
      const boxRole: RoleKey = opts.stackBase ? 'shell' : opts.roof ? 'shell' : 'shell';
      const boxH = opts.stackBase ? 52.2 : Math.max(12, opts.h - 1);
      const ph = this.painted(new THREE.BoxGeometry(opts.w - 1, boxH, opts.d), boxRole, cfgColors);
      ph.userData.ownGeo = true;
      ph.position.set(0, opts.stackBase ? -26.1 : opts.h / 2, -opts.d / 2);
      boxes.add(ph);
    }

    const frontBox =
      opts.drawer && !opts.layoutDrawers?.length
        ? this.painted(new THREE.BoxGeometry(opts.w - 8, opts.h - 8, 4), 'shell', cfgColors)
        : null;
    if (frontBox) {
      frontBox.userData.ownGeo = true;
      frontBox.position.set(0, opts.h / 2, 2);
      drawerGrp.add(frontBox);
    }

    const hinge = opts.pl && (opts.pl as unknown as { hinge?: { origin: [number, number, number]; axis: [number, number, number]; open_deg: number } }).hinge;
    let lid: THREE.Group | null = null;
    if (hinge) {
      lid = new THREE.Group();
      lid.position.set(...hinge.origin);
      const inner = new THREE.Group();
      inner.position.set(-hinge.origin[0], -hinge.origin[1], -hinge.origin[2]);
      lid.add(inner);
      g.add(lid);
      lid.userData = {
        inner,
        y0: hinge.origin[1],
        axis: new THREE.Vector3(...hinge.axis).normalize(),
        max: hinge.open_deg,
        deg: 0,
      };
    }

    const motion = opts.pl?.motion || null;
    const steps: MotionStep[] =
      (motion && motion.open) || [{ joints: [opts.drawer ? 'drawer' : 'lid'], from: 0, to: 1, s: 1 }];
    const calcDur = (st: MotionStep[]) =>
      Math.min(
        st.some((s) => s.joints.includes('drawer')) ? 1.6 : 1,
        Math.max(0.6, st.reduce((a, s) => a + (s.s || 0.5), 0))
      );

    const run = (opts.drawer && motion?.runners) || null;
    const travel = run ? run.slide + run.guide : Math.round(opts.d * 0.6);
    const rail = run && !opts.layoutDrawers?.length ? new THREE.Group() : null;
    if (rail) g.add(rail);

    const addDividersToGroup = (
      targetGrp: THREE.Group,
      x0: number,
      x1: number,
      depthMm: number,
      levelIdx: number,
      boxHUnits: number,
      spec?: BoxSpecLike
    ) => {
      if (!spec || spec.interior !== 'dividers') return;
      const div = spec.dividers;
      const innerW = Math.max(24, x1 - x0 - 34);
      const cx = (x0 + x1) / 2;
      const zFront = -14;
      const innerD = Math.max(24, depthMm - 30);
      const cz = zFront - innerD / 2;
      const floorY = 9.5 + 48 * levelIdx;
      const reqH = parseFloat(div?.heightMm || '34.5') || 34.5;
      const divH = Math.max(12, Math.min(48 * boxHUnits - 14, reqH));
      const thick = 2.6;

      const spanW = x1 - x0;
      const maxCols = spanW <= 190 ? 10 : spanW <= 280 ? 18 : spanW <= 360 ? 26 : 32;
      const depthHoles: Record<number, number> = { 3: 10, 4: 14, 5: 18, 6: 22, 7: 26 };
      const maxRows = depthHoles[opts.stack.depth] || 14;
      const toFrac = (val: number, denom: number) =>
        Math.max(0.05, Math.min(0.95, val <= 1 ? val : val / denom));

      const hFracs =
        div?.hLines !== undefined
          ? div.hLines.map((h) => toFrac(h, maxRows))
          : Array.from(
              { length: Math.max(0, div?.fullWidthCount ?? 1) },
              (_, i) => (i + 1) / (Math.max(0, div?.fullWidthCount ?? 1) + 1)
            );
      const vFracs =
        div?.vLines !== undefined
          ? div.vLines.map((v) => toFrac(v, maxCols))
          : Array.from(
              { length: Math.max(0, div?.fullDepthCount ?? 1) },
              (_, i) => (i + 1) / (Math.max(0, div?.fullDepthCount ?? 1) + 1)
            );

      for (const f of hFracs) {
        const wall = this.painted(new THREE.BoxGeometry(innerW, divH, thick), 'shell', cfgColors);
        wall.userData.ownGeo = true;
        wall.userData.hullMesh = false;
        wall.position.set(cx, floorY + divH / 2, zFront - f * innerD);
        targetGrp.add(wall);
      }
      for (const f of vFracs) {
        const wall = this.painted(new THREE.BoxGeometry(thick, divH, innerD), 'shell', cfgColors);
        wall.userData.ownGeo = true;
        wall.userData.hullMesh = false;
        wall.position.set(cx - innerW / 2 + f * innerW, floorY + divH / 2, cz);
        targetGrp.add(wall);
      }
    };

    if (opts.drawer && !opts.layoutDrawers?.length) {
      addDividersToGroup(
        drawerGrp,
        -opts.w / 2,
        opts.w / 2,
        opts.d,
        0,
        Math.max(1, Math.round(opts.h / 48)),
        opts.boxSpec
      );
    }

    const movers: MoverState[] | null = opts.layoutDrawers?.length
      ? opts.layoutDrawers.map((dr) => {
          const dg = new THREE.Group();
          const sp = opts.splitX || 0;
          const [x0, x1] = !dr.side
            ? [-opts.w / 2, opts.w / 2]
            : dr.side === 'left'
            ? [-opts.w / 2, sp]
            : [sp, opts.w / 2];
          const fh = 48 * dr.h;
          const f = this.painted(new THREE.BoxGeometry(x1 - x0 - 8, fh - 6, 4), 'shell', cfgColors);
          f.userData.ownGeo = true;
          f.position.set((x0 + x1) / 2, 2 + 48 * dr.level + fh / 2, 2);
          dg.add(f);
          addDividersToGroup(dg, x0, x1, opts.d, dr.level, dr.h, dr.boxSpec);
          g.add(dg);
          const mRail = run ? new THREE.Group() : null;
          if (mRail) g.add(mRail);
          return {
            id: dr.idOverride || String(dr.drawer),
            side: dr.side || null,
            tag: dr.tag,
            level: dr.level,
            h: dr.h,
            drawer: dg,
            frontBox: f,
            travel,
            run,
            rail: mRail,
            slid: 0,
            open: false,
            t: 0,
            jn: new Map(),
            steps: dr.open,
            dur: calcDur(dr.open),
            boxSpec: dr.boxSpec,
          };
        })
      : null;

    const ur: UnitRuntime = {
      stackId: opts.stack.id,
      layerId: opts.layerId,
      target: opts.target,
      name: opts.name,
      key: opts.key,
      level: opts.level,
      x: opts.x,
      y: opts.y,
      w: opts.w,
      d: opts.d,
      h: opts.h,
      roof: opts.roof,
      stackBase: opts.stackBase,
      column: opts.column,
      drawer: opts.drawer,
      cfgColors,
      g,
      boxes,
      parts,
      drawerGrp,
      frontBox,
      lid,
      rail,
      movers,
      splitX: opts.splitX || 0,
      sortedBySide: !!opts.sortedBySide,
      travel: opts.drawer && !movers ? travel : 0,
      run: movers ? null : run,
      slid: 0,
      open: false,
      lift: 0,
      lifted: 0,
      t: 0,
      steps,
      dur: calcDur(steps),
      motion,
      jn: new Map(),
      loaded: 0,
      boxSpec: opts.boxSpec,
      labelTextStr: opts.labelText,
      labelEnabled: opts.labelEnabled,
      filteredParts: opts.filteredParts,
      filteredBolts: opts.filteredBolts,
    };

    const uk = `${opts.stack.id}:${opts.layerId}:${opts.target.column || ''}:${opts.target.subIndex ?? ''}`;
    const prev = opts.openState?.get(uk);
    if (prev) {
      if (ur.movers && prev.movers) {
        ur.movers.forEach((m) => {
          const pm = prev.movers?.[m.id];
          if (pm) {
            m.open = pm.open;
            m.t = pm.t;
          }
        });
      } else {
        ur.open = prev.open;
        ur.t = prev.t;
      }
    }
    if (this.openAll) {
      if (ur.movers) ur.movers.forEach((m) => (m.open = true));
      else if (ur.travel > 0 || ur.lid) ur.open = true;
    }

    return ur;
  }

  private v3joint(u: UnitRuntime, mv: MoverState | null, jSpec: Record<string, MotionJoint> | undefined, name: string, at: THREE.Group): THREE.Group {
    const [id, body] = name.split('.');
    const j = jSpec?.[id];
    if (!j) return at;
    const jnMap = mv ? mv.jn : u.jn;
    if (jnMap.has(name)) return jnMap.get(name)!.inner;
    const outer = new THREE.Group();
    const inner = new THREE.Group();
    outer.add(inner);
    at.add(outer);
    const node: JointNode = { outer, inner, j, body };
    if (j.turn) {
      outer.position.set(...j.turn.origin);
      inner.position.set(-j.turn.origin[0], -j.turn.origin[1], -j.turn.origin[2]);
      node.axis = new THREE.Vector3(...j.turn.axis).normalize();
    } else if (j.latch) {
      node.L = latchSetup(j.latch);
      const p = body === 'link' ? j.latch.A : j.latch.B;
      outer.position.set(...p);
      inner.position.set(-p[0], -p[1], -p[2]);
      node.axis = new THREE.Vector3(...j.latch.axis).normalize();
    }
    jnMap.set(name, node);
    return inner;
  }

  private jointValues(steps: MotionStep[], t: number): Record<string, number> {
    const total = steps.reduce((a, s) => a + (s.s || 0.5), 0) || 1;
    const out: Record<string, number> = {};
    let a = 0;
    for (const s of steps) {
      const b = a + (s.s || 0.5) / total;
      const w0 = Math.min(1, Math.max(0, (t - a) / Math.max(1e-5, b - a)));
      const w = w0 * w0 * (3 - 2 * w0);
      for (const id of s.joints) out[id] = s.from + (s.to - s.from) * w;
      a = b;
    }
    return out;
  }

  private poseUnit(u: UnitRuntime) {
    const applyNodes = (jnMap: Map<string, JointNode>, val: Record<string, number>) => {
      for (const [name, n] of jnMap) {
        const id = name.split('.')[0];
        const s = val[id] ?? 0;
        const j = n.j;
        if (j.turn && n.axis) {
          n.outer.quaternion.setFromAxisAngle(n.axis, (s * j.turn.deg * Math.PI) / 180);
        } else if (j.slide) {
          n.outer.position.set(j.slide[0] * s, j.slide[1] * s, j.slide[2] * s);
        } else if (j.latch && n.L && n.axis) {
          const p = latchPose(n.L, s);
          if (n.body === 'link') {
            n.outer.quaternion.setFromAxisAngle(n.axis, (p.phi * Math.PI) / 180);
          } else {
            n.outer.position.set(j.latch.B[0], p.B[1], p.B[0]);
            n.outer.quaternion.setFromAxisAngle(n.axis, (p.theta * Math.PI) / 180);
          }
        }
      }
    };

    if (u.movers) {
      for (const mv of u.movers) {
        const val = this.jointValues(mv.steps, mv.t);
        const x = mv.travel * (val.drawer || 0);
        mv.drawer.position.z = x;
        if (mv.rail && mv.run) {
          mv.slid = Math.min(mv.run.guide, x, Math.max(0, x - mv.run.slide, mv.slid));
          mv.rail.position.z = mv.slid;
        }
        applyNodes(mv.jn, val);
      }
    } else {
      const val = this.jointValues(u.steps, u.t);
      if (u.travel) {
        const x = u.travel * (val.drawer || 0);
        u.drawerGrp.position.z = x;
        if (u.rail && u.run) {
          u.slid = Math.min(u.run.guide, x, Math.max(0, x - u.run.slide, u.slid));
          u.rail.position.z = u.slid;
        }
      }
      if (u.lift && u.lid) {
        u.lifted = u.lift * (val.lift || 0);
        u.lid.position.y = (u.lid.userData.y0 as number) + u.lifted;
      }
      if (u.lid) {
        const ld = u.lid.userData as { axis: THREE.Vector3; max: number; deg: number };
        ld.deg = ld.max * (val.lid || 0);
        u.lid.quaternion.setFromAxisAngle(ld.axis, (ld.deg * Math.PI) / 180);
      }
      applyNodes(u.jn, val);
    }
  }

  private arrangeUnits() {
    for (const u of this.units) {
      const spread = this.exploded ? Math.max(0, u.level + (u.stackBase ? 0 : 1)) * SPREAD_MM : 0;
      if (u.on && u.on.lid) {
        const o = u.on.lid.position;
        const pSpread = Math.max(0, u.on.level + 1) * SPREAD_MM;
        u.g.position.set(
          u.x - u.on.x - o.x,
          u.y + spread - u.on.y - (this.exploded ? pSpread : 0) - o.y,
          -o.z
        );
      } else {
        u.g.position.set(u.x, u.y + spread, 0);
      }
      u.g.visible = !(u.roof && this.hideRoof) && !(u.column && this.exploded);
      this.poseUnit(u);
    }
  }

  private getHwGeom(spec: string, P: PlacementsData): THREE.BufferGeometry | null {
    if (this.hwGeoCache.has(spec)) return this.hwGeoCache.get(spec)!;
    const g = buildHardwareGeometry(spec, P.hardware_sizes);
    this.hwGeoCache.set(spec, g);
    return g;
  }

  private async hydrateRealParts(version: number, signal: AbortSignal, P: PlacementsData) {
    const pathSet = new Set<string>();
    for (const u of this.units) {
      for (const p of u.filteredParts) pathSet.add(p.path);
    }
    const paths = [...pathSet];
    let done = 0;
    const total = paths.length;
    this.onMeshLoadProgress?.(0, total);
    if (total === 0) return;

    await Promise.all(
      paths.map((relPath) =>
        loadPartMesh(relPath, true)
          .then((data) => {
            if (signal.aborted || version !== this.rebuildVersion) return;

            let wholeGeo: THREE.BufferGeometry | null = null;
            let split: SplitPieces | null = null;
            const pieceGeos = new Map<string, THREE.BufferGeometry>();

            const getGeo = (piece?: [number, number, number]) => {
              if (!piece) return wholeGeo || (wholeGeo = buildBufferGeometry(data));
              const k = piece.join(',');
              if (!pieceGeos.has(k)) {
                if (!split) split = meshPieces(data);
                pieceGeos.set(k, buildBufferGeometry(meshPiece(split, piece)));
              }
              return pieceGeos.get(k)!;
            };

            const isLabel = LABEL_PART_RE.test(relPath);

            for (const u of this.units) {
              const jSpec = u.motion?.joints || P.units[u.key]?.motion?.joints;

              for (const p of u.filteredParts) {
                if (p.path !== relPath) continue;
                if (!u.loaded) {
                  u.boxes.visible = false;
                  if (u.frontBox && u.frontBox.parent) u.frontBox.parent.remove(u.frontBox);
                  u.movers?.forEach((mv) => {
                    if (mv.frontBox.parent) mv.frontBox.parent.remove(mv.frontBox);
                  });
                }

                const mesh = this.painted(getGeo(p.piece), p.role, u.cfgColors);
                mesh.matrixAutoUpdate = false;
                const m = p.m;
                mesh.matrix.set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], 0, 0, 0, 1);

                let ownMv: MoverState | null = null;
                if (u.movers) {
                  if (p.mvId) ownMv = u.movers.find((x) => x.id === p.mvId) || null;
                  if (!ownMv && u.sortedBySide && p.group === 'drawer') {
                    const g = mesh.geometry;
                    if (!g.boundingBox) g.computeBoundingBox();
                    const c = g.boundingBox!.getCenter(new THREE.Vector3()).applyMatrix4(mesh.matrix);
                    ownMv = u.movers.find((x) => (x.side === 'left') === c.x < u.splitX) || u.movers[0];
                  }
                }
                if (ownMv && /Gridfinity Baseplate\/|Baseplate/i.test(p.path)) {
                  if (!keepDrawerBaseplate(p.path, ownMv.boxSpec.interior, ownMv.boxSpec.baseplateHandles)) {
                    continue;
                  }
                }

                const at: THREE.Group =
                  p.group === 'drawer'
                    ? ownMv
                      ? ownMv.drawer
                      : u.drawerGrp
                    : p.group === 'lid' && u.lid
                    ? (u.lid.userData.inner as THREE.Group)
                    : u.parts;

                let railAt: THREE.Group | null = null;
                if (p.guide != null) {
                  if (ownMv?.rail) railAt = ownMv.rail;
                  else if (u.movers) {
                    const g = mesh.geometry;
                    if (!g.boundingBox) g.computeBoundingBox();
                    const cx = g.boundingBox!.getCenter(new THREE.Vector3()).applyMatrix4(mesh.matrix).x;
                    const match = u.movers.find(
                      (mv) => (!mv.side || (mv.side === 'left') === cx < u.splitX) && p.guide! >= mv.level && p.guide! < mv.level + mv.h
                    );
                    railAt = match?.rail || null;
                  } else {
                    railAt = u.rail;
                  }
                }

                const parentGrp =
                  railAt || (p.joint ? this.v3joint(u, ownMv, jSpec, p.joint, at) : at);
                parentGrp.add(mesh);

                if (isLabel) {
                  const lbText = ownMv ? ownMv.boxSpec.labelText : u.labelTextStr || '';
                  this.labelBindings.push({
                    unit: u,
                    mvId: ownMv ? ownMv.id : '0',
                    text: lbText,
                    mesh,
                  });
                }
                u.loaded++;
              }

              for (const b of u.filteredBolts) {
                if (b.path !== relPath) continue;
                const g = this.getHwGeom(b.spec, P);
                if (!g) continue;
                const mesh = this.painted(g, 'hardware', null);
                mesh.matrixAutoUpdate = false;
                const m = b.m;
                mesh.matrix.set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], 0, 0, 0, 1);

                let ownMv: MoverState | null = null;
                if (u.movers) {
                  if (b.mvId) ownMv = u.movers.find((x) => x.id === b.mvId) || null;
                  if (!ownMv && u.sortedBySide && b.group === 'drawer') {
                    const cx = m[3];
                    ownMv = u.movers.find((x) => (x.side === 'left') === cx < u.splitX) || u.movers[0];
                  }
                }

                const at: THREE.Group =
                  b.group === 'drawer'
                    ? ownMv
                      ? ownMv.drawer
                      : u.drawerGrp
                    : b.group === 'lid' && u.lid
                    ? (u.lid.userData.inner as THREE.Group)
                    : u.parts;

                const parentGrp = b.joint ? this.v3joint(u, ownMv, jSpec, b.joint, at) : at;
                parentGrp.add(mesh);
              }
            }

            this.units.forEach((u) => this.poseUnit(u));
            this.scene.traverse(this.ensureInked);
            this.relabelAll();
            this.refreshSelectionRing();
            this.render();
          })
          .catch(() => {
            // Keep clean placeholder box if STL missing/error
          })
          .finally(() => {
            done += 1;
            if (!signal.aborted && version === this.rebuildVersion) {
              this.onMeshLoadProgress?.(done, total);
            }
          })
      )
    );
  }

  private relabelAll() {
    const inkColor = this.currentProject?.palette?.labelText || '#1f1f1f';
    for (const lb of this.labelBindings) {
      let text = '';
      let enabled = true;
      if (lb.unit.movers) {
        const mv = lb.unit.movers.find((x) => x.id === lb.mvId);
        text = mv?.boxSpec.labelText.trim() || '';
        enabled = mv ? mv.boxSpec.labelEnabled : true;
      } else {
        text = (lb.unit.labelTextStr || '').trim();
        enabled = lb.unit.labelEnabled !== false;
      }
      const key = `${enabled ? text : ''}|${inkColor}`;
      if (lb.k === key && (!lb.overlay || lb.overlay.parent)) continue;
      lb.k = key;

      if (lb.overlay) {
        if (lb.overlay.parent) lb.overlay.parent.remove(lb.overlay);
        lb.overlay.geometry.dispose();
        const mat = lb.overlay.material as THREE.MeshBasicMaterial;
        mat.map?.dispose();
        mat.dispose();
        lb.overlay = undefined;
      }
      if (!enabled || !text || !lb.mesh.parent) continue;

      const ov = this.makeLabelOverlay(lb.mesh, text, inkColor, lb.unit.cfgColors);
      lb.overlay = ov;
      lb.mesh.parent.add(ov);
    }
  }

  private makeLabelOverlay(
    mesh: THREE.Mesh,
    text: string,
    inkHex: string,
    cfgColors?: Partial<PaletteColors> | null
  ): THREE.Mesh {
    const g = mesh.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const b = g.boundingBox!.clone().applyMatrix4(mesh.matrix);
    const w = Math.max(1, b.max.x - b.min.x);
    const h = Math.max(1, b.max.y - b.min.y);

    const W = 512;
    const H = Math.max(64, Math.round((W * h) / w));
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const x = c.getContext('2d')!;
    const fam = getComputedStyle(document.body).fontFamily || 'sans-serif';
    x.font = `700 100px ${fam}`;
    const capR = (x.measureText('H').actualBoundingBoxAscent || 72) / 100;
    let px = Math.round(((Math.min(6, h * 0.6) / h) * H) / capR);
    do {
      x.font = `700 ${px}px ${fam}`;
    } while (x.measureText(text).width > W * 0.8 && --px > 10);

    x.fillStyle = inkHex;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(text, W / 2, H / 2 + px * 0.05);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;

    const geo = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, b.max.z + 0.05);
    m.renderOrder = 1;
    m.raycast = () => {};
    m.userData.labelText = true;
    m.userData.role = 'labelText';
    m.userData.cfgColors = cfgColors || null;
    m.userData.ownGeo = true;
    m.userData.ownMat = true;
    return m;
  }

  private refreshSelectionRing() {
    for (const o of this.markRings) {
      if (o.parent) o.parent.remove(o);
    }
    this.markRings = [];
    const sel = this.currentSelection;
    if (!sel) return;

    const matching = this.units.filter(
      (u) =>
        u.g.visible &&
        !u.roof &&
        !u.stackBase &&
        !u.column &&
        u.stackId === sel.stackId &&
        u.layerId === sel.layerId &&
        (!sel.column || u.target.column === sel.column) &&
        (sel.subIndex == null || u.target.subIndex === sel.subIndex)
    );

    for (const u of matching) {
      u.g.traverse((o) => {
        const m = o as THREE.Mesh;
        this.ensureInked(m);
        if (!m.userData.hullMesh) return;
        const mask = new THREE.Mesh(m.geometry, this.hulls.mask);
        mask.raycast = () => {};
        mask.renderOrder = 20;
        mask.userData.hull = true;
        mask.userData.ring = true;

        const ring = new THREE.Mesh(m.geometry, this.hulls.ring);
        ring.raycast = () => {};
        ring.renderOrder = 22;
        ring.userData.hull = true;
        ring.userData.ring = true;

        m.add(mask, ring);
        this.markRings.push(mask, ring);
      });
    }
  }

  private startGlide() {
    if (this.glideRaf) return;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, now - last) / 1000);
      last = now;
      let moving = false;
      for (const u of this.units) {
        if (u.movers) {
          for (const mv of u.movers) {
            const to = mv.open ? 1 : 0;
            if (mv.t === to) continue;
            mv.t = to > mv.t ? Math.min(to, mv.t + dt / mv.dur) : Math.max(to, mv.t - dt / mv.dur);
            moving = true;
          }
          this.poseUnit(u);
        } else {
          const to = u.open ? 1 : 0;
          if (u.t === to) continue;
          u.t = to > u.t ? Math.min(to, u.t + dt / u.dur) : Math.max(to, u.t - dt / u.dur);
          this.poseUnit(u);
          moving = true;
        }
      }
      this.render();
      if (moving) this.glideRaf = requestAnimationFrame(step);
      else this.glideRaf = 0;
    };
    this.glideRaf = requestAnimationFrame(step);
  }

  private hitTest(ev: MouseEvent): { u: UnitRuntime; mesh: THREE.Object3D; point: THREE.Vector3 } | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const roots = this.units.filter((u) => u.g.visible).map((u) => u.g);
    const hits = this.raycaster.intersectObjects(roots, true);
    const shown = (o: THREE.Object3D | null) => {
      while (o) {
        if (!o.visible) return false;
        o = o.parent;
      }
      return true;
    };
    const hit = hits.find((h) => !h.object.userData.hull && !h.object.userData.labelText && shown(h.object));
    if (!hit) return null;

    let u: UnitRuntime | null = null;
    let cur: THREE.Object3D | null = hit.object;
    while (cur && !u) {
      u = this.units.find((x) => x.g === cur) || null;
      cur = cur.parent;
    }
    return u ? { u, mesh: hit.object, point: hit.point } : null;
  }

  private clearHover() {
    if (!this.hoverObjs.length) return;
    for (const h of this.hoverObjs) h.material = this.hulls.ink;
    this.hoverObjs = [];
    this.hoverKey = '';
    this.render();
  }

  private onPointerDown = (ev: PointerEvent) => {
    this.pointerDown = { x: ev.clientX, y: ev.clientY, t: performance.now(), b: ev.button };
  };

  private onPointerUp = (ev: PointerEvent) => {
    const d = this.pointerDown;
    this.pointerDown = null;
    if (!d || ev.button !== 0 || ev.button !== d.b || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 5) {
      return;
    }
    if (performance.now() - d.t > 500) return;
    const hit = this.hitTest(ev);
    if (!hit) return;
    this.onSelectCallback?.(hit.u.target);
  };

  private onDblClick = (ev: MouseEvent) => {
    const hit = this.hitTest(ev);
    if (!hit) return;
    const u = hit.u;
    if (u.movers) {
      let mv: MoverState | null = null;
      let cur: THREE.Object3D | null = hit.mesh;
      while (cur && cur !== u.g && !mv) {
        mv = u.movers.find((m) => m.drawer === cur) || null;
        cur = cur.parent;
      }
      if (!mv) {
        const localPt = u.g.worldToLocal(hit.point.clone());
        const top = Math.max(...u.movers.map((m) => m.level + m.h)) - 1;
        const lv = Math.min(top, Math.max(0, Math.floor((localPt.y - 2) / 48)));
        mv = u.movers.find((m) => (!m.side || (m.side === 'left') === localPt.x < u.splitX) && lv >= m.level && lv < m.level + m.h) || u.movers[0];
      }
      if (mv) {
        mv.open = !mv.open;
        this.startGlide();
      }
    } else if (u.travel > 0 || u.lid) {
      u.open = !u.open;
      this.startGlide();
    }
  };

  private onPointerMove = (ev: PointerEvent) => {
    if (ev.buttons) return;
    const hit = this.hitTest(ev);
    const u = hit?.u;
    if (!u || u.roof || u.stackBase || u.column) {
      this.renderer.domElement.style.cursor = '';
      this.clearHover();
      return;
    }
    this.renderer.domElement.style.cursor = 'pointer';
    const hk = `${u.stackId}:${u.layerId}:${u.target.column || ''}:${u.target.subIndex ?? ''}`;
    if (this.hoverKey === hk) return;
    this.clearHover();
    this.hoverKey = hk;

    if (this.lookMode !== 'plain') {
      u.g.traverse((o) => {
        const hm = (o as THREE.Mesh).userData?.hullMesh as THREE.Mesh | undefined;
        if (hm && hm.material === this.hulls.ink) {
          hm.material = this.hulls.hover;
          this.hoverObjs.push(hm);
        }
      });
      this.render();
    }
  };

  private onPointerLeave = () => {
    this.renderer.domElement.style.cursor = '';
    this.clearHover();
  };

  private onResize = () => {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.render();
  };

  private render = () => {
    this.renderer.getSize(this.resUniform.value);
    this.pxUniform.value = this.renderer.getPixelRatio();
    this.renderer.render(this.scene, this.camera);
  };

  public dispose() {
    cancelAnimationFrame(this.glideRaf);
    cancelAnimationFrame(this.spinRaf);
    if (this.abortCtrl) this.abortCtrl.abort();
    this.resizeObs?.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onPointerDown);
    el.removeEventListener('pointerup', this.onPointerUp);
    el.removeEventListener('dblclick', this.onDblClick);
    el.removeEventListener('pointermove', this.onPointerMove);
    el.removeEventListener('pointerleave', this.onPointerLeave);
    this.controls.dispose();
    this.clearSceneModels();
    this.mats.forEach((m) => m.dispose());
    this.mats.clear();
    Object.values(this.hulls).forEach((m) => m.dispose());
    this.rampTex.dispose();
    this.creaseMat.dispose();
    this.hwGeoCache.forEach((g) => g?.dispose());
    this.renderer.dispose();
    if (el.parentElement) el.parentElement.removeChild(el);
  }
}
