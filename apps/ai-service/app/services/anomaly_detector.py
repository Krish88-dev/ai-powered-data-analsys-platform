from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.impute import SimpleImputer
from sklearn.neighbors import LocalOutlierFactor
from sklearn.preprocessing import StandardScaler

from app.core.exceptions import AppException
from app.schemas.ai import ChartConfig, ChartSeries
from app.schemas.ml import AnomalyAlgorithm, AnomalyDetectionData, FlaggedRecord


def _serialize_record(row: pd.Series) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in row.items():
        if v is None or pd.isna(v):
            out[str(k)] = None
        elif hasattr(v, "isoformat") and not isinstance(v, str):
            out[str(k)] = v.isoformat()
        elif hasattr(v, "item"):
            val = v.item()
            out[str(k)] = None if (isinstance(val, float) and (math.isnan(val) or math.isinf(val))) else val
        else:
            out[str(k)] = v
    return out


def detect_anomalies(
    df: pd.DataFrame,
    algorithm: AnomalyAlgorithm = "isolation_forest",
    contamination: float = 0.05,
    z_threshold: float = 3.0,
    feature_columns: list[str] | None = None,
    max_flagged: int = 100,
) -> AnomalyDetectionData:
    if len(df) < 5:
        raise AppException(
            "At least 5 rows are required to perform ML anomaly detection.",
            status_code=400,
            code="INSUFFICIENT_DATA",
        )

    numeric_cols = [
        str(c) for c in df.columns if pd.api.types.is_numeric_dtype(df[c]) and not pd.api.types.is_bool_dtype(df[c])
    ]
    if feature_columns:
        selected = [c for c in feature_columns if c in numeric_cols]
        if not selected:
            raise AppException(
                "None of the requested feature_columns are valid numeric columns.",
                status_code=400,
                code="INVALID_FEATURE_COLUMNS",
            )
    else:
        selected = numeric_cols

    if not selected:
        raise AppException(
            "Dataset contains no numeric columns for anomaly detection.",
            status_code=400,
            code="NO_NUMERIC_COLUMNS",
        )

    raw_matrix = df[selected].apply(pd.to_numeric, errors="coerce")
    # Drop columns that are completely NaN or constant
    valid_cols = [c for c in selected if raw_matrix[c].notna().sum() >= 3 and raw_matrix[c].std(skipna=True) > 0]
    if not valid_cols:
        raise AppException(
            "Numeric columns have zero variance or insufficient non-null values.",
            status_code=400,
            code="ZERO_VARIANCE",
        )

    imputer = SimpleImputer(strategy="median")
    imputed = imputer.fit_transform(raw_matrix[valid_cols])
    scaler = StandardScaler()
    scaled = scaler.fit_transform(imputed)

    col_means = np.mean(imputed, axis=0)
    col_stds = np.where(np.std(imputed, axis=0) == 0, 1.0, np.std(imputed, axis=0))
    z_matrix = (imputed - col_means) / col_stds

    safe_contam = min(max(contamination, 0.01), 0.45)

    if algorithm == "isolation_forest":
        model = IsolationForest(
            contamination=safe_contam,
            random_state=42,
            n_estimators=150,
        )
        preds = model.fit_predict(scaled)
        # decision_function: negative = more anomalous -> invert so higher = more anomalous
        raw_scores = -model.decision_function(scaled)
        min_s, max_s = float(np.min(raw_scores)), float(np.max(raw_scores))
        denom = (max_s - min_s) if max_s > min_s else 1.0
        norm_scores = (raw_scores - min_s) / denom
        is_anomaly = preds == -1
    elif algorithm == "lof":
        n_neighbors = min(20, max(2, len(df) - 1))
        model = LocalOutlierFactor(
            n_neighbors=n_neighbors,
            contamination=safe_contam,
        )
        preds = model.fit_predict(scaled)
        raw_scores = -model.negative_outlier_factor_
        min_s, max_s = float(np.min(raw_scores)), float(np.max(raw_scores))
        denom = (max_s - min_s) if max_s > min_s else 1.0
        norm_scores = (raw_scores - min_s) / denom
        is_anomaly = preds == -1
    else:  # zscore
        abs_z = np.abs(z_matrix)
        max_abs_z = np.max(abs_z, axis=1)
        is_anomaly = max_abs_z >= z_threshold
        norm_scores = np.clip(max_abs_z / max(z_threshold * 2.0, 1.0), 0.0, 1.0)

    flagged_indices = np.where(is_anomaly)[0]
    # Sort flagged indices by descending anomaly score
    sorted_indices = sorted(flagged_indices.tolist(), key=lambda i: float(norm_scores[i]), reverse=True)

    flagged_records: list[FlaggedRecord] = []
    for idx in sorted_indices[:max_flagged]:
        row_z = z_matrix[idx]
        abs_row_z = np.abs(row_z)
        ranked_col_indices = np.argsort(abs_row_z)[::-1]

        affected: list[str] = []
        reasons: list[str] = []
        for col_i in ranked_col_indices[:3]:
            z_val = float(row_z[col_i])
            if abs(z_val) >= 1.5 or not affected:
                col_name = valid_cols[col_i]
                affected.append(col_name)
                actual_val = float(imputed[idx, col_i])
                mean_val = float(col_means[col_i])
                direction = "above" if z_val >= 0 else "below"
                reasons.append(
                    f"{col_name}={actual_val:.2f} ({abs(z_val):.1f}σ {direction} mean {mean_val:.2f})"
                )

        flagged_records.append(
            FlaggedRecord(
                row_index=int(idx),
                anomaly_score=round(float(norm_scores[idx]), 4),
                affected_columns=affected,
                explanation="; ".join(reasons),
                record=_serialize_record(df.iloc[idx]),
            )
        )

    # Histogram of anomaly scores for visualization
    counts, edges = np.histogram(norm_scores, bins=10, range=(0.0, 1.0))
    hist_data = [
        {
            "score_bin": f"{edges[i]:.1f}–{edges[i + 1]:.1f}",
            "records": int(counts[i]),
        }
        for i in range(len(counts))
    ]
    chart_config = ChartConfig(
        chart_type="bar",
        title=f"Anomaly Score Distribution ({algorithm.replace('_', ' ').title()})",
        subtitle=f"{len(flagged_indices)} anomalous records detected across {len(valid_cols)} features",
        x_key="score_bin",
        series=[ChartSeries(dataKey="records", name="Records", color="#ec4899")],
        data=hist_data,
    )

    total_records = int(len(df))
    anomaly_count = int(len(flagged_indices))
    anomaly_pct = round((anomaly_count / total_records) * 100, 2) if total_records > 0 else 0.0

    summary = (
        f"Detected {anomaly_count} anomalous record(s) ({anomaly_pct}% of {total_records} rows) "
        f"using {algorithm.replace('_', ' ')} across {len(valid_cols)} numeric feature(s)."
    )

    return AnomalyDetectionData(
        algorithm=algorithm,
        total_records=total_records,
        anomaly_count=anomaly_count,
        anomaly_pct=anomaly_pct,
        used_columns=valid_cols,
        flagged_records=flagged_records,
        chart_config=chart_config,
        summary=summary,
    )

