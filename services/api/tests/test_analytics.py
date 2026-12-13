import polars as pl

from app.analytics import (
    build_column_intelligence,
    build_insights,
    build_profile,
    build_quality_summary,
    recommend_charts,
)


def test_profile_counts_columns_and_missing_values():
    frame = pl.DataFrame({"age": [20, 30, None], "team": ["A", "B", "A"]})
    profile = build_profile(frame)
    assert profile["rows"] == 3
    assert profile["columns"] == 2
    assert profile["numeric_columns"] == 1
    assert profile["categorical_columns"] == 1
    assert profile["columns_detail"][0]["missing"] == 1


def test_insights_flag_constant_column():
    profile = build_profile(pl.DataFrame({"constant": [1, 1, 1]}))
    findings = build_insights(profile)
    assert any("no variation" in item["title"] for item in findings)


def test_chart_recommendations_include_real_preview_data():
    frame = pl.DataFrame({"sales": [10, 20, 30, 40], "region": ["N", "S", "N", "E"]})
    profile = build_profile(frame)
    charts = recommend_charts(profile, frame)
    histogram = next(item for item in charts if item["chart_type"] == "histogram")
    category = next(item for item in charts if item["chart_type"] == "bar chart")
    assert sum(histogram["data"]["values"]) == 4
    assert sum(category["data"]["values"]) == 4


def test_column_intelligence_flags_identifiers_and_constants():
    frame = pl.DataFrame({
        "record_id": list(range(30)),
        "constant": ["same"] * 30,
        "team": ["A", "B", "C"] * 10,
    })
    profile = build_profile(frame)
    intelligence = {item["name"]: item for item in build_column_intelligence(frame, profile)}
    assert intelligence["record_id"]["classification"] == "potential_identifier"
    assert intelligence["constant"]["classification"] == "low_variation"
    assert 0 <= intelligence["team"]["exploration_score"] <= 100


def test_quality_summary_flags_duplicates_and_iqr_candidates():
    frame = pl.DataFrame({"value": [1, 1, 2, 2, 3, 3, 100]})
    profile = build_profile(frame)
    quality = build_quality_summary(frame, profile)
    assert quality["duplicate_rows"] == 3
    assert quality["outlier_columns"][0]["name"] == "value"
    findings = build_insights(profile, quality)
    assert any("Duplicate records" in item["title"] for item in findings)
