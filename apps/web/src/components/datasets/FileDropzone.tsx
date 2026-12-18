import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { FileSpreadsheet, FolderOpen, ShieldCheck, Trash2, UploadCloud } from 'lucide-react';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { formatBytes } from '../../lib/format';

export const ACCEPTED_DATASET_EXTENSIONS = ['.csv', '.xlsx', '.xls'];

interface FileDropzoneProps {
  selectedFile: File | null;
  onFileSelect: (file: File) => void;
  onClear: () => void;
  disabled?: boolean;
  maxSizeMb?: number;
}

export function FileDropzone({
  selectedFile,
  onFileSelect,
  onClear,
  disabled = false,
  maxSizeMb = 25,
}: FileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onFileSelect(file);
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (disabled) return;
    const file = e.dataTransfer.files?.[0];
    if (file) onFileSelect(file);
  };

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
          isDragging
            ? 'border-brand-500 bg-brand-50/70 dark:bg-brand-950/30'
            : 'border-slate-300 bg-slate-50/40 hover:border-brand-400 dark:border-slate-700 dark:bg-slate-900/40 dark:hover:border-brand-500'
        } ${disabled ? 'pointer-events-none opacity-60' : ''}`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_DATASET_EXTENSIONS.join(',')}
          onChange={handleFileChange}
          disabled={disabled}
          className="sr-only"
          aria-label="Dataset file input"
        />

        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-950/70 dark:text-brand-400">
          <UploadCloud className="h-6 w-6" />
        </div>

        <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
          Drag and drop your dataset file here
        </p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Comma-separated or Excel spreadsheets up to {maxSizeMb} MB
        </p>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          leftIcon={<FolderOpen className="h-4 w-4" />}
          className="mt-4"
        >
          Select File
        </Button>
      </div>

      {/* Supported Format Information */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50 sm:grid-cols-3">
        <div>
          <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            Supported Formats
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Badge variant="info">.CSV</Badge>
            <Badge variant="info">.XLSX</Badge>
            <Badge variant="info">.XLS</Badge>
          </div>
        </div>
        <div>
          <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            Automated Profiling
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Columns, types, missing values, duplicates, and numerical stats via Pandas.
          </p>
        </div>
        <div className="flex items-start gap-2">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div>
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Content Validation
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              File signatures verified; server-side UUID storage; non-executable.
            </p>
          </div>
        </div>
      </div>

      {selectedFile && (
        <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3 overflow-hidden">
            <FileSpreadsheet className="h-5 w-5 shrink-0 text-brand-600 dark:text-brand-400" />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                {selectedFile.name}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {formatBytes(selectedFile.size)}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={onClear}
            leftIcon={<Trash2 className="h-3.5 w-3.5" />}
          >
            Remove
          </Button>
        </div>
      )}
    </div>
  );
}

