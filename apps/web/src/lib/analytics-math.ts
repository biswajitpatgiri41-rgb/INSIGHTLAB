export type ColorPaletteId = "cyber" | "viridis" | "plasma" | "emerald";

export const SERIES_PALETTE = [
  "#38bdf8", // electric cyan
  "#818cf8", // indigo
  "#34d399", // emerald
  "#f59e0b", // amber
  "#f472b6", // rose-pink
  "#2dd4bf", // teal
  "#a78bfa", // violet
  "#fb7185", // coral-rose
  "#60a5fa", // sky-blue
  "#facc15", // gold
  "#4ade80", // mint
  "#c084fc", // orchid
];

export const PALETTE_STOPS: Record<ColorPaletteId, string[]> = {
  cyber: ["#312e81", "#0284c7", "#22d3ee", "#34d399", "#f59e0b"],
  viridis: ["#440154", "#3b528b", "#21918c", "#5ec962", "#fde725"],
  plasma: ["#0d0887", "#7e03a8", "#cc4778", "#f89540", "#f0f921"],
  emerald: ["#064e3b", "#059669", "#10b981", "#38bdf8", "#e0f2fe"],
};

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const intVal = parseInt(clean, 16);
  return [(intVal >> 16) & 255, (intVal >> 8) & 255, intVal & 255];
}

export function interpolatePaletteRgb(
  t: number,
  palette: ColorPaletteId = "cyber",
): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  const stops = PALETTE_STOPS[palette];
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const localT = scaled - idx;
  const [r1, g1, b1] = hexToRgb(stops[idx]);
  const [r2, g2, b2] = hexToRgb(stops[idx + 1]);
  return [
    Math.round(r1 + (r2 - r1) * localT),
    Math.round(g1 + (g2 - g1) * localT),
    Math.round(b1 + (b2 - b1) * localT),
  ];
}

export function interpolatePaletteCss(t: number, palette: ColorPaletteId = "cyber"): string {
  const [r, g, b] = interpolatePaletteRgb(t, palette);
  return `rgb(${r}, ${g}, ${b})`;
}

