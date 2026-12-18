import { useState } from 'react';
import { Check, Code2, Copy, ShieldCheck } from 'lucide-react';
import type { SqlExecutionResult, SqlValidationResult } from '../../types/api';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/Card';

interface SqlQueryViewerProps {
  sql: string;
  validation?: SqlValidationResult | null;
  execution?: SqlExecutionResult | null;
}

export function SqlQueryViewer({ sql, validation, execution }: SqlQueryViewerProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(sql);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard permissions error
    }
  };

  return (
    <Card>
      <CardHeader className="py-3">
        <div className="flex items-center gap-2">
          <Code2 className="h-4 w-4 text-brand-600 dark:text-brand-400" />
          <CardTitle className="text-sm">Generated SQL Query</CardTitle>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {validation && (
            <Badge variant={validation.is_valid ? 'success' : 'error'}>
              <ShieldCheck className="h-3 w-3" />
              {validation.is_valid
                ? `SELECT-Only • LIMIT ${validation.applied_limit ?? 500}`
                : 'Blocked'}
            </Badge>
          )}
          {execution && (
            <Badge variant="neutral">
              {execution.row_count} rows • {execution.execution_time_ms} ms
            </Badge>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void handleCopy()}
            leftIcon={copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          >
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <pre className="overflow-x-auto rounded-b-xl bg-slate-950 p-4 font-mono text-xs leading-relaxed text-emerald-300">
          <code>{sql}</code>
        </pre>
      </CardContent>
    </Card>
  );
}

