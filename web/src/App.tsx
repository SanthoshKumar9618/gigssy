import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { AdminLayout, PublicLayout } from "./components/Layout";
import { AuthProvider } from "./auth/AuthContext";
import { AdminDashboardPage } from "./pages/AdminDashboardPage";
import { AdminLoginPage } from "./pages/AdminLoginPage";
import { KycQueuePage } from "./pages/KycQueuePage";
import { LandingPage } from "./pages/LandingPage";
import { DeleteAccountPage } from "./pages/legal/DeleteAccountPage";
import { PrivacyPage } from "./pages/legal/PrivacyPage";
import { TermsPage } from "./pages/legal/TermsPage";
import { DeadLettersPage } from "./pages/DeadLettersPage";
import { DeletionsPage } from "./pages/DeletionsPage";
import { AuditLogPage } from "./pages/AuditLogPage";
import { BoostsPage } from "./pages/BoostsPage";
import { FeedbackPage } from "./pages/FeedbackPage";
import { GrowthPage } from "./pages/GrowthPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SignalsPage } from "./pages/SignalsPage";
import { SystemHealthPage } from "./pages/SystemHealthPage";
import { StaffPage } from "./pages/StaffPage";
import { DisputesPage } from "./pages/DisputesPage";
import { NoShowsPage } from "./pages/NoShowsPage";
import { CategoriesPage } from "./pages/CategoriesPage";
import { PlanPage } from "./pages/PlanPage";
import { PricesPage } from "./pages/PricesPage";
import { MetricsPage } from "./pages/MetricsPage";
import { OrdersPage } from "./pages/OrdersPage";
import { PaymentsRefundsPage } from "./pages/PaymentsRefundsPage";
import { PoliceChecksPage } from "./pages/PoliceChecksPage";
import { WebhooksPage } from "./pages/WebhooksPage";
import { ReportsModerationPage } from "./pages/ReportsModerationPage";
import { SafetyPrivacyPage } from "./pages/SafetyPrivacyPage";
import { JobDetailPage } from "./pages/JobDetailPage";
import { JobsPage } from "./pages/JobsPage";
import { UserDetailPage } from "./pages/UserDetailPage";
import { UsersPage } from "./pages/UsersPage";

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
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/delete-account" element={<DeleteAccountPage />} />
          </Route>
          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<AdminDashboardPage />} />
            <Route path="kyc" element={<KycQueuePage />} />
            <Route path="police-checks" element={<PoliceChecksPage />} />
            <Route path="users" element={<UsersPage />} />
            <Route path="users/:userId" element={<UserDetailPage />} />
            <Route path="jobs" element={<JobsPage />} />
            <Route path="jobs/:jobId" element={<JobDetailPage />} />
            <Route path="reports" element={<ReportsModerationPage />} />
            <Route path="disputes" element={<DisputesPage />} />
            <Route path="orders" element={<OrdersPage />} />
            <Route path="payments" element={<PaymentsRefundsPage />} />
            <Route path="webhooks" element={<WebhooksPage />} />
            <Route path="dead-letters" element={<DeadLettersPage />} />
            <Route path="no-shows" element={<NoShowsPage />} />
            <Route path="categories" element={<CategoriesPage />} />
            <Route path="prices" element={<PricesPage />} />
            <Route path="plan" element={<PlanPage />} />
            <Route path="metrics" element={<MetricsPage />} />
            <Route path="staff" element={<StaffPage />} />
            <Route path="audit" element={<AuditLogPage />} />
            <Route path="boosts" element={<BoostsPage />} />
            <Route path="feedback" element={<FeedbackPage />} />
            <Route path="growth" element={<GrowthPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="signals" element={<SignalsPage />} />
            <Route path="health" element={<SystemHealthPage />} />
            <Route path="deletions" element={<DeletionsPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
