import { Download } from "lucide-react";
import { useLanguage } from "./i18n";
import { playStoreUrl } from "./playStore";

/** A real link to Google Play, or plain text while there is nothing to open. */
export function DownloadButton({ short = false }: { short?: boolean }) {
  const { t } = useLanguage();
  const url = playStoreUrl();
  if (!url) return <span className="ps-soon">{t("Coming soon on Google Play")}</span>;
  return (
    <a className="ps-btn" href={url} target="_blank" rel="noopener noreferrer">
      <Download size={18} aria-hidden />
      {t(short ? "Get the app" : "Get the app on Google Play")}
    </a>
  );
}
