import { BrowserRouter, Routes, Route } from 'react-router-dom';
import Navbar from '../components/common/Navbar';
import HomePage from '../pages/HomePage';
import DashboardPage from '../pages/DashboardPage';
import ReportsPage from '../pages/ReportsPage';
import ResearchReportsPage from '../pages/ResearchReportsPage';
import ReportCoralPage from '../pages/ReportCoralPage';
import SpeciesCatalogPage from '../pages/SpeciesCatalogPage';
import SpeciesDetailPage from '../pages/SpeciesDetailPage';
import ProtectedRoute from '../components/common/ProtectedRoute';
import LoginPage from '../pages/LoginPage';
import RegisterPage from '../pages/RegisterPage';
import ForgotPasswordPage from '../pages/ForgotPasswordPage';
import ResetPasswordPage from '../pages/ResetPasswordPage';
import NotFoundPage from '../pages/NotFoundPage';
import ScannerPage from '../pages/ScannerPage';

export default function AppRoutes() {
  return (
    <BrowserRouter>
      <Navbar />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/reports/density" element={<ReportsPage />} />
        <Route path="/scanner" element={<ScannerPage />} />
        <Route
          path="/reports/research"
          element={
            <ProtectedRoute>
              <ResearchReportsPage />
            </ProtectedRoute>
          }
        />
        <Route path="/species" element={<SpeciesCatalogPage />} />
        <Route path="/species/:aphiaId" element={<SpeciesDetailPage />} />
        <Route
          path="/report-coral"
          element={
            <ProtectedRoute>
              <ReportCoralPage />
            </ProtectedRoute>
          }
        />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
}
