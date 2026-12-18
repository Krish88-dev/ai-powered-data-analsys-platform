import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  LayoutGrid,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { AiChartRenderer } from '../components/ai/AiChartRenderer';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { ApiClientError, apiClient } from '../lib/api';
import { formatNumber } from '../lib/format';
import type {
  AiChartConfig,
  CustomDashboardRecord,
  DashboardWidget,
  DatasetRecord,
} from '../types/api';

function buildChartFromDataset(widget: DashboardWidget, dataset?: DatasetRecord): AiChartConfig | null {
  if (!dataset) return null;
  if (widget.widgetType === 'kpi') {
    return {
      chart_type: 'kpi',
      title: widget.title,
      subtitle: dataset.name,
      series: [],
      data: [],
      kpis: [
        { label: 'Total Records', value: dataset.row_count ?? 0 },
        { label: 'Columns', value: dataset.column_count ?? 0 },
        { label: 'Missing Cells', value: dataset.missing_values_count ?? 0 },
      ],
    };
  }

  const columns = dataset.profile_summary?.columns ?? [];
  const catCol = columns.find((c) => c.top_values && c.top_values.length > 0);
  if (catCol) {
    return {
      chart_type: widget.widgetType,
      title: widget.title,
      subtitle: `${dataset.name} • Top ${catCol.name} distribution`,
      x_key: 'category',
      series: [{ dataKey: 'count', name: 'Count', color: '#6366f1' }],
      data: catCol.top_values.map((tv) => ({ category: tv.value, count: tv.count })),
      kpis: [],
    };
  }

  const numCols = columns.filter((c) => c.numerical_stats);
  return {
    chart_type: widget.widgetType === 'pie' ? 'bar' : widget.widgetType,
    title: widget.title,
    subtitle: `${dataset.name} • Mean values across numeric columns`,
    x_key: 'column',
    series: [{ dataKey: 'mean', name: 'Mean', color: '#10b981' }],
    data: numCols.slice(0, 8).map((c) => ({
      column: c.name,
      mean: c.numerical_stats?.mean ?? 0,
    })),
    kpis: [],
  };
}

