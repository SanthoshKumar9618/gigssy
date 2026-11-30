import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AdminLayout, PublicLayout } from "./components/Layout";
import { AuthProvider } from "./auth/AuthContext";
import { AdminDashboardPage } from "./pages/AdminDashboardPage";
import { AdminLoginPage } from "./pages/AdminLoginPage";
import { KycQueuePage } from "./pages/KycQueuePage";
import { LandingPage } from "./pages/LandingPage";
import { PaymentsRefundsPage } from "./pages/PaymentsRefundsPage";
import { ReportsModerationPage } from "./pages/ReportsModerationPage";
import { SafetyPrivacyPage } from "./pages/SafetyPrivacyPage";

const queryClient = new QueryClient();

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<PublicLayout />}>
            <Route path="/" element={<LandingPage />} />
            <Route path="/safety" element={<SafetyPrivacyPage />} />
          </Route>
          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<AdminDashboardPage />} />
            <Route path="kyc" element={<KycQueuePage />} />
            <Route path="reports" element={<ReportsModerationPage />} />
            <Route path="payments" element={<PaymentsRefundsPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
