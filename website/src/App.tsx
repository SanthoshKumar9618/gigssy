import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { HelpPage } from "./HelpPage";
import { HomePage } from "./HomePage";
import { DeleteAccountPage } from "./legal/DeleteAccountPage";
import { PrivacyPage } from "./legal/PrivacyPage";
import { TermsPage } from "./legal/TermsPage";
import { PricingPage } from "./PricingPage";
import { PublicLayout } from "./PublicLayout";
import { RefundsPage } from "./RefundsPage";
import { SafetyPrivacyPage } from "./SafetyPrivacyPage";

const queryClient = new QueryClient();

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route element={<PublicLayout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/pricing" element={<PricingPage />} />
            <Route path="/safety" element={<SafetyPrivacyPage />} />
            <Route path="/help" element={<HelpPage />} />
            <Route path="/refunds" element={<RefundsPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/delete-account" element={<DeleteAccountPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
