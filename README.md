<div align="center">

# USSA Vault Designer (Vault Studio)

**Local 3D CAD configurator, multi-printer plate planner, AI build architect, and native Bambu Studio `.3mf` exporter for the USSA VAULT modular storage system.**

[![Website](https://img.shields.io/badge/Website-Live%20Showcase-E8742F?style=for-the-badge)](https://drvkmr.github.io/USSA_Vault_Designer/)
[![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB?style=for-the-badge&logo=python&logoColor=white)](server/requirements.txt)
[![React + Three.js](https://img.shields.io/badge/Frontend-React%20%2B%20Three.js-18181B?style=for-the-badge&logo=threedotjs&logoColor=white)](frontend/package.json)
[![Bambu Studio](https://img.shields.io/badge/Export-Bambu%20Studio%20.3MF-00AE42?style=for-the-badge)](server/exporter_3mf.py)
[![License: MIT](https://img.shields.io/badge/License-MIT-zinc?style=for-the-badge)](THIRD_PARTY_LICENSES.md)

<br />

<img src="docs/images/hero-design-3d.png" alt="Vault Studio 3D CAD Workbench with Grid Dividers & Top Carry Handle" width="100%" />

</div>

---

> [!NOTE]
> Official USSA VAULT `.stl` files and PDF manual are **not** included in this repository. Point Vault Studio to your own local USSA STL archive (`~/Downloads`, `VAULT_ARCHIVE_ROOT`, or `cache/config.json`).

---

## How Vault Studio Compares to Existing Community Tools

The USSA community has built several great browser-based tools—including [`doooools/vault-print-planner`](https://doooools.github.io/vault-print-planner/), [`vault.romy.io`](https://vault.romy.io/), and [`vault.yanrui.top`](https://vault.yanrui.top). Browser-only planners are ideal when you want instant, zero-install access from any device (and Vault Studio directly builds on `doooools/vault-print-planner`'s MIT-licensed CAD placement data and `meshoptimizer` rendering pipeline).

Because **Vault Studio** runs locally as a **React + Three.js + Python/Flask desktop-style workbench**, it unlocks workflows that browser-only apps cannot easily perform:

| Capability | Browser-Only Planners (`vault-print-planner`, `vault.romy.io`, `vault.yanrui.top`) | **Vault Studio (Local Full-Stack)** |
| --- | --- | --- |
| **Setup & Runtime** | Instant in-browser URL (zero install) | Local React + Python/Flask app on `127.0.0.1` (one-click Windows launcher) |
| **STL Archive Access** | Browser folder picker; constrained by browser memory limits | Direct local indexing of the full ~27 GB / 792-STL USSA archive with persistent geometry caching |
| **Multi-Printer Fleet Splitting** | Single printer bed at a time | Automatic parallel splitting across mixed printers (e.g., **H2S** `340×320` + **A1** `256×256`), per-plate `⇄` reassignment, and fleet `.3mf` ZIP export |
| **Bambu Studio Integration & Speed** | Manual STL/3MF download and manual import/profile setup | 1-click native launch (`Open in Bambu Studio` / `Send Plate`) inheriting your installed Bambu Studio machine/process/filament JSON profiles (~470 keys, native speeds, accelerations, volumetric flow) |
| **Print Plates View & Ordering** | 2D plate list or basic preview | Interactive **3D Bambu-style multi-plate overview** + 2D blueprint, logical build-order sorting (`Plate 01 = Modules`), compact `MaxRects` packing, and custom raised 3D TrueType labels |
| **Natural-Language Design** | Manual layer-by-layer clicking | Built-in conversational **Vault AI Architect** (Ollama / LM Studio / built-in offline mode) with follow-up refinements |
| **Drawer Interiors & Guardrails** | Manual parts selection | Interactive peg-hole **Grid Divider Planner** synced live to open 3D drawers + automatic USSA hardware compatibility checks (roofs, handles, casters, wall mounts) |

**When to pick which:**
- **Pick a browser-only planner** (`vault-print-planner`, `vault.romy.io`, `vault.yanrui.top`) if you want quick online planning with zero local setup.
- **Pick Vault Studio** if you own the full local USSA STL archive, slice in Bambu Studio (especially across multiple printers like an H2S + A1), and want an end-to-end CAD → Plate → Bambu → Manual workflow.

---

## Feature Tour

### 1. Parallel Multi-Printer Plate Splitting & 3D Bambu Plates
Have more than one printer (for example a **Bambu Lab H2S** + **Bambu Lab A1**)? Enable multiple printers in the fleet bar and Vault Studio automatically pins oversized `L`/`XL` parts to your larger bed while balancing drawers, dividers, facades, runners, locks, and labels across smaller beds — cutting total print wall-clock time nearly in half.
- **Logical Plate Ordering**: Structural Modules always sort onto **Plate 01**, followed by Roofs/Baseplates, Facades, Drawer Boxes, Mechanics, TPU, and Labels.
- **Compact 4-Sided Packing**: `MaxRects` bin-packing keeps identical parts together in uniform parallel rows with strict 5 mm spacing.
- **Full-Profile `.3MF` Export**: Inherits installed Bambu Studio system JSON profiles (`200–350 mm/s` speeds, `10000 mm/s²` H2S acceleration, `25 mm³/s` PLA volumetric flow, `grid` infill) and launches directly into Bambu Studio (`Open in Bambu Studio`, `Send Plate`, or `.3MF Fleet Bundle`).

<img src="docs/images/multi-printer-plates.png" alt="Multi-Printer 3D Bambu Plates showing H2S and A1 split" width="100%" />

---

### 2. Conversational AI Architect & Visual Divider Planner

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Vault AI Architect</strong><br />
      <sub>Describe your storage goals, height constraints (e.g. under-desk ≤ 500 mm), and style. Generates a rule-checked Vault stack live in 3D with follow-up refinements via Ollama, LM Studio, or the built-in offline Vault engineer.</sub>
      <br /><br />
      <img src="docs/images/ai-architect.png" alt="Vault AI Architect Drawer" width="100%" />
    </td>
    <td width="50%" valign="top">
      <strong>Visual Grid Divider Planner</strong><br />
      <sub>Click peg-hole slots to place <code>20 mm</code>, <code>34.5 mm</code>, or <code>82.5 mm</code> drawer dividers and edge seals. Syncs straight to the open 3D drawer interior and exact pin/seal counts in your BOM.</sub>
      <br /><br />
      <img src="docs/images/divider-planner.png" alt="Visual Grid Divider Planner Modal" width="100%" />
    </td>
  </tr>
</table>

---

### 3. Hardware BOM & Build-Specific Assembly Guide
- Automatically counts every **M4 / M6 screw**, **heat-set insert**, **6205ZZ bearing**, **M8 caster**, **Axle/Trolley M16 rod cut length**, and **raised 3D TrueType label**.
- Filters official USSA VAULT manual pages directly to the modules and modifications in your stack, with interactive completion checklists and high-res diagram zoom.

<img src="docs/images/assembly-bom.png" alt="Build-Specific Assembly Guide paired with official manual pages" width="100%" />

---

## Supported Printers

| Printer | Build Volume (`W × D × H`) | Notes |
| --- | --- | --- |
| **Bambu Lab H2S** | `340 × 320 × 340 mm` | Full-size L4–L7, native `@BBL H2S` speed/flow profiles |
| **Bambu Lab H2D** | `350 × 320 × 325 mm` | Large dual-nozzle profile |
| **Bambu Lab X1C / X1E / P1S / P1P** | `256 × 256 × 256 mm` | Respects cutter exclusion corner + auto-splits `x6`/`x7` |
| **Bambu Lab A1** | `256 × 256 × 256 mm` | Ideal partner with H2S in Multi-Printer Split mode |
| **Bambu Lab A1 mini** | `180 × 180 × 180 mm` | Compact bed packing |
| **Prusa XL / Voron 2.4 350 / Custom** | Configurable | Custom bed width, depth, and height supported |

---

## Quick Start (Windows / Dev)

1. **Install Python dependencies**:
   ```powershell
   pip install -r server/requirements.txt
   ```
2. **Build the frontend bundle**:
   ```powershell
   cd frontend
   npm install
   npm run build
   cd ..
   ```
3. **Configure your local USSA STL archive** *(auto-detected if placed under `~/Downloads`)*:
   ```powershell
   $env:VAULT_ARCHIVE_ROOT = "C:\path\to\Vault Archive_18.11.2026"
   ```
   Or save `{"archive_root": "..."}` inside `cache/config.json`.
4. **Launch Vault Studio**:
   Double-click **`start-vault-studio.bat`** (or run `./start-vault-studio.ps1`), then open **http://127.0.0.1:5175**.

---

## Repository Structure

```text
USSA_Vault_Designer/
├── docs/                  # GitHub Pages website & showcase screenshots
├── frontend/              # React + TypeScript + Three.js + meshoptimizer worker UI
│   ├── src/components/    # Workbench, Plates view, AI Architect, BOM, Manual Guide
│   └── src/three/         # CAD & Multi-Plate 3D engines (Plain / Ink / Halftone)
├── server/                # Flask API, STL indexer, Nester & Bambu .3MF exporter
│   ├── app.py             # API server + built dist static host
│   ├── vault_rules.py     # Complete USSA part matrix & hardware BOM rules
│   ├── nester.py          # 2D MaxRects packer + multi-printer parallel balancer
│   ├── exporter_3mf.py    # Native Bambu Studio multi-plate .3MF & STL zip generator
│   └── test_suite.py      # 10-part automated test & 3MF geometry integrity suite
├── start-vault-studio.bat # One-click Windows launcher
└── THIRD_PARTY_LICENSES.md
```

---

## Verification

Run all 10 automated backend, plate-packing, label-mesh, AI Architect, and `.3mf` integrity test suites:

```powershell
python server/test_suite.py
```

---

## Third-Party Attributions

Uses CAD placement data (`stl-placements.json`, `stl-revisions.json`) and 3D rendering architecture ported from [`doooools/vault-print-planner`](https://github.com/doooools/vault-print-planner) and [`zeux/meshoptimizer`](https://github.com/zeux/meshoptimizer) (MIT License). See [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
