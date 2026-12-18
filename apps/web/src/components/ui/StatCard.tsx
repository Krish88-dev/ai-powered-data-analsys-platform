import type { ReactNode } from 'react';
import { Card } from './Card';
import { Skeleton } from './LoadingState';

interface StatCardProps {
  title: string;
  value: string;
  subtitle?: string;
  icon: ReactNode;
  isLoading?: boolean;
}

export function StatCard({ title, value, subtitle, icon, isLoading = false }: StatCardProps) {
  return (
    <Card className="p-5 transition-shadow hover:shadow-md">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {title}
          </p>
          {isLoading ? (
            <div className="mt-3 space-y-2">
              <Skeleton className="h-7 w-24" />
              <Skeleton className="h-3.5 w-32" />
            </div>
          ) : (
            <>
              <p className="mt-2 truncate text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                {value}
              </p>
              {subtitle && (
                <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
                  {subtitle}
                </p>
              )}
            </>
          )}
        </div>
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-950/70 dark:text-brand-400">
          {icon}
        </div>
      </div>
    </Card>
  );
}

