import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from './components/layout/AppLayout';
import { LoadingState } from './components/ui/LoadingState';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { OverviewPage } from './pages/OverviewPage';

const AccountPage = lazy(() => import('./pages/AccountPage').then((m) => ({ default: m.AccountPage })));
const AiAnalystPage = lazy(() => import('./pages/AiAnalystPage').then((m) => ({ default: m.AiAnalystPage })));
const DashboardBuilderPage = lazy(() =>
  import('./pages/DashboardBuilderPage').then((m) => ({ default: m.DashboardBuilderPage }))
);
const DatasetDetailPage = lazy(() =>
  import('./pages/DatasetDetailPage').then((m) => ({ default: m.DatasetDetailPage }))
);
const DatasetHistoryPage = lazy(() =>
  import('./pages/DatasetHistoryPage').then((m) => ({ default: m.DatasetHistoryPage }))
);
const MlLabPage = lazy(() => import('./pages/MlLabPage').then((m) => ({ default: m.MlLabPage })));
const MonitoringPage = lazy(() =>
  import('./pages/MonitoringPage').then((m) => ({ default: m.MonitoringPage }))
);
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const UploadDatasetPage = lazy(() =>
  import('./pages/UploadDatasetPage').then((m) => ({ default: m.UploadDatasetPage }))
);

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Suspense fallback={<LoadingState message="Loading workspace view..." />}>
            <Routes>
              <Route element={<AppLayout />}>
                <Route path="/" element={<OverviewPage />} />
                <Route path="/upload" element={<UploadDatasetPage />} />
                <Route path="/datasets" element={<DatasetHistoryPage />} />
                <Route path="/datasets/:id" element={<DatasetDetailPage />} />
                <Route path="/ai-analyst" element={<AiAnalystPage />} />
                <Route path="/ml-lab" element={<MlLabPage />} />
                <Route path="/dashboards" element={<DashboardBuilderPage />} />
                <Route path="/reports" element={<ReportsPage />} />
                <Route path="/monitoring" element={<MonitoringPage />} />
                <Route path="/account" element={<AccountPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
