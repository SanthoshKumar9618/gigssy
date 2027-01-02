import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import { translate } from "../i18n";
import { type MyPayment, paymentHeadline, paymentRows, stateName } from "./money";

/** Builds made before expo-print was added don't have it: they share the receipt as text. */
export const canSavePdf = (): boolean => requireOptionalNativeModule("ExpoPrint") !== null;

const SAFE: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** A gig's title is typed by a person: it must never become part of the page's code. */
const safe = (text: string): string => text.replace(/[&<>"']/g, (c) => SAFE[c]!);

/** The receipt as a page, with the same rows as the screen. */
export function receiptHtml(p: MyPayment): string {
  const head = paymentHeadline(p);
  const rows = paymentRows(p)
    .map((r) => `<tr><td>${safe(r.label)}</td><td class="v">${safe(r.value)}</td></tr>`)
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Gigssy ${safe(p.reference ?? "")}</title><style>
@page{margin:18mm}body{font-family:sans-serif;color:#16213e;font-size:14px}
.brand{font-size:26px;font-weight:800;color:#0b3d91}h1{font-size:18px;margin:24px 0 4px}
.amount{font-size:32px;margin:12px 0 4px}table{width:100%;border-collapse:collapse;margin-top:20px}
td{padding:10px 0;border-top:1px solid #ddd;vertical-align:top}.v{text-align:right;font-weight:600}
.small{color:#555;font-size:12px;margin-top:24px}</style></head><body>
<div class="brand">Gigssy</div><h1>${safe(translate("money.receiptTitle"))}</h1><div>${safe(head.title)}</div>
<div class="amount">${safe(head.amount)}</div><div>${safe(stateName(head.status))}</div>
<table>${rows}</table><p class="small">${safe(translate("money.notInvoice"))}</p></body></html>`;
}

/** Opens the phone's print window, where "Save as PDF" keeps the file. */
export async function saveReceiptPdf(p: MyPayment): Promise<void> {
  // Loaded only after canSavePdf: on a build without it the package fails in its first lines.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- see above
  const { printAsync } = require("expo-print") as typeof import("expo-print");
  try {
    await printAsync({ html: receiptHtml(p) });
  } catch (err) {
    if (Platform.OS !== "ios") throw err; // an iPhone also says "failed" when the window is closed
  }
}
