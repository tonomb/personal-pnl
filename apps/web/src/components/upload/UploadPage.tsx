import { Link, useNavigate } from "@tanstack/react-router";
import Papa from "papaparse";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ColumnMapper } from "@/components/upload/ColumnMapper";
import { DropZone } from "@/components/upload/DropZone";
import { RawPreviewPanel } from "@/components/upload/RawPreviewPanel";
import { SheetSelector } from "@/components/upload/SheetSelector";
import { getSheetNames, getSheetPreviewRows, xlsxToCsvString } from "@/lib/xlsx";
import { trpc } from "@/lib/trpc";

import type { RejectedRow, RejectionReason, StatementRow } from "@pnl/statement";
import type { ColumnMapping, TransactionType } from "@pnl/types";

// ---------------------------------------------------------------------------
// File status discriminated union
// ---------------------------------------------------------------------------

type FileStatus =
  | { phase: "parsing" }
  | {
      phase: "mapping";
      headers: string[];
      rawRows: StatementRow[];
      suggestedMapping?: ColumnMapping;
    }
  | {
      phase: "ready";
      headers: string[];
      rows: StatementRow[];
      mapping: ColumnMapping;
      accountId: string;
      signConvention?: TransactionType;
    }
  | { phase: "uploading" }
  | { phase: "done"; inserted: number; duplicates: number; rejected: RejectedRow[] }
  | { phase: "error"; message: string };

/** One dropped file. `fileMap` keys these by a per-file ID, since two banks can both export "statement.xlsx". */
interface FileEntry {
  name: string;
  status: FileStatus;
}

/** A workbook waiting for the user to pick its sheet and header row. */
interface PendingWorkbook {
  id: string;
  file: File;
  sheetNames: string[];
  buffer: ArrayBuffer;
  getPreviewRows: (sheetName: string) => string[][];
}

const BADGE_LABELS: Record<FileStatus["phase"], string> = {
  parsing: "Parsing…",
  mapping: "Needs mapping",
  ready: "Ready",
  uploading: "Uploading…",
  done: "Done",
  error: "Error"
};

