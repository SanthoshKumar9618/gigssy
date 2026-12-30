import { Download } from "lucide-react";
import { Link } from "react-router";
import type { ExcelKind } from "../api/types";

/** From a list to its Excel report, with the list's status already chosen. Admins only. */
export function ExcelLink({ report, status }: { report: ExcelKind; status?: string }) {
  return (
    <Link className="btn btn-outline" to={`/admin/excel?${new URLSearchParams({ report, ...(status ? { status } : {}) })}`}>
      <Download size={16} /> Excel
    </Link>
  );
}