export function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function formatCompact(num: number): string {
  if (!Number.isFinite(num)) return "—";
  const abs = Math.abs(num);
  if (abs >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${(num / 1_000).toFixed(1)}k`;
  if (abs >= 100) return num.toFixed(1);
  if (abs >= 1) return num.toFixed(2);
  if (abs === 0) return "0";
  return num.toPrecision(3);
}

export type BoxStats = {
  count: number;
  min: number;
  q1: number;
  median: number;
  mean: number;
  q3: number;
  max: number;
  whiskerLow: number;
  whiskerHigh: number;
  outliers: number[];
};

function quantileSorted(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sorted[base + 1] ?? sorted[base];
  return sorted[base] + rest * (next - sorted[base]);
}

export function computeBoxStats(values: number[]): BoxStats | null {
  const clean = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const q1 = quantileSorted(clean, 0.25);
  const median = quantileSorted(clean, 0.5);
  const q3 = quantileSorted(clean, 0.75);
  const iqr = q3 - q1;
  const lowerFence = q1 - 1.5 * iqr;
  const upperFence = q3 + 1.5 * iqr;
  const inliers = clean.filter((v) => v >= lowerFence && v <= upperFence);
  const outliers = clean.filter((v) => v < lowerFence || v > upperFence);
  const mean = clean.reduce((s, v) => s + v, 0) / clean.length;

  return {
    count: clean.length,
    min: clean[0],
    q1,
    median,
    mean,
    q3,
    max: clean[clean.length - 1],
    whiskerLow: inliers.length ? inliers[0] : clean[0],
    whiskerHigh: inliers.length ? inliers[inliers.length - 1] : clean[clean.length - 1],
    outliers,
  };
}

export type RegressionResult = {
  slope: number;
  intercept: number;
  r: number;
  r2: number;
  quadC0: number;
  quadC1: number;
  quadC2: number;
  quadR2: number;
};

export function computeRegression(points: Array<{ x: number; y: number }>): RegressionResult | null {
  const n = points.length;
  if (n < 2) return null;
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  const meanX = sx / n;
  const meanY = sy / n;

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
  const denom = Math.sqrt(sxx * syy);
  const r = denom > 0 ? sxy / denom : 0;
  const r2 = r * r;

  // Quadratic polynomial fit y = c0 + c1*u + c2*u^2 where u = (x - meanX) / scaleX
  const scaleX = Math.sqrt(sxx / n) || 1;
  let u1 = 0;
  let u2 = 0;
  let u3 = 0;
  let u4 = 0;
  let yu0 = 0;
  let yu1 = 0;
  let yu2 = 0;
  for (const p of points) {
    const u = (p.x - meanX) / scaleX;
    const uSq = u * u;
    u1 += u;
    u2 += uSq;
    u3 += uSq * u;
    u4 += uSq * uSq;
    yu0 += p.y;
    yu1 += p.y * u;
    yu2 += p.y * uSq;
  }

  const A = [
    [n, u1, u2, yu0],
    [u1, u2, u3, yu1],
    [u2, u3, u4, yu2],
  ];
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(A[row][col]) > Math.abs(A[pivot][col])) pivot = row;
    }
    [A[col], A[pivot]] = [A[pivot], A[col]];
    const div = A[col][col];
    if (Math.abs(div) < 1e-12) {
      return {
        slope,
        intercept,
        r,
        r2,
        quadC0: intercept,
        quadC1: slope,
        quadC2: 0,
        quadR2: r2,
      };
    }
    for (let j = col; j < 4; j++) A[col][j] /= div;
    for (let row = 0; row < 3; row++) {
      if (row === col) continue;
      const factor = A[row][col];
      for (let j = col; j < 4; j++) A[row][j] -= factor * A[col][j];
    }
  }

  const b0 = A[0][3];
  const b1 = A[1][3];
  const b2 = A[2][3];
  const quadC2 = b2 / (scaleX * scaleX);
  const quadC1 = b1 / scaleX - (2 * b2 * meanX) / (scaleX * scaleX);
  const quadC0 = b0 - (b1 * meanX) / scaleX + (b2 * meanX * meanX) / (scaleX * scaleX);

  let ssResQuad = 0;
  for (const p of points) {
    const pred = quadC0 + quadC1 * p.x + quadC2 * p.x * p.x;
    ssResQuad += (p.y - pred) ** 2;
  }
  const quadR2 = syy > 0 ? Math.max(0, Math.min(1, 1 - ssResQuad / syy)) : r2;

  return { slope, intercept, r, r2, quadC0, quadC1, quadC2, quadR2 };
}

export type PCA3DResult = {
  features: string[];
  points: Array<{ rowIndex: number; pc1: number; pc2: number; pc3: number }>;
  varianceExplained: [number, number, number];
  loadings: Array<{ name: string; lx: number; ly: number; lz: number }>;
};

export function computePCA3D(
  rows: Array<Record<string, unknown>>,
  numericCols: string[],
): PCA3DResult | null {
  const features = numericCols.slice(0, 12);
  const p = features.length;
  if (p < 3 || rows.length < 4) return null;

  const validRows: Array<{ rowIndex: number; vals: number[] }> = [];
  rows.forEach((row, rowIndex) => {
    const vals: number[] = [];
    for (const col of features) {
      const n = toFiniteNumber(row[col]);
      if (n === null) return;
      vals.push(n);
    }
    validRows.push({ rowIndex, vals });
  });

  const n = validRows.length;
  if (n < 4) return null;

  const means = new Array<number>(p).fill(0);
  const stds = new Array<number>(p).fill(1);
  for (let j = 0; j < p; j++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += validRows[i].vals[j];
    means[j] = sum / n;

    let sq = 0;
    for (let i = 0; i < n; i++) {
      const d = validRows[i].vals[j] - means[j];
      sq += d * d;
    }
    stds[j] = Math.sqrt(sq / Math.max(1, n - 1)) || 1;
  }

  const Z: number[][] = validRows.map((r) =>
    r.vals.map((v, j) => (v - means[j]) / stds[j]),
  );

  const C: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (let a = 0; a < p; a++) {
    for (let b = a; b < p; b++) {
      let dot = 0;
      for (let i = 0; i < n; i++) dot += Z[i][a] * Z[i][b];
      const val = dot / Math.max(1, n - 1);
      C[a][b] = val;
      C[b][a] = val;
    }
  }

  const V: number[][] = Array.from({ length: p }, (_, i) =>
    Array.from({ length: p }, (__, j) => (i === j ? 1 : 0)),
  );
  const maxIter = 80;
  for (let iter = 0; iter < maxIter; iter++) {
    let maxVal = 0;
    let k = 0;
    let l = 1;
    for (let i = 0; i < p - 1; i++) {
      for (let j = i + 1; j < p; j++) {
        if (Math.abs(C[i][j]) > maxVal) {
          maxVal = Math.abs(C[i][j]);
          k = i;
          l = j;
        }
      }
    }
    if (maxVal < 1e-9) break;

    const diff = C[l][l] - C[k][k];
    const phi =
      Math.abs(diff) < 1e-12
        ? Math.PI / 4
        : 0.5 * Math.atan2(2 * C[k][l], diff);
    const c = Math.cos(phi);
    const s = Math.sin(phi);

    const ckk = c * c * C[k][k] - 2 * s * c * C[k][l] + s * s * C[l][l];
    const cll = s * s * C[k][k] + 2 * s * c * C[k][l] + c * c * C[l][l];
    C[k][k] = ckk;
    C[l][l] = cll;
    C[k][l] = 0;
    C[l][k] = 0;

    for (let i = 0; i < p; i++) {
      if (i !== k && i !== l) {
        const cik = c * C[i][k] - s * C[i][l];
        const cil = s * C[i][k] + c * C[i][l];
        C[i][k] = cik;
        C[k][i] = cik;
        C[i][l] = cil;
        C[l][i] = cil;
      }
      const vik = c * V[i][k] - s * V[i][l];
      const vil = s * V[i][k] + c * V[i][l];
      V[i][k] = vik;
      V[i][l] = vil;
    }
  }

  const eigenPairs = Array.from({ length: p }, (_, idx) => ({
    value: Math.max(0, C[idx][idx]),
    vector: V.map((row) => row[idx]),
  })).sort((a, b) => b.value - a.value);

  const totalVar = eigenPairs.reduce((s, item) => s + item.value, 0) || 1;
  const top3 = eigenPairs.slice(0, 3);

  const points = validRows.map((r, i) => {
    const zRow = Z[i];
    const project = (vec: number[]) =>
      zRow.reduce((sum, val, idx) => sum + val * vec[idx], 0);
    return {
      rowIndex: r.rowIndex,
      pc1: project(top3[0].vector),
      pc2: project(top3[1].vector),
      pc3: project(top3[2].vector),
    };
  });

  const loadings = features.map((name, idx) => ({
    name,
    lx: top3[0].vector[idx] * Math.sqrt(top3[0].value),
    ly: top3[1].vector[idx] * Math.sqrt(top3[1].value),
    lz: top3[2].vector[idx] * Math.sqrt(top3[2].value),
  }));

  return {
    features,
    points,
    varianceExplained: [
      (top3[0].value / totalVar) * 100,
      (top3[1].value / totalVar) * 100,
      (top3[2].value / totalVar) * 100,
    ],
    loadings,
  };
}
