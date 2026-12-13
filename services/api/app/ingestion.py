"""File-format adapters for the first local InsightLab release."""

from pathlib import Path

import polars as pl


SUPPORTED_EXTENSIONS = {".csv", ".tsv", ".xlsx", ".xls", ".json", ".jsonl", ".ndjson", ".parquet"}


def read_dataset(path: Path) -> pl.DataFrame:
    suffix = path.suffix.lower()
    if suffix not in SUPPORTED_EXTENSIONS:
        raise ValueError(f"Unsupported file format: {suffix or 'unknown'}")

    if suffix in {".csv", ".tsv"}:
        return pl.read_csv(
            path,
            separator="\t" if suffix == ".tsv" else ",",
            try_parse_dates=True,
            infer_schema_length=10_000,
        )
    if suffix in {".xlsx", ".xls"}:
        return pl.read_excel(path, engine="calamine")
    if suffix == ".json":
        try:
            return pl.read_json(path)
        except Exception:
            # Some .json files are newline-delimited despite their extension.
            return pl.read_ndjson(path)
    if suffix in {".jsonl", ".ndjson"}:
        return pl.read_ndjson(path)
    if suffix == ".parquet":
        return pl.read_parquet(path)
    raise ValueError(f"No reader is registered for {suffix}")