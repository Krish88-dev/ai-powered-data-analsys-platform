import { Router } from 'express';
import { aiRouter } from './ai.routes.js';
import { analyticsRouter } from './analytics.routes.js';
import { authRouter } from './auth.routes.js';
import { dashboardsRouter } from './dashboards.routes.js';
import { datasetsRouter } from './datasets.routes.js';
import { healthRouter } from './health.routes.js';
import { mlRouter } from './ml.routes.js';
import { monitoringRouter } from './monitoring.routes.js';
import { reportsRouter } from './reports.routes.js';

export const apiV1Router = Router();

apiV1Router.use('/health', healthRouter);
apiV1Router.use('/auth', authRouter);
apiV1Router.use('/datasets', datasetsRouter);
apiV1Router.use('/analytics', analyticsRouter);
apiV1Router.use('/reports', reportsRouter);
apiV1Router.use('/dashboards', dashboardsRouter);
apiV1Router.use('/monitoring', monitoringRouter);
apiV1Router.use('/ai', aiRouter);
apiV1Router.use('/', mlRouter);
