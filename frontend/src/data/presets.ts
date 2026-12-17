import { DrawerBoxConfig, HeightF, PaletteColors, VaultProject } from '../types/vault';

export const WIDTH_MM: Record<'S' | 'M' | 'L' | 'XL', number> = {
  S: 164.8,
  M: 254.2,
  L: 329.6,
  XL: 419.0,
};

export const DEPTH_MM: Record<3 | 4 | 5 | 6 | 7, number> = {
  3: 146.1,
  4: 188.1,
  5: 230.1,
  6: 272.1,
  7: 314.1,
};

export const BAMBU_SWATCHES: { name: string; hex: string }[] = [
  { name: 'PLA Light Grey 10104', hex: '#D4D6D3' },
  { name: 'PLA Charcoal 10101', hex: '#3A3D3F' },
  { name: 'PLA Matte Black', hex: '#1F1F1F' },
  { name: 'PLA Orange 10300', hex: '#E8742F' },
  { name: 'PLA Ivory White', hex: '#F4F1EA' },
  { name: 'PLA Bambu Green', hex: '#00AE42' },
  { name: 'PLA Cobalt Blue', hex: '#0056B8' },
  { name: 'PLA Crimson Red', hex: '#C62828' },
  { name: 'PLA Gold Silk', hex: '#D4AF37' },
  { name: 'PLA Desert Tan', hex: '#C8B08E' },
  { name: 'PLA Slate Blue', hex: '#4B6B8A' },
  { name: 'PLA Olive', hex: '#63714D' },
];

export const PALETTE_PRESETS: { id: string; name: string; palette: PaletteColors }[] = [
  {
    id: 'ussa_official',
    name: 'USSA Official',
    palette: {
      shell: '#D4D6D3',
      interior: '#3A3D3F',
      accent: '#E8742F',
      label: '#F4F1EA',
      labelText: '#1F1F1F',
      tpu: '#1F1F1F',
    },
  },
  {
    id: 'stealth_carbon',
    name: 'Stealth Carbon',
    palette: {
      shell: '#26282B',
      interior: '#18191B',
      accent: '#E8742F',
      label: '#2D3136',
      labelText: '#F4F1EA',
      tpu: '#1F1F1F',
    },
  },
  {
    id: 'bambu_lab',
    name: 'Bambu Lab',
    palette: {
      shell: '#ECEEEF',
      interior: '#2E3238',
      accent: '#00AE42',
      label: '#FFFFFF',
      labelText: '#1F1F1F',
      tpu: '#1F1F1F',
    },
  },
  {
    id: 'makita_workshop',
    name: 'Shop Teal',
    palette: {
      shell: '#1E6B7B',
      interior: '#23262A',
      accent: '#F59E0B',
      label: '#F4F1EA',
      labelText: '#1F1F1F',
      tpu: '#1F1F1F',
    },
  },
  {
    id: 'arctic_mono',
    name: 'Arctic Mono',
    palette: {
      shell: '#F2F4F5',
      interior: '#5C646D',
      accent: '#2B3036',
      label: '#FFFFFF',
      labelText: '#111315',
      tpu: '#1F1F1F',
    },
  },
];

