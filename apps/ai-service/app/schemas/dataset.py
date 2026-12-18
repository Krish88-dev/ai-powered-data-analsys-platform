from typing import Any, Literal
from pydantic import BaseModel, Field


SemanticColumnType = Literal["numerical", "categorical", "datetime", "boolean"]


class NumericalStats(BaseModel):
    min: float | None = None
    max: float | None = None
    mean: float | None = None
    median: float | None = None
    std: float | None = None
    q25: float | None = None
    q75: float | None = None


class CategoricalTopValue(BaseModel):
    value: str
    count: int


class ColumnProfile(BaseModel):
    name: str
    semantic_type: SemanticColumnType
    raw_dtype: str
    non_null_count: int
    missing_count: int
    missing_pct: float
    unique_count: int
    numerical_stats: NumericalStats | None = None
    top_values: list[CategoricalTopValue] = Field(default_factory=list)


class DatasetStatistics(BaseModel):
    total_records: int
    total_columns: int
    missing_values: int
    duplicate_records: int
    numerical_columns: int
    categorical_columns: int
    datetime_columns: int = 0
    boolean_columns: int = 0


class DatasetProfileData(BaseModel):
    file_format: str
    statistics: DatasetStatistics
    columns: list[ColumnProfile]
    preview_rows: list[dict[str, Any]] = Field(default_factory=list)


class DatasetPreviewData(BaseModel):
    columns: list[str]
    rows: list[dict[str, Any]]
    total_rows: int
    filtered_rows: int
    page: int
    page_size: int
    total_pages: int

