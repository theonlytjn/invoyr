"use client";

import { useRef, useState } from "react";
import { UploadIcon, XIcon } from "@/components/icons";

interface Result {
  file: string;
  ok: boolean;
  error?: string;
}

const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";
const MAX_FILES = 10;

/**
 * Drop in receipts or supplier invoices; each becomes an expense waiting in
 * "To review". Files go up in batches of 10 (the route's limit) so a whole
 * folder can be dropped at once.
 */
export default function ScanReceiptsModal({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<Result[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function reset() {
    setFiles([]);
    setResults(null);
    setError(null);
    setProgress(null);
  }

  function addFiles(list: FileList | null) {
    if (!list) return;
    setResults(null);
    setFiles((prev) => [...prev, ...Array.from(list)].slice(0, 100));
  }

  async function upload() {
    if (files.length === 0) return;
    setBusy(true);
    setError(null);
    const all: Result[] = [];
    setProgress({ done: 0, total: files.length });
    for (let i = 0; i < files.length; i += MAX_FILES) {
      const batch = files.slice(i, i + MAX_FILES);
      const form = new FormData();
      batch.forEach((f) => form.append("files", f));
      const res = await fetch("/api/expenses/scan", { method: "POST", body: form });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error ?? "Upload failed. Try again.");
        break;
      }
      all.push(...(body.results as Result[]));
      setProgress({ done: Math.min(i + MAX_FILES, files.length), total: files.length });
    }
    setBusy(false);
    setResults(all);
    setFiles([]);
    if (all.some((r) => r.ok)) onDone();
  }

  const added = results?.filter((r) => r.ok).length ?? 0;
  const failed = results?.filter((r) => !r.ok) ?? [];

  return (
    <>
      <button
        onClick={() => { reset(); setOpen(true); }}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors"
      >
        <UploadIcon size={16} /> Scan receipts
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="scan-title">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => !busy && setOpen(false)} />
          <div className="relative w-full sm:max-w-lg bg-white dark:bg-neutral-900 rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[92dvh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-100 dark:border-neutral-800">
              <h2 id="scan-title" className="text-base font-semibold text-neutral-950 dark:text-neutral-50">Scan receipts</h2>
              <button onClick={() => !busy && setOpen(false)} aria-label="Close" className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300">
                <XIcon size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-sm text-neutral-500 dark:text-neutral-400">
                Upload receipts or supplier invoices as PDFs or photos. We&apos;ll read the supplier, date, total, VAT
                and suggest a category. Each one waits in <strong>To review</strong> until you check and approve it.
              </p>

              <label
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
                className={`flex flex-col items-center justify-center gap-2 w-full px-4 py-8 rounded-xl border-2 border-dashed text-sm cursor-pointer transition-colors ${
                  dragging
                    ? "border-neutral-950 dark:border-neutral-50 bg-neutral-50 dark:bg-neutral-800"
                    : "border-neutral-300 dark:border-neutral-600 text-neutral-500 dark:text-neutral-400 hover:border-neutral-400"
                } ${busy ? "opacity-50 pointer-events-none" : ""}`}
              >
                <UploadIcon size={22} />
                <span className="font-medium text-neutral-700 dark:text-neutral-200">Drop files here or click to choose</span>
                <span className="text-xs">PDF, JPG, PNG or WebP · up to 10 MB each</span>
                <input
                  ref={inputRef}
                  type="file"
                  multiple
                  accept={ACCEPT}
                  className="sr-only"
                  onChange={(e) => { addFiles(e.target.files); if (inputRef.current) inputRef.current.value = ""; }}
                />
              </label>

              {files.length > 0 && (
                <ul className="max-h-40 overflow-y-auto text-sm divide-y divide-neutral-100 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-lg">
                  {files.map((f, i) => (
                    <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-3 px-3 py-2">
                      <span className="truncate text-neutral-700 dark:text-neutral-300">{f.name}</span>
                      {!busy && (
                        <button
                          onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}
                          aria-label={`Remove ${f.name}`}
                          className="text-neutral-400 hover:text-red-500"
                        >
                          <XIcon size={14} />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {progress && busy && (
                <p className="text-sm text-neutral-500" aria-live="polite">
                  Reading receipts… {progress.done} of {progress.total}
                </p>
              )}

              {results && (
                <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3 text-sm space-y-1" aria-live="polite">
                  {added > 0 && (
                    <p className="text-green-700 dark:text-green-400 font-medium">
                      {added} receipt{added === 1 ? "" : "s"} added to To review.
                    </p>
                  )}
                  {failed.map((r) => (
                    <p key={r.file} className="text-red-600 dark:text-red-400">
                      {r.file}: {r.error}
                    </p>
                  ))}
                  {results.filter((r) => r.ok && r.error).map((r) => (
                    <p key={r.file} className="text-amber-700 dark:text-amber-400">
                      {r.file}: added, but {r.error?.toLowerCase()} Fill it in by hand.
                    </p>
                  ))}
                </div>
              )}

              {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

              <div className="flex gap-3">
                <button
                  onClick={upload}
                  disabled={busy || files.length === 0}
                  className="flex-1 rounded-lg bg-neutral-950 dark:bg-neutral-50 px-4 py-2.5 text-sm font-medium text-white dark:text-neutral-950 hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-colors disabled:opacity-50"
                >
                  {busy ? "Reading…" : files.length > 0 ? `Scan ${files.length} file${files.length === 1 ? "" : "s"}` : "Scan"}
                </button>
                <button
                  onClick={() => setOpen(false)}
                  disabled={busy}
                  className="px-4 py-2.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-50"
                >
                  {results ? "Done" : "Cancel"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
