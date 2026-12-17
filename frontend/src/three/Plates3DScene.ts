import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { PlanPlate, PlanPlateItem, PrinterInfo } from '../types/vault';
import { loadLabelTextMesh } from './meshCache';
import { buildBufferGeometry, loadPartMesh } from './meshEngine';

const S = 0.01; // 1 mm = 0.01 Three.js units

function makePeiTexture(bedW: number, bedD: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#1b1f27';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle PEI texture grain
  ctx.fillStyle = 'rgba(255,255,255,0.025)';
  for (let i = 0; i < 1600; i++) {
    ctx.fillRect((i * 73) % 512, (i * 137) % 512, 2, 2);
  }

  // 25 mm grid lines
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  const stepX = (25 / bedW) * 512;
  const stepY = (25 / bedD) * 512;
  for (let x = stepX; x < 512; x += stepX) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }
  for (let y = stepY; y < 512; y += stepY) {
    ctx.beginPath();
    ctx.moveTo(0, 512 - y);
    ctx.lineTo(512, 512 - y);
    ctx.stroke();
  }

  // Border
  ctx.strokeStyle = 'rgba(232, 116, 47, 0.35)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 508, 508);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePrinterSectionBanner(title: string, sub: string, isAccent: boolean): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 112;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = isAccent ? 'rgba(232, 116, 47, 0.14)' : 'rgba(56, 189, 248, 0.14)';
  ctx.beginPath();
  ctx.roundRect(4, 4, 1016, 104, 16);
  ctx.fill();

  ctx.strokeStyle = isAccent ? '#E8742F' : '#38bdf8';
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.fillStyle = '#f4f4f5';
  ctx.font = 'bold 38px "Segoe UI", sans-serif';
  ctx.fillText(title, 28, 48, 968);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 26px "Consolas", monospace';
  ctx.fillText(sub, 28, 86, 968);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthTest: true,
    depthWrite: true,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.6), mat);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function makePlateHeaderPlaque(
  bedW: number,
  text: string,
  sub: string,
  isPrinted: boolean,
  isFocused: boolean
): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = isPrinted ? 'rgba(6, 78, 59, 0.94)' : isFocused ? 'rgba(232, 116, 47, 0.96)' : 'rgba(20, 23, 29, 0.92)';
  ctx.beginPath();
  ctx.roundRect(6, 6, 756, 84, 14);
  ctx.fill();

  ctx.strokeStyle = isPrinted ? '#10b981' : isFocused ? '#ffffff' : '#3f4451';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = isFocused && !isPrinted ? '#09090b' : '#f4f4f5';
  ctx.font = 'bold 28px "Segoe UI", sans-serif';
  ctx.fillText(text, 24, 42, 720);

  ctx.fillStyle = isFocused && !isPrinted ? '#27272a' : '#a1a1aa';
  ctx.font = '600 21px "Consolas", monospace';
  ctx.fillText(sub, 24, 73, 720);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthTest: true,
    depthWrite: true,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(bedW * 0.96, 0.34), mat);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

interface HitTarget {
  mesh: THREE.Object3D;
  plate: PlanPlate;
  item?: PlanPlateItem;
}

export class Plates3DScene {
  private container: HTMLElement;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private controls: OrbitControls;
  private rootGroup = new THREE.Group();
  private animId = 0;
  private raycaster = new THREE.Raycaster();

  private plateBounds = new Map<number, THREE.Box3>();
  private hitTargets: HitTarget[] = [];
  private buildVersion = 0;
  private cameraLerp: { target: THREE.Vector3; pos: THREE.Vector3; alpha: number } | null = null;
  private inkMode = false;
  private creaseMat: THREE.LineBasicMaterial;
  private geoCache = new Map<string, THREE.BufferGeometry>();
  private inkGeoCache = new Map<string, THREE.BufferGeometry>();

