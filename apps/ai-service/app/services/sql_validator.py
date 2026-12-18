from __future__ import annotations

import math
import threading
import time
from typing import Any

import duckdb
import pandas as pd
import sqlglot
from sqlglot import exp

from app.core.exceptions import AppException
from app.schemas.ai import SqlExecutionResult, SqlValidationResult

ALLOWED_DATASET_TABLE = "dataset"

FORBIDDEN_SQL_FUNCTIONS = {
    "read_csv",
    "read_csv_auto",
    "read_parquet",
    "read_json",
    "read_json_auto",
    "read_text",
    "read_blob",
    "glob",
    "getenv",
    "current_setting",
    "duckdb_tables",
    "duckdb_columns",
    "duckdb_databases",
    "duckdb_settings",
    "duckdb_extensions",
    "sqlite_master",
    "pragma_table_info",
    "system",
    "exec",
    "copy",
    "attach",
}

_FORBIDDEN_AST_NAMES = (
    "Insert",
    "Update",
    "Delete",
    "Drop",
    "Alter",
    "Create",
    "Command",
    "Commit",
    "Rollback",
    "Transaction",
    "Set",
    "Pragma",
    "Into",
    "Copy",
    "Attach",
    "Detach",
    "Use",
    "Grant",
    "Revoke",
)
FORBIDDEN_AST_TYPES = tuple(
    getattr(exp, _name) for _name in _FORBIDDEN_AST_NAMES if hasattr(exp, _name)
)


def validate_and_sanitize_sql(
    raw_sql: str,
    row_limit: int = 500,
) -> SqlValidationResult:
    if not raw_sql or not raw_sql.strip():
        return SqlValidationResult(
            is_valid=False,
            reason="Generated SQL query is empty.",
        )

    cleaned = raw_sql.strip().rstrip(";").strip()

    # Reject inline/block comments that could mask injection payloads
    if "--" in cleaned or "/*" in cleaned or "*/" in cleaned:
        return SqlValidationResult(
            is_valid=False,
            reason="SQL comments are not permitted in generated queries.",
        )

    try:
        expressions = sqlglot.parse(cleaned, read="duckdb")
    except Exception as exc:
        return SqlValidationResult(
            is_valid=False,
            reason=f"SQL syntax validation failed: {exc}",
        )

    if len(expressions) != 1 or expressions[0] is None:
        return SqlValidationResult(
            is_valid=False,
            reason="Only a single SELECT statement is permitted (stacked statements are blocked).",
        )

    ast = expressions[0]

    if not isinstance(ast, (exp.Select, exp.Union)):
        return SqlValidationResult(
            is_valid=False,
            reason=f"Statement type '{type(ast).__name__}' is not allowed. Only SELECT queries are permitted.",
        )

    # Walk full AST to guarantee no DDL/DML/system commands exist anywhere in subtrees
    for node in ast.walk():
        if isinstance(node, FORBIDDEN_AST_TYPES):
            return SqlValidationResult(
                is_valid=False,
                reason=f"Forbidden SQL operation '{type(node).__name__}' detected. Only SELECT queries are allowed.",
            )

    # Collect CTE names so valid CTE aliases are permitted as table references
    cte_names: set[str] = set()
    for cte in ast.find_all(exp.CTE):
        alias = cte.alias_or_name
        if alias:
            cte_names.add(alias.lower())

    # Verify all referenced tables belong exclusively to 'dataset' or declared CTEs
    referenced_tables: list[str] = []
    for table in ast.find_all(exp.Table):
        db_name = (table.db or "").lower()
        catalog_name = (table.catalog or "").lower()
        table_name = (table.name or "").lower()

        if db_name or catalog_name:
            return SqlValidationResult(
                is_valid=False,
                reason=f"Cross-schema or external catalog access ('{db_name or catalog_name}.{table_name}') is forbidden.",
            )

        if table_name != ALLOWED_DATASET_TABLE and table_name not in cte_names:
            return SqlValidationResult(
                is_valid=False,
                reason=f"Unauthorized table reference '{table.name}'. Only table '{ALLOWED_DATASET_TABLE}' is accessible.",
            )
        referenced_tables.append(table.name)

    if ALLOWED_DATASET_TABLE not in [t.lower() for t in referenced_tables] and not cte_names:
        return SqlValidationResult(
            is_valid=False,
            reason=f"Query must reference the '{ALLOWED_DATASET_TABLE}' table.",
        )

    # Block dangerous table/file/system functions
    for func in ast.find_all(exp.Anonymous, exp.Func):
        func_name = (getattr(func, "name", None) or func.sql_name() or "").lower()
        if func_name in FORBIDDEN_SQL_FUNCTIONS:
            return SqlValidationResult(
                is_valid=False,
                reason=f"SQL function '{func_name}' is blocked for security reasons.",
            )

    # Enforce safe row limit
    safe_limit = max(1, min(row_limit, 500))
    existing_limit = ast.args.get("limit")
    if isinstance(existing_limit, exp.Limit) and isinstance(existing_limit.expression, exp.Literal):
        try:
            requested_limit = int(existing_limit.expression.this)
            applied_limit = min(max(1, requested_limit), safe_limit)
        except ValueError:
            applied_limit = safe_limit
    else:
        applied_limit = safe_limit

    if isinstance(ast, exp.Select):
        ast.set("limit", exp.Limit(expression=exp.Literal.number(applied_limit)))
        sanitized_sql = ast.sql(dialect="duckdb")
    else:
        sanitized_sql = f"SELECT * FROM ({ast.sql(dialect='duckdb')}) AS _bounded LIMIT {applied_limit}"

    return SqlValidationResult(
        is_valid=True,
        sanitized_sql=sanitized_sql,
        referenced_tables=sorted(set(referenced_tables)),
        applied_limit=applied_limit,
    )


