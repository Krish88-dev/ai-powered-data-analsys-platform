import { useCallback, useEffect, useState } from 'react';
import {
  Database,
  FileSpreadsheet,
  FileText,
  HardDrive,
  RefreshCw,
  Rows3,
  Server,
  UploadCloud,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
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
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { StatCard } from '../components/ui/StatCard';
import { useTheme } from '../context/ThemeContext';
import { ApiClientError, apiClient } from '../lib/api';
import { formatBytes, formatNumber, formatRelativeDate } from '../lib/format';
import type { DatasetRecord, OverviewMetrics, SystemHealthReport } from '../types/api';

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

export function OverviewPage() {
  const { resolvedTheme } = useTheme();
  const [health, setHealth] = useState<SystemHealthReport | null>(null);
  const [overview, setOverview] = useState<OverviewMetrics | null>(null);
  const [recentDatasets, setRecentDatasets] = useState<DatasetRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const healthRes = await apiClient.getSystemHealth();
      setHealth(healthRes.data);

      // Only query DB-backed endpoints when PostgreSQL is connected
      if (healthRes.data.dependencies.database.status === 'connected') {
        const [overviewRes, datasetsRes] = await Promise.all([
          apiClient.getOverviewMetrics(),
          apiClient.listDatasets({ limit: 5 }),
        ]);
        setOverview(overviewRes.data);
        setRecentDatasets(datasetsRes.data);
      } else {
        setOverview(null);
        setRecentDatasets([]);
      }
    } catch (err) {
      const message =
        err instanceof ApiClientError
          ? err.message
          : 'Failed to communicate with the DataLens API service.';
      setError(message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const gridColor = resolvedTheme === 'dark' ? '#1e293b' : '#e2e8f0';
  const axisColor = resolvedTheme === 'dark' ? '#94a3b8' : '#64748b';
  const tooltipBg = resolvedTheme === 'dark' ? '#0f172a' : '#ffffff';
  const tooltipBorder = resolvedTheme === 'dark' ? '#334155' : '#e2e8f0';

  const formatData =
    overview && overview.formatBreakdown.length > 0 ? overview.formatBreakdown : [];

  const datasetRowsChart = recentDatasets
    .slice()
    .reverse()
    .map((dataset) => ({
      name: dataset.name.length > 14 ? `${dataset.name.slice(0, 14)}…` : dataset.name,
      ingestedRows: dataset.row_count ?? 0,
    }));

  const columns: TableColumn<DatasetRecord>[] = [
    {
      key: 'name',
      header: 'Dataset',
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
      key: 'rows',
      header: 'Rows',
      align: 'right',
      render: (row) => <span className="font-mono text-xs">{formatNumber(row.row_count)}</span>,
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
      header: 'Uploaded',
      render: (row) => (
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {formatRelativeDate(row.created_at)}
        </span>
      ),
    },
  ];

  const dbStatus = health?.dependencies.database.status;
  const aiStatus = health?.dependencies.aiService.status;

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Workspace Overview
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Monitor dataset ingestion, platform health, and storage metrics across DataLens AI.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadDashboard()}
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

      {/* API / Service connectivity error */}
      {error && (
        <ErrorState
          title="Backend API Unreachable"
          message={error}
          onRetry={() => void loadDashboard()}
          compact
        />
      )}

      {/* System Health Strip */}
      <Card>
        <CardContent className="flex flex-col gap-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              <Server className="h-4 w-4" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Service Health Telemetry
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Live checks from Express API, PostgreSQL, and FastAPI AI Service
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={health ? 'success' : error ? 'error' : 'neutral'}>
              Express API: {health ? 'Connected' : error ? 'Offline' : 'Checking'}
            </Badge>
            <Badge
              variant={
                dbStatus === 'connected'
                  ? 'success'
                  : dbStatus === 'unconfigured' || dbStatus === 'disconnected'
                    ? 'warning'
                    : 'neutral'
              }
            >
              Primary DB: {dbStatus ?? 'Unknown'}
            </Badge>
            <Badge variant={aiStatus === 'connected' ? 'success' : 'warning'}>
              FastAPI AI: {aiStatus ?? 'Unknown'}
            </Badge>
          </div>
        </CardContent>
      </Card>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          title="Total Datasets"
          value={overview ? formatNumber(overview.totalDatasets) : '0'}
          subtitle={
            dbStatus === 'connected' ? 'Registered in Database' : 'Connect database to persist'
          }
          icon={<FileSpreadsheet className="h-5 w-5" />}
          isLoading={isLoading}
        />
        <StatCard
          title="Rows Ingested"
          value={overview ? formatNumber(overview.totalRowsProcessed) : '0'}
          subtitle="Validated tabular & JSON rows"
          icon={<Rows3 className="h-5 w-5" />}
          isLoading={isLoading}
        />
        <StatCard
          title="Storage Used"
          value={overview ? formatBytes(overview.totalStorageBytes) : '0 B'}
          subtitle="Raw dataset artifacts"
          icon={<HardDrive className="h-5 w-5" />}
          isLoading={isLoading}
        />
        <StatCard
          title="Saved Reports"
          value={overview ? formatNumber(overview.totalReports) : '0'}
          subtitle="Analytics snapshots"
          icon={<FileText className="h-5 w-5" />}
          isLoading={isLoading}
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-7">
        <div className="lg:col-span-4">
          <ChartCard
            title="Records by Uploaded Dataset"
            description="Actual row counts across your latest uploaded datasets"
            action={
              <Badge variant={datasetRowsChart.length > 0 ? 'info' : 'neutral'}>
                {datasetRowsChart.length > 0 ? 'Live DB' : 'No Datasets'}
              </Badge>
            }
            isLoading={isLoading}
          >
            {datasetRowsChart.length === 0 ? (
              <EmptyState
                icon={<Rows3 className="h-5 w-5" />}
                title="No dataset telemetry yet"
                description="Upload a CSV or Excel dataset to visualize live record volumes."
              />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={datasetRowsChart}
                  margin={{ top: 10, right: 10, left: -12, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="brandArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#6366f1" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis
                    dataKey="name"
                    stroke={axisColor}
                    fontSize={12}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis stroke={axisColor} fontSize={12} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: tooltipBg,
                      borderColor: tooltipBorder,
                      borderRadius: '0.5rem',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="ingestedRows"
                    name="Rows"
                    stroke="#6366f1"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#brandArea)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </ChartCard>
        </div>

        <div className="lg:col-span-3">
          <ChartCard
            title="Datasets by Format"
            description="Live distribution from registered datasets"
            action={
              <Badge variant={overview?.formatBreakdown.length ? 'info' : 'neutral'}>
                {overview?.formatBreakdown.length ? 'Live DB' : 'Awaiting Data'}
              </Badge>
            }
            isLoading={isLoading}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={formatData} margin={{ top: 10, right: 10, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis
                  dataKey="format"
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
                <Bar dataKey="count" name="Datasets" fill="#6366f1" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      </div>

      {/* Recent Datasets Table */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-brand-600 dark:text-brand-400" />
            <div>
              <CardTitle>Recent Datasets</CardTitle>
              <CardDescription>Latest files registered in your PostgreSQL workspace</CardDescription>
            </div>
          </div>
          <Link to="/datasets">
            <Button variant="ghost" size="sm">
              View all
            </Button>
          </Link>
        </CardHeader>
        <DataTable
          columns={columns}
          data={recentDatasets}
          rowKey={(row) => row.id}
          isLoading={isLoading}
          emptyTitle="No datasets registered yet"
          emptyDescription={
            dbStatus === 'connected'
              ? 'Upload your first CSV, JSON, or Parquet dataset to begin.'
              : 'Start PostgreSQL and configure DATABASE_URL in .env to store and list datasets.'
          }
          emptyAction={
            <Link to="/upload">
              <Button size="sm" leftIcon={<UploadCloud className="h-3.5 w-3.5" />}>
                Upload Dataset
              </Button>
            </Link>
          }
        />
      </Card>
    </div>
  );
}

