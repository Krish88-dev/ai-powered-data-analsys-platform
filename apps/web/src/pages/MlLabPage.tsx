import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, BrainCircuit, TrendingUp } from 'lucide-react';
import { AiChartRenderer } from '../components/ai/AiChartRenderer';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { StatCard } from '../components/ui/StatCard';
import { ApiClientError, apiClient } from '../lib/api';
import { formatNumber } from '../lib/format';
import type {
  AnomalyAlgorithm,
  AnomalyDetectionResult,
  DatasetRecord,
  ForecastAlgorithm,
  PredictiveAnalyticsResult,
} from '../types/api';

export function MlLabPage() {
  const [activeTab, setActiveTab] = useState<'anomalies' | 'forecast'>('anomalies');
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState('');

  // Anomaly state
  const [anomAlgo, setAnomAlgo] = useState<AnomalyAlgorithm>('isolation_forest');
  const [contamination, setContamination] = useState(0.05);
  const [zThreshold, setZThreshold] = useState(3.0);
  const [anomResult, setAnomResult] = useState<AnomalyDetectionResult | null>(null);

  // Forecast state
  const [forecastAlgo, setForecastAlgo] = useState<ForecastAlgorithm>('random_forest');
  const [targetColumn, setTargetColumn] = useState('');
  const [dateColumn, setDateColumn] = useState('');
  const [horizon, setHorizon] = useState(8);
  const [predResult, setPredResult] = useState<PredictiveAnalyticsResult | null>(null);

  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedDataset = useMemo(
    () => datasets.find((d) => d.id === selectedDatasetId),
    [datasets, selectedDatasetId]
  );

  const numericColumns = useMemo(
    () =>
      (selectedDataset?.profile_summary?.columns ?? [])
        .filter((c) => c.semantic_type === 'numerical')
        .map((c) => c.name),
    [selectedDataset]
  );

  const dateColumns = useMemo(
    () =>
      (selectedDataset?.profile_summary?.columns ?? [])
        .filter((c) => c.semantic_type === 'datetime')
        .map((c) => c.name),
    [selectedDataset]
  );

  const loadDatasets = useCallback(async () => {
    try {
      const res = await apiClient.listDatasets({ limit: 50 });
      setDatasets(res.data);
      if (res.data.length > 0 && !selectedDatasetId) {
        setSelectedDatasetId(res.data[0].id);
      }
    } catch {
      // handled in UI
    }
  }, [selectedDatasetId]);

  useEffect(() => {
    void loadDatasets();
  }, [loadDatasets]);

  const handleDatasetChange = (nextId: string) => {
    setSelectedDatasetId(nextId);
    setAnomResult(null);
    setPredResult(null);
    setError(null);
    setTargetColumn('');
    setDateColumn('');
  };

  useEffect(() => {
    if (numericColumns.length === 0) {
      if (targetColumn !== '') setTargetColumn('');
    } else if (!numericColumns.includes(targetColumn)) {
      setTargetColumn(numericColumns[numericColumns.length - 1]);
    }
    if (dateColumns.length === 0) {
      if (dateColumn !== '') setDateColumn('');
    } else if (!dateColumns.includes(dateColumn)) {
      setDateColumn(dateColumns[0]);
    }
  }, [numericColumns, dateColumns, targetColumn, dateColumn]);

  const canRunAnomalies =
    Boolean(selectedDatasetId) &&
    numericColumns.length > 0 &&
    (selectedDataset?.row_count ?? 0) >= 5;

  const canRunForecast =
    Boolean(selectedDatasetId) &&
    Boolean(targetColumn) &&
    numericColumns.length > 0 &&
    (selectedDataset?.row_count ?? 0) >= 12;

  const handleRunAnomalies = async () => {
    if (!selectedDatasetId) return;
    setIsRunning(true);
    setError(null);
    try {
      const res = await apiClient.runAnomalyDetection({
        datasetId: selectedDatasetId,
        algorithm: anomAlgo,
        contamination,
        zThreshold,
      });
      setAnomResult(res.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Anomaly detection failed.');
    } finally {
      setIsRunning(false);
    }
  };

  const handleRunForecast = async () => {
    if (!selectedDatasetId || !targetColumn) return;
    setIsRunning(true);
    setError(null);
    try {
      const res = await apiClient.runPredictiveForecast({
        datasetId: selectedDatasetId,
        targetColumn,
        algorithm: forecastAlgo,
        dateColumn: dateColumn || undefined,
        horizon,
      });
      setPredResult(res.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Predictive forecasting failed.');
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-950/70 dark:text-brand-400">
            <BrainCircuit className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              ML &amp; Predictive Lab
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Scikit-learn anomaly detection and leakage-free predictive forecasting with confidence
              intervals.
            </p>
          </div>
        </div>

        <div className="flex rounded-lg border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setActiveTab('anomalies')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'anomalies'
                ? 'bg-brand-600 text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            Anomaly Detection
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('forecast')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'forecast'
                ? 'bg-brand-600 text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            Predictive Analytics
          </button>
        </div>
      </div>

      {error && <ErrorState title="ML Execution Error" message={error} compact />}

      {datasets.length === 0 ? (
        <Card>
          <CardContent className="p-8">
            <EmptyState
              icon={<BrainCircuit className="h-6 w-6" />}
              title="No datasets uploaded"
              description="Upload a CSV or Excel dataset first to run anomaly detection and forecasting models."
            />
          </CardContent>
        </Card>
      ) : activeTab === 'anomalies' ? (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Configure Anomaly Detection</CardTitle>
                <CardDescription>
                  Identify abnormal records with Isolation Forest, Local Outlier Factor, or Z-Score
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Dataset
                </label>
                <select
                  value={selectedDatasetId}
                  onChange={(e) => handleDatasetChange(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  {datasets.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      {ds.name} ({formatNumber(ds.row_count)} rows)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Algorithm
                </label>
                <select
                  value={anomAlgo}
                  onChange={(e) => setAnomAlgo(e.target.value as AnomalyAlgorithm)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="isolation_forest">Isolation Forest (Scikit-learn)</option>
                  <option value="lof">Local Outlier Factor (LOF)</option>
                  <option value="zscore">Z-Score Analysis</option>
                </select>
              </div>

              {anomAlgo === 'zscore' ? (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Z-Score Threshold ({zThreshold}σ)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min={1.5}
                    max={6}
                    value={zThreshold}
                    onChange={(e) => setZThreshold(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              ) : (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Expected Contamination ({Math.round(contamination * 100)}%)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0.01}
                    max={0.4}
                    value={contamination}
                    onChange={(e) => setContamination(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              )}

              <div className="flex items-end">
                <Button
                  className="w-full"
                  isLoading={isRunning}
                  disabled={!canRunAnomalies}
                  onClick={() => void handleRunAnomalies()}
                  leftIcon={<AlertTriangle className="h-4 w-4" />}
                >
                  Detect Anomalies
                </Button>
              </div>
            </CardContent>
          </Card>

          {anomResult && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <StatCard
                  title="Records Scanned"
                  value={formatNumber(anomResult.total_records)}
                  subtitle={`Features: ${anomResult.used_columns.join(', ')}`}
                  icon={<Activity className="h-5 w-5" />}
                />
                <StatCard
                  title="Flagged Anomalies"
                  value={formatNumber(anomResult.anomaly_count)}
                  subtitle={`${anomResult.anomaly_pct}% of dataset`}
                  icon={<AlertTriangle className="h-5 w-5" />}
                />
                <StatCard
                  title="Algorithm"
                  value={anomResult.algorithm.replace('_', ' ').toUpperCase()}
                  subtitle={anomResult.summary}
                  icon={<BrainCircuit className="h-5 w-5" />}
                />
              </div>

              {anomResult.chart_config && <AiChartRenderer config={anomResult.chart_config} />}

              <Card>
                <CardHeader>
                  <div>
                    <CardTitle>Flagged Records Inspector</CardTitle>
                    <CardDescription>
                      Sorted by highest anomaly score with contributing columns and explanations
                    </CardDescription>
                  </div>
                  <Badge variant="warning">{anomResult.flagged_records.length} shown</Badge>
                </CardHeader>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 font-semibold uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                        <th className="px-4 py-3">Row #</th>
                        <th className="px-4 py-3">Score</th>
                        <th className="px-4 py-3">Affected Columns</th>
                        <th className="px-4 py-3">Explanation</th>
                        <th className="px-4 py-3">Record Preview</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {anomResult.flagged_records.map((rec) => (
                        <tr key={rec.row_index}>
                          <td className="px-4 py-2.5 font-mono">{rec.row_index}</td>
                          <td className="px-4 py-2.5">
                            <Badge variant="error">{rec.anomaly_score}</Badge>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap gap-1">
                              {rec.affected_columns.map((col) => (
                                <Badge key={col} variant="brand">
                                  {col}
                                </Badge>
                              ))}
                            </div>
                          </td>
                          <td className="max-w-xs px-4 py-2.5 text-slate-700 dark:text-slate-300">
                            {rec.explanation}
                          </td>
                          <td className="max-w-sm truncate px-4 py-2.5 font-mono text-[11px] text-slate-500">
                            {JSON.stringify(rec.record)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Configure Predictive Forecast</CardTitle>
                <CardDescription>
                  Sequential train/test split (no future leakage) with MAE, RMSE, R², and 95%
                  confidence intervals
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Dataset
                </label>
                <select
                  value={selectedDatasetId}
                  onChange={(e) => handleDatasetChange(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  {datasets.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      {ds.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Target Column
                </label>
                <select
                  value={targetColumn}
                  onChange={(e) => setTargetColumn(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  {numericColumns.map((col) => (
                    <option key={col} value={col}>
                      {col}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Algorithm
                </label>
                <select
                  value={forecastAlgo}
                  onChange={(e) => setForecastAlgo(e.target.value as ForecastAlgorithm)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="random_forest">Random Forest Regression</option>
                  <option value="linear_regression">Linear Regression</option>
                  <option value="arima">ARIMA Time-Series</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Horizon (Steps)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={horizon}
                  onChange={(e) => setHorizon(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div className="flex items-end">
                <Button
                  className="w-full"
                  isLoading={isRunning}
                  disabled={!canRunForecast}
                  onClick={() => void handleRunForecast()}
                  leftIcon={<TrendingUp className="h-4 w-4" />}
                >
                  Train &amp; Forecast
                </Button>
              </div>
            </CardContent>
          </Card>

          {predResult && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <StatCard
                  title="Test R² Score"
                  value={predResult.metrics.r2 !== null ? String(predResult.metrics.r2) : '—'}
                  subtitle={`Train: ${predResult.train_size} / Test: ${predResult.test_size}`}
                  icon={<TrendingUp className="h-5 w-5" />}
                />
                <StatCard
                  title="Test MAE"
                  value={String(predResult.metrics.mae)}
                  subtitle="Mean Absolute Error"
                  icon={<Activity className="h-5 w-5" />}
                />
                <StatCard
                  title="Test RMSE"
                  value={String(predResult.metrics.rmse)}
                  subtitle="Root Mean Squared Error"
                  icon={<Activity className="h-5 w-5" />}
                />
                <StatCard
                  title="Forecast Horizon"
                  value={`${predResult.horizon} steps`}
                  subtitle={predResult.algorithm.replace('_', ' ')}
                  icon={<BrainCircuit className="h-5 w-5" />}
                />
              </div>

              {predResult.chart_config && <AiChartRenderer config={predResult.chart_config} />}

              <Card>
                <CardContent className="py-4 text-xs text-slate-600 dark:text-slate-400">
                  <strong>Methodology:</strong> {predResult.methodology_note}
                </CardContent>
              </Card>
            </>
          )}
        </div>
      )}
    </div>
  );
}

