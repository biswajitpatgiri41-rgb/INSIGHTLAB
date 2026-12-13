export type ColumnProfile = {
  name: string;
  data_type: string;
  kind: string;
  non_null: number;
  missing: number;
  missing_percent: number;
  unique: number;
  statistics?: Record<string, string | number | null>;
  top_values?: Array<{ value: unknown; count: number }>;
};

export type ColumnIntelligence = {
  name: string;
  data_type: string;
  kind: string;
  completeness_score: number;
  uniqueness_ratio: number;
  entropy_score: number;
  exploration_score: number;
  classification: string;
  note: string;
};

export type ScatterPoint = { x: number | null; y: number | null };
export type HeatmapRow = { name: string; values: Array<number | null> };

export type ChartData = {
  labels?: string[];
  values?: number[];
  points?: ScatterPoint[];
  matrix?: HeatmapRow[];
};

export type ChartRecommendation = {
  title: string;
  chart_type: string;
  columns: string[];
  reason: string;
  data: ChartData | null;
};

export type DatasetSummary = {
  id: string;
  name: string;
  format: string;
  rows: number;
  columns: number;
  size_bytes: number;
};

export type DatasetResult = {
  dataset: DatasetSummary;
  profile: {
    rows: number;
    numeric_columns: number;
    categorical_columns: number;
    datetime_columns: number;
    columns: ColumnProfile[];
  };
  quality: {
    missing_cells: number;
    total_cells: number;
    missing_percent: number;
    duplicate_rows: number;
    constant_columns: string[];
    outlier_columns: Array<{
      name: string;
      count: number;
      lower_bound: number;
      upper_bound: number;
    }>;
  };
  column_intelligence: ColumnIntelligence[];
  preview: Array<Record<string, unknown>>;
  chart_recommendations: ChartRecommendation[];
  insights: Array<{
    title: string;
    description: string;
    severity: "info" | "warning" | "success";
    column?: string;
  }>;
};
