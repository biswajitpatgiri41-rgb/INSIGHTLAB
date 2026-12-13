"""Deterministic profiling, data-quality checks and chart recommendations."""
from __future__ import annotations

import math
from datetime import date, datetime
from typing import Any

import polars as pl


def json_safe(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {str(key): json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [json_safe(item) for item in value]
    if hasattr(value, "item"):
        try:
            return json_safe(value.item())
        except (ValueError, TypeError):
            pass
    return value


def _dtype_label(dtype: pl.DataType) -> str:
    if dtype.is_numeric():
        return "numeric"
    if dtype == pl.Boolean:
        return "boolean"
    if dtype == pl.Date or dtype.base_type() == pl.Datetime:
        return "datetime"
    if dtype in (pl.String, pl.Categorical, pl.Enum):
        return "categorical"
    return "other"


def build_profile(frame: pl.DataFrame) -> dict[str, Any]:
    rows = frame.height
    details: list[dict[str, Any]] = []
    numeric: list[str] = []
    categorical: list[str] = []
    datetimes: list[str] = []

    for name, dtype in frame.schema.items():
        series = frame.get_column(name)
        kind = _dtype_label(dtype)
        if kind == "numeric":
            numeric.append(name)
        elif kind == "categorical":
            categorical.append(name)
        elif kind == "datetime":
            datetimes.append(name)

        missing = series.null_count()
        item: dict[str, Any] = {
            "name": name, "data_type": str(dtype), "kind": kind,
            "non_null": rows - missing, "missing": missing,
            "missing_percent": round(missing / rows * 100, 2) if rows else 0.0,
            "unique": series.n_unique(),
        }
        if kind == "numeric" and series.len():
            stats = frame.select(
                pl.col(name).mean().alias("mean"),
                pl.col(name).median().alias("median"),
                pl.col(name).std().alias("std"),
                pl.col(name).min().alias("min"),
                pl.col(name).quantile(0.25).alias("q1"),
                pl.col(name).quantile(0.75).alias("q3"),
                pl.col(name).max().alias("max"),
            ).row(0, named=True)
            item["statistics"] = json_safe(stats)
        elif kind == "categorical":
            try:
                top = series.drop_nulls().value_counts(sort=True).head(5).to_dicts()
                item["top_values"] = [
                    {"value": json_safe(row.get(name)), "count": int(row.get("count", 0))}
                    for row in top
                ]
            except (TypeError, pl.exceptions.PolarsError):
                item["top_values"] = []
        details.append(item)

    return {
        "rows": rows, "columns": frame.width, "size_bytes": frame.estimated_size(),
        "numeric_columns": len(numeric), "categorical_columns": len(categorical),
        "datetime_columns": len(datetimes), "columns_detail": details,
        "numeric_names": numeric, "categorical_names": categorical,
        "datetime_names": datetimes,
    }


def _entropy_score(counts: list[int]) -> float:
    counts = [count for count in counts if count > 0]
    if len(counts) <= 1:
        return 0.0
    total = sum(counts)
    entropy = -sum((count / total) * math.log2(count / total) for count in counts)
    return min(1.0, entropy / math.log2(len(counts)))


def build_column_intelligence(frame: pl.DataFrame, profile: dict[str, Any]) -> list[dict[str, Any]]:
    """Exploratory usefulness score; not predictive feature importance."""
    results = []
    rows = frame.height
    for column in profile["columns_detail"]:
        name = column["name"]
        series = frame.get_column(name).drop_nulls()
        non_null, unique = series.len(), column["unique"]
        uniqueness = unique / non_null if non_null else 0.0

        if column["kind"] == "numeric":
            values = [float(v) for v in series.to_list() if v is not None and math.isfinite(float(v))]
            if values:
                low, high = min(values), max(values)
                if low == high:
                    counts = [len(values)]
                else:
                    buckets = [0] * 10
                    width = (high - low) / 10
                    for value in values:
                        buckets[min(int((value - low) / width), 9)] += 1
                    counts = buckets
            else:
                counts = []
        else:
            try:
                counts = [int(v) for v in series.value_counts().get_column("count").to_list()]
            except (TypeError, pl.exceptions.PolarsError):
                counts = []

        entropy = _entropy_score(counts) * 100
        completeness = 100 - column["missing_percent"]
        is_identifier = rows >= 20 and uniqueness >= 0.98
        score = completeness * 0.55 + entropy * 0.45
        if is_identifier:
            score *= 0.65

        if unique <= 1:
            label, note = "low_variation", "Constant or nearly constant; contributes little to comparisons."
        elif is_identifier:
            label, note = "potential_identifier", "Almost every non-empty value is unique; check whether this is an identifier."
        elif column["missing_percent"] >= 30:
            label, note = "high_missingness", "A large share is missing; investigate the missingness pattern."
        elif entropy >= 65:
            label, note = "high_information_diversity", "Values are diverse; examine their relationship to your analysis objective."
        else:
            label, note = "moderate_information", "Some variation is present; usefulness depends on the question being studied."

        results.append({
            "name": name, "data_type": column["data_type"], "kind": column["kind"],
            "completeness_score": round(completeness, 2),
            "uniqueness_ratio": round(uniqueness, 4),
            "entropy_score": round(entropy, 2),
            "exploration_score": round(max(0.0, min(100.0, score)), 2),
            "classification": label, "note": note,
        })
    return sorted(results, key=lambda item: item["exploration_score"], reverse=True)


def build_quality_summary(frame: pl.DataFrame, profile: dict[str, Any]) -> dict[str, Any]:
    missing_cells = sum(item["missing"] for item in profile["columns_detail"])
    total_cells = frame.height * frame.width
    # Count repeated copies beyond the first occurrence of each distinct row.
    duplicate_rows = frame.height - frame.n_unique() if frame.height else 0
    constants = [item["name"] for item in profile["columns_detail"] if item["unique"] <= 1]
    outliers = []
    for name in profile["numeric_names"]:
        series = frame.get_column(name).drop_nulls()
        if series.len() < 4:
            continue
        q1, q3 = series.quantile(0.25), series.quantile(0.75)
        if q1 is None or q3 is None:
            continue
        spread = float(q3) - float(q1)
        if spread <= 0:
            continue
        lower, upper = float(q1) - 1.5 * spread, float(q3) + 1.5 * spread
        count = int(((series < lower) | (series > upper)).sum())
        if count:
            outliers.append({"name": name, "count": count, "lower_bound": lower, "upper_bound": upper})
    return {
        "missing_cells": missing_cells, "total_cells": total_cells,
        "missing_percent": round(missing_cells / total_cells * 100, 2) if total_cells else 0.0,
        "duplicate_rows": duplicate_rows, "constant_columns": constants, "outlier_columns": outliers,
    }


def build_insights(profile: dict[str, Any], quality: dict[str, Any] | None = None) -> list[dict[str, str]]:
    findings: list[dict[str, str]] = []
    rows = profile["rows"]
    quality = quality or {}
    if rows == 0:
        return [{"title": "Empty dataset", "description": "The file was read successfully but contains no data rows.", "severity": "warning"}]

    for column in profile["columns_detail"]:
        name, missing = column["name"], column["missing_percent"]
        if missing >= 30:
            findings.append({"title": f"High missingness in {name}", "description": f"{missing}% of this column is empty. Review its impact before analysis.", "severity": "warning", "column": name})
        elif missing > 0:
            findings.append({"title": f"Some values are missing in {name}", "description": f"{column['missing']} of {rows} rows ({missing}%) have no value.", "severity": "info", "column": name})
        if column["unique"] <= 1:
            findings.append({"title": f"{name} has no variation", "description": "This column has at most one distinct value and may not help distinguish records.", "severity": "warning", "column": name})
        elif rows >= 20 and column["unique"] / max(1, column["non_null"]) >= 0.98:
            findings.append({"title": f"{name} may be an identifier", "description": "Almost every non-empty value is unique. Check whether this is an ID before using it as a predictive feature.", "severity": "info", "column": name})

    duplicate_rows = int(quality.get("duplicate_rows", 0))
    if duplicate_rows:
        findings.append({"title": "Duplicate records detected", "description": f"{duplicate_rows:,} repeated row copies were found.", "severity": "warning"})
    for item in quality.get("outlier_columns", [])[:3]:
        findings.append({"title": f"Potential outliers in {item['name']}", "description": f"The IQR rule flagged {item['count']:,} values outside the estimated range. These are candidates for review, not necessarily errors.", "severity": "info", "column": item["name"]})
    if not findings:
        findings.append({"title": "No basic quality flags found", "description": "The initial checks found no missing values, constant columns, duplicates or IQR outlier candidates. Advanced checks may still reveal issues.", "severity": "success"})
    return findings[:14]


def _histogram(series: pl.Series, bins: int = 10) -> dict[str, Any]:
    values = [float(v) for v in series.drop_nulls().to_list() if v is not None and math.isfinite(float(v))]
    if not values:
        return {"labels": [], "values": []}
    low, high = min(values), max(values)
    if low == high:
        return {"labels": [f"{low:.4g}"], "values": [len(values)]}
    counts = [0] * bins
    width = (high - low) / bins
    for value in values:
        counts[min(int((value - low) / width), bins - 1)] += 1
    labels = [f"{low + i * width:.3g}–{low + (i + 1) * width:.3g}" for i in range(bins)]
    return {"labels": labels, "values": counts}


def _category_counts(series: pl.Series, limit: int = 8) -> dict[str, Any]:
    try:
        rows = series.drop_nulls().value_counts(sort=True).head(limit).to_dicts()
        return {
            "labels": [str(json_safe(row.get(series.name))) for row in rows],
            "values": [int(row.get("count", 0)) for row in rows],
        }
    except (TypeError, pl.exceptions.PolarsError):
        return {"labels": [], "values": []}


def recommend_charts(profile: dict[str, Any], frame: pl.DataFrame | None = None) -> list[dict[str, Any]]:
    numeric = profile["numeric_names"]
    # Exclude very high-cardinality text fields such as employee IDs from starter bar charts.
    cardinality_limit = max(20, int(math.sqrt(max(1, profile["rows"])) * 3))
    unique_by_name = {item["name"]: item["unique"] for item in profile["columns_detail"]}
    categorical = [name for name in profile["categorical_names"] if unique_by_name.get(name, 0) <= cardinality_limit]
    recommendations = []

    for name in numeric[:3]:
        data = _histogram(frame.get_column(name)) if frame is not None else None
        recommendations.append({
            "title": f"Distribution of {name}", "chart_type": "histogram", "columns": [name],
            "reason": "See the spread, concentration and shape of this numeric field.", "data": data,
        })
    for name in categorical[:2]:
        data = _category_counts(frame.get_column(name)) if frame is not None else None
        recommendations.append({
            "title": f"Top categories in {name}", "chart_type": "bar chart", "columns": [name],
            "reason": "Compare common categories and identify imbalances.", "data": data,
        })
    if len(numeric) >= 2:
        scatter = None
        matrix = None
        if frame is not None:
            pairs = frame.select(numeric[0], numeric[1]).drop_nulls().head(350).to_dicts()
            scatter = {"points": [{"x": json_safe(row[numeric[0]]), "y": json_safe(row[numeric[1]])} for row in pairs]}
            selected = numeric[:8]
            matrix = []
            for row_name in selected:
                values = []
                for column_name in selected:
                    try:
                        value = frame.select(pl.corr(row_name, column_name)).item()
                        values.append(round(float(value), 3) if value is not None and math.isfinite(float(value)) else None)
                    except (TypeError, ValueError, pl.exceptions.PolarsError):
                        values.append(None)
                matrix.append({"name": row_name, "values": values})
        recommendations.append({
            "title": f"{numeric[0]} vs {numeric[1]}", "chart_type": "scatter plot",
            "columns": [numeric[0], numeric[1]], "reason": "Inspect relationships and unusual groups.", "data": scatter,
        })
        recommendations.append({
            "title": "Numeric correlation overview", "chart_type": "correlation heatmap",
            "columns": numeric[:8],
            "reason": "Review pairwise linear relationships. Correlation does not establish causation.",
            "data": {"labels": numeric[:8], "matrix": matrix} if matrix is not None else None,
        })
    return recommendations[:8]
