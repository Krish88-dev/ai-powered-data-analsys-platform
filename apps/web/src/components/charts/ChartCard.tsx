import type { ReactNode } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/Card';
import { ErrorState } from '../ui/ErrorState';
import { Skeleton } from '../ui/LoadingState';

interface ChartCardProps {
  title: string;
  description?: string;
  action?: ReactNode;
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  heightClass?: string;
  children: ReactNode;
}

export function ChartCard({
  title,
  description,
  action,
  isLoading = false,
  error = null,
  onRetry,
  heightClass = 'h-72',
  children,
}: ChartCardProps) {
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className={`w-full ${heightClass}`} />
        ) : error ? (
          <ErrorState message={error} onRetry={onRetry} compact />
        ) : (
          <div className={`w-full ${heightClass}`}>{children}</div>
        )}
      </CardContent>
    </Card>
  );
}

