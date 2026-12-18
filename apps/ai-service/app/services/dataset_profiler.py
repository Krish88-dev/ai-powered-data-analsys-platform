from __future__ import annotations

import hashlib
import io
import math
from collections import OrderedDict
from pathlib import Path
from typing import Any

import pandas as pd

from app.core.exceptions import AppException
from app.schemas.dataset import (
    CategoricalTopValue,
    ColumnProfile,
    DatasetPreviewData,
    DatasetProfileData,
    DatasetStatistics,
    NumericalStats,
    SemanticColumnType,
)

ALLOWED_EXTENSIONS = {".csv", ".xlsx", ".xls"}
EXECUTABLE_SIGNATURES = (
    b"MZ",        # PE / Windows EXE/DLL
    b"\x7fELF",   # ELF executable
    b"\xca\xfe\xba\xbe",  # Mach-O
    b"\xfe\xed\xfa\xce",
    b"\xfe\xed\xfa\xcf",
)


def _validate_file_content(raw_bytes: bytes, ext: str) -> None:
    if not raw_bytes:
        raise AppException("Uploaded file is empty.", status_code=400, code="EMPTY_FILE")

    for sig in EXECUTABLE_SIGNATURES:
        if raw_bytes.startswith(sig):
            raise AppException(
                "Executable binary content is not permitted.",
                status_code=400,
                code="INVALID_FILE_CONTENT",
            )

    if ext == ".xlsx":
        if not raw_bytes.startswith(b"PK\x03\x04"):
            raise AppException(
                "Invalid .xlsx file signature.",
                status_code=400,
                code="INVALID_FILE_CONTENT",
            )
    elif ext == ".xls":
        if not raw_bytes.startswith(b"\xd0\xcf\x11\xe0"):
            raise AppException(
                "Invalid .xls file signature.",
                status_code=400,
                code="INVALID_FILE_CONTENT",
            )
    elif ext == ".csv":
        if b"\x00" in raw_bytes[:8192]:
            raise AppException(
                "CSV file contains unexpected binary null bytes.",
                status_code=400,
                code="INVALID_FILE_CONTENT",
            )


def _clean_tabular_dataframe(df: pd.DataFrame) -> pd.DataFrame:
    # Drop completely empty rows and completely empty margin columns
    df = df.dropna(how="all").dropna(axis=1, how="all").reset_index(drop=True)
    if df.empty:
        return df

    # Detect banner/title rows where initial header has >= 50% Unnamed/empty columns
    unnamed_ratio = sum(
        1 for col in df.columns if str(col).startswith("Unnamed:") or str(col).strip() == ""
    ) / max(1, len(df.columns))

    if unnamed_ratio >= 0.5 and len(df) > 1:
        # Rebuild full matrix including initial column headers as row 0
        header_row = pd.DataFrame(
            [[None if str(c).startswith("Unnamed:") else c for c in df.columns]],
            columns=df.columns,
        )
        raw_matrix = pd.concat([header_row, df], ignore_index=True)
        raw_matrix = raw_matrix.dropna(how="all").dropna(axis=1, how="all").reset_index(drop=True)

        best_idx = 0
        best_score = -1.0
        scan_limit = min(15, len(raw_matrix) - 1)
        total_cols = max(1, len(raw_matrix.columns))

        for idx in range(scan_limit):
            row_vals = raw_matrix.iloc[idx].tolist()
            non_null = [v for v in row_vals if v is not None and not pd.isna(v) and str(v).strip() != ""]
            str_headers = [v for v in non_null if isinstance(v, str)]
            unique_ratio = len({str(v).strip().lower() for v in non_null}) / max(1, len(non_null))
            # Prefer rows with many populated string cells that look like distinct column headers
            score = (len(non_null) / total_cols) * 2.0 + (len(str_headers) / total_cols) + unique_ratio
            if len(non_null) >= max(2, int(total_cols * 0.5)) and score > best_score:
                best_score = score
                best_idx = idx

        if best_score > 0:
            promoted_headers = raw_matrix.iloc[best_idx].tolist()
            df = raw_matrix.iloc[best_idx + 1 :].reset_index(drop=True)
            df.columns = [
                str(h).strip() if h is not None and not pd.isna(h) and str(h).strip() else f"column_{i}"
                for i, h in enumerate(promoted_headers)
            ]
            df = df.dropna(how="all").dropna(axis=1, how="all").reset_index(drop=True)

    # Re-infer numeric & datetime dtypes cleanly after header promotion
    for col in df.columns:
        if pd.api.types.is_object_dtype(df[col]):
            non_null = df[col].dropna()
            if len(non_null) == 0:
                continue
            numeric_try = pd.to_numeric(non_null, errors="coerce")
            if numeric_try.notna().mean() >= 0.9:
                df[col] = pd.to_numeric(df[col], errors="coerce")
                continue
            # Convert datetime objects/strings if uniformly date-like
            if all(hasattr(v, "year") for v in non_null.head(20)):
                df[col] = pd.to_datetime(df[col], errors="coerce")

    df.columns = [
        str(col).strip() if str(col).strip() else f"column_{idx}"
        for idx, col in enumerate(df.columns)
    ]
    return df


