import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, Table2 } from 'lucide-react';
import { ApiClientError, apiClient } from '../../lib/api';
import { formatNumber } from '../../lib/format';
import type { DatasetPreviewData } from '../../types/api';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card, CardDescription, CardHeader, CardTitle } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { ErrorState } from '../ui/ErrorState';
import { Skeleton } from '../ui/LoadingState';

interface DatasetPreviewTableProps {
  datasetId: string;
}

export function DatasetPreviewTable({ datasetId }: DatasetPreviewTableProps) {
  const [preview, setPreview] = useState<DatasetPreviewData | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [search, setSearch] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPreview = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient.getDatasetPreview(datasetId, {
        page,
        limit: pageSize,
        search: search.trim() || undefined,
      });
      setPreview(res.data);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load dataset preview rows.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [datasetId, page, pageSize, search]);

  useEffect(() => {
    setPage(1);
  }, [datasetId, search, pageSize]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPreview();
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadPreview]);

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Table2 className="h-4 w-4 text-brand-600 dark:text-brand-400" />
          <div>
            <CardTitle>Dataset Preview</CardTitle>
            <CardDescription>
              Paginated and searchable records processed by Pandas
            </CardDescription>
          </div>
        </div>

        {preview && (
          <Badge variant="neutral">
            {formatNumber(preview.filtered_rows)} of {formatNumber(preview.total_rows)} rows
          </Badge>
        )}
      </CardHeader>

      {/* Search & Page Size Bar */}
      <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-3 dark:border-slate-800/80 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter rows across all columns..."
            className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>

        <div className="flex items-center gap-2">
          <label
            htmlFor="preview-page-size"
            className="text-xs font-medium text-slate-500 dark:text-slate-400"
          >
            Rows per page:
          </label>
          <select
            id="preview-page-size"
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-brand-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          >
            <option value={10}>10</option>
            <option value={25}>25</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
          </select>
        </div>
      </div>

      {/* Content */}
      {isLoading ? (
        <div className="space-y-2.5 p-5">
          {Array.from({ length: 6 }).map((_, idx) => (
            <Skeleton key={idx} className="h-9 w-full" />
          ))}
        </div>
      ) : error ? (
        <div className="p-5">
          <ErrorState message={error} onRetry={() => void loadPreview()} />
        </div>
      ) : !preview || preview.rows.length === 0 ? (
        <div className="p-5">
          <EmptyState
            icon={<Table2 className="h-5 w-5" />}
            title="No matching records"
            description={
              search
                ? 'Try clearing or broadening your search filter.'
                : 'This dataset contains no rows to display.'
            }
          />
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                  <th className="w-14 whitespace-nowrap px-4 py-3 text-right">#</th>
                  {preview.columns.map((col) => (
                    <th key={col} className="whitespace-nowrap px-4 py-3">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {preview.rows.map((row, idx) => {
                  const rowNum = (preview.page - 1) * preview.page_size + idx + 1;
                  return (
                    <tr
                      key={rowNum}
                      className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                    >
                      <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-slate-400">
                        {rowNum}
                      </td>
                      {preview.columns.map((col) => {
                        const val = row[col];
                        const isMissing = val === null || val === undefined || val === '';
                        return (
                          <td
                            key={col}
                            className={`max-w-[240px] truncate whitespace-nowrap px-4 py-2.5 font-mono ${
                              isMissing
                                ? 'italic text-slate-400 dark:text-slate-600'
                                : 'text-slate-700 dark:text-slate-300'
                            }`}
                            title={isMissing ? 'null' : String(val)}
                          >
                            {isMissing ? 'null' : String(val)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="flex flex-col gap-3 border-t border-slate-100 px-5 py-3 text-xs text-slate-500 dark:border-slate-800/80 dark:text-slate-400 sm:flex-row sm:items-center sm:justify-between">
            <span>
              Page <strong className="text-slate-900 dark:text-slate-100">{preview.page}</strong>{' '}
              of{' '}
              <strong className="text-slate-900 dark:text-slate-100">{preview.total_pages}</strong>
            </span>

            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={preview.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                leftIcon={<ChevronLeft className="h-3.5 w-3.5" />}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={preview.page >= preview.total_pages}
                onClick={() => setPage((p) => Math.min(preview.total_pages, p + 1))}
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}

