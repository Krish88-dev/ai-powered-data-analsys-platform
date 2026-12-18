import { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  RefreshCw,
  Search,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent } from '../components/ui/Card';
import { DataTable, type TableColumn } from '../components/ui/DataTable';
import { ApiClientError, apiClient } from '../lib/api';
import { formatBytes, formatNumber, formatRelativeDate } from '../lib/format';
import type { DatasetRecord } from '../types/api';

const statusVariantMap: Record<
  DatasetRecord['status'],
  'success' | 'info' | 'warning' | 'neutral' | 'error'
> = {
  validated: 'success',
  uploaded: 'info',
  queued: 'warning',
  archived: 'neutral',
  error: 'error',
};

export function DatasetHistoryPage() {
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [limit] = useState(10);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [isLoading, setIsLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchDatasets = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient.listDatasets({
        search: search.trim() || undefined,
        status: statusFilter,
        page,
        limit,
      });
      setDatasets(res.data);
      setTotal(res.meta?.total ?? res.data.length);
      setTotalPages(res.meta?.totalPages ?? 1);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to retrieve datasets from the API.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [search, statusFilter, page, limit]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchDatasets();
    }, 200);
    return () => window.clearTimeout(timer);
  }, [fetchDatasets]);

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await apiClient.deleteDataset(id);
      await fetchDatasets();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to delete dataset.');
    } finally {
      setDeletingId(null);
    }
  };

  const columns: TableColumn<DatasetRecord>[] = [
    {
      key: 'name',
      header: 'Dataset Name',
      render: (row) => (
        <Link to={`/datasets/${row.id}`} className="group block">
          <p className="font-medium text-slate-900 group-hover:text-brand-600 dark:text-slate-100 dark:group-hover:text-brand-400">
            {row.name}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">{row.original_filename}</p>
        </Link>
      ),
    },
    {
      key: 'format',
      header: 'Format',
      render: (row) => (
        <Badge variant="neutral" className="uppercase">
          {row.file_format}
        </Badge>
      ),
    },
    {
      key: 'dimensions',
      header: 'Rows / Cols',
      align: 'right',
      render: (row) => (
        <span className="font-mono text-xs">
          {formatNumber(row.row_count)} × {formatNumber(row.column_count)}
        </span>
      ),
    },
    {
      key: 'missing',
      header: 'Missing / Dupes',
      align: 'right',
      render: (row) => (
        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
          {formatNumber(row.missing_values_count)} / {formatNumber(row.duplicate_rows_count)}
        </span>
      ),
    },
    {
      key: 'size',
      header: 'Size',
      align: 'right',
      render: (row) => (
        <span className="font-mono text-xs">{formatBytes(row.file_size_bytes)}</span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <Badge variant={statusVariantMap[row.status]}>{row.status}</Badge>,
    },
    {
      key: 'created_at',
      header: 'Created',
      render: (row) => (
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {formatRelativeDate(row.created_at)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) => (
        <div className="flex items-center justify-end gap-1">
          <Link to={`/datasets/${row.id}`}>
            <Button variant="ghost" size="sm" aria-label={`Inspect ${row.name}`}>
              <Eye className="h-4 w-4" />
            </Button>
          </Link>
          <Button
            variant="ghost"
            size="sm"
            isLoading={deletingId === row.id}
            onClick={() => void handleDelete(row.id)}
            aria-label={`Delete ${row.name}`}
            className="text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/40"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Dataset History
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Browse, search, inspect statistics, and manage uploaded datasets ({total} total).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void fetchDatasets()}
            isLoading={isLoading}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
          <Link to="/upload">
            <Button size="sm" leftIcon={<UploadCloud className="h-3.5 w-3.5" />}>
              Upload Dataset
            </Button>
          </Link>
        </div>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by dataset or file name..."
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="status-filter"
              className="text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Status:
            </label>
            <select
              id="status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-brand-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="all">All statuses</option>
              <option value="uploaded">Uploaded</option>
              <option value="validated">Validated</option>
              <option value="queued">Queued</option>
              <option value="archived">Archived</option>
              <option value="error">Error</option>
            </select>
          </div>
        </CardContent>
      </Card>

      {/* Table + Pagination */}
      <Card>
        <DataTable
          columns={columns}
          data={datasets}
          rowKey={(row) => row.id}
          isLoading={isLoading}
          error={error}
          onRetry={() => void fetchDatasets()}
          emptyTitle="No datasets found"
          emptyDescription="Upload a CSV or Excel dataset or adjust your search filters."
          emptyAction={
            <Link to="/upload">
              <Button size="sm" leftIcon={<UploadCloud className="h-3.5 w-3.5" />}>
                Upload Dataset
              </Button>
            </Link>
          }
        />

        {datasets.length > 0 && (
          <div className="flex flex-col gap-3 border-t border-slate-100 px-5 py-3 text-xs text-slate-500 dark:border-slate-800/80 dark:text-slate-400 sm:flex-row sm:items-center sm:justify-between">
            <span>
              Page <strong className="text-slate-900 dark:text-slate-100">{page}</strong> of{' '}
              <strong className="text-slate-900 dark:text-slate-100">{totalPages}</strong>
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                leftIcon={<ChevronLeft className="h-3.5 w-3.5" />}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
