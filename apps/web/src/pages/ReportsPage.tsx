import { useCallback, useEffect, useState } from 'react';
import { Download, FilePlus2, FileText, RefreshCw, Trash2 } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartCard } from '../components/charts/ChartCard';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { DataTable, type TableColumn } from '../components/ui/DataTable';
import { ErrorState } from '../components/ui/ErrorState';
import { useTheme } from '../context/ThemeContext';
import { ApiClientError, apiClient } from '../lib/api';
import { formatRelativeDate } from '../lib/format';
import type { DatasetRecord, ReportRecord } from '../types/api';

const REPORT_TEMPLATE_METRICS = [
  { category: 'executive_pdf', count: 0 },
  { category: 'summary', count: 0 },
];

export function ReportsPage() {
  const { resolvedTheme } = useTheme();
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadReports = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [reportsRes, datasetsRes] = await Promise.all([
        apiClient.listReports(),
        apiClient.listDatasets({ limit: 50 }),
      ]);
      setReports(reportsRes.data);
      setDatasets(datasetsRes.data);
      if (datasetsRes.data.length > 0 && !selectedDatasetId) {
        setSelectedDatasetId(datasetsRes.data[0].id);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load reports from the Express API.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [selectedDatasetId]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const handleGeneratePdf = async () => {
    if (!selectedDatasetId) return;
    setIsGenerating(true);
    setError(null);
    try {
      await apiClient.generatePdfReport({
        datasetId: selectedDatasetId,
        title: customTitle.trim() || undefined,
      });
      setCustomTitle('');
      await loadReports();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Failed to generate PDF report.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownloadJson = (report: ReportRecord) => {
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${report.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadPdf = async (report: ReportRecord) => {
    try {
      const safeName = `${report.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`;
      await apiClient.downloadReportPdf(report.id, safeName);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to download PDF.');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiClient.deleteReport(id);
      await loadReports();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to delete report.');
    }
  };

  const chartData =
    reports.length > 0
      ? Object.entries(
          reports.reduce<Record<string, number>>((acc, item) => {
            acc[item.report_type] = (acc[item.report_type] ?? 0) + 1;
            return acc;
          }, {})
        ).map(([category, count]) => ({ category, count }))
      : REPORT_TEMPLATE_METRICS;

  const gridColor = resolvedTheme === 'dark' ? '#1e293b' : '#e2e8f0';
  const axisColor = resolvedTheme === 'dark' ? '#94a3b8' : '#64748b';
  const tooltipBg = resolvedTheme === 'dark' ? '#0f172a' : '#ffffff';
  const tooltipBorder = resolvedTheme === 'dark' ? '#334155' : '#e2e8f0';

  const columns: TableColumn<ReportRecord>[] = [
    {
      key: 'title',
      header: 'Report Title',
      render: (row) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{row.title}</p>
          {row.summary && (
            <p className="max-w-md truncate text-xs text-slate-500 dark:text-slate-400">
              {row.summary}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Type',
      render: (row) => <Badge variant="info">{row.report_type}</Badge>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <Badge variant={row.status === 'ready' ? 'success' : 'neutral'}>{row.status}</Badge>
      ),
    },
    {
      key: 'created_at',
      header: 'Generated',
      render: (row) => (
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {formatRelativeDate(row.created_at)}
        </span>
      ),
    },
    {
      key: 'export',
      header: '',
      align: 'right',
      render: (row) => (
        <div className="flex items-center justify-end gap-1">
          {row.has_pdf && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleDownloadPdf(row)}
              leftIcon={<Download className="h-3.5 w-3.5" />}
            >
              PDF
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => handleDownloadJson(row)}
            leftIcon={<Download className="h-3.5 w-3.5" />}
          >
            JSON
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void handleDelete(row.id)}
            className="text-rose-600"
            aria-label={`Delete ${row.title}`}
          >
            <Trash2 className="h-3.5 w-3.5" />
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
            Automated PDF Reports
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Generate executive PDF reports with KPIs, statistics, charts, anomalies, and forecasts.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void loadReports()}
          isLoading={isLoading}
          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
        >
          Refresh
        </Button>
      </div>

      {error && <ErrorState message={error} compact />}

      {/* PDF Report Generator */}
      <Card>
        <CardHeader className="py-3">
          <div>
            <CardTitle className="text-sm">Generate Executive PDF Report</CardTitle>
            <CardDescription>
              Compiles statistics, Matplotlib charts, Isolation Forest anomalies, and forecast metrics
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <select
            value={selectedDatasetId}
            onChange={(e) => setSelectedDatasetId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          >
            {datasets.length === 0 ? (
              <option value="">No datasets available</option>
            ) : (
              datasets.map((ds) => (
                <option key={ds.id} value={ds.id}>
                  {ds.name} ({ds.original_filename})
                </option>
              ))
            )}
          </select>
          <input
            type="text"
            value={customTitle}
            onChange={(e) => setCustomTitle(e.target.value)}
            placeholder="Optional report title..."
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <Button
            isLoading={isGenerating}
            disabled={!selectedDatasetId || isGenerating}
            onClick={() => void handleGeneratePdf()}
            leftIcon={<FilePlus2 className="h-4 w-4" />}
          >
            Generate PDF Report
          </Button>
        </CardContent>
      </Card>

      <ChartCard
        title="Reports by Category"
        description="Distribution of generated analytical reports in PostgreSQL"
        isLoading={isLoading}
        heightClass="h-56"
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} margin={{ top: 10, right: 16, left: -16, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
            <XAxis
              dataKey="category"
              stroke={axisColor}
              fontSize={12}
              tickLine={false}
              axisLine={false}
            />
            <YAxis
              stroke={axisColor}
              fontSize={12}
              tickLine={false}
              axisLine={false}
              allowDecimals={false}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: tooltipBg,
                borderColor: tooltipBorder,
                borderRadius: '0.5rem',
                fontSize: '12px',
              }}
            />
            <Bar dataKey="count" name="Reports" fill="#6366f1" radius={[6, 6, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-brand-600 dark:text-brand-400" />
            <div>
              <CardTitle>Report Archive</CardTitle>
              <CardDescription>Persisted PDF &amp; analytical snapshots</CardDescription>
            </div>
          </div>
        </CardHeader>
        <DataTable
          columns={columns}
          data={reports}
          rowKey={(row) => row.id}
          isLoading={isLoading}
          error={error}
          onRetry={() => void loadReports()}
          emptyTitle="No reports generated yet"
          emptyDescription="Select a dataset above and click Generate PDF Report to create your first executive report."
        />
      </Card>
    </div>
  );
}