let uidCounter = 100;
export function makeId(prefix = 'id'): string {
  uidCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${uidCounter}`;
}

export function makeBox(height: HeightF = 1, labelText = ''): DrawerBoxConfig {
  return {
    id: makeId('box'),
    height,
    lockType: 'key',
    interior: 'gridfinity',
    baseplateHandles: 0,
    gearedRails: false,
    labelEnabled: true,
    labelText,
    dividers: {
      heightMm: height === 1 ? '34.5' : '82.5',
      fullWidthCount: 1,
      fullDepthCount: 1,
      pinFit: 'tight',
      boltCover: false,
    },
  };
}

export const STARTER_TEMPLATES: { id: string; name: string; subtitle: string; project: VaultProject }[] = [
  {
    id: 'l4_starter',
    name: 'L4 Workshop Starter',
    subtitle: '2× L4 Drawers + L4 Sustainer Top · Fits H2S',
    project: {
      name: 'L4 Workshop Starter',
      palette: PALETTE_PRESETS[0].palette,
      labelOptions: { font: 'sans', raiseMm: 0.65 },
      extraParts: [],
      stacks: [
        {
          id: 'stack-1',
          name: 'Main L4 Stack',
          widthFamily: 'L',
          depth: 4,
          roof: 'grid',
          topHandle: 'standard',
          base: 'none',
          backbone: false,
          pegboard: 'none',
          backboneHandle: 'none',
          wallMount: false,
          useUpdatedBoxes: true,
          manualSupports: false,
          layers: [
            {
              id: 'layer-1',
              layout: 'whole',
              kind: 'drawer',
              height: 2,
              boxes: [
                { ...makeBox(1, 'M3-M5 Bolts'), gearedRails: true },
                { ...makeBox(1, 'Heat Inserts'), gearedRails: true },
              ],
            },
            {
              id: 'layer-2',
              layout: 'whole',
              kind: 'drawer',
              height: 1,
              boxes: [makeBox(1, 'PCBs & ICs')],
            },
            {
              id: 'layer-3',
              layout: 'whole',
              kind: 'sustainer',
              height: 1,
              boxes: [],
              sustainerType: 'dividers',
              sustainerDividers: { depthCount: 2, widthCount: 1, sealCount: 0 },
              labelEnabled: true,
              labelText: 'Tools',
            },
          ],
        },
      ],
    },
  },
  {
    id: 'l4_split_ss',
    name: 'Dual-Column S+S on L4',
    subtitle: 'L4 Base Drawer + L² Twin Bay + S4+S4 Split · P1S/X1C friendly',
    project: {
      name: 'Dual-Column S+S Tower',
      palette: PALETTE_PRESETS[0].palette,
      labelOptions: { font: 'sans', raiseMm: 0.65 },
      extraParts: [],
      stacks: [
        {
          id: 'stack-1',
          name: 'L4 Hybrid Stack',
          widthFamily: 'L',
          depth: 4,
          roof: 'bowl',
          topHandle: 'none',
          base: 'none',
          backbone: false,
          pegboard: 'none',
          backboneHandle: 'none',
          wallMount: false,
          useUpdatedBoxes: true,
          manualSupports: false,
          layers: [
            {
              id: 'layer-1',
              layout: 'whole',
              kind: 'drawer',
              height: 2,
              boxes: [makeBox(2, 'Power Tools')],
            },
            {
              id: 'layer-2',
              layout: 'l2',
              kind: 'drawer',
              height: 1,
              boxes: [],
              boxesLeft: [makeBox(1, 'SD Cards')],
              boxesRight: [makeBox(1, 'Cables')],
            },
            {
              id: 'layer-3',
              layout: 'split',
              kind: 'drawer',
              height: 2,
              boxes: [],
              leftModules: [
                { id: 'sub-l1', kind: 'drawer', height: 2, boxes: [makeBox(2, 'Multimeter')] },
              ],
              rightModules: [
                { id: 'sub-r1', kind: 'drawer', height: 1, boxes: [makeBox(1, 'Wera Bits')] },
                { id: 'sub-r2', kind: 'sustainer', height: 1, boxes: [], sustainerType: 'gridfinity', labelEnabled: true, labelText: 'Fasteners' },
              ],
            },
          ],
        },
      ],
    },
  },
  {
    id: 'xl4_mobile_tower',
    name: 'XL4 Rolling Shop Cart',
    subtitle: 'Wheels + Backbone + Pull-Out Trolley Handle + Skadis',
    project: {
      name: 'XL4 Mobile Shop Cart',
      palette: PALETTE_PRESETS[1].palette,
      labelOptions: { font: 'industrial', raiseMm: 0.7 },
      extraParts: [],
      stacks: [
        {
          id: 'stack-1',
          name: 'XL4 Rolling Cart',
          widthFamily: 'XL',
          depth: 4,
          roof: 'heavyweight',
          topHandle: 'none',
          base: 'wheels',
          backbone: true,
          pegboard: 'skadis',
          backboneHandle: 'pullout',
          wallMount: false,
          useUpdatedBoxes: true,
          manualSupports: false,
          layers: [
            {
              id: 'layer-1',
              layout: 'whole',
              kind: 'drawer',
              height: 1,
              boxes: [makeBox(1, 'Wrenches')],
            },
            {
              id: 'layer-2',
              layout: 'xl2',
              kind: 'drawer',
              height: 1,
              boxes: [],
              boxesLeft: [makeBox(1, 'Drills')],
              boxesRight: [makeBox(1, 'Bits')],
            },
            {
              id: 'layer-3',
              layout: 'split',
              kind: 'drawer',
              height: 1,
              boxes: [],
              leftModules: [{ id: 'sub-l1', kind: 'drawer', height: 1, boxes: [makeBox(1, 'Calipers')] }],
              rightModules: [{ id: 'sub-r1', kind: 'drawer', height: 1, boxes: [makeBox(1, 'Batteries')] }],
            },
          ],
        },
      ],
    },
  },
  {
    id: 'm4_wall_cabinet',
    name: 'M4 Wall-Mounted Cabinet',
    subtitle: 'P1S/X1C/A1 Bed-Ready · 2F+1F Drawers + Wall Cleats',
    project: {
      name: 'M4 Wall Cabinet',
      palette: PALETTE_PRESETS[2].palette,
      labelOptions: { font: 'sans', raiseMm: 0.6 },
      extraParts: [],
      stacks: [
        {
          id: 'stack-1',
          name: 'M4 Wall Unit',
          widthFamily: 'M',
          depth: 4,
          roof: 'table',
          topHandle: 'none',
          base: 'none',
          backbone: false,
          pegboard: 'none',
          backboneHandle: 'none',
          wallMount: true,
          useUpdatedBoxes: true,
          manualSupports: false,
          layers: [
            {
              id: 'layer-1',
              layout: 'whole',
              kind: 'drawer',
              height: 2,
              boxes: [makeBox(2, 'Soldering')],
            },
            {
              id: 'layer-2',
              layout: 'whole',
              kind: 'drawer',
              height: 1,
              boxes: [{ ...makeBox(1, 'Resistors'), interior: 'dividers' }],
            },
          ],
        },
      ],
    },
  },
  {
    id: 's4_under_desk',
    name: 'S4 Under-Desk Organizer',
    subtitle: 'Under Table Mount + 3× S4 1F Drawers · Fits A1 mini too',
    project: {
      name: 'Under-Desk S4',
      palette: PALETTE_PRESETS[0].palette,
      labelOptions: { font: 'sans', raiseMm: 0.6 },
      extraParts: [],
      stacks: [
        {
          id: 'stack-1',
          name: 'Desk Hang S4',
          widthFamily: 'S',
          depth: 4,
          roof: 'under_table',
          topHandle: 'none',
          base: 'none',
          backbone: false,
          pegboard: 'none',
          backboneHandle: 'none',
          wallMount: false,
          useUpdatedBoxes: true,
          manualSupports: false,
          layers: [
            { id: 'layer-1', layout: 'whole', kind: 'drawer', height: 1, boxes: [makeBox(1, 'USB & Dongles')] },
            { id: 'layer-2', layout: 'whole', kind: 'drawer', height: 1, boxes: [makeBox(1, 'SD & MicroSD')] },
            { id: 'layer-3', layout: 'whole', kind: 'drawer', height: 1, boxes: [makeBox(1, 'Stationery')] },
          ],
        },
      ],
    },
  },
];
