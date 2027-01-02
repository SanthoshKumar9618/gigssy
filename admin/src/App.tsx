import { QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { makeQueryClient } from "./api/queryClient";
import { AdminLayout } from "./components/Layout";
import { AuthProvider } from "./auth/AuthContext";
import { AdminDashboardPage } from "./pages/AdminDashboardPage";
import { AdminLoginPage } from "./pages/AdminLoginPage";
import { KycQueuePage } from "./pages/KycQueuePage";
import { DeadLettersPage } from "./pages/DeadLettersPage";
import { AnnouncementsPage } from "./pages/AnnouncementsPage";
import { DecisionsPage } from "./pages/DecisionsPage";
import { ContactChangesPage } from "./pages/ContactChangesPage";
import { DeletionsPage } from "./pages/DeletionsPage";
import { AuditLogPage } from "./pages/AuditLogPage";
import { BoostsPage } from "./pages/BoostsPage";
import { FeedbackPage } from "./pages/FeedbackPage";
import { GrowthPage } from "./pages/GrowthPage";
import { SecondStepPage } from "./pages/SecondStepPage";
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
import { ReceiptPage } from "./pages/ReceiptPage";
import { PaymentsRefundsPage } from "./pages/PaymentsRefundsPage";
import { ExcelReportsPage } from "./pages/ExcelReportsPage";
import { WebhooksPage } from "./pages/WebhooksPage";
import { ReportsModerationPage } from "./pages/ReportsModerationPage";
import { JobDetailPage } from "./pages/JobDetailPage";
import { JobsPage } from "./pages/JobsPage";
import { UserDetailPage } from "./pages/UserDetailPage";
import { UsersPage } from "./pages/UsersPage";

const queryClient = makeQueryClient();

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<AdminDashboardPage />} />
            <Route path="kyc" element={<KycQueuePage />} />
            <Route path="excel" element={<ExcelReportsPage />} />
            <Route path="sign-in-code" element={<SecondStepPage />} />
            <Route path="users" element={<UsersPage />} />
            <Route path="users/:userId" element={<UserDetailPage />} />
            <Route path="jobs" element={<JobsPage />} />
            <Route path="jobs/:jobId" element={<JobDetailPage />} />
            <Route path="reports" element={<ReportsModerationPage />} />
            <Route path="disputes" element={<DisputesPage />} />
            <Route path="orders" element={<OrdersPage />} />
            <Route path="orders/:paymentId/receipt" element={<ReceiptPage />} />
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
            <Route path="announcements" element={<AnnouncementsPage />} />
            <Route path="decisions" element={<DecisionsPage />} />
            <Route path="contact-changes" element={<ContactChangesPage />} />
            <Route path="deletions" element={<DeletionsPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
