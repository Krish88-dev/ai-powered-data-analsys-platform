import { useState, type FormEvent } from 'react';
import { CheckCircle2, ExternalLink, RotateCcw, UploadCloud } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ColumnInfoPanel } from '../components/datasets/ColumnInfoPanel';
import { DatasetPreviewTable } from '../components/datasets/DatasetPreviewTable';
import { DatasetStatsCards } from '../components/datasets/DatasetStatsCards';
import {
  ACCEPTED_DATASET_EXTENSIONS,
  FileDropzone,
} from '../components/datasets/FileDropzone';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { ErrorState } from '../components/ui/ErrorState';
import { ApiClientError, apiClient } from '../lib/api';
import { formatBytes } from '../lib/format';
import type { DatasetRecord } from '../types/api';

export function UploadDatasetPage() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [stage, setStage] = useState<'idle' | 'uploading' | 'profiling' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [uploadedRecord, setUploadedRecord] = useState<DatasetRecord | null>(null);

  const isBusy = stage === 'uploading' || stage === 'profiling';

  const handleFileSelect = (file: File) => {
    setError(null);
    const ext = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
    if (!ACCEPTED_DATASET_EXTENSIONS.includes(ext)) {
      setError(
        `Unsupported file type "${ext}". Accepted formats: ${ACCEPTED_DATASET_EXTENSIONS.join(', ')}`
      );
      return;
    }

    setSelectedFile(file);
    setName(file.name.replace(/\.[^/.]+$/, ''));
  };

  const resetForm = () => {
    setSelectedFile(null);
    setName('');
    setDescription('');
    setUploadProgress(0);
    setStage('idle');
    setError(null);
    setUploadedRecord(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setError('Please select a CSV or Excel dataset file to upload.');
      return;
    }

    setError(null);
    setUploadProgress(0);
    setStage('uploading');

    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('name', name.trim() || selectedFile.name);
      if (description.trim()) {
        formData.append('description', description.trim());
      }

      const res = await apiClient.uploadDataset(formData, (pct) => {
        setUploadProgress(pct);
        if (pct >= 100) {
          setStage('profiling');
        }
      });

      setUploadedRecord(res.data);
      setSelectedFile(null);
      setName('');
      setDescription('');
      setStage('done');
    } catch (err) {
      setStage('idle');
      setUploadProgress(0);
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to upload dataset. Ensure Express API, PostgreSQL, and FastAPI AI Service are running.'
      );
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Upload & Process Dataset
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Upload a CSV or Excel file to profile schemas, analyze data quality, and preview rows.
          </p>
        </div>
        {uploadedRecord && (
          <Button
            variant="secondary"
            size="sm"
            onClick={resetForm}
            leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
          >
            Upload Another Dataset
          </Button>
        )}
      </div>

      {error && <ErrorState title="Dataset Upload Failed" message={error} compact />}

      {!uploadedRecord ? (
        <form onSubmit={(e) => void handleSubmit(e)} className="mx-auto max-w-4xl space-y-6">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>1. Choose Dataset File</CardTitle>
                <CardDescription>
                  Files are validated by extension and binary signature before Pandas profiling
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <FileDropzone
                selectedFile={selectedFile}
                onFileSelect={handleFileSelect}
                onClear={() => {
                  setSelectedFile(null);
                  setName('');
                }}
                disabled={isBusy}
              />

              {isBusy && (
                <div className="space-y-2 rounded-xl border border-brand-200 bg-brand-50/50 p-4 dark:border-brand-900/60 dark:bg-brand-950/20">
                  <div className="flex items-center justify-between text-xs font-medium text-brand-800 dark:text-brand-200">
                    <span>
                      {stage === 'uploading'
                        ? 'Uploading file to Express API...'
                        : 'Running Pandas profiling & statistical analysis...'}
                    </span>
                    <span className="font-mono">{uploadProgress}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-brand-100 dark:bg-brand-950">
                    <div
                      className={`h-full rounded-full bg-brand-600 transition-all duration-200 dark:bg-brand-400 ${
                        stage === 'profiling' ? 'animate-pulse' : ''
                      }`}
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>2. Dataset Metadata</CardTitle>
                <CardDescription>
                  Assign a human-readable title and optional notes for your workspace
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <label
                  htmlFor="dataset-name"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Dataset Name *
                </label>
                <input
                  id="dataset-name"
                  type="text"
                  required
                  disabled={isBusy}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Q4 Enterprise Revenue Ledger"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="dataset-desc"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Description (optional)
                </label>
                <textarea
                  id="dataset-desc"
                  rows={3}
                  disabled={isBusy}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Source system, grain, or notes for future analysis..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="secondary" disabled={isBusy} onClick={resetForm}>
                  Reset
                </Button>
                <Button
                  type="submit"
                  isLoading={isBusy}
                  disabled={!selectedFile || isBusy}
                  leftIcon={<UploadCloud className="h-4 w-4" />}
                >
                  {stage === 'profiling' ? 'Profiling...' : 'Upload & Process'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </form>
      ) : (
        <div className="space-y-6">
          {/* Success Banner */}
          <div className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div>
                <p className="text-sm font-semibold">
                  &ldquo;{uploadedRecord.name}&rdquo; uploaded and profiled successfully
                </p>
                <p className="text-xs text-emerald-700 dark:text-emerald-300">
                  File: {uploadedRecord.original_filename} •{' '}
                  {uploadedRecord.file_format.toUpperCase()} •{' '}
                  {formatBytes(uploadedRecord.file_size_bytes)}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Link to={`/datasets/${uploadedRecord.id}`}>
                <Button size="sm" variant="secondary" leftIcon={<ExternalLink className="h-3.5 w-3.5" />}>
                  Open Detail View
                </Button>
              </Link>
              <Link to="/datasets">
                <Button size="sm" variant="ghost">
                  Dataset History
                </Button>
              </Link>
            </div>
          </div>

          {/* 6 Dataset Statistics Cards */}
          <DatasetStatsCards dataset={uploadedRecord} />

          {/* Column Information Panel */}
          <ColumnInfoPanel columns={uploadedRecord.profile_summary?.columns ?? []} />

          {/* Paginated & Searchable Preview Table */}
          <DatasetPreviewTable datasetId={uploadedRecord.id} />
        </div>
      )}
    </div>
  );
}