_DF_CACHE: OrderedDict[tuple[str, str], tuple[pd.DataFrame, str]] = OrderedDict()
_DF_CACHE_MAX_ITEMS = 16


def _load_dataframe(raw_bytes: bytes, filename: str) -> tuple[pd.DataFrame, str]:
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise AppException(
            f"Unsupported file format '{ext or 'unknown'}'. Supported formats: .csv, .xlsx, .xls.",
            status_code=400,
            code="UNSUPPORTED_FORMAT",
        )

    _validate_file_content(raw_bytes, ext)

    cache_key = (hashlib.sha256(raw_bytes).hexdigest(), ext)
    cached = _DF_CACHE.get(cache_key)
    if cached is not None:
        _DF_CACHE.move_to_end(cache_key)
        return cached[0].copy(), cached[1]

    try:
        if ext == ".csv":
            for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
                try:
                    text = raw_bytes.decode(encoding)
                    df = pd.read_csv(io.StringIO(text))
                    break
                except UnicodeDecodeError:
                    continue
            else:
                raise AppException(
                    "Unable to decode CSV text encoding.",
                    status_code=400,
                    code="CSV_DECODE_ERROR",
                )
        elif ext == ".xlsx":
            df = pd.read_excel(io.BytesIO(raw_bytes), engine="openpyxl")
        else:
            df = pd.read_excel(io.BytesIO(raw_bytes), engine="xlrd")
    except AppException:
        raise
    except Exception as exc:
        raise AppException(
            f"Failed to parse {ext} dataset: {exc}",
            status_code=400,
            code="DATASET_PARSE_ERROR",
        ) from exc

    df = _clean_tabular_dataframe(df)
    fmt = ext.lstrip(".")

    # Cache parsed DataFrames (up to 16 recent datasets) for fast preview pagination & ML runs
    if len(raw_bytes) <= 25 * 1024 * 1024:
        _DF_CACHE[cache_key] = (df, fmt)
        if len(_DF_CACHE) > _DF_CACHE_MAX_ITEMS:
            _DF_CACHE.popitem(last=False)

    return df.copy(), fmt


def _clean_float(val: Any) -> float | None:
    if val is None or pd.isna(val):
        return None
    f = float(val)
    if math.isnan(f) or math.isinf(f):
        return None
    return round(f, 4)


def _serialize_cell(val: Any) -> Any:
    if val is None or pd.isna(val):
        return None
    if isinstance(val, (pd.Timestamp,)):
        return val.isoformat()
    if hasattr(val, "item"):
        val = val.item()
    if isinstance(val, float) and (math.isnan(val) or math.isinf(val)):
        return None
    return val


def _serialize_rows(df: pd.DataFrame) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    for row in df.to_dict(orient="records"):
        records.append({str(k): _serialize_cell(v) for k, v in row.items()})
    return records


def _classify_column(series: pd.Series) -> SemanticColumnType:
    if pd.api.types.is_bool_dtype(series):
        return "boolean"
    if pd.api.types.is_numeric_dtype(series):
        return "numerical"
    if pd.api.types.is_datetime64_any_dtype(series):
        return "datetime"

    # Attempt safe datetime detection for non-numeric string columns if majority parses cleanly
    non_null = series.dropna()
    if len(non_null) > 0 and pd.api.types.is_object_dtype(series):
        sample = non_null.astype(str).head(50)
        # Avoid treating plain words/categories as dates unless they look date-like
        looks_date_like = sample.str.contains(r"^\d{4}[-/]\d{1,2}[-/]\d{1,2}", regex=True).mean()
        if looks_date_like >= 0.8:
            return "datetime"

    return "categorical"