def _serialize_cell(val: Any) -> Any:
    if val is None or pd.isna(val):
        return None
    if isinstance(val, pd.Timestamp):
        return val.isoformat()
    if hasattr(val, "isoformat") and not isinstance(val, (str, bytes)):
        return val.isoformat()
    if hasattr(val, "item"):
        val = val.item()
    if isinstance(val, float) and (math.isnan(val) or math.isinf(val)):
        return None
    return val


def execute_readonly_sql(
    df: pd.DataFrame,
    validated_sql: str,
    params: list[Any] | None = None,
    timeout_seconds: int = 10,
    max_rows: int = 500,
) -> SqlExecutionResult:
    start = time.perf_counter()
    conn = duckdb.connect(":memory:")
    timed_out = False

    def _interrupt() -> None:
        nonlocal timed_out
        timed_out = True
        try:
            conn.interrupt()
        except Exception:
            pass

    timer = threading.Timer(max(1, timeout_seconds), _interrupt)
    try:
        conn.register(ALLOWED_DATASET_TABLE, df)
        try:
            conn.execute("SET enable_external_access = false")
        except Exception:
            pass

        timer.start()
        cursor = conn.execute(validated_sql, params or [])
        col_names = [desc[0] for desc in (cursor.description or [])]
        fetched = cursor.fetchmany(max_rows + 1)
        truncated = len(fetched) > max_rows
        rows_slice = fetched[:max_rows]

        serialized_rows = [
            {col: _serialize_cell(row[idx]) for idx, col in enumerate(col_names)}
            for row in rows_slice
        ]

        elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
        return SqlExecutionResult(
            columns=col_names,
            rows=serialized_rows,
            row_count=len(serialized_rows),
            truncated=truncated,
            execution_time_ms=elapsed_ms,
        )
    except Exception as exc:
        if timed_out:
            raise AppException(
                f"SQL query exceeded execution timeout ({timeout_seconds}s).",
                status_code=408,
                code="QUERY_TIMEOUT",
            ) from exc
        raise AppException(
            f"SQL execution error: {exc}",
            status_code=400,
            code="SQL_EXECUTION_ERROR",
        ) from exc
    finally:
        timer.cancel()
        conn.close()
