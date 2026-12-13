"use client";

import { useState } from "react";
import type { ChartData } from "@/types/insightlab";

type ChartPreviewProps = {
  chartType: string;
  data?: ChartData | null;
};

function shortLabel(value: string): string {
  return value.length > 12 ? `${value.slice(0, 11)}…` : value;
}

function formatTick(num: number): string {
  const abs = Math.abs(num);
  if (abs >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${(num / 1_000).toFixed(0)}k`;
  if (abs >= 100) return num.toFixed(0);
  if (abs >= 1) return num.toFixed(1);
  if (abs === 0) return "0";
  return num.toPrecision(2);
}

export default function ChartPreview({ chartType, data }: ChartPreviewProps) {
  const [hoverBarIdx, setHoverBarIdx] = useState<number | null>(null);
  const [hoverPoint, setHoverPoint] = useState<{ x: number; y: number; index: number } | null>(null);
  const [hoverCell, setHoverCell] = useState<{ row: string; col: string; value: number | null } | null>(
    null,
  );

  if (!data) {
    return <div className="chart-empty">Chart data is not available for this recommendation.</div>;
  }

  // 1. SCATTER PLOT WITH OLS TRENDLINE & HOVER TELEMETRY
  if (chartType === "scatter plot") {
    const points = (data.points ?? []).filter(
      (point): point is { x: number; y: number } =>
        typeof point.x === "number" &&
        Number.isFinite(point.x) &&
        typeof point.y === "number" &&
        Number.isFinite(point.y),
    );
    if (!points.length) {
      return <div className="chart-empty">Not enough paired numeric values to draw this chart.</div>;
    }

    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const xRange = maxX - minX || 1;
    const yRange = maxY - minY || 1;

    // Compute OLS linear fit y = a + b*x
    const meanX = xs.reduce((s, v) => s + v, 0) / points.length;
    const meanY = ys.reduce((s, v) => s + v, 0) / points.length;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (const p of points) {
      const dx = p.x - meanX;
      const dy = p.y - meanY;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    }
    const slope = sxx > 0 ? sxy / sxx : 0;
    const intercept = meanY - slope * meanX;
    const r2 = sxx > 0 && syy > 0 ? (sxy * sxy) / (sxx * syy) : 0;

    const toSvgX = (x: number) => 42 + ((x - minX) / xRange) * 308;
    const toSvgY = (y: number) => 136 - ((y - minY) / yRange) * 118;

    const yAtMinX = Math.max(minY, Math.min(maxY, intercept + slope * minX));
    const yAtMaxX = Math.max(minY, Math.min(maxY, intercept + slope * maxX));

    return (
      <div className="scatter-wrap">
        <div className="chart-live-strip">
          <span>
            OLS FIT · R² = <strong>{r2.toFixed(3)}</strong>
          </span>
          {hoverPoint ? (
            <span className="chart-live-readout">
              #{hoverPoint.index + 1} · ({formatTick(hoverPoint.x)}, {formatTick(hoverPoint.y)})
            </span>
          ) : (
            <span>Hover nodes for coordinates</span>
          )}
        </div>

        <svg viewBox="0 0 364 162" role="img" aria-label={`Scatter plot with ${points.length} observations`}>
          {/* Horizontal gridlines */}
          {[0, 1, 2, 3].map((tick) => {
            const y = 18 + tick * 39.3;
            return <line key={tick} x1="42" x2="352" y1={y} y2={y} className="chart-gridline" />;
          })}

          {/* Axes */}
          <line x1="42" y1="16" x2="42" y2="138" className="chart-axis" />
          <line x1="42" y1="138" x2="352" y2="138" className="chart-axis" />

          {/* OLS Trendline */}
          {points.length >= 3 && sxx > 0 && (
            <line
              x1={toSvgX(minX)}
              y1={toSvgY(yAtMinX)}
              x2={toSvgX(maxX)}
              y2={toSvgY(yAtMaxX)}
              className="scatter-trendline"
            />
          )}

          {/* Axis domain labels */}
          <text x="37" y="23" textAnchor="end" className="svg-tick-label">
            {formatTick(maxY)}
          </text>
          <text x="37" y="138" textAnchor="end" className="svg-tick-label">
            {formatTick(minY)}
          </text>
          <text x="44" y="153" textAnchor="start" className="svg-tick-label">
            {formatTick(minX)}
          </text>
          <text x="350" y="153" textAnchor="end" className="svg-tick-label">
            {formatTick(maxX)}
          </text>

          {/* Observation nodes */}
          {points.map((point, index) => {
            const cx = toSvgX(point.x);
            const cy = toSvgY(point.y);
            const active = hoverPoint?.index === index;
            return (
              <circle
                key={index}
                cx={cx}
                cy={cy}
                r={active ? 5.2 : 3.1}
                className={`scatter-point ${active ? "active" : ""}`}
                onMouseEnter={() => setHoverPoint({ x: point.x, y: point.y, index })}
                onMouseLeave={() => setHoverPoint(null)}
              />
            );
          })}
        </svg>
        <div className="chart-footnote">
          {points.length.toLocaleString()} paired observations · OLS regression overlay
        </div>
      </div>
    );
  }

  // 2. CORRELATION HEATMAP WITH INTERACTIVE CELL INSPECTOR
  if (chartType === "correlation heatmap") {
    const rows = data.matrix ?? [];
    const labels = data.labels ?? rows.map((r) => r.name);
    const size = labels.length;
    if (!rows.length || !size) {
      return <div className="chart-empty">Correlation matrix is unavailable.</div>;
    }

    return (
      <div className="heatmap-wrap">
        <div className="chart-live-strip">
          <span>PEARSON MATRIX ({size}×{size})</span>
          {hoverCell ? (
            <span className="chart-live-readout">
              {hoverCell.row} × {hoverCell.col}:{" "}
              <strong>{hoverCell.value === null ? "N/A" : hoverCell.value.toFixed(3)}</strong>
            </span>
          ) : (
            <span>Hover cell to inspect pair</span>
          )}
        </div>

        <div
          className="heatmap-grid"
          style={{ gridTemplateColumns: `minmax(68px, auto) repeat(${size}, minmax(30px, 1fr))` }}
        >
          <div className="heatmap-corner" />
          {labels.map((colLabel) => (
            <div key={colLabel} className="heatmap-col-head" title={colLabel}>
              {shortLabel(colLabel)}
            </div>
          ))}

          {rows.flatMap((row, rowIndex) => [
            <div key={`row-${row.name}-${rowIndex}`} className="heatmap-row-head" title={row.name}>
              {shortLabel(row.name)}
            </div>,
            ...row.values.map((value, columnIndex) => {
              const opacity = value === null ? 0.14 : 0.16 + Math.abs(value) * 0.78;
              const color =
                value === null
                  ? "rgba(100, 116, 139, 0.16)"
                  : value >= 0
                    ? `rgba(56, 189, 248, ${opacity})`
                    : `rgba(244, 63, 94, ${opacity})`;
              const colName = labels[columnIndex] ?? `Col ${columnIndex + 1}`;
              return (
                <div
                  key={`${rowIndex}-${columnIndex}`}
                  className="heatmap-cell"
                  style={{ background: color }}
                  onMouseEnter={() => setHoverCell({ row: row.name, col: colName, value })}
                  onMouseLeave={() => setHoverCell(null)}
                >
                  {value === null ? "—" : value.toFixed(2)}
                </div>
              );
            }),
          ])}
        </div>
        <div className="chart-footnote">Cyan = positive (+1.0) · Rose = inverse (−1.0)</div>
      </div>
    );
  }

  // 3. HISTOGRAM & CATEGORY DISTRIBUTION BARS
  const labels = data.labels ?? [];
  const values = data.values ?? [];
  if (!labels.length || !values.length) {
    return <div className="chart-empty">There are no non-empty values to visualize.</div>;
  }

  const maximum = Math.max(...values, 1);
  const total = values.reduce((sum, v) => sum + v, 0) || 1;
  const activeBar = hoverBarIdx !== null ? { label: labels[hoverBarIdx], value: values[hoverBarIdx] } : null;

  return (
    <div className="bar-chart-wrap">
      <div className="chart-live-strip">
        <span>N = {total.toLocaleString()}</span>
        {activeBar ? (
          <span className="chart-live-readout">
            {activeBar.label}: <strong>{activeBar.value.toLocaleString()}</strong> (
            {((activeBar.value / total) * 100).toFixed(1)}%)
          </span>
        ) : (
          <span>Hover bin for frequency</span>
        )}
      </div>

      <div className="bar-chart">
        {values.map((value, index) => {
          const isHovered = hoverBarIdx === index;
          return (
            <div
              className={`bar-column ${isHovered ? "active" : ""}`}
              key={`${labels[index]}-${index}`}
              onMouseEnter={() => setHoverBarIdx(index)}
              onMouseLeave={() => setHoverBarIdx(null)}
            >
              <span className="bar-value">{value.toLocaleString()}</span>
              <div className="bar-track">
                <div
                  className="bar-fill"
                  style={{ height: `${Math.max(4, (value / maximum) * 100)}%` }}
                />
              </div>
              <span className="bar-label" title={labels[index]}>
                {shortLabel(labels[index] ?? "")}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