def profile_dataset(raw_bytes: bytes, filename: str, preview_limit: int = 10) -> DatasetProfileData:
    df, file_format = _load_dataframe(raw_bytes, filename)

    total_records = int(len(df))
    total_columns = int(len(df.columns))
    missing_values = int(df.isna().sum().sum())
    duplicate_records = int(df.duplicated().sum()) if total_records > 0 else 0

    numerical_columns = 0
    categorical_columns = 0
    datetime_columns = 0
    boolean_columns = 0

    columns_profile: list[ColumnProfile] = []

    for col_name in df.columns:
        series = df[col_name]
        semantic_type = _classify_column(series)
        if semantic_type == "numerical":
            numerical_columns += 1
        elif semantic_type == "categorical":
            categorical_columns += 1
        elif semantic_type == "datetime":
            datetime_columns += 1
        elif semantic_type == "boolean":
            boolean_columns += 1

        missing_count = int(series.isna().sum())
        non_null_count = int(total_records - missing_count)
        missing_pct = round((missing_count / total_records) * 100, 2) if total_records > 0 else 0.0
        unique_count = int(series.nunique(dropna=True))

        num_stats: NumericalStats | None = None
        top_values: list[CategoricalTopValue] = []

        if semantic_type == "numerical" and non_null_count > 0:
            numeric_series = pd.to_numeric(series, errors="coerce").dropna()
            if len(numeric_series) > 0:
                num_stats = NumericalStats(
                    min=_clean_float(numeric_series.min()),
                    max=_clean_float(numeric_series.max()),
                    mean=_clean_float(numeric_series.mean()),
                    median=_clean_float(numeric_series.median()),
                    std=_clean_float(numeric_series.std(ddof=1)) if len(numeric_series) > 1 else 0.0,
                    q25=_clean_float(numeric_series.quantile(0.25)),
                    q75=_clean_float(numeric_series.quantile(0.75)),
                )
        elif non_null_count > 0:
            vc = series.dropna().astype(str).value_counts().head(5)
            top_values = [
                CategoricalTopValue(value=str(val), count=int(cnt))
                for val, cnt in vc.items()
            ]

        columns_profile.append(
            ColumnProfile(
                name=str(col_name),
                semantic_type=semantic_type,
                raw_dtype=str(series.dtype),
                non_null_count=non_null_count,
                missing_count=missing_count,
                missing_pct=missing_pct,
                unique_count=unique_count,
                numerical_stats=num_stats,
                top_values=top_values,
            )
        )

    preview_rows = _serialize_rows(df.head(max(1, min(preview_limit, 100))))

    return DatasetProfileData(
        file_format=file_format,
        statistics=DatasetStatistics(
            total_records=total_records,
            total_columns=total_columns,
            missing_values=missing_values,
            duplicate_records=duplicate_records,
            numerical_columns=numerical_columns,
            categorical_columns=categorical_columns,
            datetime_columns=datetime_columns,
            boolean_columns=boolean_columns,
        ),
        columns=columns_profile,
        preview_rows=preview_rows,
    )


def preview_dataset(
    raw_bytes: bytes,
    filename: str,
    page: int = 1,
    page_size: int = 25,
    search: str | None = None,
) -> DatasetPreviewData:
    df, _ = _load_dataframe(raw_bytes, filename)
    total_rows = int(len(df))

    filtered_df = df
    if search and search.strip():
        needle = search.strip().lower()
        mask = filtered_df.astype(str).apply(
            lambda col: col.str.lower().str.contains(needle, regex=False, na=False)
        ).any(axis=1)
        filtered_df = filtered_df[mask]

    filtered_rows = int(len(filtered_df))
    safe_page_size = max(1, min(page_size, 100))
    total_pages = max(1, math.ceil(filtered_rows / safe_page_size)) if filtered_rows > 0 else 1
    safe_page = max(1, min(page, total_pages))

    start = (safe_page - 1) * safe_page_size
    end = start + safe_page_size
    page_df = filtered_df.iloc[start:end]

    return DatasetPreviewData(
        columns=[str(c) for c in df.columns],
        rows=_serialize_rows(page_df),
        total_rows=total_rows,
        filtered_rows=filtered_rows,
        page=safe_page,
        page_size=safe_page_size,
        total_pages=total_pages,
    )

