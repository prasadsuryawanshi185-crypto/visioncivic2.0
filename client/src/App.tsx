import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider } from './context/AuthContext';
import { LanguageProvider } from './context/LanguageContext';
import { Layout } from './components/Layout';
import { ErrorBoundary } from './components/ErrorBoundary';

const LandingPage = lazy(() => import('./pages/LandingPage').then((m) => ({ default: m.LandingPage })));
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const ReportPage = lazy(() => import('./pages/ReportPage').then((m) => ({ default: m.ReportPage })));
const MapPage = lazy(() => import('./pages/MapPage').then((m) => ({ default: m.MapPage })));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const IssueDetailPage = lazy(() => import('./pages/IssueDetailPage').then((m) => ({ default: m.IssueDetailPage })));
const IntelligencePage = lazy(() => import('./pages/IntelligencePage').then((m) => ({ default: m.IntelligencePage })));
const MonsoonPage = lazy(() => import('./pages/MonsoonPage').then((m) => ({ default: m.MonsoonPage })));
const WardsPage = lazy(() => import('./pages/WardsPage').then((m) => ({ default: m.WardsPage })));
const EmergencyPage = lazy(() => import('./pages/EmergencyPage').then((m) => ({ default: m.EmergencyPage })));
const CopilotPage = lazy(() => import('./pages/CopilotPage').then((m) => ({ default: m.CopilotPage })));
const ContractorPage = lazy(() => import('./pages/ContractorPage').then((m) => ({ default: m.ContractorPage })));
const CitizenPage = lazy(() => import('./pages/CitizenPage').then((m) => ({ default: m.CitizenPage })));
const PublicDashboardPage = lazy(() =>
  import('./pages/PublicDashboardPage').then((m) => ({ default: m.PublicDashboardPage }))
);
const SlaPage = lazy(() => import('./pages/SlaPage').then((m) => ({ default: m.SlaPage })));
const MasterIncidentsPage = lazy(() =>
  import('./pages/MasterIncidentsPage').then((m) => ({ default: m.MasterIncidentsPage }))
);
const ContractorPerformancePage = lazy(() =>
  import('./pages/ContractorPerformancePage').then((m) => ({ default: m.ContractorPerformancePage }))
);
const VerificationCenterPage = lazy(() =>
  import('./pages/VerificationCenterPage').then((m) => ({ default: m.VerificationCenterPage }))
);
const ImpactAnalyticsPage = lazy(() =>
  import('./pages/ImpactAnalyticsPage').then((m) => ({ default: m.ImpactAnalyticsPage }))
);

const PageLoader = () => (
  <div className="py-20 text-center text-sm text-slate-500 dark:text-slate-400">
    Loading module...
  </div>
);

export const App: React.FC = () => {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <AuthProvider>
          <BrowserRouter>
            <Layout>
              <ErrorBoundary>
                <Suspense fallback={<PageLoader />}>
                  <Routes>
                    <Route path="/" element={<LandingPage />} />
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/report" element={<ReportPage />} />
                    <Route path="/map" element={<MapPage />} />
                    <Route path="/dashboard" element={<DashboardPage />} />
                    <Route path="/issues/:id" element={<IssueDetailPage />} />
                    <Route path="/intelligence" element={<IntelligencePage />} />
                    <Route path="/monsoon" element={<MonsoonPage />} />
                    <Route path="/wards" element={<WardsPage />} />
                    <Route path="/emergency" element={<EmergencyPage />} />
                    <Route path="/copilot" element={<CopilotPage />} />
                    <Route path="/contractor" element={<ContractorPage />} />
                    <Route path="/citizen" element={<CitizenPage />} />
                    <Route path="/public" element={<PublicDashboardPage />} />
                    <Route path="/sla" element={<SlaPage />} />
                    <Route path="/master-incidents" element={<MasterIncidentsPage />} />
                    <Route path="/contractor-performance" element={<ContractorPerformancePage />} />
                    <Route path="/verification-center" element={<VerificationCenterPage />} />
                    <Route path="/impact-analytics" element={<ImpactAnalyticsPage />} />
                    <Route path="*" element={<LandingPage />} />
                  </Routes>
                </Suspense>
              </ErrorBoundary>
            </Layout>
          </BrowserRouter>
        </AuthProvider>
      </LanguageProvider>
    </ThemeProvider>
  );
};

export default App;
