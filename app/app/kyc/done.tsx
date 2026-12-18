import { useEffect } from "react";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "../../src/api/queries";
import { LoadingState } from "../../src/ui";
import { useT } from "../../src/i18n";

/**
 * K2: the provider's page sends the person back to gigssy://kyc/done. On Android the link also
 * reaches Expo Router, so it needs a route (else "Unmatched route"). It proves nothing about the
 * result: it only asks the server for the status again and goes back to the KYC screen.
 */
export default function KycDoneScreen() {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();

  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.kyc });
    if (router.canGoBack()) router.back();
    else router.replace("/(auth)/kyc");
  }, [queryClient, router]);

  return <LoadingState label={t("kyc.checking")} />;
}
