import { memo } from 'react';
import { Bot, Loader2, User } from 'lucide-react';
import type {
  AgentExecutionTrace,
  AiChartConfig,
  AiInsights,
  SqlExecutionResult,
  SqlValidationResult,
  WorkflowStageTrace,
} from '../../types/api';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { AiChartRenderer } from './AiChartRenderer';
import { AiInsightsPanel } from './AiInsightsPanel';
import { AiResultsTable } from './AiResultsTable';
import { SqlQueryViewer } from './SqlQueryViewer';

export interface ChatTurnItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  generatedSql?: string | null;
  sqlValidation?: SqlValidationResult | null;
  execution?: SqlExecutionResult | null;
  pythonAnalysis?: Record<string, unknown>;
  chartConfig?: AiChartConfig | null;
  insights?: AiInsights | null;
  workflowTrace?: WorkflowStageTrace[];
  agentTrace?: AgentExecutionTrace[];
  requiresApproval?: boolean;
  approvalPrompt?: string | null;
  originalTask?: string;
  isStreaming?: boolean;
}

interface ChatMessageBubbleProps {
  message: ChatTurnItem;
  isStreaming: boolean;
  onApproveMultiAgent: (task: string) => void;
}

export const ChatMessageBubble = memo(function ChatMessageBubble({
  message: msg,
  isStreaming,
  onApproveMultiAgent,
}: ChatMessageBubbleProps) {
  if (msg.role === 'user') {
    return (
      <div className="space-y-4">
        <div className="flex items-start justify-end gap-3">
          <div className="max-w-2xl rounded-2xl rounded-tr-sm bg-brand-600 px-4 py-2.5 text-sm text-white shadow-sm">
            {msg.content}
          </div>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
            <User className="h-4 w-4" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-950 dark:text-brand-300">
          {msg.isStreaming ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Bot className="h-4 w-4" />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          {msg.workflowTrace && msg.workflowTrace.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {msg.workflowTrace.map((stage, idx) => (
                <Badge
                  key={`${stage.stage}-${idx}`}
                  variant={
                    stage.status === 'completed'
                      ? 'success'
                      : stage.status === 'failed'
                        ? 'error'
                        : 'neutral'
                  }
                  className="text-[10px]"
                >
                  {stage.label}
                </Badge>
              ))}
            </div>
          )}

          {msg.agentTrace && msg.agentTrace.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {msg.agentTrace.map((agent, idx) => (
                <Badge
                  key={`${agent.agent}-${idx}`}
                  variant={
                    agent.status === 'completed'
                      ? 'success'
                      : agent.status === 'awaiting_approval'
                        ? 'warning'
                        : agent.status === 'failed'
                          ? 'error'
                          : 'neutral'
                  }
                  className="text-[10px]"
                >
                  {agent.agent} ({agent.duration_ms}ms)
                </Badge>
              ))}
            </div>
          )}

          <div className="rounded-2xl rounded-tl-sm border border-slate-200 bg-slate-50/80 px-4 py-3 text-sm leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-200">
            {msg.content || (msg.isStreaming ? 'Analyzing dataset...' : '')}
          </div>

          {msg.requiresApproval && msg.originalTask && (
            <div className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between">
              <span>{msg.approvalPrompt}</span>
              <Button
                size="sm"
                isLoading={isStreaming}
                onClick={() => onApproveMultiAgent(msg.originalTask!)}
              >
                Approve &amp; Execute
              </Button>
            </div>
          )}
        </div>
      </div>

      {msg.chartConfig && <AiChartRenderer config={msg.chartConfig} />}

      {msg.generatedSql && (
        <SqlQueryViewer
          sql={msg.generatedSql}
          validation={msg.sqlValidation}
          execution={msg.execution}
        />
      )}

      {msg.execution && msg.execution.rows.length > 0 && (
        <AiResultsTable execution={msg.execution} />
      )}

      {msg.insights && <AiInsightsPanel insights={msg.insights} />}
    </div>
  );
});

