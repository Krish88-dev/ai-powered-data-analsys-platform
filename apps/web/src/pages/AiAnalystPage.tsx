import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  Bot,
  Database,
  Download,
  History,
  Loader2,
  MessageSquarePlus,
  Send,
  Sparkles,
  UploadCloud,
  User,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { AiChartRenderer } from '../components/ai/AiChartRenderer';
import { AiInsightsPanel } from '../components/ai/AiInsightsPanel';
import { AiResultsTable } from '../components/ai/AiResultsTable';
import { SqlQueryViewer } from '../components/ai/SqlQueryViewer';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { Skeleton } from '../components/ui/LoadingState';
import { ApiClientError, apiClient, streamAiChat } from '../lib/api';
import { formatNumber, formatRelativeDate } from '../lib/format';
import type {
  AgentExecutionTrace,
  AiCapabilities,
  AiChartConfig,
  AiConversationSummary,
  AiInsights,
  DatasetRecord,
  SqlExecutionResult,
  SqlValidationResult,
  WorkflowStageTrace,
} from '../types/api';

interface ChatTurnItem {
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

function buildSuggestedQuestions(dataset: DatasetRecord | undefined): string[] {
  if (!dataset) return [];
  const cols = dataset.profile_summary?.columns ?? [];
  const numCol = cols.find((c) => c.semantic_type === 'numerical')?.name;
  const catCol = cols.find((c) => c.semantic_type === 'categorical')?.name;
  const dtCol = cols.find((c) => c.semantic_type === 'datetime')?.name;

  const suggestions: string[] = [];
  if (numCol && catCol) {
    suggestions.push(`Compare total and average ${numCol} by ${catCol}`);
    suggestions.push(`Which ${catCol} has the highest and lowest ${numCol}?`);
  } else if (numCol) {
    suggestions.push(`What are the total, average, min, and max values of ${numCol}?`);
  }

  if (dtCol && numCol) {
    suggestions.push(`Show the trend of ${numCol} over ${dtCol}`);
  }

  suggestions.push('Summarize missing values, duplicates, and potential anomalies in this dataset');
  if (cols.filter((c) => c.semantic_type === 'numerical').length >= 2) {
    suggestions.push('Identify correlations and outliers across numerical columns');
  }

  return suggestions.slice(0, 4);
}

export function AiAnalystPage() {
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');
  const [capabilities, setCapabilities] = useState<AiCapabilities | null>(null);
  const [history, setHistory] = useState<AiConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | undefined>(undefined);
  const [orchestratorMode, setOrchestratorMode] = useState<'sql_chat' | 'multi_agent'>('sql_chat');
  const [messages, setMessages] = useState<ChatTurnItem[]>([]);
  const [question, setQuestion] = useState('');
  const [isInitializing, setIsInitializing] = useState(true);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isRunningStats, setIsRunningStats] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const selectedDataset = useMemo(
    () => datasets.find((d) => d.id === selectedDatasetId),
    [datasets, selectedDatasetId]
  );

  const suggestedQuestions = useMemo(
    () => buildSuggestedQuestions(selectedDataset),
    [selectedDataset]
  );

