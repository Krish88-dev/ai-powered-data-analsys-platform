import { Router } from 'express';
import { requireRole, workspaceAuthMiddleware } from '../middlewares/workspaceAuth.js';
import { getMonitoringMetrics } from '../services/telemetry.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const monitoringRouter = Router();

monitoringRouter.use(workspaceAuthMiddleware);

monitoringRouter.get(
  '/metrics',
  requireRole('admin', 'analyst'),
  asyncHandler(async (_req, res) => {
    const metrics = await getMonitoringMetrics();
    return sendSuccess(res, metrics, 200);
  })
);

monitoringRouter.get(
  '/evaluation',
  requireRole('admin', 'analyst'),
  asyncHandler(async (_req, res) => {
    const benchmarks = [
      {
        suite: 'Text-to-SQL & Security AST Guardrails',
        cases: 11,
        coverage: ['Aggregation', 'Ranking', 'Category Comparison', 'Time-Series', 'Missing Data', 'SQL Injection Block', '25k Row Cap'],
      },
      {
        suite: 'ML Anomaly Detection (Scikit-learn)',
        cases: 3,
        coverage: ['Isolation Forest', 'Local Outlier Factor', 'Z-Score'],
      },
      {
        suite: 'Predictive Modeling (No-Leakage Split)',
        cases: 3,
        coverage: ['Linear Regression (MAE/RMSE/R²)', 'Random Forest Regression', 'ARIMA Forecast + 95% CI'],
      },
      {
        suite: 'Multi-Agent LangGraph System',
        cases: 3,
        coverage: ['Conditional Routing', 'Human Approval Gate', 'Error Recovery'],
      },
    ];
    return sendSuccess(res, { benchmarks }, 200);
  })
);

