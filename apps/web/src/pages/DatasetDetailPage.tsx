import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, RefreshCw, Trash2 } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ColumnInfoPanel } from '../components/datasets/ColumnInfoPanel';
import { DatasetPreviewTable } from '../components/datasets/DatasetPreviewTable';
import { DatasetStatsCards } from '../components/datasets/DatasetStatsCards';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { ErrorState } from '../components/ui/ErrorState';
import { ApiClientError, apiClient } from '../lib/api';
import { formatBytes, formatRelativeDate } from '../lib/format';
import type { DatasetRecord } from '../types/api';

export function DatasetDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [dataset, setDataset] = useState<DatasetRecord | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isReprofiling, setIsReprofiling] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDataset = useCallback(async () => {
    if (!id) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient.getDataset(id);
      setDataset(res.data);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Failed to load dataset details.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadDataset();
  }, [loadDataset]);

  const handleReprofile = async () => {
    if (!id) return;
    setIsReprofiling(true);
    setError(null);
    try {
      const res = await apiClient.reprofileDataset(id);
      setDataset(res.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to re-profile dataset.');
    } finally {
      setIsReprofiling(false);
    }
  };

  const handleDelete = async () => {
    if (!id) return;
    setIsDeleting(true);
    try {
      await apiClient.deleteDataset(id);
      navigate('/datasets');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to delete dataset.');
      setIsDeleting(false);
    }
  };

  if (error && !dataset) {
    return (
      <div className="space-y-4">
        <Link to="/datasets">
          <Button variant="ghost" size="sm" leftIcon={<ArrowLeft className="h-4 w-4" />}>
            Back to Dataset History
          </Button>
        </Link>
        <ErrorState
          title="Unable to load dataset"
          message={error}
          onRetry={() => void loadDataset()}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <Link
            to="/datasets"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Dataset History
          </Link>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              {dataset?.name ?? 'Loading dataset...'}
            </h2>
            {dataset && (
              <>
                <Badge variant="neutral" className="uppercase">
                  {dataset.file_format}
                </Badge>
                <Badge variant={dataset.status === 'validated' ? 'success' : 'info'}>
                  {dataset.status}
                </Badge>
              </>
            )}
          </div>
          {dataset && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {dataset.original_filename} • {formatBytes(dataset.file_size_bytes)} • Uploaded{' '}
              {formatRelativeDate(dataset.created_at)}
            </p>
          )}
          {dataset?.description && (
            <p className="pt-1 text-sm text-slate-600 dark:text-slate-300">
              {dataset.description}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void handleReprofile()}
            isLoading={isReprofiling}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Re-profile
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadDataset()}
            isLoading={isLoading}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={() => void handleDelete()}
            isLoading={isDeleting}
            leftIcon={<Trash2 className="h-3.5 w-3.5" />}
          >
            Delete Dataset
          </Button>
        </div>
      </div>

      {error && <ErrorState message={error} compact />}

      <DatasetStatsCards dataset={dataset} isLoading={isLoading} />

      <ColumnInfoPanel
        columns={dataset?.profile_summary?.columns ?? []}
        isLoading={isLoading}
      />

      {id && <DatasetPreviewTable datasetId={id} />}
    </div>
  );
}

