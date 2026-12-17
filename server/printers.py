"""Printer profiles and Bambu Studio 3MF metadata."""

from __future__ import annotations
from dataclasses import dataclass, asdict
from typing import Dict, List, Optional


@dataclass(frozen=True)
class PrinterProfile:
    id: str
    name: str
    brand: str
    bed_w: float
    bed_d: float
    bed_h: float
    bed_exclude_area: List[List[float]]  # list of [x1, y1, x2, y2] mm
    printer_model: str
    printer_settings_id: str
    print_settings_id: str
    filament_suffix: str
    is_bambu: bool = True

    @property
    def short_name(self) -> str:
        n = self.name.replace("Bambu Lab ", "").replace("Carbon", "C").strip()
        if n == "X1 C":
            return "X1C"
        return n

    def to_dict(self) -> dict:
        d = asdict(self)
        d["short_name"] = self.short_name
        return d


PRINTERS: Dict[str, PrinterProfile] = {
    "bambu_h2s": PrinterProfile(
        id="bambu_h2s",
        name="Bambu Lab H2S",
        brand="Bambu Lab",
        bed_w=340.0,
        bed_d=320.0,
        bed_h=340.0,
        bed_exclude_area=[],
        printer_model="Bambu Lab H2S",
        printer_settings_id="Bambu Lab H2S 0.4 nozzle",
        print_settings_id="0.20mm Standard @BBL H2S",
        filament_suffix="@BBL H2S",
    ),
    "bambu_h2d": PrinterProfile(
        id="bambu_h2d",
        name="Bambu Lab H2D",
        brand="Bambu Lab",
        bed_w=350.0,
        bed_d=320.0,
        bed_h=325.0,
        bed_exclude_area=[],
        printer_model="Bambu Lab H2D",
        printer_settings_id="Bambu Lab H2D 0.4 nozzle",
        print_settings_id="0.20mm Standard @BBL H2D",
        filament_suffix="@BBL H2D",
    ),
    "bambu_x1c": PrinterProfile(
        id="bambu_x1c",
        name="Bambu Lab X1 Carbon",
        brand="Bambu Lab",
        bed_w=256.0,
        bed_d=256.0,
        bed_h=256.0,
        bed_exclude_area=[[0.0, 0.0, 18.0, 28.0]],
        printer_model="Bambu Lab X1 Carbon",
        printer_settings_id="Bambu Lab X1 Carbon 0.4 nozzle",
        print_settings_id="0.20mm Standard @BBL X1C",
        filament_suffix="@BBL X1C",
    ),
    "bambu_x1e": PrinterProfile(
        id="bambu_x1e",
        name="Bambu Lab X1E",
        brand="Bambu Lab",
        bed_w=256.0,
        bed_d=256.0,
        bed_h=256.0,
        bed_exclude_area=[[0.0, 0.0, 18.0, 28.0]],
        printer_model="Bambu Lab X1E",
        printer_settings_id="Bambu Lab X1E 0.4 nozzle",
        print_settings_id="0.20mm Standard @BBL X1C",
        filament_suffix="@BBL X1C",
    ),
    "bambu_p1s": PrinterProfile(
        id="bambu_p1s",
        name="Bambu Lab P1S",
        brand="Bambu Lab",
        bed_w=256.0,
        bed_d=256.0,
        bed_h=256.0,
        bed_exclude_area=[[0.0, 0.0, 18.0, 28.0]],
        printer_model="Bambu Lab P1S",
        printer_settings_id="Bambu Lab P1S 0.4 nozzle",
        print_settings_id="0.20mm Standard @BBL X1C",
        filament_suffix="@BBL X1C",
    ),
    "bambu_p1p": PrinterProfile(
        id="bambu_p1p",
        name="Bambu Lab P1P",
        brand="Bambu Lab",
        bed_w=256.0,
        bed_d=256.0,
        bed_h=256.0,
        bed_exclude_area=[[0.0, 0.0, 18.0, 28.0]],
        printer_model="Bambu Lab P1P",
        printer_settings_id="Bambu Lab P1P 0.4 nozzle",
        print_settings_id="0.20mm Standard @BBL P1P",
        filament_suffix="@BBL P1P",
    ),
    "bambu_a1": PrinterProfile(
        id="bambu_a1",
        name="Bambu Lab A1",
        brand="Bambu Lab",
        bed_w=256.0,
        bed_d=256.0,
        bed_h=256.0,
        bed_exclude_area=[],
        printer_model="Bambu Lab A1",
        printer_settings_id="Bambu Lab A1 0.4 nozzle",
        print_settings_id="0.20mm Standard @BBL A1",
        filament_suffix="@BBL A1",
    ),
    "bambu_a1_mini": PrinterProfile(
        id="bambu_a1_mini",
        name="Bambu Lab A1 mini",
        brand="Bambu Lab",
        bed_w=180.0,
        bed_d=180.0,
        bed_h=180.0,
        bed_exclude_area=[],
        printer_model="Bambu Lab A1 mini",
        printer_settings_id="Bambu Lab A1 mini 0.4 nozzle",
        print_settings_id="0.20mm Standard @BBL A1M",
        filament_suffix="@BBL A1M",
    ),
    "prusa_xl": PrinterProfile(
        id="prusa_xl",
        name="Prusa XL",
        brand="Prusa",
        bed_w=360.0,
        bed_d=360.0,
        bed_h=360.0,
        bed_exclude_area=[],
        printer_model="Bambu Lab H2S",
        printer_settings_id="Bambu Lab H2S 0.4 nozzle",
        print_settings_id="0.20mm Standard @BBL H2S",
        filament_suffix="@BBL H2S",
        is_bambu=False,
    ),
    "voron_350": PrinterProfile(
        id="voron_350",
        name="Voron 2.4 350",
        brand="Voron",
        bed_w=350.0,
        bed_d=350.0,
        bed_h=330.0,
        bed_exclude_area=[],
        printer_model="Bambu Lab H2S",
        printer_settings_id="Bambu Lab H2S 0.4 nozzle",
        print_settings_id="0.20mm Standard @BBL H2S",
        filament_suffix="@BBL H2S",
        is_bambu=False,
    ),
}


