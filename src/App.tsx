import React, { useEffect, useRef } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { announceSystemReady } from './utils/voiceFeedback';

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Terjadi kesalahan antarmuka.' };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-screen bg-navy-950 flex items-center justify-center p-6 text-slate-200">
          <div className="max-w-md w-full surface-card p-6 space-y-3 text-center">
            <h2 className="text-base font-bold text-rose-300">Terjadi Kesalahan Tampilan</h2>
            <p className="text-xs text-slate-400 break-words">{this.state.message}</p>
            <button
              className="btn-primary text-xs mx-auto"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.hash = '#/';
              }}
            >
              Kembali ke Dashboard
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
import { useAppStore } from './store/appStore';
import { Layout } from './components/Layout';
import { ToastContainer } from './components/ui';
import { SetupWizardPage } from './pages/SetupWizardPage';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { FaceAttendancePage } from './pages/FaceAttendancePage';
import { EmployeesPage } from './pages/EmployeesPage';
import { AttendanceHistoryPage } from './pages/AttendanceHistoryPage';
import { WorkSchedulesPage } from './pages/WorkSchedulesPage';
import { LeaveManagementPage } from './pages/LeaveManagementPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';

export default function App() {
  const { auth, authLoading, loadAuth, loadKioskConfig } = useAppStore();
  const announcedBootRef = useRef(false);

  useEffect(() => {
    void loadAuth();
    void loadKioskConfig();
  }, [loadAuth, loadKioskConfig]);

  useEffect(() => {
    if (!authLoading && auth && !announcedBootRef.current) {
      announcedBootRef.current = true;
      announceSystemReady();
    }
  }, [auth, authLoading]);

  if (authLoading || !auth) {
    return (
      <div className="h-screen w-screen bg-navy-950 flex items-center justify-center text-slate-300 gap-3">
        <Loader2 className="w-6 h-6 animate-spin text-brand-cyan" />
        <span className="text-sm font-medium">Memuat Wildan Face Attendance...</span>
      </div>
    );
  }

  // First-run administrator setup wizard (mandatory, no default password)
  if (auth.needsSetup) {
    return (
      <>
        <SetupWizardPage />
        <ToastContainer />
      </>
    );
  }

  return (
    <AppErrorBoundary>
      <Routes>
        <Route
          path="/login"
          element={auth.authenticated ? <Navigate to="/" replace /> : <LoginPage />}
        />
        <Route
          path="/kiosk"
          element={<FaceAttendancePage standalone />}
        />
        <Route
          path="/"
          element={auth.authenticated ? <Layout /> : <Navigate to="/login" replace />}
        >
          <Route index element={<DashboardPage />} />
          <Route path="attendance" element={<FaceAttendancePage />} />
          <Route path="employees" element={<EmployeesPage />} />
          <Route path="history" element={<AttendanceHistoryPage />} />
          <Route path="schedules" element={<WorkSchedulesPage />} />
          <Route path="leave" element={<LeaveManagementPage />} />
          <Route path="reports" element={<ReportsPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
        <Route path="*" element={<Navigate to={auth.authenticated ? '/' : '/login'} replace />} />
      </Routes>
      <ToastContainer />
    </AppErrorBoundary>
  );
}
