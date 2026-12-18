from __future__ import annotations

import io
from datetime import datetime, timezone
from typing import Any

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.schemas.ml import AnomalyDetectionData, PredictiveAnalyticsData
from app.services.anomaly_detector import detect_anomalies
from app.services.dataset_profiler import _load_dataframe, profile_dataset
from app.services.predictive_engine import run_predictive_forecast
from app.services.python_analytics import run_controlled_analysis


def _render_chart_png(fig) -> io.BytesIO:
    buf = io.BytesIO()
    fig.tight_layout()
    fig.savefig(buf, format="png", dpi=150)
    plt.close(fig)
    buf.seek(0)
    return buf


def _build_overview_chart(df: pd.DataFrame, python_analysis: dict[str, Any]) -> io.BytesIO | None:
    comparisons = python_analysis.get("category_comparison", {}).get("comparisons", [])
    if comparisons:
        top = comparisons[:8]
        labels = [str(item.get("category", ""))[:18] for item in top]
        values = [float(item.get("sum") if item.get("sum") is not None else item.get("count", 0)) for item in top]
        metric_name = top[0].get("metric_column") or "Count"

        fig, ax = plt.subplots(figsize=(6.4, 3.0))
        ax.bar(labels, values, color="#4f46e5")
        ax.set_title(f"Top Categories by {metric_name}", fontsize=11, fontweight="bold")
        ax.tick_params(axis="x", rotation=25, labelsize=8)
        ax.tick_params(axis="y", labelsize=8)
        ax.grid(axis="y", linestyle="--", alpha=0.4)
        return _render_chart_png(fig)

    num_cols = [c for c in df.columns if pd.api.types.is_numeric_dtype(df[c])]
    if num_cols:
        col = num_cols[0]
        series = pd.to_numeric(df[col], errors="coerce").dropna()
        if len(series) > 0:
            fig, ax = plt.subplots(figsize=(6.4, 3.0))
            ax.hist(series, bins=min(15, max(5, len(series) // 2)), color="#4f46e5", edgecolor="white")
            ax.set_title(f"Distribution of {col}", fontsize=11, fontweight="bold")
            ax.tick_params(labelsize=8)
            ax.grid(axis="y", linestyle="--", alpha=0.4)
            return _render_chart_png(fig)

    return None


def _build_forecast_chart(pred: PredictiveAnalyticsData) -> io.BytesIO:
    test_pts = pred.test_predictions
    fut_pts = pred.future_forecast

    fig, ax = plt.subplots(figsize=(6.4, 3.0))
    test_x = list(range(len(test_pts)))
    if test_pts:
        ax.plot(test_x, [p.actual for p in test_pts], label="Actual (Test)", color="#10b981", marker="o", markersize=3)
        ax.plot(test_x, [p.predicted for p in test_pts], label="Predicted (Test)", color="#4f46e5", linestyle="--")

    if fut_pts:
        fut_x = list(range(len(test_pts), len(test_pts) + len(fut_pts)))
        fut_y = [p.predicted for p in fut_pts]
        ax.plot(fut_x, fut_y, label="Forecast", color="#f59e0b", marker="o", markersize=3)
        lows = [p.lower_ci for p in fut_pts if p.lower_ci is not None]
        highs = [p.upper_ci for p in fut_pts if p.upper_ci is not None]
        if len(lows) == len(fut_x) and len(highs) == len(fut_x):
            ax.fill_between(fut_x, lows, highs, color="#f59e0b", alpha=0.2, label="95% CI")

    ax.set_title(f"{pred.target_column} — {pred.algorithm.replace('_', ' ').title()} Forecast", fontsize=11, fontweight="bold")
    ax.legend(fontsize=8)
    ax.tick_params(labelsize=8)
    ax.grid(True, linestyle="--", alpha=0.4)
    return _render_chart_png(fig)


def generate_pdf_report_bytes(
    raw_bytes: bytes,
    filename: str,
    dataset_name: str,
    report_title: str | None = None,
    target_column: str | None = None,
    ai_insights: dict[str, Any] | None = None,
) -> tuple[bytes, dict[str, Any]]:
    profile = profile_dataset(raw_bytes, filename, preview_limit=5)
    df, _ = _load_dataframe(raw_bytes, filename)

    python_analysis = run_controlled_analysis(
        df,
        operations=["summary", "category_comparison", "trends", "correlations", "missing_analysis"],
    )

    anomaly_res: AnomalyDetectionData | None = None
    try:
        anomaly_res = detect_anomalies(df, algorithm="isolation_forest", contamination=0.05)
    except Exception:
        anomaly_res = None

    pred_res: PredictiveAnalyticsData | None = None
    chosen_target = target_column
    if not chosen_target:
        num_cols = [c.name for c in profile.columns if c.semantic_type == "numerical"]
        chosen_target = num_cols[-1] if num_cols else None
    if chosen_target:
        try:
            pred_res = run_predictive_forecast(df, target_column=chosen_target, algorithm="random_forest", horizon=6)
        except Exception:
            pred_res = None

    pdf_buf = io.BytesIO()
    doc = SimpleDocTemplate(
        pdf_buf,
        pagesize=letter,
        rightMargin=0.65 * inch,
        leftMargin=0.65 * inch,
        topMargin=0.65 * inch,
        bottomMargin=0.65 * inch,
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "ReportTitle",
        parent=styles["Heading1"],
        fontSize=20,
        textColor=colors.HexColor("#1e1b4b"),
        spaceAfter=6,
    )
    heading_style = ParagraphStyle(
        "SectionHeading",
        parent=styles["Heading2"],
        fontSize=13,
        textColor=colors.HexColor("#4338ca"),
        spaceBefore=14,
        spaceAfter=6,
    )
    body_style = ParagraphStyle(
        "BodyTextCustom",
        parent=styles["BodyText"],
        fontSize=9.5,
        leading=13.5,
        textColor=colors.HexColor("#1e293b"),
    )

    story: list[Any] = []
    final_title = report_title or f"DataLens AI Analytical Report: {dataset_name}"
    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")

    story.append(Paragraph(final_title, title_style))
    story.append(Paragraph(f"Source File: {filename} &nbsp;|&nbsp; Generated: {generated_at}", body_style))
    story.append(Spacer(1, 14))

    # 1. Dataset Overview & KPIs
    stats = profile.statistics
    story.append(Paragraph("1. Dataset Overview & Key Performance Indicators", heading_style))
    kpi_table_data = [
        ["Total Records", "Total Columns", "Missing Values", "Duplicate Rows", "Numerical Cols", "Categorical Cols"],
        [
            str(stats.total_records),
            str(stats.total_columns),
            str(stats.missing_values),
            str(stats.duplicate_records),
            str(stats.numerical_columns),
            str(stats.categorical_columns),
        ],
    ]
    kpi_table = Table(kpi_table_data, colWidths=[1.15 * inch] * 6)
    kpi_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#eef2ff")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.HexColor("#312e81")),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    story.append(kpi_table)

    # 2. Statistical Analysis
    story.append(Paragraph("2. Statistical Analysis", heading_style))
    num_summary = python_analysis.get("summary", {}).get("numeric_summary", {})
    if num_summary:
        stat_rows = [["Column", "Count", "Mean", "Median", "Std Dev", "Min", "Max"]]
        for col_name, metrics in list(num_summary.items())[:10]:
            stat_rows.append(
                [
                    col_name[:20],
                    str(metrics.get("count", 0)),
                    str(metrics.get("mean", "—")),
                    str(metrics.get("median", "—")),
                    str(metrics.get("std", "—")),
                    str(metrics.get("min", "—")),
                    str(metrics.get("max", "—")),
                ]
            )
        stat_table = Table(stat_rows, colWidths=[1.5 * inch, 0.7 * inch, 0.9 * inch, 0.9 * inch, 0.9 * inch, 0.9 * inch, 0.9 * inch])
        stat_table.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f1f5f9")),
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                    ("FONTSIZE", (0, 0), (-1, -1), 8),
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#e2e8f0")),
                    ("ALIGN", (1, 0), (-1, -1), "RIGHT"),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(stat_table)
    else:
        story.append(Paragraph("No numerical columns were present for summary statistics.", body_style))

    # 3. Charts & Visualizations
    overview_png = _build_overview_chart(df, python_analysis)
    if overview_png:
        story.append(Paragraph("3. Data Visualization", heading_style))
        story.append(Image(overview_png, width=6.2 * inch, height=2.9 * inch))

    # 4. AI-Generated Insights
    story.append(Paragraph("4. Analytical Findings & Insights", heading_style))
    if ai_insights and ai_insights.get("explanation"):
        story.append(Paragraph(str(ai_insights["explanation"]), body_style))
        for key_label, key_name in [
            ("Key Findings", "key_findings"),
            ("Trends", "trends"),
            ("Recommendations", "recommendations"),
        ]:
            items = ai_insights.get(key_name) or []
            if items:
                story.append(Spacer(1, 4))
                story.append(Paragraph(f"<b>{key_label}:</b>", body_style))
                for item in items[:5]:
                    story.append(Paragraph(f"&bull; {item}", body_style))
    else:
        comparisons = python_analysis.get("category_comparison", {}).get("comparisons", [])
        corrs = python_analysis.get("correlations", {}).get("pairs", [])
        if comparisons:
            top = comparisons[0]
            story.append(
                Paragraph(
                    f"&bull; Top category in {top.get('category_column')}: <b>{top.get('category')}</b> "
                    f"({top.get('share_pct')}% share).",
                    body_style,
                )
            )
        if corrs:
            strongest = corrs[0]
            story.append(
                Paragraph(
                    f"&bull; Strongest numeric correlation: <b>{strongest['column_a']}</b> vs "
                    f"<b>{strongest['column_b']}</b> (Pearson r = {strongest['pearson_r']}).",
                    body_style,
                )
            )
        if not comparisons and not corrs:
            story.append(Paragraph("Statistical profile computed directly from uploaded records.", body_style))

    # 5. Anomaly Detection Results
    story.append(Paragraph("5. Anomaly Detection Results (Isolation Forest)", heading_style))
    if anomaly_res:
        story.append(Paragraph(anomaly_res.summary, body_style))
        if anomaly_res.flagged_records:
            story.append(Spacer(1, 6))
            anom_rows = [["Row #", "Score", "Affected Columns", "Explanation"]]
            for rec in anomaly_res.flagged_records[:8]:
                anom_rows.append(
                    [
                        str(rec.row_index),
                        str(rec.anomaly_score),
                        ", ".join(rec.affected_columns)[:24],
                        rec.explanation[:58],
                    ]
                )
            anom_table = Table(anom_rows, colWidths=[0.6 * inch, 0.7 * inch, 1.8 * inch, 3.7 * inch])
            anom_table.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#fdf2f8")),
                        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                        ("FONTSIZE", (0, 0), (-1, -1), 7.5),
                        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#fbcfe8")),
                        ("TOPPADDING", (0, 0), (-1, -1), 4),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ]
                )
            )
            story.append(anom_table)
    else:
        story.append(Paragraph("Anomaly detection requires at least 5 rows and numeric features with non-zero variance.", body_style))

    # 6. Predictive Modeling Results
    story.append(Paragraph("6. Predictive Analytics & Forecasting", heading_style))
    if pred_res:
        story.append(
            Paragraph(
                f"Target: <b>{pred_res.target_column}</b> &nbsp;|&nbsp; "
                f"Algorithm: {pred_res.algorithm.replace('_', ' ').title()} &nbsp;|&nbsp; "
                f"Train/Test: {pred_res.train_size}/{pred_res.test_size} &nbsp;|&nbsp; "
                f"MAE: <b>{pred_res.metrics.mae}</b> &nbsp;|&nbsp; "
                f"RMSE: <b>{pred_res.metrics.rmse}</b> &nbsp;|&nbsp; "
                f"R²: <b>{pred_res.metrics.r2}</b>",
                body_style,
            )
        )
        story.append(Spacer(1, 6))
        forecast_png = _build_forecast_chart(pred_res)
        story.append(Image(forecast_png, width=6.2 * inch, height=2.9 * inch))
    else:
        story.append(Paragraph("Predictive forecasting requires at least 12 valid numeric target rows.", body_style))

    # 7. Methodology & Limitations
    story.append(Paragraph("7. Methodology & Limitations", heading_style))
    story.append(
        Paragraph(
            "All statistics, anomaly scores, and forecasts in this report are computed directly from the "
            "uploaded dataset using Pandas, NumPy, Scikit-learn, and Statsmodels. Predictive models use "
            "strictly sequential train/test splits with training-only imputation and scaling to prevent "
            "future data leakage. Forecast confidence intervals assume historical patterns persist.",
            body_style,
        )
    )

    doc.build(story)
    pdf_bytes = pdf_buf.getvalue()

    metadata = {
        "title": final_title,
        "statistics": stats.model_dump(),
        "anomaly_count": anomaly_res.anomaly_count if anomaly_res else 0,
        "prediction_metrics": pred_res.metrics.model_dump() if pred_res else None,
        "pdf_size_bytes": len(pdf_bytes),
    }
    return pdf_bytes, metadata

