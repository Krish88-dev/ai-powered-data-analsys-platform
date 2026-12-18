import { useCallback, useEffect, useState } from 'react';
import { Monitor, Moon, RefreshCw, Server, Shield, Sun } from 'lucide-react';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { ErrorState } from '../components/ui/ErrorState';
import { useTheme, type ThemePreference } from '../context/ThemeContext';
import { AI_SERVICE_URL, API_BASE_URL, ApiClientError, apiClient } from '../lib/api';
import type { AiServiceHealth, SystemHealthReport } from '../types/api';

const THEME_OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  description: string;
  icon: typeof Sun;
}> = [
  { value: 'light', label: 'Light', description: 'Bright high-contrast workspace', icon: Sun },
  { value: 'dark', label: 'Dark', description: 'Low-glare analytical theme', icon: Moon },
  { value: 'system', label: 'System', description: 'Match OS appearance setting', icon: Monitor },
];

export function SettingsPage() {
  const { theme, setTheme } = useTheme();
  const [apiHealth, setApiHealth] = useState<SystemHealthReport | null>(null);
  const [aiHealth, setAiHealth] = useState<AiServiceHealth | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [diagError, setDiagError] = useState<string | null>(null);

  const runDiagnostics = useCallback(async () => {
    setIsChecking(true);
    setDiagError(null);

    const [apiRes, aiRes] = await Promise.allSettled([
      apiClient.getSystemHealth(),
      apiClient.getAiHealth(),
    ]);

    if (apiRes.status === 'fulfilled') {
      setApiHealth(apiRes.value.data);
    } else {
      setApiHealth(null);
      const reason = apiRes.reason;
      setDiagError(
        reason instanceof ApiClientError ? reason.message : 'Express API health check failed.'
      );
    }

    if (aiRes.status === 'fulfilled') {
      setAiHealth(aiRes.value.data);
    } else {
      setAiHealth(null);
    }

    setIsChecking(false);
  }, []);

  useEffect(() => {
    void runDiagnostics();
  }, [runDiagnostics]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Settings
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Manage appearance preferences, service endpoint diagnostics, and workspace security.
        </p>
      </div>

      {/* Theme Selector */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Appearance</CardTitle>
            <CardDescription>Choose how DataLens AI looks on this device</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {THEME_OPTIONS.map((option) => {
              const Icon = option.icon;
              const selected = theme === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setTheme(option.value)}
                  className={`flex flex-col items-start rounded-xl border p-4 text-left transition-all ${
                    selected
                      ? 'border-brand-500 bg-brand-50/60 ring-2 ring-brand-500/20 dark:border-brand-400 dark:bg-brand-950/40'
                      : 'border-slate-200 hover:border-slate-300 dark:border-slate-800 dark:hover:border-slate-700'
                  }`}
                >
                  <Icon
                    className={`h-5 w-5 ${
                      selected
                        ? 'text-brand-600 dark:text-brand-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  />
                  <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {option.label}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {option.description}
                  </p>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Service Endpoints & Diagnostics */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-brand-600 dark:text-brand-400" />
            <div>
              <CardTitle>Service Connectivity Diagnostics</CardTitle>
              <CardDescription>
                Configured via Vite environment variables (no hardcoded credentials)
              </CardDescription>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void runDiagnostics()}
            isLoading={isChecking}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Test Connections
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {diagError && <ErrorState message={diagError} compact />}

          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            <div className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Express REST API
                </p>
                <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  {API_BASE_URL}
                </p>
              </div>
              <Badge variant={apiHealth ? 'success' : 'error'}>
                {apiHealth ? `Healthy (${apiHealth.uptimeSeconds}s uptime)` : 'Unreachable'}
              </Badge>
            </div>

            <div className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Primary Database (via Express)
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {apiHealth?.dependencies.database.message || 'Checked through /api/v1/health'}
                </p>
              </div>
              <Badge
                variant={
                  apiHealth?.dependencies.database.status === 'connected' ? 'success' : 'warning'
                }
              >
                {apiHealth?.dependencies.database.status ?? 'Unknown'}
              </Badge>
            </div>

            <div className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  FastAPI AI Service
                </p>
                <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  {AI_SERVICE_URL}
                </p>
              </div>
              <Badge variant={aiHealth ? 'success' : 'warning'}>
                {aiHealth ? `Healthy (Python ${aiHealth.python_version})` : 'Unreachable'}
              </Badge>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Security Summary */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <div>
              <CardTitle>Security & Architecture Baseline</CardTitle>
              <CardDescription>Active Phase 1 protections across backend services</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
            <li>• Helmet security headers, strict CORS policy, &amp; proxy-aware API/auth rate limiting.</li>
            <li>• JWT access tokens with refresh token rotation, scrypt password hashing, &amp; RBAC.</li>
            <li>• AST-validated SELECT-only DuckDB SQL &amp; non-executable Python analytics engine.</li>
            <li>• Strict magic-byte signature validation, sanitized paths, &amp; 25MB upload limit.</li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

