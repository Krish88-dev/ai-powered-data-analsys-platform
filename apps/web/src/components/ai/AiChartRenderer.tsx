import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { useTheme } from '../../context/ThemeContext';
import { formatNumber } from '../../lib/format';
import type { AiChartConfig } from '../../types/api';
import { Badge } from '../ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/Card';

const FALLBACK_COLORS = ['#6366f1', '#10b981', '#f59e0b', '#0ea5e9', '#ec4899', '#8b5cf6'];

export function AiChartRenderer({ config }: { config: AiChartConfig }) {
  const { resolvedTheme } = useTheme();
  const gridColor = resolvedTheme === 'dark' ? '#1e293b' : '#e2e8f0';
  const axisColor = resolvedTheme === 'dark' ? '#94a3b8' : '#64748b';
  const tooltipBg = resolvedTheme === 'dark' ? '#0f172a' : '#ffffff';
  const tooltipBorder = resolvedTheme === 'dark' ? '#334155' : '#e2e8f0';

  if (config.chart_type === 'kpi' && config.kpis.length > 0) {
    return (
      <Card>
        <CardHeader>
          <div>
            <CardTitle>{config.title}</CardTitle>
            {config.subtitle && <CardDescription>{config.subtitle}</CardDescription>}
          </div>
          <Badge variant="brand">KPI Summary</Badge>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {config.kpis.map((kpi) => (
              <div
                key={kpi.label}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/60"
              >
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {kpi.label}
                </p>
                <p className="mt-2 truncate font-mono text-2xl font-bold text-slate-900 dark:text-white">
                  {typeof kpi.value === 'number'
                    ? formatNumber(kpi.value)
                    : kpi.value === null || kpi.value === undefined
                      ? '—'
                      : String(kpi.value)}
                </p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!config.data || config.data.length === 0) {
    return null;
  }

  const xKey = config.x_key || Object.keys(config.data[0])[0];

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{config.title}</CardTitle>
          {config.subtitle && <CardDescription>{config.subtitle}</CardDescription>}
        </div>
        <Badge variant="info" className="uppercase">
          {config.chart_type} chart
        </Badge>
      </CardHeader>
      <CardContent>
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            {config.chart_type === 'bar' ? (
              <BarChart data={config.data} margin={{ top: 10, right: 16, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis dataKey={xKey} stroke={axisColor} fontSize={12} tickLine={false} />
                <YAxis stroke={axisColor} fontSize={12} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: tooltipBg,
                    borderColor: tooltipBorder,
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                  }}
                />
                <Legend />
                {config.series.map((s, idx) => (
                  <Bar
                    key={s.dataKey}
                    dataKey={s.dataKey}
                    name={s.name}
                    fill={s.color || FALLBACK_COLORS[idx % FALLBACK_COLORS.length]}
                    radius={[6, 6, 0, 0]}
                  />
                ))}
              </BarChart>
            ) : config.chart_type === 'line' ? (
              <LineChart data={config.data} margin={{ top: 10, right: 16, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis dataKey={xKey} stroke={axisColor} fontSize={12} tickLine={false} />
                <YAxis stroke={axisColor} fontSize={12} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: tooltipBg,
                    borderColor: tooltipBorder,
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                  }}
                />
                <Legend />
                {config.series.map((s, idx) => (
                  <Line
                    key={s.dataKey}
                    type="monotone"
                    dataKey={s.dataKey}
                    name={s.name}
                    stroke={s.color || FALLBACK_COLORS[idx % FALLBACK_COLORS.length]}
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                ))}
              </LineChart>
            ) : config.chart_type === 'area' ? (
              <AreaChart data={config.data} margin={{ top: 10, right: 16, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis dataKey={xKey} stroke={axisColor} fontSize={12} tickLine={false} />
                <YAxis stroke={axisColor} fontSize={12} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: tooltipBg,
                    borderColor: tooltipBorder,
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                  }}
                />
                <Legend />
                {config.series.map((s, idx) => {
                  const color = s.color || FALLBACK_COLORS[idx % FALLBACK_COLORS.length];
                  return (
                    <Area
                      key={s.dataKey}
                      type="monotone"
                      dataKey={s.dataKey}
                      name={s.name}
                      stroke={color}
                      fill={color}
                      fillOpacity={0.2}
                      strokeWidth={2}
                    />
                  );
                })}
              </AreaChart>
            ) : config.chart_type === 'pie' ? (
              <PieChart>
                <Tooltip
                  contentStyle={{
                    backgroundColor: tooltipBg,
                    borderColor: tooltipBorder,
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                  }}
                />
                <Legend />
                <Pie
                  data={config.data}
                  dataKey={config.series[0]?.dataKey || 'value'}
                  nameKey={xKey}
                  cx="50%"
                  cy="50%"
                  outerRadius={95}
                  innerRadius={45}
                  paddingAngle={2}
                >
                  {config.data.map((_, idx) => (
                    <Cell
                      key={idx}
                      fill={FALLBACK_COLORS[idx % FALLBACK_COLORS.length]}
                    />
                  ))}
                </Pie>
              </PieChart>
            ) : (
              <ScatterChart margin={{ top: 10, right: 16, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                <XAxis
                  type="number"
                  dataKey={xKey}
                  name={xKey}
                  stroke={axisColor}
                  fontSize={12}
                />
                <YAxis
                  type="number"
                  dataKey={config.series[0]?.dataKey}
                  name={config.series[0]?.name}
                  stroke={axisColor}
                  fontSize={12}
                />
                <ZAxis range={[60, 60]} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: tooltipBg,
                    borderColor: tooltipBorder,
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                  }}
                />
                <Scatter
                  name={config.series[0]?.name || 'Values'}
                  data={config.data}
                  fill={config.series[0]?.color || FALLBACK_COLORS[0]}
                />
              </ScatterChart>
            )}
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}

