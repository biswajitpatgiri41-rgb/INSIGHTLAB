"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  BarChart2,
  GitCommitHorizontal,
  Grid,
  LineChart,
  ScatterChart,
  SlidersHorizontal,
} from "lucide-react";
import {
  SERIES_PALETTE,
  computeBoxStats,
  computeRegression,
  formatCompact,
  interpolatePaletteCss,
  toFiniteNumber,
} from "@/lib/analytics-math";
import type { ColumnProfile } from "@/types/insightlab";

export type StudioMode2D =
  | "scatter2d"
  | "timeseries"
  | "grouped"
  | "boxplot"
  | "density2d"
  | "parallel";

type FitMode = "none" | "linear" | "quadratic";
type AggMode2D = "mean" | "median" | "sum" | "max" | "count";

type VisualizationStudio2DProps = {
  rows: Array<Record<string, unknown>>;
  columns: ColumnProfile[];
};

function shortText(str: string, max = 14): string {
  return str.length > max ? `${str.slice(0, max - 1)}…` : str;
}

export default function VisualizationStudio2D({ rows, columns }: VisualizationStudio2DProps) {
  const numericCols = useMemo(
    () => columns.filter((c) => c.kind === "numeric").map((c) => c.name),
    [columns],
  );
  const categoricalCols = useMemo(
    () =>
      columns
        .filter((c) => c.kind === "categorical" && c.unique > 1 && c.unique <= 24)
        .map((c) => c.name),
    [columns],
  );
  const datetimeCols = useMemo(
    () => columns.filter((c) => c.kind === "datetime").map((c) => c.name),
    [columns],
  );

  const [mode, setMode] = useState<StudioMode2D>("scatter2d");

  // Scatter 2D state
  const [xCol, setXCol] = useState<string>("");
  const [yCol, setYCol] = useState<string>("");
  const [colorCol, setColorCol] = useState<string>("__none__");
  const [sizeCol, setSizeCol] = useState<string>("__none__");
  const [fitMode, setFitMode] = useState<FitMode>("linear");
  const [hoverScatterIdx, setHoverScatterIdx] = useState<number | null>(null);

  // Time-series / multi-metric line state
  const [tsXCol, setTsXCol] = useState<string>("__index__");
  const [tsMetrics, setTsMetrics] = useState<string[]>([]);
  const [tsNormalize, setTsNormalize] = useState<boolean>(true);
  const [tsSmooth, setTsSmooth] = useState<boolean>(false);
  const [hoverTsIdx, setHoverTsIdx] = useState<number | null>(null);

  // Grouped aggregation state
  const [groupCol, setGroupCol] = useState<string>("");
  const [splitCol, setSplitCol] = useState<string>("__none__");
  const [aggMetric, setAggMetric] = useState<string>("");
  const [aggFn, setAggFn] = useState<AggMode2D>("mean");
  const [hoverGroupKey, setHoverGroupKey] = useState<string | null>(null);

  // Boxplot state
  const [boxCatCol, setBoxCatCol] = useState<string>("");
  const [boxNumCol, setBoxNumCol] = useState<string>("");
  const [hoverBoxCat, setHoverBoxCat] = useState<string | null>(null);

  // 2D Density state
  const [hoverBin, setHoverBin] = useState<{ xi: number; yi: number; count: number } | null>(null);

  // Parallel coordinates state
  const [parallelColorCol, setParallelColorCol] = useState<string>("__none__");
  const [hoverParallelRow, setHoverParallelRow] = useState<number | null>(null);

  // Initialize sensible defaults whenever schema changes
  useEffect(() => {
    setXCol(numericCols[0] ?? "");
    setYCol(numericCols[1] ?? numericCols[0] ?? "");
    setColorCol(categoricalCols[0] ?? "__none__");
    setSizeCol(numericCols[2] ?? "__none__");
    setTsXCol(datetimeCols[0] ?? numericCols[0] ?? "__index__");
    setTsMetrics(numericCols.slice(0, 3));
    setGroupCol(categoricalCols[0] ?? "");
    setSplitCol(categoricalCols[1] ?? "__none__");
    setAggMetric(numericCols[0] ?? "");
    setBoxCatCol(categoricalCols[0] ?? "");
    setBoxNumCol(numericCols[0] ?? "");
    setParallelColorCol(categoricalCols[0] ?? numericCols[0] ?? "__none__");
    setHoverScatterIdx(null);
    setHoverTsIdx(null);
    setHoverGroupKey(null);
    setHoverBoxCat(null);
    setHoverBin(null);
    setHoverParallelRow(null);
  }, [numericCols, categoricalCols, datetimeCols]);

  // Color lookup helper
  const colorInfo = useMemo(() => {
    const activeCol = mode === "parallel" ? parallelColorCol : colorCol;
    if (activeCol === "__none__") {
      return { kind: "none" as const, categories: [] as string[], min: 0, max: 1 };
    }
    const prof = columns.find((c) => c.name === activeCol);
    if (prof?.kind === "numeric") {
      const nums = rows
        .map((r) => toFiniteNumber(r[activeCol]))
        .filter((v): v is number => v !== null);
      const min = nums.length ? Math.min(...nums) : 0;
      const max = nums.length ? Math.max(...nums) : 1;
      return { kind: "numeric" as const, categories: [] as string[], min, max: max === min ? min + 1 : max };
    }
    const cats = Array.from(
      new Set(
        rows
          .map((r) => r[activeCol])
          .filter((v) => v !== null && v !== undefined && String(v).trim() !== "")
          .map(String),
      ),
    ).slice(0, SERIES_PALETTE.length);
    return { kind: "categorical" as const, categories: cats, min: 0, max: 1 };
  }, [mode, parallelColorCol, colorCol, columns, rows]);

  const resolveColor = useCallback(
    (row: Record<string, unknown>, colName: string): { color: string; group: string } => {
      if (colName === "__none__") return { color: "#38bdf8", group: "All" };
      if (colorInfo.kind === "categorical") {
        const val =
          row[colName] === null || row[colName] === undefined || String(row[colName]).trim() === ""
            ? "Missing"
            : String(row[colName]);
        const idx = colorInfo.categories.indexOf(val);
        return {
          color: idx >= 0 ? SERIES_PALETTE[idx % SERIES_PALETTE.length] : "#64748b",
          group: val,
        };
      }
      const num = toFiniteNumber(row[colName]);
      if (num === null) return { color: "#64748b", group: "Missing" };
      const t = (num - colorInfo.min) / (colorInfo.max - colorInfo.min || 1);
      return { color: interpolatePaletteCss(t, "cyber"), group: formatCompact(num) };
    },
    [colorInfo],
  );

  // ===========================================================================
  // 1. MULTI-SERIES SCATTER + REGRESSION
  // ===========================================================================
  const scatterModel = useMemo(() => {
    if (!xCol || !yCol) return null;
    const sizeVals =
      sizeCol !== "__none__"
        ? rows.map((r) => toFiniteNumber(r[sizeCol])).filter((v): v is number => v !== null)
        : [];
    const minS = sizeVals.length ? Math.min(...sizeVals) : 0;
    const maxS = sizeVals.length ? Math.max(...sizeVals) : 1;
    const spanS = maxS - minS || 1;

    const pts: Array<{
      rowIndex: number;
      x: number;
      y: number;
      color: string;
      group: string;
      radius: number;
      sizeVal: number | null;
    }> = [];

    rows.forEach((row, rowIndex) => {
      const xv = toFiniteNumber(row[xCol]);
      const yv = toFiniteNumber(row[yCol]);
      if (xv === null || yv === null) return;
      const { color, group } = resolveColor(row, colorCol);
      let radius = rows.length > 300 ? 3.2 : 4.6;
      let sizeVal: number | null = null;
      if (sizeCol !== "__none__") {
        const sv = toFiniteNumber(row[sizeCol]);
        if (sv !== null) {
          sizeVal = sv;
          radius = 3 + ((sv - minS) / spanS) * 7.5;
        }
      }
      pts.push({ rowIndex, x: xv, y: yv, color, group, radius, sizeVal });
    });

    if (!pts.length) return null;
    const minX = Math.min(...pts.map((p) => p.x));
    const maxX = Math.max(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y));
    const maxY = Math.max(...pts.map((p) => p.y));
    const reg = computeRegression(pts.map((p) => ({ x: p.x, y: p.y })));

    return {
      pts,
      minX,
      maxX,
      minY,
      maxY,
      xSpan: maxX - minX || 1,
      ySpan: maxY - minY || 1,
      reg,
    };
  }, [rows, xCol, yCol, colorCol, sizeCol, resolveColor]);

  // ===========================================================================
  // 2. MULTI-METRIC TIME-SERIES / SEQUENCE EXPLORER
  // ===========================================================================
  const timeSeriesModel = useMemo(() => {
    if (!tsMetrics.length || !rows.length) return null;

    const indexed = rows.map((row, idx) => {
      let sortKey = idx;
      let label = `#${idx + 1}`;
      if (tsXCol !== "__index__") {
        const raw = row[tsXCol];
        const num = toFiniteNumber(raw);
        if (num !== null) {
          sortKey = num;
          label = formatCompact(num);
        } else if (raw !== null && raw !== undefined) {
          const str = String(raw);
          const parsed = Date.parse(str);
          if (Number.isFinite(parsed)) sortKey = parsed;
          label = str.slice(0, 12);
        }
      }
      return { row, sortKey, label };
    });

    if (tsXCol !== "__index__") {
      indexed.sort((a, b) => a.sortKey - b.sortKey);
    }

    const slice = indexed.slice(0, 240);
    const seriesList = tsMetrics.map((metric, sIdx) => {
      const rawVals = slice.map((item) => toFiniteNumber(item.row[metric]));
      // Optional 3-point moving average smoothing
      const values = tsSmooth
        ? rawVals.map((v, i) => {
            if (v === null) return null;
            const window = [rawVals[i - 1], v, rawVals[i + 1]].filter(
              (n): n is number => n !== null,
            );
            return window.reduce((s, n) => s + n, 0) / window.length;
          })
        : rawVals;

      const valid = values.filter((v): v is number => v !== null);
      const min = valid.length ? Math.min(...valid) : 0;
      const max = valid.length ? Math.max(...valid) : 1;
      return {
        name: metric,
        color: SERIES_PALETTE[sIdx % SERIES_PALETTE.length],
        values,
        min,
        max,
        span: max - min || 1,
      };
    });

    const allValid = seriesList.flatMap((s) => s.values.filter((v): v is number => v !== null));
    const globalMin = allValid.length ? Math.min(...allValid) : 0;
    const globalMax = allValid.length ? Math.max(...allValid) : 1;

    return {
      labels: slice.map((s) => s.label),
      seriesList,
      globalMin,
      globalMax,
      globalSpan: globalMax - globalMin || 1,
    };
  }, [rows, tsXCol, tsMetrics, tsSmooth]);

  // ===========================================================================
  // 3. GROUPED & SUB-GROUPED AGGREGATION MODEL
  // ===========================================================================
  const groupedModel = useMemo(() => {
    if (!groupCol) return null;
    const groups = Array.from(
      new Set(
        rows
          .map((r) => r[groupCol])
          .filter((v) => v !== null && v !== undefined && String(v).trim() !== "")
          .map(String),
      ),
    ).slice(0, 14);

    const splits =
      splitCol !== "__none__" && splitCol !== groupCol
        ? Array.from(
            new Set(
              rows
                .map((r) => r[splitCol])
                .filter((v) => v !== null && v !== undefined && String(v).trim() !== "")
                .map(String),
            ),
          ).slice(0, 6)
        : ["All"];

    const computeVal = (vals: number[]): number => {
      if (!vals.length) return 0;
      if (aggFn === "count" || aggFn === "sum") return vals.reduce((s, v) => s + v, 0);
      if (aggFn === "mean") return vals.reduce((s, v) => s + v, 0) / vals.length;
      if (aggFn === "max") return Math.max(...vals);
      const sorted = [...vals].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    };

    const items = groups.map((g) => {
      const subBars = splits.map((sp, spIdx) => {
        const matched = rows.filter((r) => {
          const gv = r[groupCol] !== null && r[groupCol] !== undefined ? String(r[groupCol]) : "";
          if (gv !== g) return false;
          if (sp === "All") return true;
          const sv = r[splitCol] !== null && r[splitCol] !== undefined ? String(r[splitCol]) : "";
          return sv === sp;
        });

        const nums =
          aggFn === "count"
            ? matched.map(() => 1)
            : matched
                .map((r) => toFiniteNumber(r[aggMetric]))
                .filter((v): v is number => v !== null);

        return {
          split: sp,
          color: SERIES_PALETTE[spIdx % SERIES_PALETTE.length],
          value: computeVal(nums),
          count: matched.length,
        };
      });

      const totalVal = subBars.reduce((s, b) => s + Math.abs(b.value), 0);
      return { group: g, subBars, totalVal };
    });

    items.sort((a, b) => b.totalVal - a.totalVal);
    const maxVal = Math.max(
      ...items.flatMap((it) => it.subBars.map((sb) => sb.value)),
      1e-6,
    );

    return { items, splits, maxVal };
  }, [rows, groupCol, splitCol, aggMetric, aggFn]);

  // ===========================================================================
  // 4. BOX & WHISKER DISTRIBUTION MODEL
  // ===========================================================================
  const boxModel = useMemo(() => {
    if (!boxCatCol || !boxNumCol) return null;
    const cats = Array.from(
      new Set(
        rows
          .map((r) => r[boxCatCol])
          .filter((v) => v !== null && v !== undefined && String(v).trim() !== "")
          .map(String),
      ),
    ).slice(0, 12);

    const boxes = cats
      .map((cat, idx) => {
        const vals = rows
          .filter((r) => String(r[boxCatCol] ?? "") === cat)
          .map((r) => toFiniteNumber(r[boxNumCol]))
          .filter((v): v is number => v !== null);
        const stats = computeBoxStats(vals);
        return stats
          ? { cat, color: SERIES_PALETTE[idx % SERIES_PALETTE.length], stats }
          : null;
      })
      .filter((b): b is NonNullable<typeof b> => b !== null);

    if (!boxes.length) return null;
    const globalMin = Math.min(...boxes.map((b) => b.stats.min));
    const globalMax = Math.max(...boxes.map((b) => b.stats.max));
    return {
      boxes,
      globalMin,
      globalMax,
      span: globalMax - globalMin || 1,
    };
  }, [rows, boxCatCol, boxNumCol]);

  // ===========================================================================
  // 5. 2D DENSITY HEAT-GRID + MARGINALS
  // ===========================================================================
  const densityModel = useMemo(() => {
    if (!xCol || !yCol) return null;
    const pairs: Array<[number, number]> = [];
    for (const r of rows) {
      const xv = toFiniteNumber(r[xCol]);
      const yv = toFiniteNumber(r[yCol]);
      if (xv !== null && yv !== null) pairs.push([xv, yv]);
    }
    if (!pairs.length) return null;

    const minX = Math.min(...pairs.map((p) => p[0]));
    const maxX = Math.max(...pairs.map((p) => p[0]));
    const minY = Math.min(...pairs.map((p) => p[1]));
    const maxY = Math.max(...pairs.map((p) => p[1]));
    const xSpan = maxX - minX || 1;
    const ySpan = maxY - minY || 1;

    const colsN = 14;
    const rowsN = 10;
    const grid = Array.from({ length: rowsN }, () => new Array<number>(colsN).fill(0));
    const xHist = new Array<number>(colsN).fill(0);
    const yHist = new Array<number>(rowsN).fill(0);

    for (const [xv, yv] of pairs) {
      const xi = Math.min(colsN - 1, Math.max(0, Math.floor(((xv - minX) / xSpan) * colsN)));
      const yi = Math.min(rowsN - 1, Math.max(0, Math.floor(((yv - minY) / ySpan) * rowsN)));
      grid[yi][xi] += 1;
      xHist[xi] += 1;
      yHist[yi] += 1;
    }

    const maxCell = Math.max(...grid.flat(), 1);
    const maxXHist = Math.max(...xHist, 1);
    const maxYHist = Math.max(...yHist, 1);

    return {
      colsN,
      rowsN,
      grid,
      xHist,
      yHist,
      maxCell,
      maxXHist,
      maxYHist,
      minX,
      maxX,
      minY,
      maxY,
      total: pairs.length,
    };
  }, [rows, xCol, yCol]);

  // ===========================================================================
  // 6. PARALLEL COORDINATES MODEL
  // ===========================================================================
  const parallelModel = useMemo(() => {
    const dims = numericCols.slice(0, 8);
    if (dims.length < 3 || !rows.length) return null;

    const ranges = dims.map((col) => {
      const vals = rows
        .map((r) => toFiniteNumber(r[col]))
        .filter((v): v is number => v !== null);
      const min = vals.length ? Math.min(...vals) : 0;
      const max = vals.length ? Math.max(...vals) : 1;
      return { col, min, max, span: max - min || 1 };
    });

    const lines = rows.slice(0, 260).map((row, rowIndex) => {
      const { color, group } = resolveColor(row, parallelColorCol);
      const coords = ranges.map((r) => {
        const v = toFiniteNumber(row[r.col]);
        return v === null ? null : (v - r.min) / r.span;
      });
      return { rowIndex, color, group, coords, row };
    });

    return { ranges, lines };
  }, [numericCols, rows, parallelColorCol, resolveColor]);

  const toggleTsMetric = (col: string) => {
    setTsMetrics((prev) => {
      if (prev.includes(col)) {
        return prev.length > 1 ? prev.filter((c) => c !== col) : prev;
      }
      return prev.length >= 4 ? [...prev.slice(1), col] : [...prev, col];
    });
  };

  if (numericCols.length === 0) {
    return null;
  }

  return (
    <div className="studio-2d-shell">
      {/* Mode Switcher Bar */}
      <div className="studio-2d-toolbar">
        <div className="studio-mode-tabs" role="tablist" aria-label="2D Interactive Chart Modes">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "scatter2d"}
            className={`studio-mode-tab ${mode === "scatter2d" ? "active" : ""}`}
            onClick={() => setMode("scatter2d")}
          >
            <ScatterChart size={14} />
            <span>Bubble Scatter &amp; Fit</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "timeseries"}
            className={`studio-mode-tab ${mode === "timeseries" ? "active" : ""}`}
            onClick={() => setMode("timeseries")}
          >
            <LineChart size={14} />
            <span>Multi-Metric Trend</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "grouped"}
            className={`studio-mode-tab ${mode === "grouped" ? "active" : ""}`}
            onClick={() => setMode("grouped")}
            disabled={categoricalCols.length === 0}
          >
            <BarChart2 size={14} />
            <span>Grouped Aggregations</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "boxplot"}
            className={`studio-mode-tab ${mode === "boxplot" ? "active" : ""}`}
            onClick={() => setMode("boxplot")}
            disabled={categoricalCols.length === 0}
          >
            <Activity size={14} />
            <span>Box &amp; Outlier</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "density2d"}
            className={`studio-mode-tab ${mode === "density2d" ? "active" : ""}`}
            onClick={() => setMode("density2d")}
            disabled={numericCols.length < 2}
          >
            <Grid size={14} />
            <span>2D Density + Marginals</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "parallel"}
            className={`studio-mode-tab ${mode === "parallel" ? "active" : ""}`}
            onClick={() => setMode("parallel")}
            disabled={numericCols.length < 3}
          >
            <GitCommitHorizontal size={14} />
            <span>Parallel Coordinates</span>
          </button>
        </div>
      </div>

      {/* Mode Controls Bar */}
      <div className="studio-axis-bar">
        <div className="axis-bar-badge">
          <SlidersHorizontal size={12} />
          <span>2D BUILDER</span>
        </div>

        {(mode === "scatter2d" || mode === "density2d") && (
          <>
            <label className="axis-select-group">
              <span className="axis-tag axis-x">X</span>
              <select value={xCol} onChange={(e) => setXCol(e.target.value)}>
                {numericCols.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className="axis-select-group">
              <span className="axis-tag axis-y">Y</span>
              <select value={yCol} onChange={(e) => setYCol(e.target.value)}>
                {numericCols.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
          </>
        )}

        {mode === "scatter2d" && (
          <>
            <label className="axis-select-group">
              <span className="axis-tag axis-c">COLOR</span>
              <select value={colorCol} onChange={(e) => setColorCol(e.target.value)}>
                <option value="__none__">Uniform Cyan</option>
                {categoricalCols.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
                {numericCols.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>

            <label className="axis-select-group">
              <span className="axis-tag axis-s">SIZE</span>
              <select value={sizeCol} onChange={(e) => setSizeCol(e.target.value)}>
                <option value="__none__">Fixed</option>
                {numericCols.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>

            <label className="axis-select-group">
              <span className="axis-tag axis-z">FIT</span>
              <select value={fitMode} onChange={(e) => setFitMode(e.target.value as FitMode)}>
                <option value="linear">OLS Linear</option>
                <option value="quadratic">Polynomial (Deg 2)</option>
                <option value="none">None</option>
              </select>
            </label>
          </>
        )}

        {mode === "timeseries" && (
          <>
            <label className="axis-select-group">
              <span className="axis-tag axis-x">INDEX / TIME</span>
              <select value={tsXCol} onChange={(e) => setTsXCol(e.target.value)}>
                <option value="__index__">Row Sequence (#)</option>
                {datetimeCols.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
                {numericCols.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>

            <div className="metric-chip-selector">
              {numericCols.slice(0, 8).map((col) => {
                const activeIdx = tsMetrics.indexOf(col);
                const isActive = activeIdx >= 0;
                return (
                  <button
                    key={col}
                    type="button"
                    className={`metric-toggle-chip ${isActive ? "active" : ""}`}
                    onClick={() => toggleTsMetric(col)}
                    style={
                      isActive
                        ? { borderColor: SERIES_PALETTE[activeIdx % SERIES_PALETTE.length] }
                        : undefined
                    }
                  >
                    {isActive && (
                      <span
                        className="hud-swatch"
                        style={{ backgroundColor: SERIES_PALETTE[activeIdx % SERIES_PALETTE.length] }}
                      />
                    )}
                    <span>{col}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className={`cam-btn ${tsNormalize ? "active" : ""}`}
              onClick={() => setTsNormalize((n) => !n)}
            >
              {tsNormalize ? "0–100% Norm" : "Raw Scale"}
            </button>
            <button
              type="button"
              className={`cam-btn ${tsSmooth ? "active" : ""}`}
              onClick={() => setTsSmooth((s) => !s)}
            >
              MA-3 Smooth
            </button>
          </>
        )}

        {mode === "grouped" && (
          <>
            <label className="axis-select-group">
              <span className="axis-tag axis-x">GROUP BY</span>
              <select value={groupCol} onChange={(e) => setGroupCol(e.target.value)}>
                {categoricalCols.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>

            <label className="axis-select-group">
              <span className="axis-tag axis-z">SPLIT BY</span>
              <select value={splitCol} onChange={(e) => setSplitCol(e.target.value)}>
                <option value="__none__">None (Single Series)</option>
                {categoricalCols
                  .filter((c) => c !== groupCol)
                  .map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
              </select>
            </label>

            <label className="axis-select-group">
              <span className="axis-tag axis-y">AGG</span>
              <select value={aggFn} onChange={(e) => setAggFn(e.target.value as AggMode2D)}>
                <option value="mean">Mean</option>
                <option value="median">Median</option>
                <option value="sum">Sum</option>
                <option value="max">Max</option>
                <option value="count">Count</option>
              </select>
            </label>

            {aggFn !== "count" && (
              <label className="axis-select-group">
                <span className="axis-tag axis-c">METRIC</span>
                <select value={aggMetric} onChange={(e) => setAggMetric(e.target.value)}>
                  {numericCols.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}

        {mode === "boxplot" && (
          <>
            <label className="axis-select-group">
              <span className="axis-tag axis-x">CATEGORY</span>
              <select value={boxCatCol} onChange={(e) => setBoxCatCol(e.target.value)}>
                {categoricalCols.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className="axis-select-group">
              <span className="axis-tag axis-y">METRIC</span>
              <select value={boxNumCol} onChange={(e) => setBoxNumCol(e.target.value)}>
                {numericCols.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
          </>
        )}

        {mode === "parallel" && (
          <label className="axis-select-group">
            <span className="axis-tag axis-c">COLOR BY</span>
            <select value={parallelColorCol} onChange={(e) => setParallelColorCol(e.target.value)}>
              <option value="__none__">Uniform Cyan</option>
              {categoricalCols.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
              {numericCols.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* =================================================================== */}
      {/* RENDER AREA                                                         */}
      {/* =================================================================== */}
      <div className="studio-2d-canvas-area">
        {/* VIEW 1: BUBBLE SCATTER + REGRESSION */}
        {mode === "scatter2d" && scatterModel && (
          <div>
            <div className="studio-2d-status">
              <span>
                {xCol} vs {yCol} · N = {scatterModel.pts.length.toLocaleString()}
                {scatterModel.reg && fitMode === "linear" && (
                  <>
                    {" "}
                    · Pearson r = <strong>{scatterModel.reg.r.toFixed(3)}</strong> (R² ={" "}
                    <strong>{scatterModel.reg.r2.toFixed(3)}</strong>)
                  </>
                )}
                {scatterModel.reg && fitMode === "quadratic" && (
                  <>
                    {" "}
                    · Quadratic R² = <strong>{scatterModel.reg.quadR2.toFixed(3)}</strong>
                  </>
                )}
              </span>

              {hoverScatterIdx !== null && scatterModel.pts[hoverScatterIdx] ? (
                <span className="chart-live-readout">
                  Row #{scatterModel.pts[hoverScatterIdx].rowIndex + 1} · {xCol}:{" "}
                  <strong>{formatCompact(scatterModel.pts[hoverScatterIdx].x)}</strong> · {yCol}:{" "}
                  <strong>{formatCompact(scatterModel.pts[hoverScatterIdx].y)}</strong>
                  {colorCol !== "__none__" && ` · ${scatterModel.pts[hoverScatterIdx].group}`}
                </span>
              ) : (
                <span>Hover any observation node for exact coordinates</span>
              )}
            </div>

            <svg viewBox="0 0 820 310" className="studio-2d-svg" role="img" aria-label="2D Bubble Scatter Plot">
              {/* Grid lines */}
              {[0, 1, 2, 3, 4].map((t) => {
                const y = 24 + t * 61;
                return <line key={t} x1="68" x2="792" y1={y} y2={y} className="chart-gridline" />;
              })}
              {[0, 1, 2, 3, 4, 5].map((t) => {
                const x = 68 + t * 144.8;
                return <line key={t} x1={x} x2={x} y1="24" y2="268" className="chart-gridline" />;
              })}

              {/* Axes */}
              <line x1="68" y1="24" x2="68" y2="268" className="chart-axis" />
              <line x1="68" y1="268" x2="792" y2="268" className="chart-axis" />

              {/* Y ticks */}
              {[0, 0.5, 1].map((frac, idx) => {
                const val = scatterModel.minY + frac * scatterModel.ySpan;
                const y = 268 - frac * 244;
                return (
                  <text key={idx} x="60" y={y + 4} textAnchor="end" className="svg-tick-label">
                    {formatCompact(val)}
                  </text>
                );
              })}

              {/* X ticks */}
              {[0, 0.25, 0.5, 0.75, 1].map((frac, idx) => {
                const val = scatterModel.minX + frac * scatterModel.xSpan;
                const x = 68 + frac * 724;
                return (
                  <text key={idx} x={x} y="286" textAnchor="middle" className="svg-tick-label">
                    {formatCompact(val)}
                  </text>
                );
              })}

              {/* Regression Curve Overlay */}
              {scatterModel.reg && fitMode === "linear" && (
                <line
                  x1={68}
                  y1={
                    268 -
                    ((Math.max(
                      scatterModel.minY,
                      Math.min(
                        scatterModel.maxY,
                        scatterModel.reg.intercept + scatterModel.reg.slope * scatterModel.minX,
                      ),
                    ) -
                      scatterModel.minY) /
                      scatterModel.ySpan) *
                      244
                  }
                  x2={792}
                  y2={
                    268 -
                    ((Math.max(
                      scatterModel.minY,
                      Math.min(
                        scatterModel.maxY,
                        scatterModel.reg.intercept + scatterModel.reg.slope * scatterModel.maxX,
                      ),
                    ) -
                      scatterModel.minY) /
                      scatterModel.ySpan) *
                      244
                  }
                  stroke="#34d399"
                  strokeWidth="2"
                  strokeDasharray="6 4"
                />
              )}

              {scatterModel.reg && fitMode === "quadratic" && (
                <polyline
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="2.2"
                  points={Array.from({ length: 40 }, (_, i) => {
                    const frac = i / 39;
                    const xv = scatterModel.minX + frac * scatterModel.xSpan;
                    const yRaw =
                      scatterModel.reg!.quadC0 +
                      scatterModel.reg!.quadC1 * xv +
                      scatterModel.reg!.quadC2 * xv * xv;
                    const yc = Math.max(scatterModel.minY, Math.min(scatterModel.maxY, yRaw));
                    const sx = 68 + frac * 724;
                    const sy = 268 - ((yc - scatterModel.minY) / scatterModel.ySpan) * 244;
                    return `${sx.toFixed(1)},${sy.toFixed(1)}`;
                  }).join(" ")}
                />
              )}

              {/* Hover Crosshair */}
              {hoverScatterIdx !== null && scatterModel.pts[hoverScatterIdx] && (() => {
                const hp = scatterModel.pts[hoverScatterIdx];
                const hx = 68 + ((hp.x - scatterModel.minX) / scatterModel.xSpan) * 724;
                const hy = 268 - ((hp.y - scatterModel.minY) / scatterModel.ySpan) * 244;
                return (
                  <g>
                    <line x1={hx} x2={hx} y1="24" y2="268" stroke="#7dd3fc" strokeDasharray="3 3" opacity="0.6" />
                    <line x1="68" x2="792" y1={hy} y2={hy} stroke="#7dd3fc" strokeDasharray="3 3" opacity="0.6" />
                  </g>
                );
              })()}

              {/* Observation Circles */}
              {scatterModel.pts.map((pt, idx) => {
                const cx = 68 + ((pt.x - scatterModel.minX) / scatterModel.xSpan) * 724;
                const cy = 268 - ((pt.y - scatterModel.minY) / scatterModel.ySpan) * 244;
                const isHover = hoverScatterIdx === idx;
                return (
                  <circle
                    key={idx}
                    cx={cx}
                    cy={cy}
                    r={isHover ? pt.radius + 2.5 : pt.radius}
                    fill={pt.color}
                    fillOpacity={isHover ? 1 : 0.76}
                    stroke={isHover ? "#f8fafc" : "#06090f"}
                    strokeWidth={isHover ? 1.8 : 0.8}
                    style={{ cursor: "pointer" }}
                    onMouseEnter={() => setHoverScatterIdx(idx)}
                    onMouseLeave={() => setHoverScatterIdx(null)}
                  />
                );
              })}
            </svg>
          </div>
        )}

        {/* VIEW 2: MULTI-METRIC TIME SERIES / SEQUENCE */}
        {mode === "timeseries" && timeSeriesModel && (
          <div>
            <div className="studio-2d-status">
              <span>
                Overlaid Trends ({timeSeriesModel.labels.length} steps) ·{" "}
                {tsNormalize ? "Min-Max Normalized [0–100%]" : "Shared Raw Scale"}
              </span>
              {hoverTsIdx !== null ? (
                <span className="chart-live-readout">
                  {timeSeriesModel.labels[hoverTsIdx]}:{" "}
                  {timeSeriesModel.seriesList
                    .map((s) => `${s.name}=${formatCompact(s.values[hoverTsIdx] ?? NaN)}`)
                    .join(" · ")}
                </span>
              ) : (
                <span>Scrub across chart to compare metrics at any index</span>
              )}
            </div>

            <svg
              viewBox="0 0 820 310"
              className="studio-2d-svg"
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = ((e.clientX - rect.left) / rect.width) * 820;
                const frac = Math.max(0, Math.min(1, (relX - 68) / 724));
                const idx = Math.round(frac * (timeSeriesModel.labels.length - 1));
                setHoverTsIdx(idx);
              }}
              onMouseLeave={() => setHoverTsIdx(null)}
            >
              {[0, 1, 2, 3, 4].map((t) => {
                const y = 24 + t * 61;
                return <line key={t} x1="68" x2="792" y1={y} y2={y} className="chart-gridline" />;
              })}
              <line x1="68" y1="24" x2="68" y2="268" className="chart-axis" />
              <line x1="68" y1="268" x2="792" y2="268" className="chart-axis" />

              {[0, 0.5, 1].map((frac, idx) => {
                const label = tsNormalize
                  ? `${Math.round(frac * 100)}%`
                  : formatCompact(timeSeriesModel.globalMin + frac * timeSeriesModel.globalSpan);
                return (
                  <text key={idx} x="60" y={268 - frac * 244 + 4} textAnchor="end" className="svg-tick-label">
                    {label}
                  </text>
                );
              })}

              {timeSeriesModel.seriesList.map((series) => {
                const n = series.values.length;
                const polyPts: string[] = [];
                series.values.forEach((v, idx) => {
                  if (v === null) return;
                  const x = 68 + (n > 1 ? (idx / (n - 1)) * 724 : 362);
                  const norm = tsNormalize
                    ? (v - series.min) / series.span
                    : (v - timeSeriesModel.globalMin) / timeSeriesModel.globalSpan;
                  const y = 268 - norm * 244;
                  polyPts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
                });

                return (
                  <g key={series.name}>
                    <polyline
                      fill="none"
                      stroke={series.color}
                      strokeWidth="2.2"
                      points={polyPts.join(" ")}
                    />
                  </g>
                );
              })}

              {hoverTsIdx !== null && timeSeriesModel.labels.length > 1 && (() => {
                const hx = 68 + (hoverTsIdx / (timeSeriesModel.labels.length - 1)) * 724;
                return (
                  <g>
                    <line x1={hx} x2={hx} y1="24" y2="268" stroke="#f8fafc" strokeDasharray="3 3" opacity="0.55" />
                    {timeSeriesModel.seriesList.map((series) => {
                      const v = series.values[hoverTsIdx];
                      if (v === null || v === undefined) return null;
                      const norm = tsNormalize
                        ? (v - series.min) / series.span
                        : (v - timeSeriesModel.globalMin) / timeSeriesModel.globalSpan;
                      const hy = 268 - norm * 244;
                      return (
                        <circle
                          key={series.name}
                          cx={hx}
                          cy={hy}
                          r="4.5"
                          fill={series.color}
                          stroke="#f8fafc"
                          strokeWidth="1.5"
                        />
                      );
                    })}
                  </g>
                );
              })()}
            </svg>
          </div>
        )}

        {/* VIEW 3: GROUPED & SUB-GROUPED AGGREGATIONS */}
        {mode === "grouped" && groupedModel && (
          <div>
            <div className="studio-2d-status">
              <span>
                {aggFn.toUpperCase()}({aggFn === "count" ? "records" : aggMetric}) by {groupCol}
                {splitCol !== "__none__" ? ` · Split by ${splitCol}` : ""}
              </span>
              {hoverGroupKey ? (
                <span className="chart-live-readout">{hoverGroupKey}</span>
              ) : (
                <span>Hover any bar for exact aggregate value &amp; sample count</span>
              )}
            </div>

            <svg viewBox="0 0 820 310" className="studio-2d-svg">
              {[0, 1, 2, 3, 4].map((t) => {
                const y = 24 + t * 61;
                return <line key={t} x1="68" x2="792" y1={y} y2={y} className="chart-gridline" />;
              })}
              <line x1="68" y1="24" x2="68" y2="268" className="chart-axis" />
              <line x1="68" y1="268" x2="792" y2="268" className="chart-axis" />

              {[0, 0.5, 1].map((frac, idx) => (
                <text key={idx} x="60" y={268 - frac * 244 + 4} textAnchor="end" className="svg-tick-label">
                  {formatCompact(frac * groupedModel.maxVal)}
                </text>
              ))}

              {groupedModel.items.map((item, gIdx) => {
                const groupSlot = 724 / Math.max(1, groupedModel.items.length);
                const gx = 68 + gIdx * groupSlot;
                const subCount = item.subBars.length;
                const usableW = groupSlot * 0.74;
                const barW = Math.max(6, usableW / subCount - 2);
                const startOffset = (groupSlot - (barW + 2) * subCount) / 2;

                return (
                  <g key={item.group}>
                    {item.subBars.map((sb, sIdx) => {
                      const barH = Math.max(3, (Math.max(0, sb.value) / groupedModel.maxVal) * 240);
                      const bx = gx + startOffset + sIdx * (barW + 2);
                      const by = 268 - barH;
                      const labelStr = `${item.group}${sb.split !== "All" ? ` (${sb.split})` : ""}: ${formatCompact(sb.value)} (n=${sb.count})`;
                      return (
                        <rect
                          key={sb.split}
                          x={bx}
                          y={by}
                          width={barW}
                          height={barH}
                          rx="3"
                          fill={sb.color}
                          fillOpacity="0.88"
                          style={{ cursor: "pointer" }}
                          onMouseEnter={() => setHoverGroupKey(labelStr)}
                          onMouseLeave={() => setHoverGroupKey(null)}
                        />
                      );
                    })}
                    <text
                      x={gx + groupSlot / 2}
                      y="286"
                      textAnchor="middle"
                      className="svg-tick-label"
                    >
                      {shortText(item.group, 11)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}

        {/* VIEW 4: BOX & WHISKER + OUTLIER PLOT */}
        {mode === "boxplot" && boxModel && (
          <div>
            <div className="studio-2d-status">
              <span>
                5-Number Distribution of {boxNumCol} across {boxCatCol} (Diamond = Mean, Line = Median)
              </span>
              {hoverBoxCat ? (
                <span className="chart-live-readout">{hoverBoxCat}</span>
              ) : (
                <span>Hover a box to inspect Q1, Median, Mean, Q3 &amp; IQR outliers</span>
              )}
            </div>

            <svg viewBox="0 0 820 310" className="studio-2d-svg">
              {[0, 1, 2, 3, 4].map((t) => {
                const y = 24 + t * 61;
                return <line key={t} x1="68" x2="792" y1={y} y2={y} className="chart-gridline" />;
              })}
              <line x1="68" y1="24" x2="68" y2="268" className="chart-axis" />
              <line x1="68" y1="268" x2="792" y2="268" className="chart-axis" />

              {[0, 0.5, 1].map((frac, idx) => (
                <text key={idx} x="60" y={268 - frac * 244 + 4} textAnchor="end" className="svg-tick-label">
                  {formatCompact(boxModel.globalMin + frac * boxModel.span)}
                </text>
              ))}

              {boxModel.boxes.map((b, idx) => {
                const slot = 724 / boxModel.boxes.length;
                const cx = 68 + slot * (idx + 0.5);
                const boxW = Math.min(44, slot * 0.48);
                const mapY = (v: number) =>
                  268 - ((v - boxModel.globalMin) / boxModel.span) * 240;

                const yLow = mapY(b.stats.whiskerLow);
                const yQ1 = mapY(b.stats.q1);
                const yMed = mapY(b.stats.median);
                const yMean = mapY(b.stats.mean);
                const yQ3 = mapY(b.stats.q3);
                const yHigh = mapY(b.stats.whiskerHigh);

                const summary = `${b.cat} (n=${b.stats.count}): Q1=${formatCompact(b.stats.q1)}, Med=${formatCompact(b.stats.median)}, Mean=${formatCompact(b.stats.mean)}, Q3=${formatCompact(b.stats.q3)}`;

                return (
                  <g
                    key={b.cat}
                    style={{ cursor: "pointer" }}
                    onMouseEnter={() => setHoverBoxCat(summary)}
                    onMouseLeave={() => setHoverBoxCat(null)}
                  >
                    {/* Whisker stem */}
                    <line x1={cx} x2={cx} y1={yHigh} y2={yLow} stroke={b.color} strokeWidth="1.6" />
                    <line x1={cx - boxW * 0.35} x2={cx + boxW * 0.35} y1={yHigh} y2={yHigh} stroke={b.color} strokeWidth="1.6" />
                    <line x1={cx - boxW * 0.35} x2={cx + boxW * 0.35} y1={yLow} y2={yLow} stroke={b.color} strokeWidth="1.6" />

                    {/* IQR Box */}
                    <rect
                      x={cx - boxW / 2}
                      y={yQ3}
                      width={boxW}
                      height={Math.max(4, yQ1 - yQ3)}
                      fill={b.color}
                      fillOpacity="0.24"
                      stroke={b.color}
                      strokeWidth="1.8"
                      rx="3"
                    />

                    {/* Median line */}
                    <line
                      x1={cx - boxW / 2}
                      x2={cx + boxW / 2}
                      y1={yMed}
                      y2={yMed}
                      stroke="#f8fafc"
                      strokeWidth="2.4"
                    />

                    {/* Mean diamond */}
                    <polygon
                      points={`${cx},${yMean - 5} ${cx + 5},${yMean} ${cx},${yMean + 5} ${cx - 5},${yMean}`}
                      fill="#fbbf24"
                    />

                    {/* IQR Outlier dots */}
                    {b.stats.outliers.map((outVal, oi) => (
                      <circle
                        key={oi}
                        cx={cx}
                        cy={mapY(outVal)}
                        r="3.2"
                        fill="#f43f5e"
                        stroke="#06090f"
                        strokeWidth="1"
                      />
                    ))}

                    <text x={cx} y="286" textAnchor="middle" className="svg-tick-label">
                      {shortText(b.cat, 11)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}

        {/* VIEW 5: 2D DENSITY HEAT-GRID + MARGINAL HISTOGRAMS */}
        {mode === "density2d" && densityModel && (
          <div>
            <div className="studio-2d-status">
              <span>
                Joint Bivariate Density ({xCol} × {yCol}) · {densityModel.total.toLocaleString()} pairs
              </span>
              {hoverBin ? (
                <span className="chart-live-readout">
                  Bin [{hoverBin.xi + 1}, {hoverBin.yi + 1}]:{" "}
                  <strong>{hoverBin.count.toLocaleString()} observations</strong> (
                  {((hoverBin.count / densityModel.total) * 100).toFixed(1)}%)
                </span>
              ) : (
                <span>Hover any density cell to inspect joint concentration</span>
              )}
            </div>

            <svg viewBox="0 0 820 310" className="studio-2d-svg">
              {/* Top X-Marginal Histogram */}
              {densityModel.xHist.map((cnt, xi) => {
                const cellW = 660 / densityModel.colsN;
                const h = (cnt / densityModel.maxXHist) * 32;
                return (
                  <rect
                    key={`xm-${xi}`}
                    x={68 + xi * cellW + 1}
                    y={44 - h}
                    width={cellW - 2}
                    height={Math.max(1, h)}
                    fill="#38bdf8"
                    fillOpacity="0.45"
                    rx="2"
                  />
                );
              })}

              {/* Right Y-Marginal Histogram */}
              {densityModel.yHist.map((cnt, yi) => {
                const cellH = 220 / densityModel.rowsN;
                const w = (cnt / densityModel.maxYHist) * 46;
                const y = 268 - (yi + 1) * cellH;
                return (
                  <rect
                    key={`ym-${yi}`}
                    x={734}
                    y={y + 1}
                    width={Math.max(1, w)}
                    height={cellH - 2}
                    fill="#818cf8"
                    fillOpacity="0.45"
                    rx="2"
                  />
                );
              })}

              {/* Main 2D Joint Density Matrix */}
              {densityModel.grid.map((rowArr, yi) =>
                rowArr.map((cnt, xi) => {
                  const cellW = 660 / densityModel.colsN;
                  const cellH = 220 / densityModel.rowsN;
                  const x = 68 + xi * cellW;
                  const y = 268 - (yi + 1) * cellH;
                  const norm = cnt / densityModel.maxCell;
                  const fill =
                    cnt === 0 ? "rgba(15, 23, 42, 0.55)" : interpolatePaletteCss(norm, "cyber");
                  return (
                    <rect
                      key={`${yi}-${xi}`}
                      x={x + 1}
                      y={y + 1}
                      width={cellW - 2}
                      height={cellH - 2}
                      rx="3"
                      fill={fill}
                      fillOpacity={cnt === 0 ? 0.6 : 0.25 + norm * 0.72}
                      stroke="rgba(148, 163, 184, 0.1)"
                      style={{ cursor: "crosshair" }}
                      onMouseEnter={() => setHoverBin({ xi, yi, count: cnt })}
                      onMouseLeave={() => setHoverBin(null)}
                    />
                  );
                }),
              )}

              <text x="68" y="286" className="svg-tick-label">{formatCompact(densityModel.minX)}</text>
              <text x="728" y="286" textAnchor="end" className="svg-tick-label">{formatCompact(densityModel.maxX)}</text>
              <text x="60" y="266" textAnchor="end" className="svg-tick-label">{formatCompact(densityModel.minY)}</text>
              <text x="60" y="56" textAnchor="end" className="svg-tick-label">{formatCompact(densityModel.maxY)}</text>
            </svg>
          </div>
        )}

        {/* VIEW 6: PARALLEL COORDINATES MULTIVARIATE EXPLORER */}
        {mode === "parallel" && parallelModel && (
          <div>
            <div className="studio-2d-status">
              <span>
                {parallelModel.ranges.length}-Dimensional Parallel Coordinates ({parallelModel.lines.length}{" "}
                trajectories)
              </span>
              {hoverParallelRow !== null && parallelModel.lines[hoverParallelRow] ? (
                <span className="chart-live-readout">
                  Row #{parallelModel.lines[hoverParallelRow].rowIndex + 1} ·{" "}
                  {parallelModel.ranges
                    .slice(0, 4)
                    .map(
                      (r) =>
                        `${r.col}=${formatCompact(
                          toFiniteNumber(parallelModel.lines[hoverParallelRow].row[r.col]) ?? NaN,
                        )}`,
                    )
                    .join(" · ")}
                </span>
              ) : (
                <span>Hover any polyline path to trace a single record across all dimensions</span>
              )}
            </div>

            <svg viewBox="0 0 820 310" className="studio-2d-svg">
              {/* Parallel Vertical Dimension Axes */}
              {parallelModel.ranges.map((r, idx) => {
                const x =
                  68 + (idx / Math.max(1, parallelModel.ranges.length - 1)) * 684;
                return (
                  <g key={r.col}>
                    <line x1={x} x2={x} y1="34" y2="264" stroke="#475569" strokeWidth="1.5" />
                    <text x={x} y="20" textAnchor="middle" className="svg-tick-label">
                      {shortText(r.col, 11)}
                    </text>
                    <text x={x} y="32" textAnchor="middle" className="svg-tick-label">
                      {formatCompact(r.max)}
                    </text>
                    <text x={x} y="282" textAnchor="middle" className="svg-tick-label">
                      {formatCompact(r.min)}
                    </text>
                  </g>
                );
              })}

              {/* Polyline Trajectories */}
              {parallelModel.lines.map((line, lIdx) => {
                const segs: string[] = [];
                line.coords.forEach((norm, dimIdx) => {
                  if (norm === null) return;
                  const x =
                    68 + (dimIdx / Math.max(1, parallelModel.ranges.length - 1)) * 684;
                  const y = 264 - norm * 230;
                  segs.push(`${x.toFixed(1)},${y.toFixed(1)}`);
                });
                if (segs.length < 2) return null;
                const isHover = hoverParallelRow === lIdx;
                return (
                  <polyline
                    key={line.rowIndex}
                    fill="none"
                    stroke={isHover ? "#f8fafc" : line.color}
                    strokeWidth={isHover ? 2.8 : 1.15}
                    strokeOpacity={
                      hoverParallelRow === null ? 0.34 : isHover ? 1 : 0.08
                    }
                    points={segs.join(" ")}
                    style={{ cursor: "pointer" }}
                    onMouseEnter={() => setHoverParallelRow(lIdx)}
                    onMouseLeave={() => setHoverParallelRow(null)}
                  />
                );
              })}
            </svg>
          </div>
        )}
      </div>
    </div>
  );
}
