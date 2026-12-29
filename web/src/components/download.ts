/** Saves a CSV from the browser. The BOM makes Excel read ₹ and Kannada names as UTF-8. */
export function downloadCsv(name: string, csv: string) {
  downloadFile(name, new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
}

export function downloadFile(name: string, content: Blob) {
  const url = URL.createObjectURL(content);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
