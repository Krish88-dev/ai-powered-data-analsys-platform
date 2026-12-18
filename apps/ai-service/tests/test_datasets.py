import io
import pandas as pd
from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_profile_csv_with_missing_duplicates_and_types():
    csv_content = (
        "id,name,revenue,region,signup_date,active\n"
        "1,Acme,100.5,North,2026-01-01,true\n"
        "2,Beta,200.0,South,2026-01-02,false\n"
        "2,Beta,200.0,South,2026-01-02,false\n"
        "3,Gamma,,North,2026-01-03,true\n"
    ).encode("utf-8")

    res = client.post(
        "/api/v1/datasets/profile",
        files={"file": ("sales.csv", csv_content, "text/csv")},
        data={"preview_limit": "5"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["success"] is True

    stats = body["data"]["statistics"]
    assert stats["total_records"] == 4
    assert stats["total_columns"] == 6
    assert stats["missing_values"] == 1
    assert stats["duplicate_records"] == 1
    assert stats["numerical_columns"] == 2  # id, revenue
    assert stats["categorical_columns"] == 2  # name, region
    assert stats["datetime_columns"] == 1
    assert stats["boolean_columns"] == 1

    cols = {col["name"]: col for col in body["data"]["columns"]}
    assert cols["revenue"]["missing_count"] == 1
    assert cols["revenue"]["numerical_stats"]["min"] == 100.5
    assert cols["revenue"]["numerical_stats"]["max"] == 200.0
    assert len(body["data"]["preview_rows"]) == 4


def test_profile_and_preview_excel_xlsx():
    df = pd.DataFrame(
        {
            "product": ["Widget A", "Widget B", "Widget C", "Widget D"],
            "price": [10.0, 25.5, 40.0, None],
            "category": ["Hardware", "Software", "Hardware", "Services"],
        }
    )
    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="openpyxl") as writer:
        df.to_excel(writer, index=False)
    buf.seek(0)

    profile_res = client.post(
        "/api/v1/datasets/profile",
        files={
            "file": (
                "products.xlsx",
                buf.getvalue(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert profile_res.status_code == 200
    stats = profile_res.json()["data"]["statistics"]
    assert stats["total_records"] == 4
    assert stats["total_columns"] == 3
    assert stats["missing_values"] == 1

    preview_res = client.post(
        "/api/v1/datasets/preview",
        files={
            "file": (
                "products.xlsx",
                buf.getvalue(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
        data={"page": "1", "page_size": "2", "search": "Hardware"},
    )
    assert preview_res.status_code == 200
    preview = preview_res.json()["data"]
    assert preview["filtered_rows"] == 2
    assert len(preview["rows"]) == 2
    assert preview["rows"][0]["product"] == "Widget A"


def test_reject_spoofed_executable_content():
    fake_xlsx = b"MZ\x90\x00ThisIsAnExe"
    res = client.post(
        "/api/v1/datasets/profile",
        files={"file": ("malware.xlsx", fake_xlsx, "application/octet-stream")},
    )
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "INVALID_FILE_CONTENT"


def test_excel_with_title_banner_and_empty_margin_column():
    raw_rows = [
        [None, None, None, None],
        [None, "Excel Sample Data", None, None],
        [None, None, None, None],
        [None, "Project Name", "Days Required", "Progress"],
        [None, "Marketing", 13, 0.78],
        [None, "Product Dev", 18, 1.0],
        [None, "Engineering", 25, 0.45],
        [None, "Operations", 10, 0.90],
        [None, "Sales", 120, 0.15],
    ]
    df_raw = pd.DataFrame(raw_rows)
    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="openpyxl") as writer:
        df_raw.to_excel(writer, index=False, header=False)
    buf.seek(0)

    profile_res = client.post(
        "/api/v1/datasets/profile",
        files={
            "file": (
                "banner.xlsx",
                buf.getvalue(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert profile_res.status_code == 200
    data = profile_res.json()["data"]
    assert data["statistics"]["total_records"] == 5
    assert data["statistics"]["total_columns"] == 3
    assert data["statistics"]["numerical_columns"] == 2
    col_names = [c["name"] for c in data["columns"]]
    assert col_names == ["Project Name", "Days Required", "Progress"]

    anom_res = client.post(
        "/api/v1/ml/anomalies",
        files={
            "file": (
                "banner.xlsx",
                buf.getvalue(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
        data={"algorithm": "isolation_forest"},
    )
    assert anom_res.status_code == 200
    assert anom_res.json()["data"]["used_columns"] == ["Days Required", "Progress"]

