from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LinearRegression
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.preprocessing import StandardScaler
from statsmodels.tsa.arima.model import ARIMA

from app.core.exceptions import AppException
from app.schemas.ai import ChartConfig, ChartSeries
from app.schemas.ml import (
    FeatureImportanceItem,
    ForecastAlgorithm,
    PredictionPoint,
    PredictiveAnalyticsData,
    RegressionMetrics,
)


def _clean_float(val: Any) -> float:
    f = float(val)
    if math.isnan(f) or math.isinf(f):
        return 0.0
    return round(f, 4)


def run_predictive_forecast(
    df: pd.DataFrame,
    target_column: str,
    algorithm: ForecastAlgorithm = "random_forest",
    feature_columns: list[str] | None = None,
    date_column: str | None = None,
    horizon: int = 10,
    test_ratio: float = 0.2,
) -> PredictiveAnalyticsData:
    if target_column not in df.columns:
        raise AppException(
            f"Target column '{target_column}' does not exist in dataset.",
            status_code=400,
            code="INVALID_TARGET_COLUMN",
        )

    work_df = df.copy()
    work_df[target_column] = pd.to_numeric(work_df[target_column], errors="coerce")
    work_df = work_df.dropna(subset=[target_column]).reset_index(drop=True)

    if len(work_df) < 12:
        raise AppException(
            "At least 12 non-null target records are required for train/test split and forecasting.",
            status_code=400,
            code="INSUFFICIENT_DATA",
        )

    # Sort chronologically if a date_column is provided or detected to strictly prevent future leakage
    detected_date_col = date_column
    if not detected_date_col:
        for col in work_df.columns:
            if col == target_column:
                continue
            if pd.api.types.is_datetime64_any_dtype(work_df[col]):
                detected_date_col = str(col)
                break
            if pd.api.types.is_object_dtype(work_df[col]):
                sample = work_df[col].dropna().astype(str).head(20)
                if len(sample) > 0 and sample.str.contains(r"^\d{4}[-/]\d{1,2}[-/]\d{1,2}", regex=True).mean() >= 0.8:
                    detected_date_col = str(col)
                    break

    labels: list[str]
    if detected_date_col and detected_date_col in work_df.columns:
        parsed_dates = pd.to_datetime(work_df[detected_date_col], errors="coerce")
        valid_date_mask = parsed_dates.notna()
        if valid_date_mask.sum() >= 12:
            work_df = work_df.loc[valid_date_mask].copy()
            work_df["_parsed_dt"] = parsed_dates.loc[valid_date_mask]
            work_df = work_df.sort_values("_parsed_dt").reset_index(drop=True)
            labels = work_df["_parsed_dt"].dt.strftime("%Y-%m-%d").tolist()
        else:
            labels = [f"Row {i + 1}" for i in range(len(work_df))]
    else:
        labels = [f"Row {i + 1}" for i in range(len(work_df))]

    safe_horizon = min(max(horizon, 1), 60)
    safe_test_ratio = min(max(test_ratio, 0.1), 0.4)
    n_total = len(work_df)
    n_test = max(2, int(round(n_total * safe_test_ratio)))
    n_train = n_total - n_test

    if n_train < 8:
        raise AppException(
            "Insufficient training rows after train/test split.",
            status_code=400,
            code="INSUFFICIENT_DATA",
        )

    y_all = work_df[target_column].to_numpy(dtype=float)
    y_train, y_test = y_all[:n_train], y_all[n_train:]
    test_labels = labels[n_train:]

    test_predictions: list[PredictionPoint] = []
    future_forecast: list[PredictionPoint] = []
    feature_importances: list[FeatureImportanceItem] = []
    used_features: list[str] = []

    if algorithm == "arima":
        # Fit strictly on y_train for out-of-sample test evaluation
        try:
            eval_model = ARIMA(y_train, order=(1, 1, 1)).fit(
                method="statespace", method_kwargs={"method": "bfgs"}
            )
            eval_fc = eval_model.get_forecast(steps=n_test)
            y_pred_test = eval_fc.predicted_mean
            eval_ci = eval_fc.conf_int(alpha=0.05)
        except Exception:
            eval_model = ARIMA(y_train, order=(1, 0, 0)).fit(
                method="statespace", method_kwargs={"method": "bfgs"}
            )
            eval_fc = eval_model.get_forecast(steps=n_test)
            y_pred_test = eval_fc.predicted_mean
            eval_ci = eval_fc.conf_int(alpha=0.05)

        for idx in range(n_test):
            test_predictions.append(
                PredictionPoint(
                    step=n_train + idx + 1,
                    label=test_labels[idx],
                    actual=_clean_float(y_test[idx]),
                    predicted=_clean_float(y_pred_test[idx]),
                    lower_ci=_clean_float(eval_ci[idx, 0]),
                    upper_ci=_clean_float(eval_ci[idx, 1]),
                    split="test",
                )
            )

        # Refit on full historical y_all strictly for future horizon forecast
        try:
            full_model = ARIMA(y_all, order=(1, 1, 1)).fit(
                method="statespace", method_kwargs={"method": "bfgs"}
            )
        except Exception:
            full_model = ARIMA(y_all, order=(1, 0, 0)).fit(
                method="statespace", method_kwargs={"method": "bfgs"}
            )
        fut_fc = full_model.get_forecast(steps=safe_horizon)
        fut_mean = fut_fc.predicted_mean
        fut_ci = fut_fc.conf_int(alpha=0.05)

        for h in range(safe_horizon):
            future_forecast.append(
                PredictionPoint(
                    step=n_total + h + 1,
                    label=f"Forecast +{h + 1}",
                    actual=None,
                    predicted=_clean_float(fut_mean[h]),
                    lower_ci=_clean_float(fut_ci[h, 0]),
                    upper_ci=_clean_float(fut_ci[h, 1]),
                    split="forecast",
                )
            )

        used_features = [detected_date_col or "time_index"]
        methodology_note = (
            "Chronological train/test split (no future leakage). Evaluation metrics computed on held-out "
            "out-of-sample test steps using ARIMA(1,1,1) with 95% confidence intervals."
        )
    else:
        # Linear Regression or Random Forest Regression
        candidate_num = [
            str(c)
            for c in work_df.columns
            if c not in (target_column, "_parsed_dt")
            and pd.api.types.is_numeric_dtype(work_df[c])
            and not pd.api.types.is_bool_dtype(work_df[c])
        ]
        if feature_columns:
            used_features = [c for c in feature_columns if c in candidate_num]
        else:
            used_features = candidate_num

        # Always include sequential time index + lag-1? Using time index & available features avoids lag leakage on multi-step horizon
        work_df["_seq_index"] = np.arange(n_total, dtype=float)
        if not used_features:
            used_features = ["_seq_index"]

        X_all = work_df[used_features].apply(pd.to_numeric, errors="coerce").to_numpy(dtype=float)
        X_train, X_test = X_all[:n_train], X_all[n_train:]

        # Fit imputer & scaler STRICTLY on X_train to prevent test data leakage
        imputer = SimpleImputer(strategy="median")
        X_train_imp = imputer.fit_transform(X_train)
        X_test_imp = imputer.transform(X_test)

        scaler = StandardScaler()
        X_train_scaled = scaler.fit_transform(X_train_imp)
        X_test_scaled = scaler.transform(X_test_imp)

        if algorithm == "linear_regression":
            model = LinearRegression()
            model.fit(X_train_scaled, y_train)
            y_pred_test = model.predict(X_test_scaled)
            train_resid_std = float(np.std(y_train - model.predict(X_train_scaled)))

            for idx in range(n_test):
                pred = float(y_pred_test[idx])
                test_predictions.append(
                    PredictionPoint(
                        step=n_train + idx + 1,
                        label=test_labels[idx],
                        actual=_clean_float(y_test[idx]),
                        predicted=_clean_float(pred),
                        lower_ci=_clean_float(pred - 1.96 * train_resid_std),
                        upper_ci=_clean_float(pred + 1.96 * train_resid_std),
                        split="test",
                    )
                )

            abs_coefs = np.abs(model.coef_)
            denom = float(np.sum(abs_coefs)) or 1.0
            for feat, coef in zip(used_features, abs_coefs):
                feature_importances.append(
                    FeatureImportanceItem(feature=feat, importance=round(float(coef / denom), 4))
                )

            # Extrapolate feature trend linearly across horizon for future forecast
            last_x = X_all[-1:].copy()
            step_delta = (X_all[-1:] - X_all[0:1]) / max(1, n_total - 1)
            for h in range(safe_horizon):
                fut_x = last_x + step_delta * (h + 1)
                fut_scaled = scaler.transform(imputer.transform(fut_x))
                pred = float(model.predict(fut_scaled)[0])
                future_forecast.append(
                    PredictionPoint(
                        step=n_total + h + 1,
                        label=f"Forecast +{h + 1}",
                        actual=None,
                        predicted=_clean_float(pred),
                        lower_ci=_clean_float(pred - 1.96 * train_resid_std),
                        upper_ci=_clean_float(pred + 1.96 * train_resid_std),
                        split="forecast",
                    )
                )
        else:
            # Random Forest Regression
            model = RandomForestRegressor(n_estimators=100, random_state=42, max_depth=10)
            model.fit(X_train_imp, y_train)
            y_pred_test = model.predict(X_test_imp)

            # Tree-ensemble prediction spread for 95% confidence interval
            tree_preds_test = np.stack([tree.predict(X_test_imp) for tree in model.estimators_], axis=0)
            tree_stds_test = np.std(tree_preds_test, axis=0)

            for idx in range(n_test):
                pred = float(y_pred_test[idx])
                ci_half = 1.96 * float(tree_stds_test[idx])
                test_predictions.append(
                    PredictionPoint(
                        step=n_train + idx + 1,
                        label=test_labels[idx],
                        actual=_clean_float(y_test[idx]),
                        predicted=_clean_float(pred),
                        lower_ci=_clean_float(pred - ci_half),
                        upper_ci=_clean_float(pred + ci_half),
                        split="test",
                    )
                )

            for feat, imp in zip(used_features, model.feature_importances_):
                feature_importances.append(
                    FeatureImportanceItem(feature=feat, importance=round(float(imp), 4))
                )

            last_x = X_all[-1:].copy()
            step_delta = (X_all[-1:] - X_all[0:1]) / max(1, n_total - 1)
            for h in range(safe_horizon):
                fut_x = imputer.transform(last_x + step_delta * (h + 1))
                fut_tree_preds = np.array([tree.predict(fut_x)[0] for tree in model.estimators_])
                pred = float(np.mean(fut_tree_preds))
                ci_half = 1.96 * float(np.std(fut_tree_preds))
                future_forecast.append(
                    PredictionPoint(
                        step=n_total + h + 1,
                        label=f"Forecast +{h + 1}",
                        actual=None,
                        predicted=_clean_float(pred),
                        lower_ci=_clean_float(pred - ci_half),
                        upper_ci=_clean_float(pred + ci_half),
                        split="forecast",
                    )
                )

        feature_importances.sort(key=lambda item: item.importance, reverse=True)
        methodology_note = (
            f"Sequential {int((1 - safe_test_ratio) * 100)}/{int(safe_test_ratio * 100)} train/test split "
            f"(shuffle=False). Imputers and scalers fit strictly on training data to prevent future leakage."
        )

    mae = _clean_float(mean_absolute_error(y_test, y_pred_test))
    rmse = _clean_float(math.sqrt(mean_squared_error(y_test, y_pred_test)))
    r2_val = _clean_float(r2_score(y_test, y_pred_test)) if len(y_test) >= 2 else None

    combined_chart_rows = [pt.model_dump() for pt in (test_predictions + future_forecast)]
    chart_config = ChartConfig(
        chart_type="line",
        title=f"{target_column} — Test Evaluation & {safe_horizon}-Step Forecast ({algorithm.replace('_', ' ').title()})",
        subtitle=f"Test MAE: {mae} • RMSE: {rmse} • R²: {r2_val}",
        x_key="label",
        series=[
            ChartSeries(dataKey="actual", name="Actual", color="#10b981"),
            ChartSeries(dataKey="predicted", name="Predicted", color="#6366f1"),
            ChartSeries(dataKey="upper_ci", name="Upper 95% CI", color="#94a3b8"),
            ChartSeries(dataKey="lower_ci", name="Lower 95% CI", color="#94a3b8"),
        ],
        data=combined_chart_rows,
    )

    return PredictiveAnalyticsData(
        algorithm=algorithm,
        target_column=target_column,
        used_features=used_features,
        train_size=n_train,
        test_size=n_test,
        horizon=safe_horizon,
        metrics=RegressionMetrics(mae=mae, rmse=rmse, r2=r2_val),
        test_predictions=test_predictions,
        future_forecast=future_forecast,
        feature_importances=feature_importances,
        chart_config=chart_config,
        methodology_note=methodology_note,
    )
