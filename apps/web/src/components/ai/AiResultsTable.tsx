import { Download, Table2 } from 'lucide-react';
import type { SqlExecutionResult } from '../../types/api';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card, CardDescription, CardHeader, CardTitle } from '../ui/Card';

export function AiResultsTable({ execution }: { execution: SqlExecutionResult }) {
  if (!execution.columns.length || !execution.rows.length) {
    return null;
  }

  const exportCsv = () => {
    const header = execution.columns.join(',');
    const lines = execution.rows.map((row) =>
      execution.columns
        .map((col) => {
          const val = row[col];
          const str = val === null || val === undefined ? '' : String(val);
          return `"${str.replace(/"/g, '""')}"`;
        })
        .join(',')
    );
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'datalens-query-results.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Card>
      <CardHeader className="py-3">
        <div className="flex items-center gap-2">
          <Table2 className="h-4 w-4 text-brand-600 dark:text-brand-400" />
          <div>
            <CardTitle className="text-sm">Computed Query Results</CardTitle>
            <CardDescription>
              Showing {execution.row_count} row(s){execution.truncated ? ' (capped at limit)' : ''}
            </CardDescription>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="neutral">{execution.columns.length} cols</Badge>
          <Button
            variant="ghost"
            size="sm"
            onClick={exportCsv}
            leftIcon={<Download className="h-3.5 w-3.5" />}
          >
            CSV
          </Button>
        </div>
      </CardHeader>
      <div className="max-h-80 overflow-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900">
            <tr className="border-b border-slate-200 font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
              {execution.columns.map((col) => (
                <th key={col} className="whitespace-nowrap px-4 py-2.5">
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {execution.rows.map((row, idx) => (
              <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                {execution.columns.map((col) => {
                  const val = row[col];
                  const isMissing = val === null || val === undefined || val === '';
                  return (
                    <td
                      key={col}
                      className={`max-w-[240px] truncate whitespace-nowrap px-4 py-2 font-mono ${
                        isMissing
                          ? 'italic text-slate-400 dark:text-slate-600'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {isMissing ? 'null' : String(val)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