  private onHoverCallback?: (hit: { plate: PlanPlate; item?: PlanPlateItem } | null) => void;
  private onPlateDblClick?: (plateId: number) => void;
  private resizeObs: ResizeObserver | null = null;

  constructor(
    container: HTMLElement,
    onHover?: (hit: { plate: PlanPlate; item?: PlanPlateItem } | null) => void,
    onDblClick?: (plateId: number) => void
  ) {
    this.container = container;
    this.onHoverCallback = onHover;
    this.onPlateDblClick = onDblClick;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#363a40');

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(36, w / h, 0.1, 150);
    this.camera.position.set(5, 8, 9);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.48;

    // Crisp doooools-matched Plain studio lighting
    const hemi = new THREE.HemisphereLight(0xffffff, 0x6d6f6c, 1.55);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffffff, 1.9);
    key.position.set(-7, 15, 10);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0xffffff, 0.55);
    fill.position.set(10, 8, -8);
    this.scene.add(fill);

    this.creaseMat = new THREE.LineBasicMaterial({
      color: '#111111',
      transparent: true,
      opacity: 0.16,
    });
    this.creaseMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\n\tmvPosition.xyz -= normalize(mvPosition.xyz) * 0.005;\n\tgl_Position = projectionMatrix * mvPosition;'
      );
    };

    this.scene.add(this.rootGroup);

    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.addEventListener('dblclick', this.handleDblClick);
    window.addEventListener('resize', this.handleResize);
    this.resizeObs = new ResizeObserver(() => this.handleResize());
    this.resizeObs.observe(container);

    this.animate();
  }

  public setInkMode(ink: boolean) {
    this.inkMode = ink;
    this.creaseMat.opacity = ink ? 0.85 : 0.16;
    this.creaseMat.needsUpdate = true;
  }

  public async setPlates(
    plates: PlanPlate[],
    printer: PrinterInfo,
    printedPlateIds: number[],
    focusedPlateId: number | null,
    labelFont = 'sans',
    labelRaiseMm = 0.65
  ) {
    this.buildVersion += 1;
    const myVersion = this.buildVersion;
    const hadBounds = this.plateBounds.size > 0;

    while (this.rootGroup.children.length > 0) {
      this.rootGroup.remove(this.rootGroup.children[0]);
    }
    this.plateBounds.clear();
    this.hitTargets = [];

    if (!plates.length) return;

    const peiCache = new Map<string, THREE.CanvasTexture>();
    const getPeiTex = (wMm: number, dMm: number) => {
      const k = `${wMm}x${dMm}`;
      if (!peiCache.has(k)) peiCache.set(k, makePeiTexture(wMm, dMm));
      return peiCache.get(k)!;
    };

    // Group plates by printerId so single-printer uses Bambu's sqrt(N) grid, and multi-printer shows clear per-printer bed sections
    const printerGroups: { pid: string; pname: string; items: PlanPlate[] }[] = [];
    const grpById = new Map<string, { pid: string; pname: string; items: PlanPlate[] }>();
    for (const pl of plates) {
      const pid = pl.printerId || printer.id;
      let grp = grpById.get(pid);
      if (!grp) {
        grp = { pid, pname: pl.printerName || printer.name, items: [] };
        grpById.set(pid, grp);
        printerGroups.push(grp);
      }
      grp.items.push(pl);
    }

    const isMultiPrinter = printerGroups.length > 1;
    const meshTasks: Promise<void>[] = [];
    let sectionOffsetZ = 0;

    printerGroups.forEach((grp, gIdx) => {
      const gPlates = grp.items;
      const sample = gPlates[0];
      const maxBedW = Math.max(...gPlates.map((p) => p.bedW ?? printer.bed_w)) * S;
      const maxBedD = Math.max(...gPlates.map((p) => p.bedD ?? printer.bed_d)) * S;
      const cols = isMultiPrinter
        ? Math.min(4, Math.max(1, Math.ceil(Math.sqrt(gPlates.length))))
        : Math.max(1, Math.ceil(Math.sqrt(gPlates.length)));
      const strideX = maxBedW * 1.22;
      const strideZ = maxBedD * 1.24;
      const rows = Math.ceil(gPlates.length / cols);

      if (isMultiPrinter) {
        const totGrams = Math.round(gPlates.reduce((s, p) => s + p.estimatedGrams, 0));
        const totMins = Math.round(gPlates.reduce((s, p) => s + (p.estimatedMinutes ?? 0), 0));
        const hrs = Math.floor(totMins / 60);
        const mins = totMins % 60;
        const tLabel = hrs > 0 ? `~${hrs}h ${mins}m` : `~${mins}m`;
        const banner = makePrinterSectionBanner(
          `${grp.pname}  (${Math.round(sample.bedW ?? printer.bed_w)}×${Math.round(sample.bedD ?? printer.bed_d)} mm)`,
          `${gPlates.length} plates · ~${totGrams}g · ${tLabel}`,
          gIdx === 0
        );
        const totalRowW = Math.min(cols, gPlates.length) * strideX - (strideX - maxBedW);
        banner.position.set(totalRowW * 0.5, 0.01, sectionOffsetZ - maxBedD - 0.55);
        this.rootGroup.add(banner);
      }

      gPlates.forEach((plate, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const bedWMm = plate.bedW ?? printer.bed_w;
        const bedDMm = plate.bedD ?? printer.bed_d;
        const bedW = bedWMm * S;
        const bedD = bedDMm * S;
        const ox = col * strideX;
        const oz = sectionOffsetZ + row * strideZ;
        const isPrinted = printedPlateIds.includes(plate.plateId);
        const isFocused = focusedPlateId === plate.plateId;
        const excludeAreas = plate.bedExcludeArea ?? printer.bed_exclude_area;

        const pGroup = new THREE.Group();
        pGroup.position.set(ox, 0, oz);

        // PEI Bed slab (origin (0,0) at front-left -> x: 0..bedW, z: 0..-bedD)
        const bedMesh = new THREE.Mesh(
          new THREE.BoxGeometry(bedW, 0.04, bedD),
          new THREE.MeshStandardMaterial({ map: getPeiTex(bedWMm, bedDMm), roughness: 0.78, metalness: 0.06 })
        );
        bedMesh.position.set(bedW * 0.5, -0.02, -bedD * 0.5);
        bedMesh.receiveShadow = true;
        pGroup.add(bedMesh);
        this.hitTargets.push({ mesh: bedMesh, plate });

        // Selection / Printed / Oversized frame outline
        const frameColor = plate.hasOversized
          ? 0xef4444
          : isPrinted
          ? 0x10b981
          : isFocused
          ? 0xe8742f
          : isMultiPrinter && gIdx > 0
          ? 0x38bdf8
          : 0x3b4252;
        const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(bedW + 0.04, 0.05, bedD + 0.04));
        const frame = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: frameColor }));
        frame.position.set(bedW * 0.5, -0.015, -bedD * 0.5);
        pGroup.add(frame);

        // Exclusion corner on X1C/P1S
        excludeAreas?.forEach(([x1, y1, x2, y2]) => {
          const ew = (x2 - x1) * S;
          const ed = (y2 - y1) * S;
          const exMesh = new THREE.Mesh(
            new THREE.BoxGeometry(ew, 0.01, ed),
            new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.45 })
          );
          exMesh.position.set(x1 * S + ew * 0.5, 0.006, -(y1 * S + ed * 0.5));
          pGroup.add(exMesh);
        });

        // Floor-mounted front plate title plaque (never bleeds through foreground models)
        const header = makePlateHeaderPlaque(
          bedW,
          plate.name,
          `${plate.partCount} parts · ~${plate.estimatedGrams}g${plate.hasSupports ? ' · SUPPORTS' : ''}`,
          isPrinted,
          isFocused
        );
        header.position.set(bedW * 0.5, 0.008, 0.24);
        pGroup.add(header);

        // Items on plate
        plate.items.forEach((item) => {
          const ix = item.x * S;
          const iz = -item.y * S;
          const iw = item.w * S;
          const id = item.d * S;
          const izh = item.z * S;

          const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(item.colorHex),
            roughness: 0.72,
            metalness: 0,
            side: THREE.DoubleSide,
          });

          // Clean placeholder box while meshoptimizer streams real STL
          const holder = new THREE.Group();
          holder.position.set(ix, 0, iz);
          const ph = new THREE.Mesh(new THREE.BoxGeometry(iw, izh, id), mat);
          ph.position.set(iw * 0.5, izh * 0.5, -id * 0.5);
          ph.castShadow = true;
          holder.add(ph);
          pGroup.add(holder);
          this.hitTargets.push({ mesh: ph, plate, item });

          if (item.oversized) {
            const ovEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(iw + 0.02, izh + 0.02, id + 0.02));
            const ovBox = new THREE.LineSegments(ovEdges, new THREE.LineBasicMaterial({ color: 0xef4444 }));
            ovBox.position.copy(ph.position);
            holder.add(ovBox);
          }

          if (item.supportMode !== 'none') {
            const supPad = new THREE.Mesh(
              new THREE.PlaneGeometry(iw + 0.04, id + 0.04),
              new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.18, side: THREE.DoubleSide })
            );
            supPad.rotation.x = -Math.PI / 2;
            supPad.position.set(iw * 0.5, 0.004, -id * 0.5);
            holder.add(supPad);
          }

          const task = loadPartMesh(item.relPath, false)
            .then((data) => {
              if (myVersion !== this.buildVersion) return;

              let geo = this.geoCache.get(item.relPath);
              if (!geo) {
                geo = buildBufferGeometry(data);
                this.geoCache.set(item.relPath, geo);
              }
              let inkGeo = this.inkGeoCache.get(item.relPath);
              if (!inkGeo && data.ink && data.ink.length > 0) {
                inkGeo = new THREE.BufferGeometry();
                inkGeo.setAttribute('position', new THREE.BufferAttribute(data.ink, 3));
                this.inkGeoCache.set(item.relPath, inkGeo);
              }

              if (ph.parent === holder) holder.remove(ph);

              const rotGrp = new THREE.Group();
              rotGrp.rotation.y = (item.angleDeg * Math.PI) / 180;

              // Raw archive STLs are Z-up -> -90 deg X maps (x, y, z) -> (x, z, -y)
              const mesh = new THREE.Mesh(geo, mat);
              mesh.scale.setScalar(S);
              mesh.rotation.x = -Math.PI / 2;
              mesh.castShadow = true;
              mesh.receiveShadow = true;
              rotGrp.add(mesh);

              if (inkGeo) {
                const eLine = new THREE.LineSegments(inkGeo, this.creaseMat);
                eLine.scale.setScalar(S);
                eLine.rotation.x = -Math.PI / 2;
                eLine.raycast = () => {};
                rotGrp.add(eLine);
              }

              // Align placed STL min.x -> 0, min.y -> 0 (on bed), max.z -> 0 inside holder
              rotGrp.updateMatrixWorld(true);
              const bb = new THREE.Box3().setFromObject(rotGrp);
              rotGrp.position.set(-bb.min.x, -bb.min.y, -bb.max.z);
              holder.add(rotGrp);

              this.hitTargets.push({ mesh, plate, item });

              // Raised 3D label text mesh if labeled
              if (item.role === 'label' && item.labelText) {
                const isSust = item.relPath.toLowerCase().includes('sustainer');
                loadLabelTextMesh(item.labelText, isSust, labelFont, labelRaiseMm, item.angleDeg)
                  .then((tEntry) => {
                    if (myVersion !== this.buildVersion || tEntry.triCount === 0) return;
                    const tMesh = new THREE.Mesh(
                      tEntry.geometry,
                      new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.45 })
                    );
                    tMesh.scale.setScalar(S);
                    tMesh.rotation.x = -Math.PI / 2;
                    holder.add(tMesh);
                  })
                  .catch(() => {});
              }
            })
            .catch(() => {});
          meshTasks.push(task);
        });

        this.rootGroup.add(pGroup);
        const b = new THREE.Box3(
          new THREE.Vector3(ox, 0, oz - bedD),
          new THREE.Vector3(ox + bedW, 1.5, oz)
        );
        this.plateBounds.set(plate.plateId, b);
      });

      sectionOffsetZ += rows * strideZ + 1.25;
    });

    if (!hadBounds) {
      this.fitAllPlates(true);
    }
    await Promise.all(meshTasks);
  }

  public fitAllPlates(instant = false) {
    const box = new THREE.Box3().setFromObject(this.rootGroup);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const dist = Math.max(5.5, Math.max(size.x, size.z) * 1.32);
    const pos = new THREE.Vector3(center.x, dist * 0.78, center.z + dist * 0.74);
    if (instant) {
      this.controls.target.copy(center);
      this.camera.position.copy(pos);
      this.controls.update();
    } else {
      this.cameraLerp = { target: center, pos, alpha: 0 };
    }
  }

  public setTopView() {
    const box = new THREE.Box3().setFromObject(this.rootGroup);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const dist = Math.max(5.0, Math.max(size.x, size.z) * 1.35);
    this.cameraLerp = {
      target: center,
      pos: new THREE.Vector3(center.x, dist, center.z + 0.05),
      alpha: 0,
    };
  }

  public focusPlate(plateId: number) {
    const b = this.plateBounds.get(plateId);
    if (!b) return;
    const center = b.getCenter(new THREE.Vector3());
    center.y = 0.2;
    const size = b.getSize(new THREE.Vector3());
    const dist = Math.max(3.2, Math.max(size.x, size.z) * 1.35);
    this.cameraLerp = {
      target: center,
      pos: new THREE.Vector3(center.x + dist * 0.45, dist * 0.8, center.z + dist * 0.78),
      alpha: 0,
    };
  }

  private handlePointerMove = (e: PointerEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const mouse = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(mouse, this.camera);
    const meshes = this.hitTargets.map((h) => h.mesh);
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (!hits.length) {
      this.onHoverCallback?.(null);
      return;
    }
    const found = this.hitTargets.find((h) => h.mesh === hits[0].object);
    this.onHoverCallback?.(found ? { plate: found.plate, item: found.item } : null);
  };

  private handleDblClick = (e: MouseEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const mouse = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(mouse, this.camera);
    const meshes = this.hitTargets.map((h) => h.mesh);
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (!hits.length) return;
    const found = this.hitTargets.find((h) => h.mesh === hits[0].object);
    if (found) {
      this.focusPlate(found.plate.plateId);
      this.onPlateDblClick?.(found.plate.plateId);
    }
  };

  private handleResize = () => {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private animate = () => {
    this.animId = requestAnimationFrame(this.animate);
    if (this.cameraLerp) {
      this.cameraLerp.alpha += 0.08;
      this.controls.target.lerp(this.cameraLerp.target, 0.16);
      this.camera.position.lerp(this.cameraLerp.pos, 0.16);
      if (this.cameraLerp.alpha >= 1 || this.camera.position.distanceTo(this.cameraLerp.pos) < 0.03) {
        this.cameraLerp = null;
      }
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  public dispose() {
    cancelAnimationFrame(this.animId);
    this.resizeObs?.disconnect();
    window.removeEventListener('resize', this.handleResize);
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.removeEventListener('dblclick', this.handleDblClick);
    this.controls.dispose();
    this.creaseMat.dispose();
    this.geoCache.forEach((g) => g.dispose());
    this.inkGeoCache.forEach((g) => g.dispose());
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
