# USSA Vault Designer (Vault Studio)

Local 3D configurator, multi-printer print planner, hardware BOM generator, AI build assistant, and Bambu Studio `.3mf` exporter built directly for your local **USSA VAULT** STL archive.

> [!NOTE]
> Official USSA VAULT `.stl` files and PDF manual are **not** included in this repository. Point Vault Studio to your own local Vault STL archive folder via `VAULT_ARCHIVE_ROOT`, `cache/config.json`, or auto-detection inside `~/Downloads`.

## Features

- **Interactive 3D CAD Workbench**: Design multi-stack builds with `S` / `M` / `L` / `L²` / `XL` / `XL²` modules, `S+S` and `S+M` split columns, multi-box `2F`/`4F` drawer splits, Sustainers, Roofs (`Gridfinity`, `Table`, `Bowl`, `Heavyweight`, `Under-Table`), TPU Wheels, M8 Casters, Backbones, Pegboards, and Wall Mounts using client-side `meshoptimizer` simplification with **Plain / Ink / Halftone** shading modes. Double-click drawers or Sustainer lids in 3D to open them.
- **Visual Grid Divider Planner**: Configure `20 mm` / `34.5 mm` / `82.5 mm` drawer dividers and wall seals on the exact peg-hole grid, synced live to the 3D drawer interior.
- **AI Architect Drawer**: Describe your storage needs in natural language (e.g. under-desk height limits, item types, color styles) with follow-up refinements powered by local Ollama / LM Studio or the built-in offline Vault Engineer.
- **Multi-Printer Parallel Split & 3D Bambu Plates**: Balance parts automatically across one or multiple printers (e.g. **Bambu Lab H2S** `340×320` + **Bambu Lab A1** `256×256`), preview every bed in 3D or 2D Blueprint view, move compatible plates between printers, and export per-printer `.3mf` files or a combined `.3MF Bundle (.zip)`.
- **Native Bambu Studio `.3MF` Export**: Measures exact STLs with NumPy, auto-splits `x6`/`x7` bases & Sustainer roofs when needed, embeds raised 3D TrueType text labels as multi-color parts, inherits your installed Bambu Studio speed/flow system profiles, and launches **Bambu Studio** with one click.
- **BOM & Build-Aware Assembly Guide**: Exact hardware shopping list (bolts, heat-set inserts, `6205ZZ` bearings, M8 casters, M16 rod cut lengths) paired with checklist steps and official manual page previews.

## Prerequisites

- **Python 3.10+** (`pip install -r server/requirements.txt`)
- **Node.js 18+** (to build the frontend bundle)
- Your local **USSA VAULT** STL archive folder (e.g. `Vault Archive_18.11.2026`)
- *(Optional)* **Bambu Studio** installed locally for one-click launch and system profile inheritance

## Setup & Run (Windows)

1. Install Python dependencies:
   ```powershell
   pip install -r server/requirements.txt
   ```
2. Build the frontend bundle:
   ```powershell
   cd frontend
   npm install
   npm run build
   cd ..
   ```
3. *(Optional)* Set your STL archive path if it is not inside `~/Downloads`:
   ```powershell
   $env:VAULT_ARCHIVE_ROOT = "C:\path\to\Vault Archive_18.11.2026"
   ```
   Or save `{"archive_root": "..."}` in `cache/config.json`.
4. Launch Vault Studio by double-clicking **`start-vault-studio.bat`** (or running `./start-vault-studio.ps1` in PowerShell), then open **http://127.0.0.1:5175**.

## Verification

Run the automated backend & exporter test suite:
```powershell
python server/test_suite.py
```

## Third-Party Attributions

Uses placement metadata and 3D CAD rendering concepts ported from [`doooools/vault-print-planner`](https://github.com/doooools/vault-print-planner) and [`zeux/meshoptimizer`](https://github.com/zeux/meshoptimizer) (MIT License). See [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) for full license text.
