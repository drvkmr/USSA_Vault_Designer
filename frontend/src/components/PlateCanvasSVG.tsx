import React, { useState } from 'react';
import { PlanPlate, PlanPlateItem, PrinterInfo } from '../types/vault';

interface PlateCanvasSVGProps {
  plate: PlanPlate;
  printer: PrinterInfo;
  marginMm: number;
  large?: boolean;
}

function isDarkColor(hex: string): boolean {
  const c = hex.replace('#', '');
  if (c.length !== 6) return false;
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 75;
}

export const PlateCanvasSVG: React.FC<PlateCanvasSVGProps> = ({
  plate,
  printer,
  marginMm,
  large = false,
}) => {
  const [hovered, setHovered] = useState<PlanPlateItem | null>(null);
  const bw = plate.bedW ?? printer.bed_w;
  const bd = plate.bedD ?? printer.bed_d;
  const excl = plate.bedExcludeArea ?? printer.bed_exclude_area;

  return (
    <div className="relative select-none">
      <svg
        viewBox={`0 0 ${bw} ${bd}`}
        className={`w-full rounded-lg border border-zinc-700/80 bg-[#14171c] ${
          large ? 'max-h-[70vh]' : 'aspect-square'
        }`}
      >
        {/* Bed Grid (25mm) */}
        {Array.from({ length: Math.floor(bw / 25) }, (_, i) => (i + 1) * 25).map((gx) => (
          <line
            key={`gx-${gx}`}
            x1={gx}
            y1={0}
            x2={gx}
            y2={bd}
            stroke="#22262e"
            strokeWidth={0.6}
          />
        ))}
        {Array.from({ length: Math.floor(bd / 25) }, (_, i) => (i + 1) * 25).map((gy) => (
          <line
            key={`gy-${gy}`}
            x1={0}
            y1={bd - gy}
            x2={bw}
            y2={bd - gy}
            stroke="#22262e"
            strokeWidth={0.6}
          />
        ))}

        {/* Safe Margin */}
        <rect
          x={marginMm}
          y={marginMm}
          width={Math.max(1, bw - 2 * marginMm)}
          height={Math.max(1, bd - 2 * marginMm)}
          fill="none"
          stroke="#323844"
          strokeWidth={0.8}
          strokeDasharray="3 3"
        />

        {/* Printer Exclude Zones (e.g. X1C/P1S cutter corner) */}
        {excl?.map((ex, idx) => {
          const [x1, y1, x2, y2] = ex;
          return (
            <rect
              key={`ex-${idx}`}
              x={x1}
              y={bd - y2}
              width={x2 - x1}
              height={y2 - y1}
              fill="rgba(239, 68, 68, 0.25)"
              stroke="#ef4444"
              strokeWidth={1}
            />
          );
        })}

        {/* Nested Parts (using exact 2D convex hull polygons) */}
        {plate.items.map((item, idx) => {
          const hasHull = item.hull2d && item.hull2d.length >= 3;
          const pts = hasHull
            ? item.hull2d.map(([hx, hy]) => `${(item.x + hx).toFixed(1)},${(bd - (item.y + hy)).toFixed(1)}`).join(' ')
            : '';

          const darkFill = isDarkColor(item.colorHex);
          const strokeCol = item.oversized ? '#ef4444' : hovered === item ? '#ffffff' : darkFill ? '#71717a' : '#09090b';

          return (
            <g
              key={idx}
              onMouseEnter={() => setHovered(item)}
              onMouseLeave={() => setHovered(null)}
              className="cursor-pointer"
            >
              {hasHull ? (
                <polygon
                  points={pts}
                  fill={item.colorHex}
                  fillOpacity={item.oversized ? 0.35 : 0.9}
                  stroke={strokeCol}
                  strokeWidth={hovered === item ? 2.2 : 1.2}
                />
              ) : (
                <rect
                  x={item.x}
                  y={bd - (item.y + item.d)}
                  width={item.w}
                  height={item.d}
                  fill={item.colorHex}
                  fillOpacity={0.9}
                  stroke={strokeCol}
                  strokeWidth={1.2}
                />
              )}

              {/* Support indicator badge */}
              {item.supportMode !== 'none' && item.w > 18 && item.d > 18 && (
                <circle
                  cx={item.x + item.w * 0.5}
                  cy={bd - (item.y + item.d * 0.5)}
                  r={Math.min(5, Math.min(item.w, item.d) * 0.14)}
                  fill="#f59e0b"
                  stroke="#09090b"
                  strokeWidth={0.8}
                />
              )}

              {large && !item.oversized && item.w > 46 && item.d > 26 && (
                <text
                  x={item.x + item.w * 0.5}
                  y={bd - (item.y + item.d * 0.5) + 3}
                  textAnchor="middle"
                  fontSize={7.5}
                  fill={darkFill ? '#f4f4f5' : '#09090b'}
                  fontWeight="700"
                  pointerEvents="none"
                >
                  {item.name.slice(0, 14)}
                </text>
              )}
            </g>
          );
        })}

        {/* Origin marker */}
        <circle cx={0} cy={bd} r={3} fill="#E8742F" />
      </svg>

      {hovered && (
        <div className="mt-1.5 text-[11px] bg-zinc-950 border border-zinc-700 rounded-md px-2.5 py-1.5 flex items-center justify-between gap-2">
          <div className="truncate font-medium text-zinc-100">
            {hovered.name}
            {hovered.labelText ? ` ("${hovered.labelText}")` : ''}
          </div>
          <div className="shrink-0 font-mono text-[10px] text-zinc-400">
            {hovered.w}×{hovered.d}×{hovered.z}mm · {hovered.angleDeg}°
            {hovered.supportMode !== 'none' ? ` · ${hovered.supportMode}` : ''}
          </div>
        </div>
      )}
    </div>
  );
};
