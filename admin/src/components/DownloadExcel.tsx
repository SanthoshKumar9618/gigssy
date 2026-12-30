import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { ApiError, gigssyWebApi } from "../api/client";
import type { ExcelFilter, ExcelKind } from "../api/types";
import { downloadFile } from "./download";

function describeError(err: unknown): string {
  if (!(err instanceof ApiError)) return "Can't reach the Gigssy API. Nothing was downloaded.";
  if (err.status === 403) return "Only admins can download reports.";
  return `${err.message}.`;
}

/** Asks the server for the file, saves it, and says how many rows it has. */
export function DownloadExcel({
  kind,
  filter,
  label,
  primary = false,
  disabled = false,
}: {
  kind: ExcelKind;
  filter: ExcelFilter;
  label: string;
  primary?: boolean;
  disabled?: boolean;
}) {
  const save = useMutation({
    mutationFn: () => gigssyWebApi.downloadExcel(kind, filter),
    onSuccess: (file) => downloadFile(file.name, file.content),
  });
  return (
    <span className="excel-download">
      <button
        type="button"
        className={primary ? "btn btn-primary" : "btn btn-outline"}
        disabled={disabled || save.isPending}
        onClick={() => save.mutate()}
      >
        <Download size={16} /> {save.isPending ? "Preparing…" : label}
      </button>
      {save.isError && <span role="alert">{describeError(save.error)}</span>}
      {save.isSuccess && (
        <span role="status">
          {save.data.rows === 0 ? "Saved, but nothing matched: the file is empty." : `Saved ${save.data.rows.toLocaleString("en-IN")} rows.`}
        </span>
      )}
    </span>
  );
}
