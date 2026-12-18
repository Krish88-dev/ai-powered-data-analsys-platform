import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  Lightbulb,
  TrendingUp,
} from 'lucide-react';
import type { AiInsights } from '../../types/api';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/Card';

export function AiInsightsPanel({ insights }: { insights: AiInsights }) {
  const sections = [
    {
      title: 'Key Findings',
      items: insights.key_findings,
      icon: CheckCircle2,
      accent: 'text-emerald-600 dark:text-emerald-400',
    },
    {
      title: 'Trends',
      items: insights.trends,
      icon: TrendingUp,
      accent: 'text-sky-600 dark:text-sky-400',
    },
    {
      title: 'Anomalies & Outliers',
      items: insights.anomalies,
      icon: AlertTriangle,
      accent: 'text-amber-600 dark:text-amber-400',
    },
    {
      title: 'Business Observations',
      items: insights.business_observations,
      icon: Briefcase,
      accent: 'text-brand-600 dark:text-brand-400',
    },
    {
      title: 'Actionable Recommendations',
      items: insights.recommendations,
      icon: Lightbulb,
      accent: 'text-violet-600 dark:text-violet-400',
    },
  ].filter((sec) => sec.items && sec.items.length > 0);

  if (sections.length === 0) return null;

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {sections.map((section) => {
        const Icon = section.icon;
        return (
          <Card key={section.title}>
            <CardHeader className="py-3">
              <div className="flex items-center gap-2">
                <Icon className={`h-4 w-4 ${section.accent}`} />
                <CardTitle className="text-sm">{section.title}</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="pt-3">
              <ul className="space-y-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {section.items.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-400" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