def get_printer(printer_id: str, custom_bed: Optional[dict] = None) -> PrinterProfile:
    if printer_id == "custom" and custom_bed:
        return PrinterProfile(
            id="custom",
            name=f"Custom ({int(custom_bed.get('bedW', 256))}x{int(custom_bed.get('bedD', 256))}x{int(custom_bed.get('bedH', 256))})",
            brand="Custom",
            bed_w=float(custom_bed.get("bedW", 256.0)),
            bed_d=float(custom_bed.get("bedD", 256.0)),
            bed_h=float(custom_bed.get("bedH", 256.0)),
            bed_exclude_area=[],
            printer_model="Bambu Lab H2S",
            printer_settings_id="Bambu Lab H2S 0.4 nozzle",
            print_settings_id="0.20mm Standard @BBL H2S",
            filament_suffix="@BBL H2S",
            is_bambu=False,
        )
    return PRINTERS.get(printer_id, PRINTERS["bambu_h2s"])


def get_printers_by_ids(
    printer_ids: Optional[List[str]] = None,
    fallback_id: str = "bambu_h2s",
    custom_bed: Optional[dict] = None,
) -> List[PrinterProfile]:
    ids = [pid for pid in (printer_ids or []) if pid]
    if not ids:
        ids = [fallback_id or "bambu_h2s"]
    seen = set()
    out: List[PrinterProfile] = []
    for pid in ids:
        if pid in seen:
            continue
        seen.add(pid)
        out.append(get_printer(pid, custom_bed))
    return out or [get_printer(fallback_id, custom_bed)]


def list_printers() -> List[dict]:
    return [p.to_dict() for p in PRINTERS.values()]
