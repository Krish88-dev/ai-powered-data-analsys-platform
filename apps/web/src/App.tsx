import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from './components/layout/AppLayout';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { AccountPage } from './pages/AccountPage';
import { AiAnalystPage } from './pages/AiAnalystPage';
import { DashboardBuilderPage } from './pages/DashboardBuilderPage';
import { DatasetDetailPage } from './pages/DatasetDetailPage';
import { DatasetHistoryPage } from './pages/DatasetHistoryPage';
import { MlLabPage } from './pages/MlLabPage';
import { MonitoringPage } from './pages/MonitoringPage';
import { OverviewPage } from './pages/OverviewPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { UploadDatasetPage } from './pages/UploadDatasetPage';

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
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
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