export function DashboardBuilderPage() {
  const [dashboards, setDashboards] = useState<CustomDashboardRecord[]>([]);
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [name, setName] = useState('Executive Analytics Board');
  const [widgets, setWidgets] = useState<DashboardWidget[]>([]);

  const [newTitle, setNewTitle] = useState('Category Distribution');
  const [newDatasetId, setNewDatasetId] = useState('');
  const [newType, setNewType] = useState<DashboardWidget['widgetType']>('bar');

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [dashRes, dsRes] = await Promise.all([
        apiClient.listDashboards(),
        apiClient.listDatasets({ limit: 50 }),
      ]);
      setDashboards(dashRes.data);
      setDatasets(dsRes.data);
      if (dsRes.data.length > 0 && !newDatasetId) {
        setNewDatasetId(dsRes.data[0].id);
      }
      if (dashRes.data.length > 0 && !activeId) {
        const first = dashRes.data[0];
        setActiveId(first.id);
        setName(first.name);
        setWidgets(first.layout);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load dashboards.');
    }
  }, [activeId, newDatasetId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSelectDashboard = (dash: CustomDashboardRecord) => {
    setActiveId(dash.id);
    setName(dash.name);
    setWidgets(dash.layout);
    setStatusMsg(null);
  };

  const handleAddWidget = () => {
    if (!newDatasetId || !newTitle.trim()) return;
    const next: DashboardWidget = {
      id: `w-${Date.now()}`,
      title: newTitle.trim(),
      datasetId: newDatasetId,
      widgetType: newType,
      width: newType === 'kpi' ? 'full' : 'half',
      config: {},
    };
    setWidgets((prev) => [...prev, next]);
  };

  const handleMoveWidget = (idx: number, dir: -1 | 1) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= widgets.length) return;
    setWidgets((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, item);
      return copy;
    });
  };

  const handleToggleWidth = (idx: number) => {
    setWidgets((prev) =>
      prev.map((w, i) => (i === idx ? { ...w, width: w.width === 'half' ? 'full' : 'half' } : w))
    );
  };

  const handleRemoveWidget = (idx: number) => {
    setWidgets((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async () => {
    setIsSaving(true);
    setError(null);
    setStatusMsg(null);
    try {
      if (activeId) {
        await apiClient.updateDashboard(activeId, { name, layout: widgets });
        setStatusMsg('Dashboard layout saved to PostgreSQL.');
      } else {
        const created = await apiClient.createDashboard({ name, layout: widgets });
        setActiveId(created.data.id);
        setStatusMsg('New custom dashboard created and saved.');
      }
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to save dashboard.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!activeId) return;
    await apiClient.deleteDashboard(activeId);
    setActiveId(null);
    setWidgets([]);
    setName('New Custom Dashboard');
    await loadData();
  };

  const handleExport = () => {
    const payload = {
      name,
      exportedAt: new Date().toISOString(),
      widgets: widgets.map((w) => ({
        ...w,
        computedChart: buildChartFromDataset(
          w,
          datasets.find((d) => d.id === w.datasetId)
        ),
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-950/70 dark:text-brand-400">
            <LayoutGrid className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Custom Dashboard Builder
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Add charts &amp; KPIs, rearrange widgets, persist layouts, and export dashboard data.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setActiveId(null);
              setName('New Custom Dashboard');
              setWidgets([]);
            }}
            leftIcon={<Plus className="h-3.5 w-3.5" />}
          >
            New Board
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleExport}
            disabled={widgets.length === 0}
            leftIcon={<Download className="h-3.5 w-3.5" />}
          >
            Export JSON
          </Button>
          <Button
            size="sm"
            isLoading={isSaving}
            onClick={() => void handleSave()}
            leftIcon={<Save className="h-3.5 w-3.5" />}
          >
            Save Dashboard
          </Button>
        </div>
      </div>

      {error && <ErrorState message={error} compact />}
      {statusMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
          {statusMsg}
        </div>
      )}

      {/* Saved Dashboards Selector + Title */}
      <Card>
        <CardContent className="grid grid-cols-1 gap-4 py-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Saved Boards</label>
            <select
              value={activeId ?? ''}
              onChange={(e) => {
                const found = dashboards.find((d) => d.id === e.target.value);
                if (found) handleSelectDashboard(found);
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">-- Unsaved / New Dashboard --</option>
              {dashboards.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.layout.length} widgets)
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Dashboard Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
          <div className="flex items-end justify-end">
            {activeId && (
              <Button
                variant="danger"
                size="sm"
                onClick={() => void handleDelete()}
                leftIcon={<Trash2 className="h-3.5 w-3.5" />}
              >
                Delete Board
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Add Widget Bar */}
      <Card>
        <CardHeader className="py-3">
          <div>
            <CardTitle className="text-sm">Add Widget</CardTitle>
            <CardDescription>Bind a KPI card or chart to any uploaded dataset</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Widget title..."
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <select
            value={newDatasetId}
            onChange={(e) => setNewDatasetId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          >
            {datasets.map((ds) => (
              <option key={ds.id} value={ds.id}>
                {ds.name} ({formatNumber(ds.row_count)} rows)
              </option>
            ))}
          </select>
          <select
            value={newType}
            onChange={(e) => setNewType(e.target.value as DashboardWidget['widgetType'])}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="bar">Bar Chart</option>
            <option value="line">Line Chart</option>
            <option value="area">Area Chart</option>
            <option value="pie">Pie Chart</option>
            <option value="kpi">KPI Cards</option>
          </select>
          <Button
            size="sm"
            disabled={!newDatasetId}
            onClick={handleAddWidget}
            leftIcon={<Plus className="h-3.5 w-3.5" />}
          >
            Add Widget
          </Button>
        </CardContent>
      </Card>

      {/* Canvas */}
      {widgets.length === 0 ? (
        <EmptyState
          icon={<LayoutGrid className="h-6 w-6" />}
          title="No widgets on this dashboard"
          description="Use the Add Widget panel above to add charts or KPI cards from your datasets."
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {widgets.map((widget, idx) => {
            const ds = datasets.find((d) => d.id === widget.datasetId);
            const chartConfig = buildChartFromDataset(widget, ds);
            return (
              <div
                key={widget.id}
                className={widget.width === 'full' ? 'lg:col-span-2' : 'lg:col-span-1'}
              >
                <div className="mb-1.5 flex items-center justify-between px-1">
                  <Badge variant="neutral">{widget.width === 'full' ? 'Full Width' : 'Half Width'}</Badge>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleToggleWidth(idx)}
                    >
                      Resize
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={idx === 0}
                      onClick={() => handleMoveWidget(idx, -1)}
                      aria-label="Move widget up"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={idx === widgets.length - 1}
                      onClick={() => handleMoveWidget(idx, 1)}
                      aria-label="Move widget down"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRemoveWidget(idx)}
                      className="text-rose-600"
                      aria-label="Remove widget"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
                {chartConfig ? (
                  <AiChartRenderer config={chartConfig} />
                ) : (
                  <Card>
                    <CardContent className="p-6 text-xs text-slate-500">
                      Referenced dataset is no longer available.
                    </CardContent>
                  </Card>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

