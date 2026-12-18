import {
  AlertCircle,
  Columns3,
  Copy,
  Hash,
  Rows3,
  Tag,
} from 'lucide-react';
import { formatNumber } from '../../lib/format';
import type { DatasetRecord } from '../../types/api';
import { StatCard } from '../ui/StatCard';

interface DatasetStatsCardsProps {
  dataset: DatasetRecord | null;
  isLoading?: boolean;
}

export function DatasetStatsCards({ dataset, isLoading = false }: DatasetStatsCardsProps) {
  const stats = dataset?.profile_summary?.statistics;

  const totalRecords = stats?.total_records ?? dataset?.row_count ?? 0;
  const totalColumns = stats?.total_columns ?? dataset?.column_count ?? 0;
  const missingValues = stats?.missing_values ?? dataset?.missing_values_count ?? 0;
  const duplicateRecords = stats?.duplicate_records ?? dataset?.duplicate_rows_count ?? 0;
  const numericalColumns = stats?.numerical_columns ?? dataset?.numerical_columns_count ?? 0;
  const categoricalColumns = stats?.categorical_columns ?? dataset?.categorical_columns_count ?? 0;

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
      <StatCard
        title="Total Records"
        value={formatNumber(totalRecords)}
        subtitle="Rows parsed"
        icon={<Rows3 className="h-5 w-5" />}
        isLoading={isLoading}
      />
      <StatCard
        title="Total Columns"
        value={formatNumber(totalColumns)}
        subtitle="Detected fields"
        icon={<Columns3 className="h-5 w-5" />}
        isLoading={isLoading}
      />
      <StatCard
        title="Missing Values"
        value={formatNumber(missingValues)}
        subtitle="Null / NaN cells"
        icon={<AlertCircle className="h-5 w-5" />}
        isLoading={isLoading}
      />
      <StatCard
        title="Duplicate Records"
        value={formatNumber(duplicateRecords)}
        subtitle="Exact row matches"
        icon={<Copy className="h-5 w-5" />}
        isLoading={isLoading}
      />
      <StatCard
        title="Numerical Columns"
        value={formatNumber(numericalColumns)}
        subtitle="Int / Float metrics"
        icon={<Hash className="h-5 w-5" />}
        isLoading={isLoading}
      />
      <StatCard
        title="Categorical Columns"
        value={formatNumber(categoricalColumns)}
        subtitle="Text / Label dimensions"
        icon={<Tag className="h-5 w-5" />}
        isLoading={isLoading}
      />
    </div>
  );
}

