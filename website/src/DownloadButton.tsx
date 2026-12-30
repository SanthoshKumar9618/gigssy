import { Download } from "lucide-react";
import { playStoreUrl } from "./playStore";

/** A real link to Google Play, or plain text while there is nothing to open. */
export function DownloadButton({ short = false }: { short?: boolean }) {
  const url = playStoreUrl();
  if (!url) return <span className="ps-soon">Coming soon on Google Play</span>;
  return (
    <a className="ps-btn" href={url} target="_blank" rel="noopener noreferrer">
      <Download size={18} aria-hidden />
      {short ? "Get the app" : "Get the app on Google Play"}
    </a>
  );
}
