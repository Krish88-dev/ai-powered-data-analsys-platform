import { useCallback, useEffect, useState } from 'react';
import { Activity, AlertOctagon, CheckCircle2, Cpu, Gauge, RefreshCw } from 'lucide-react';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { ErrorState } from '../components/ui/ErrorState';
import { StatCard } from '../components/ui/StatCard';
import { ApiClientError, apiClient } from '../lib/api';
import { formatNumber, formatRelativeDate } from '../lib/format';
import type { EvaluationBenchmark, MonitoringMetricsResult } from '../types/api';

export function MonitoringPage() {
  const [metrics, setMetrics] = useState<MonitoringMetricsResult | null>(null);
  const [benchmarks, setBenchmarks] = useState<EvaluationBenchmark[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadMonitoring = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [metricsRes, evalRes] = await Promise.all([
        apiClient.getMonitoringMetrics(),
        apiClient.getEvaluationBenchmarks(),
      ]);
      setMetrics(metricsRes.data);
      setBenchmarks(evalRes.data.benchmarks);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load monitoring telemetry.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMonitoring();
  }, [loadMonitoring]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Monitoring &amp; Evaluation
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Track API latency, AI request volume, token usage, ML model runs, and automated
            benchmarks.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          isLoading={isLoading}
          onClick={() => void loadMonitoring()}
          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
        >
          Refresh Telemetry
        </Button>
      </div>

      {error && <ErrorState title="Monitoring Unavailable" message={error} onRetry={() => void loadMonitoring()} compact />}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="API Latency (Avg / P95)"
          value={metrics ? `${metrics.api.avgLatencyMs} / ${metrics.api.p95LatencyMs} ms` : '0 ms'}
          subtitle={`${formatNumber(metrics?.api.totalRequests ?? 0)} API requests`}
          icon={<Gauge className="h-5 w-5" />}
          isLoading={isLoading}
        />
        <StatCard
          title="AI & ML Executions"
          value={formatNumber(metrics?.ai.totalRequests ?? 0)}
          subtitle={`Avg Agent: ${metrics?.ai.avgAgentExecutionMs ?? 0} ms`}
          icon={<Cpu className="h-5 w-5" />}
          isLoading={isLoading}
        />
        <StatCard
          title="Estimated LLM Tokens"
          value={formatNumber(metrics?.ai.totalLlmTokens ?? 0)}
          subtitle={`Avg Query: ${metrics?.ai.avgQueryExecutionMs ?? 0} ms`}
          icon={<Activity className="h-5 w-5" />}
          isLoading={isLoading}
        />
        <StatCard
          title="Errors & Failed Workflows"
          value={formatNumber((metrics?.api.errorCount ?? 0) + (metrics?.ai.failedWorkflows ?? 0))}
          subtitle={`${metrics?.ai.failedWorkflows ?? 0} AI failures`}
          icon={<AlertOctagon className="h-5 w-5" />}
          isLoading={isLoading}
        />
      </div>

      {/* Recent Model Runs & Errors */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Recent ML Model Runs</CardTitle>
              <CardDescription>Recorded anomaly detection and predictive evaluation metrics</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {!metrics || metrics.recentModelRuns.length === 0 ? (
              <p className="text-xs text-slate-500">No ML model runs recorded yet.</p>
            ) : (
              metrics.recentModelRuns.map((run, idx) => (
                <div
                  key={idx}
                  className="flex flex-col gap-1 rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {run.endpoint}
                    </span>
                    <Badge variant="info">{run.latency_ms ?? 0} ms</Badge>
                  </div>
                  <p className="font-mono text-[11px] text-slate-500">
                    {JSON.stringify(run.model_metrics)}
                  </p>
                  <p className="text-[10px] text-slate-400">{formatRelativeDate(run.created_at)}</p>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Recent Errors</CardTitle>
              <CardDescription>Tracked 4xx/5xx API responses and failed workflows</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {!metrics || metrics.recentErrors.length === 0 ? (
              <p className="text-xs text-slate-500">No errors recorded.</p>
            ) : (
              metrics.recentErrors.map((err, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between rounded-lg border border-rose-200/70 bg-rose-50/40 p-3 text-xs dark:border-rose-900/50 dark:bg-rose-950/20"
                >
                  <div>
                    <p className="font-medium text-slate-800 dark:text-slate-200">{err.endpoint}</p>
                    <p className="text-[10px] text-slate-400">{formatRelativeDate(err.created_at)}</p>
                  </div>
                  <Badge variant="error">{err.error_code ?? `HTTP ${err.status_code}`}</Badge>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* Automated Evaluation Benchmarks */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Automated AI &amp; ML Evaluation Suites</CardTitle>
            <CardDescription>Verified correctness &amp; security test coverage</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {benchmarks.map((suite) => (
            <div
              key={suite.suite}
              className="rounded-xl border border-slate-200 p-4 dark:border-slate-800"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  {suite.suite}
                </span>
                <Badge variant="success">{suite.cases} cases</Badge>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {suite.coverage.map((item) => (
                  <Badge key={item} variant="neutral">
                    {item}
                  </Badge>
                ))}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