const BADGE_VARIANTS: Record<FileStatus["phase"], "default" | "secondary" | "destructive" | "outline"> = {
  parsing: "secondary",
  mapping: "outline",
  ready: "default",
  uploading: "secondary",
  done: "default",
  error: "destructive"
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * The rows exactly as the upload sends them: one text cell per header. Drops
 * anything the parser adds beyond the headers and fills cells missing from
 * short lines, so every row is a plain header → text record.
 */
function toStatementRows(rawRows: StatementRow[], headers: string[]): StatementRow[] {
  return rawRows.map((row) => Object.fromEntries(headers.map((h) => [h, row[h] ?? ""])));
}

const REJECTION_LABELS: Record<RejectionReason, string> = {
  "invalid-date": "invalid date",
  "missing-description": "missing description",
  "invalid-amount": "invalid amount",
  "ambiguous-amount": "both Debit and Credit filled"
};

function RejectedRows({ fileName, rejected }: { fileName: string; rejected: RejectedRow[] }) {
  if (rejected.length === 0) return null;
  return (
    <div className="space-y-1 text-xs">
      <p className="text-destructive">
        {rejected.length} {rejected.length === 1 ? "row" : "rows"} not imported (row 1 is the first row under the
        header):
      </p>
      <ul aria-label={`Rejected rows in ${fileName}`} className="text-muted-foreground list-inside list-disc">
        {rejected.map(({ row, reason }) => (
          <li key={row}>
            Row {row}: {REJECTION_LABELS[reason]}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------

export function UploadPage() {
  const [fileMap, setFileMap] = useState<Map<string, FileEntry>>(new Map());
  // Workbooks are configured one at a time; the head of the queue gets the picker.
  const [workbookQueue, setWorkbookQueue] = useState<PendingWorkbook[]>([]);
  const currentWorkbook = workbookQueue[0] ?? null;
  const nextFileId = useRef(0);
  const [lastUsedAccountId, setLastUsedAccountId] = useState<string | null>(null);
  const uploadMutation = trpc.transactions.upload.useMutation();
  const utils = trpc.useUtils();
  const navigate = useNavigate();
  const { data: accountsData } = trpc.accounts.list.useQuery();
  // Sign conventions answered in this session but not uploaded yet, so a second
  // file for the same account isn't asked the same question.
  const [pendingSignConventions, setPendingSignConventions] = useState<Map<string, TransactionType>>(new Map());
  const allAccounts = (accountsData ?? []).map((a) => ({
    ...a,
    positiveAmountType: a.positiveAmountType ?? pendingSignConventions.get(a.id) ?? null
  }));

  function addFile(id: string, name: string) {
    setFileMap((prev) => new Map(prev).set(id, { name, status: { phase: "parsing" } }));
  }

  function updateFile(id: string, status: FileStatus | undefined) {
    setFileMap((prev) => {
      const entry = prev.get(id);
      if (!entry) return prev;
      const next = new Map(prev);
      if (status === undefined) {
        next.delete(id);
      } else {
        next.set(id, { ...entry, status });
      }
      return next;
    });
  }

  function dequeueWorkbook(id: string) {
    setWorkbookQueue((prev) => prev.filter((w) => w.id !== id));
  }

  async function applyParsedRows(id: string, data: Array<Record<string, string>>, headers: string[]) {
    let suggestedMapping: ColumnMapping | undefined;
    try {
      suggestedMapping = (await utils.transactions.getMapping.fetch({ headers }, { staleTime: 0 })) ?? undefined;
    } catch {
      // worker not reachable — treat the layout as new
    }

    updateFile(id, { phase: "mapping", headers, rawRows: data, suggestedMapping });
  }

  async function parseCsvAndContinue(id: string, csvStringOrFile: string | File, file: File) {
    let parsed: { data: Array<Record<string, string>>; headers: string[] };
    try {
      parsed = await new Promise((resolve, reject) => {
        Papa.parse<Record<string, string>>(csvStringOrFile as string, {
          header: true,
          skipEmptyLines: true,
          complete: ({ data, meta }) => resolve({ data, headers: meta.fields ?? [] }),
          error: reject
        });
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to parse";
      updateFile(id, { phase: "error", message });
      toast.error(`"${file.name}": ${message}`);
      return;
    }
    await applyParsedRows(id, parsed.data, parsed.headers);
  }

  async function processFile(file: File) {
    const id = `file-${nextFileId.current++}`;
    addFile(id, file.name);

    const ext = file.name.split(".").pop()?.toLowerCase();

    if (ext === "xlsx" || ext === "xls") {
      let buffer: ArrayBuffer;
      try {
        buffer = await file.arrayBuffer();
      } catch (err) {
        const message = err instanceof Error ? err.message : "Could not read file";
        updateFile(id, { phase: "error", message });
        toast.error(`"${file.name}": ${message}`);
        return;
      }

      let sheetNames: string[];
      try {
        sheetNames = getSheetNames(buffer);
      } catch {
        const message = "Could not read Excel file. It may be malformed or password-protected.";
        updateFile(id, { phase: "error", message });
        toast.error(`"${file.name}": ${message}`);
        return;
      }

      if (sheetNames.length === 0) {
        const message = "The Excel file contains no sheets.";
        updateFile(id, { phase: "error", message });
        toast.error(`"${file.name}": ${message}`);
        return;
      }

      // Always ask for options so the user can set the header row. Queue rather
      // than replace, so dropping several workbooks asks about each in turn.
      setWorkbookQueue((prev) => [
        ...prev,
        {
          id,
          file,
          sheetNames,
          buffer,
          getPreviewRows: (sheetName) => getSheetPreviewRows(buffer, sheetName)
        }
      ]);
      return;
    } else {
      await parseCsvAndContinue(id, file, file);
    }
  }

  async function handleSheetSelect(sheetName: string, headerRow: number) {
    if (!currentWorkbook) return;
    const { id, file, buffer } = currentWorkbook;
    dequeueWorkbook(id);

    let csvString: string;
    try {
      csvString = xlsxToCsvString(buffer, sheetName, headerRow);
    } catch {
      const message = "Could not read Excel file. It may be malformed or password-protected.";
      updateFile(id, { phase: "error", message });
      toast.error(`"${file.name}": ${message}`);
      return;
    }

    await parseCsvAndContinue(id, csvString, file);
  }

  async function handleFiles(dropped: File[]) {
    for (const file of dropped) {
      await processFile(file);
    }
  }

  function handleMappingConfirm(
    id: string,
    mapping: ColumnMapping,
    accountId: string,
    signConvention?: TransactionType
  ) {
    const entry = fileMap.get(id);
    if (entry?.status.phase !== "mapping") return;
    const { status } = entry;

    updateFile(id, {
      phase: "ready",
      headers: status.headers,
      rows: toStatementRows(status.rawRows, status.headers),
      mapping,
      accountId,
      signConvention
    });
    if (signConvention) {
      setPendingSignConventions((prev) => new Map(prev).set(accountId, signConvention));
    }
    setLastUsedAccountId(accountId);
  }

  async function handleUploadAll() {
    let uploaded = 0;
    let failed = 0;
    let rejectedRows = 0;

    for (const [id, { name: fileName, status }] of fileMap.entries()) {
      if (status.phase !== "ready") continue;
      updateFile(id, { phase: "uploading" });
      try {
        const result = await uploadMutation.mutateAsync({
          accountId: status.accountId,
          fileName,
          headers: status.headers,
          rows: status.rows,
          mapping: status.mapping,
          signConvention: status.signConvention
        });
        updateFile(id, {
          phase: "done",
          inserted: result.inserted,
          duplicates: result.duplicates,
          rejected: result.rejected
        });
        uploaded++;
        rejectedRows += result.rejected.length;
        toast(
          `"${fileName}": inserted ${result.inserted}, skipped ${result.duplicates} duplicates, rejected ${result.rejected.length}`
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : "Upload failed";
        updateFile(id, { phase: "error", message });
        toast.error(`"${fileName}": ${message}`);
        failed++;
      }
    }

    // Categorizing is the next step, so go there as soon as every file landed.
    // A failure or a rejected row keeps us here: they only show on this page.
    if (uploaded === 0 || failed > 0 || rejectedRows > 0) return;

    // The transaction list has a 30s staleTime; without this the page we are
    // about to open could render a cached list that predates the upload.
    await utils.transactions.invalidate();
    // The upload may have just stored an account's sign convention.
    await utils.accounts.list.invalidate();
    await navigate({ to: "/categorize" });
  }

  const hasReady = [...fileMap.values()].some((e) => e.status.phase === "ready");

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-8">
      <div>
        <h1 className="text-2xl font-bold">Upload</h1>
        <p className="text-muted-foreground">Upload one or more bank statement CSV or XLSX files.</p>
      </div>

      {allAccounts.length === 0 && (
        <p className="text-muted-foreground text-sm">
          No accounts configured.{" "}
          <Link to="/accounts" className="underline hover:text-foreground">
            Add one first →
          </Link>{" "}
          — you can still upload files, but you'll need an account before you can confirm mapping.
        </p>
      )}

      <DropZone onFiles={handleFiles} />

      {currentWorkbook && (
        <SheetSelector
          key={currentWorkbook.id}
          fileName={currentWorkbook.file.name}
          sheetNames={currentWorkbook.sheetNames}
          getPreviewRows={currentWorkbook.getPreviewRows}
          onSelect={handleSheetSelect}
          onCancel={() => {
            updateFile(currentWorkbook.id, undefined);
            dequeueWorkbook(currentWorkbook.id);
          }}
        />
      )}

      {fileMap.size > 0 && (
        <ul className="space-y-4" aria-live="polite" aria-label="File upload status">
          {[...fileMap.entries()].map(([id, { name, status }]) => (
            <li key={id} className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm">{name}</span>
                <Badge variant={BADGE_VARIANTS[status.phase]}>{BADGE_LABELS[status.phase]}</Badge>
                {status.phase === "done" && (
                  <span className="text-muted-foreground text-xs">
                    {`${status.inserted} inserted · ${status.duplicates} duplicates · ${status.rejected.length} rejected`}
                  </span>
                )}
                {status.phase === "error" && <span className="text-destructive text-xs">{status.message}</span>}
              </div>

              {status.phase === "done" && <RejectedRows fileName={name} rejected={status.rejected} />}

              {status.phase === "mapping" && (
                <>
                  <RawPreviewPanel headers={status.headers} rawRows={status.rawRows} />
                  <ColumnMapper
                    fileName={name}
                    headers={status.headers}
                    previewRows={status.rawRows.slice(0, 5).map((row) => status.headers.map((h) => row[h] ?? ""))}
                    accounts={allAccounts}
                    initialAccountId={lastUsedAccountId}
                    initialMapping={status.suggestedMapping}
                    onConfirm={(mapping, accountId, signConvention) =>
                      handleMappingConfirm(id, mapping, accountId, signConvention)
                    }
                    onCancel={() => updateFile(id, undefined)}
                  />
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {hasReady && (
        <Button onClick={handleUploadAll} disabled={uploadMutation.isPending}>
          Upload All
        </Button>
      )}
    </main>
  );
}
