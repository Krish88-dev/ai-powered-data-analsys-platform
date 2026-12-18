import { Columns3 } from 'lucide-react';
import { formatNumber } from '../../lib/format';
import type { ColumnProfile } from '../../types/api';
import { Badge } from '../ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { Skeleton } from '../ui/LoadingState';

interface ColumnInfoPanelProps {
  columns: ColumnProfile[];
  isLoading?: boolean;
}

const typeBadgeVariant: Record<
  ColumnProfile['semantic_type'],
  'brand' | 'info' | 'warning' | 'success'
> = {
  numerical: 'brand',
  categorical: 'info',
  datetime: 'warning',
  boolean: 'success',
};

export function ColumnInfoPanel({ columns, isLoading = false }: ColumnInfoPanelProps) {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Columns3 className="h-4 w-4 text-brand-600 dark:text-brand-400" />
          <div>
            <CardTitle>Column Information</CardTitle>
            <CardDescription>
              Automatic type detection, missingness analysis, and summary statistics
            </CardDescription>
          </div>
        </div>
        <Badge variant="neutral">{columns.length} columns</Badge>
      </CardHeader>

      <CardContent>
        {isLoading ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <Skeleton key={idx} className="h-32 w-full" />
            ))}
          </div>
        ) : columns.length === 0 ? (
          <EmptyState
            icon={<Columns3 className="h-5 w-5" />}
            title="No column profile available"
            description="Upload a CSV or Excel dataset to inspect detected column schemas and statistics."
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {columns.map((col) => (
              <div
                key={col.name}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-900/60"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <p
                      className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100"
                      title={col.name}
                    >
                      {col.name}
                    </p>
                    <Badge variant={typeBadgeVariant[col.semantic_type]}>
                      {col.semantic_type}
                    </Badge>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      dtype: <code className="font-mono">{col.raw_dtype}</code>
                    </span>
                    <span>•</span>
                    <span>Unique: {formatNumber(col.unique_count)}</span>
                    <span>•</span>
                    <span
                      className={
                        col.missing_count > 0 ? 'font-medium text-amber-600 dark:text-amber-400' : ''
                      }
                    >
                      Missing: {formatNumber(col.missing_count)} ({col.missing_pct}%)
                    </span>
                  </div>
                </div>

                {col.numerical_stats ? (
                  <div className="mt-3 grid grid-cols-4 gap-2 rounded-lg border border-slate-200/80 bg-white p-2.5 text-center dark:border-slate-800 dark:bg-slate-950/60">
                    <div>
                      <p className="text-[10px] uppercase text-slate-400">Min</p>
                      <p className="font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
                        {col.numerical_stats.min ?? '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase text-slate-400">Mean</p>
                      <p className="font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
                        {col.numerical_stats.mean ?? '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase text-slate-400">Median</p>
                      <p className="font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
                        {col.numerical_stats.median ?? '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase text-slate-400">Max</p>
                      <p className="font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
                        {col.numerical_stats.max ?? '—'}
                      </p>
                    </div>
                  </div>
                ) : col.top_values.length > 0 ? (
                  <div className="mt-3 space-y-1 rounded-lg border border-slate-200/80 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                    <p className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                      Top Values
                    </p>
                    {col.top_values.slice(0, 3).map((item) => (
                      <div
                        key={item.value}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="truncate text-slate-700 dark:text-slate-300">
                          {item.value}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {formatNumber(item.count)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