  const loadWorkspace = useCallback(async () => {
    setIsInitializing(true);
    setError(null);
    try {
      const [datasetsRes, capsRes, histRes] = await Promise.allSettled([
        apiClient.listDatasets({ limit: 50 }),
        apiClient.getAiCapabilities(),
        apiClient.getAiHistory(),
      ]);

      if (datasetsRes.status === 'fulfilled') {
        setDatasets(datasetsRes.value.data);
        if (datasetsRes.value.data.length > 0 && !selectedDatasetId) {
          setSelectedDatasetId(datasetsRes.value.data[0].id);
        }
      }

      if (capsRes.status === 'fulfilled') {
        setCapabilities(capsRes.value.data);
      }

      if (histRes.status === 'fulfilled') {
        setHistory(histRes.value.data);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Failed to initialize AI Analyst workspace.'
      );
    } finally {
      setIsInitializing(false);
    }
  }, [selectedDatasetId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const refreshHistory = useCallback(async () => {
    try {
      const res = await apiClient.getAiHistory();
      setHistory(res.data);
    } catch {
      // non-fatal
    }
  }, []);

  const handleSelectConversation = async (convId: string) => {
    setIsLoadingHistory(true);
    setError(null);
    try {
      const res = await apiClient.getAiConversation(convId);
      const detail = res.data;
      setActiveConversationId(detail.id);
      setSelectedDatasetId(detail.dataset_id);
      setMessages(
        detail.messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          generatedSql: m.generated_sql,
          sqlValidation: m.analysis_result?.sql_validation ?? null,
          execution: m.analysis_result?.execution ?? null,
          pythonAnalysis: m.analysis_result?.python_analysis ?? {},
          chartConfig: m.chart_config,
          insights: m.insights,
          workflowTrace: m.workflow_trace,
        }))
      );
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load conversation.');
    } finally {
      setIsLoadingHistory(false);
    }
  };

  const handleNewChat = () => {
    setActiveConversationId(undefined);
    setMessages([]);
    setError(null);
  };

  const handleDatasetChange = (nextId: string) => {
    setSelectedDatasetId(nextId);
    setActiveConversationId(undefined);
    setMessages([]);
    setError(null);
  };

  const submitQuestion = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || !selectedDatasetId || isStreaming) return;

    setError(null);
    setQuestion('');
    setIsStreaming(true);

    const userTurnId = `user-${Date.now()}`;
    const assistantTurnId = `assistant-${Date.now()}`;

    setMessages((prev) => [
      ...prev,
      { id: userTurnId, role: 'user', content: trimmed },
      {
        id: assistantTurnId,
        role: 'assistant',
        content: '',
        workflowTrace: [],
        isStreaming: true,
      },
    ]);

    const updateAssistant = (updater: (curr: ChatTurnItem) => ChatTurnItem) => {
      setMessages((prev) =>
        prev.map((item) => (item.id === assistantTurnId ? updater(item) : item))
      );
    };

    try {
      await streamAiChat(
        {
          datasetId: selectedDatasetId,
          question: trimmed,
          conversationId: activeConversationId,
        },
        {
          onConversation: (convId) => {
            setActiveConversationId(convId);
          },
          onStage: (trace) => {
            updateAssistant((curr) => ({
              ...curr,
              workflowTrace: [...(curr.workflowTrace ?? []), trace],
            }));
          },
          onSql: ({ generated_sql, validation }) => {
            updateAssistant((curr) => ({
              ...curr,
              generatedSql: generated_sql,
              sqlValidation: validation,
            }));
          },
          onExecution: ({ execution, python_analysis }) => {
            updateAssistant((curr) => ({
              ...curr,
              execution,
              pythonAnalysis: python_analysis,
            }));
          },
          onChart: (chart) => {
            updateAssistant((curr) => ({
              ...curr,
              chartConfig: chart,
            }));
          },
          onInsights: (insights) => {
            updateAssistant((curr) => ({
              ...curr,
              insights,
            }));
          },
          onDelta: (text) => {
            updateAssistant((curr) => ({
              ...curr,
              content: curr.content + text,
            }));
          },
          onDone: (result) => {
            updateAssistant((curr) => ({
              ...curr,
              content: result.answer || curr.content,
              generatedSql: result.generated_sql ?? curr.generatedSql,
              sqlValidation: result.sql_validation ?? curr.sqlValidation,
              execution: result.execution ?? curr.execution,
              pythonAnalysis: result.python_analysis ?? curr.pythonAnalysis,
              chartConfig: result.chart_config ?? curr.chartConfig,
              insights: result.insights ?? curr.insights,
              workflowTrace: result.workflow_trace ?? curr.workflowTrace,
              isStreaming: false,
            }));
            if (result.conversationId) {
              setActiveConversationId(result.conversationId);
            }
          },
          onError: (errPayload) => {
            setError(errPayload.message);
            updateAssistant((curr) => ({
              ...curr,
              content: curr.content || `Analysis interrupted: ${errPayload.message}`,
              isStreaming: false,
            }));
          },
        }
      );

      await refreshHistory();
    } catch (err) {
      const msg =
        err instanceof ApiClientError ? err.message : 'Unable to complete AI analysis.';
      setError(msg);
      updateAssistant((curr) => ({
        ...curr,
        content: msg,
        isStreaming: false,
      }));
    } finally {
      setIsStreaming(false);
      window.setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
    }
  };

  const runMultiAgentTask = async (taskText: string, approved: boolean) => {
    if (!selectedDatasetId) return;
    setError(null);
    setIsStreaming(true);

    const assistantId = `ma-${Date.now()}`;
    if (!approved) {
      setMessages((prev) => [
        ...prev,
        { id: `user-${Date.now()}`, role: 'user', content: taskText },
      ]);
    }
    setMessages((prev) => [
      ...prev,
      { id: assistantId, role: 'assistant', content: 'Coordinating multi-agent pipeline...', isStreaming: true },
    ]);

    try {
      const res = await apiClient.runMultiAgent({
        datasetId: selectedDatasetId,
        task: taskText,
        requireApproval: true,
        approved,
      });
      const data = res.data;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                content: data.answer,
                generatedSql: data.generated_sql ?? null,
                execution: data.execution ?? null,
                pythonAnalysis: data.python_analysis,
                chartConfig: data.chart_config ?? null,
                insights: data.insights ?? null,
                agentTrace: data.agent_trace,
                requiresApproval: data.requires_approval,
                approvalPrompt: data.approval_prompt ?? null,
                originalTask: taskText,
                isStreaming: false,
              }
            : m
        )
      );
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Multi-agent execution failed.';
      setError(msg);
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, content: msg, isStreaming: false } : m))
      );
    } finally {
      setIsStreaming(false);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (orchestratorMode === 'multi_agent') {
      const text = question.trim();
      if (!text) return;
      setQuestion('');
      void runMultiAgentTask(text, false);
      return;
    }
    void submitQuestion(question);
  };

  const handleRunPythonStats = async () => {
    if (!selectedDatasetId || isRunningStats) return;
    setIsRunningStats(true);
    setError(null);
    try {
      const res = await apiClient.runAiAnalyze(selectedDatasetId);
      const data = res.data;
      setMessages((prev) => [
        ...prev,
        {
          id: `stats-${Date.now()}`,
          role: 'assistant',
          content: `Computed Pandas & NumPy statistical analysis for "${selectedDataset?.name ?? 'Dataset'}".`,
          pythonAnalysis: data.python_analysis,
          chartConfig: data.chart_config ?? null,
          insights: data.insights ?? null,
        },
      ]);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to run statistical analysis.');
    } finally {
      setIsRunningStats(false);
    }
  };

  const handleExportAnalysis = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      dataset: selectedDataset
        ? { id: selectedDataset.id, name: selectedDataset.name, file: selectedDataset.original_filename }
        : null,
      conversationId: activeConversationId ?? null,
      messages,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `datalens-analysis-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-950/70 dark:text-brand-400">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                AI Analyst Workspace
              </h2>
              {capabilities && (
                <Badge variant={capabilities.llm_configured ? 'success' : 'warning'}>
                  {capabilities.llm_configured
                    ? `${capabilities.llm_provider?.toUpperCase()} (${capabilities.llm_model})`
                    : 'LLM Key Not Configured'}
                </Badge>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              LangGraph Text-to-SQL + DuckDB read-only execution + Pandas/NumPy insights
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-800 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setOrchestratorMode('sql_chat')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                orchestratorMode === 'sql_chat' ? 'bg-brand-600 text-white' : 'text-slate-500'
              }`}
            >
              SQL Chat
            </button>
            <button
              type="button"
              onClick={() => setOrchestratorMode('multi_agent')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                orchestratorMode === 'multi_agent' ? 'bg-brand-600 text-white' : 'text-slate-500'
              }`}
            >
              Multi-Agent
            </button>
          </div>
          {selectedDatasetId && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleRunPythonStats()}
              isLoading={isRunningStats}
              leftIcon={<Activity className="h-3.5 w-3.5" />}
            >
              Run Python Stats
            </Button>
          )}
          {messages.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={handleExportAnalysis}
              leftIcon={<Download className="h-3.5 w-3.5" />}
            >
              Export Analysis
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            onClick={handleNewChat}
            leftIcon={<MessageSquarePlus className="h-3.5 w-3.5" />}
          >
            New Chat
          </Button>
        </div>
      </div>

      {capabilities && !capabilities.llm_configured && (
        <ErrorState
          title="LLM Provider API Key Required for Natural-Language Chat"
          message={`Configure LLM_PROVIDER (${capabilities.llm_provider ?? 'gemini'}) and LLM_PROVIDER_API_KEY in your .env file and restart the FastAPI service. You can still run Pandas/NumPy statistical profiling with "Run Python Stats".`}
          compact
        />
      )}

      {error && <ErrorState title="AI Analysis Error" message={error} compact />}

      {isInitializing ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Skeleton className="h-96 lg:col-span-3" />
          <Skeleton className="h-96 lg:col-span-9" />
        </div>
      ) : datasets.length === 0 ? (
        <Card>
          <CardContent className="p-8">
            <EmptyState
              icon={<Database className="h-6 w-6" />}
              title="No datasets available to analyze"
              description="Upload a CSV or Excel dataset first to start asking natural-language questions."
              action={
                <Link to="/upload">
                  <Button size="sm" leftIcon={<UploadCloud className="h-4 w-4" />}>
                    Upload Dataset
                  </Button>
                </Link>
              }
            />
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Panel: Dataset Context + Conversation History */}
          <div className="space-y-4 lg:col-span-3">
            <Card>
              <CardHeader className="py-3">
                <CardTitle className="text-sm">Dataset Context</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 pt-3">
                <select
                  aria-label="Select dataset"
                  value={selectedDatasetId}
                  onChange={(e) => handleDatasetChange(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-brand-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {datasets.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      {ds.name} ({formatNumber(ds.row_count)} rows)
                    </option>
                  ))}
                </select>

                {selectedDataset && (
                  <div className="space-y-1.5 rounded-lg bg-slate-50 p-3 text-xs text-slate-600 dark:bg-slate-900 dark:text-slate-400">
                    <p className="truncate font-medium text-slate-800 dark:text-slate-200">
                      {selectedDataset.original_filename}
                    </p>
                    <p>
                      {formatNumber(selectedDataset.row_count)} rows ×{' '}
                      {formatNumber(selectedDataset.column_count)} columns
                    </p>
                    <p>
                      {selectedDataset.numerical_columns_count} numerical •{' '}
                      {selectedDataset.categorical_columns_count} categorical
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="py-3">
                <div className="flex items-center gap-2">
                  <History className="h-4 w-4 text-slate-500" />
                  <CardTitle className="text-sm">Conversation History</CardTitle>
                </div>
              </CardHeader>
              <CardContent className="max-h-96 space-y-1.5 overflow-y-auto p-3">
                {history.length === 0 ? (
                  <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                    No saved conversations yet.
                  </p>
                ) : (
                  history.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void handleSelectConversation(item.id)}
                      className={`w-full rounded-lg border p-2.5 text-left transition-colors ${
                        activeConversationId === item.id
                          ? 'border-brand-500 bg-brand-50/60 dark:border-brand-500 dark:bg-brand-950/30'
                          : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {item.title}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {item.dataset_name} • {item.message_count} msgs
                      </p>
                      <p className="mt-0.5 text-[10px] text-slate-400">
                        {formatRelativeDate(item.updated_at)}
                      </p>
                    </button>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          {/* Right Panel: Chat, SQL, Charts, Results, Insights */}
          <div className="flex flex-col space-y-4 lg:col-span-9">
            <Card className="flex flex-1 flex-col">
              <CardHeader className="py-3">
                <div>
                  <CardTitle className="text-sm">
                    {selectedDataset ? `Analyzing: ${selectedDataset.name}` : 'Select a Dataset'}
                  </CardTitle>
                  <CardDescription>
                    Ask questions in plain English; follow-ups retain conversation context
                  </CardDescription>
                </div>
              </CardHeader>

              <CardContent className="flex-1 space-y-6 p-5">
                {isLoadingHistory ? (
                  <div className="space-y-4">
                    <Skeleton className="h-16 w-2/3" />
                    <Skeleton className="h-48 w-full" />
                  </div>
                ) : messages.length === 0 ? (
                  <div className="space-y-5 py-6">
                    <div className="text-center">
                      <Bot className="mx-auto h-9 w-9 text-brand-500" />
                      <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
                        Ask anything about your dataset
                      </h3>
                      <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                        Questions are validated, translated into read-only DuckDB SELECT queries,
                        verified by Pandas &amp; NumPy, and visualized automatically.
                      </p>
                    </div>

                    {suggestedQuestions.length > 0 && (
                      <div className="mx-auto max-w-2xl">
                        <p className="mb-2 text-center text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Suggested Questions
                        </p>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {suggestedQuestions.map((sq) => (
                            <button
                              key={sq}
                              type="button"
                              onClick={() => void submitQuestion(sq)}
                              className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left text-xs font-medium text-slate-700 transition-colors hover:border-brand-400 hover:bg-brand-50/40 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300 dark:hover:border-brand-500"
                            >
                              {sq}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-6">
                    {messages.map((msg) => (
                      <div key={msg.id} className="space-y-4">
                        {msg.role === 'user' ? (
                          <div className="flex items-start justify-end gap-3">
                            <div className="max-w-2xl rounded-2xl rounded-tr-sm bg-brand-600 px-4 py-2.5 text-sm text-white shadow-sm">
                              {msg.content}
                            </div>
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                              <User className="h-4 w-4" />
                            </div>
                          </div>
                        ) : (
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
                                {/* LangGraph Workflow Stage Trace */}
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

                                {/* Multi-Agent Execution Trace */}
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
                                      onClick={() => void runMultiAgentTask(msg.originalTask!, true)}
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
                        )}
                      </div>
                    ))}
                    <div ref={bottomRef} />
                  </div>
                )}
              </CardContent>

              {/* Input Footer */}
              <form
                onSubmit={handleFormSubmit}
                className="border-t border-slate-200 p-4 dark:border-slate-800"
              >
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={question}
                    disabled={isStreaming || !selectedDatasetId}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder={
                      messages.length > 0
                        ? 'Ask a follow-up question...'
                        : 'Ask a question about this dataset (e.g., Compare revenue by category)...'
                    }
                    className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <Button
                    type="submit"
                    isLoading={isStreaming}
                    disabled={!question.trim() || !selectedDatasetId || isStreaming}
                    leftIcon={<Send className="h-4 w-4" />}
                  >
                    Ask AI
                  </Button>
                </div>
              </form>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
