import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError, formatPaise, gigssyWebApi } from "../api/client";
import MARK from "../assets/logo-mark.png";
import WORDMARK from "../assets/wordmark.png";
import { orderKind, receiptRows, receiptState } from "./payments/logic";

/** One payment as a page to print or save as PDF: the browser's print window does both. */
export function ReceiptPage() {
  const { paymentId = "" } = useParams();
  const navigate = useNavigate();
  const receipt = useQuery({
    queryKey: ["admin", "receipt", paymentId],
    queryFn: () => gigssyWebApi.paymentReceipt(paymentId),
  });

  if (receipt.isPending) return <p className="panel-line">Loading the receipt…</p>;
  if (receipt.isError) {
    const gone = receipt.error instanceof ApiError && receipt.error.status === 404;
    return (
      <div role="alert" className="panel-line">
        <p>{gone ? "There is no payment with this address." : "Can't load the receipt."}</p>
        <button type="button" className="btn btn-outline" onClick={() => void receipt.refetch()}>
          Try again
        </button>{" "}
        <Link to="/admin/orders">All orders</Link>
      </div>
    );
  }
  const r = receipt.data;
  return (
    <div style={{ display: "grid", gap: "1rem", maxWidth: 560 }}>
      <div className="no-print" style={{ display: "flex", justifyContent: "space-between", gap: "1rem" }}>
        <button type="button" className="btn btn-outline" onClick={() => void navigate(-1)}>
          <ArrowLeft size={16} aria-hidden /> Back
        </button>
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>
          <Printer size={16} aria-hidden /> Print or save as PDF
        </button>
      </div>
      <article className="panel receipt" aria-label="Payment receipt">
        <header>
          <img src={MARK} alt="" width={36} height={36} />
          <img src={WORDMARK} alt="Gigssy" height={20} />
          <strong>{receiptState(r)}</strong>
        </header>
        <h1>Payment receipt</h1>
        <p>{r.gig_title ? `${orderKind(r.kind)} · ${r.gig_title}` : orderKind(r.kind)}</p>
        <p className="receipt-amount mono">{formatPaise(r.amount_paise)}</p>
        <dl>
          {receiptRows(r).map((row, i) => (
            <div key={i}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
        <footer>A copy of what Gigssy recorded. Not a tax invoice.</footer>
      </article>
    </div>
  );
}
