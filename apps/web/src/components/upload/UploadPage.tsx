import { Link, useNavigate } from "@tanstack/react-router";
import Papa from "papaparse";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ColumnMapper } from "@/components/upload/ColumnMapper";
import { DropZone } from "@/components/upload/DropZone";
import { RawPreviewPanel } from "@/components/upload/RawPreviewPanel";
import { SheetSelector } from "@/components/upload/SheetSelector";
import { getSheetNames, getSheetPreviewRows, xlsxToCsvString } from "@/lib/xlsx";
import { trpc } from "@/lib/trpc";
import { centsToAmount } from "@pnl/money";
import { readStatement } from "@pnl/statement";

import type { RejectedRow, RejectionReason } from "@pnl/statement";
import type { ColumnMapping, TransactionType, TransactionUpload } from "@pnl/types";

// ---------------------------------------------------------------------------
// File status discriminated union
// ---------------------------------------------------------------------------

type FileStatus =
  | { phase: "parsing" }
  | {
      phase: "mapping";
      headers: string[];
      rawRows: Array<Record<string, string>>;
      suggestedMapping?: ColumnMapping;
    }
  | {
      phase: "ready";
      transactions: TransactionUpload[];
      rejected: RejectedRow[];
      headers: string[];
      mapping: ColumnMapping;
      accountId: string;
      positiveAmountType?: TransactionType;
    }
  | { phase: "uploading"; rejected: RejectedRow[] }
  | { phase: "done"; inserted: number; duplicates: number; rejected: RejectedRow[] }
  | { phase: "error"; message: string };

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

function buildTransactions(
  rawRows: Array<Record<string, string>>,
  mapping: ColumnMapping,
  sourceFile: string,
  accountId: string,
  positiveAmountType?: TransactionType
): { transactions: TransactionUpload[]; rejected: RejectedRow[] } {
  const { transactions, rejected } = readStatement({
    rows: rawRows,
    mapping,
    signConvention: positiveAmountType,
    account: { id: accountId }
  });
  const createdAt = new Date().toISOString();

  return {
    transactions: transactions.map((t) => {
      const amount = centsToAmount(t.amountCents);
      return {
        id: transactionId(t.date, t.description, amount, t.occurrence),
        date: t.date,
        description: t.description,
        amount,
        type: t.type,
        accountId,
        sourceFile,
        rawRow: JSON.stringify(t.rawRow),
        createdAt
      };
    }),
    rejected
  };
}

// Today's Transaction id: a hash of date, description, amount and occurrence.
// LAG-138 replaces it with a natural key enforced by the database (ADR-0005);
// until then it must hash exactly as before, so already-stored ids stay valid.
function transactionId(date: string, description: string, amount: number, occurrence: number): string {
  const key = `${date}|${description}|${amount}`;
  const s = occurrence > 1 ? `${key}|${occurrence}` : key;
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(36);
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
  const [fileMap, setFileMap] = useState<Map<string, FileStatus>>(new Map());
  const [sheetPicker, setSheetPicker] = useState<{
    file: File;
    sheetNames: string[];
    buffer: ArrayBuffer;
    getPreviewRows: (sheetName: string) => string[][];
  } | null>(null);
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

  function updateFile(name: string, status: FileStatus | undefined) {
    setFileMap((prev) => {
      const next = new Map(prev);
      if (status === undefined) {
        next.delete(name);
      } else {
        next.set(name, status);
      }
      return next;
    });
  }

  async function applyParsedRows(file: File, data: Array<Record<string, string>>, headers: string[]) {
    let suggestedMapping: ColumnMapping | undefined;
    try {
      suggestedMapping = (await utils.transactions.getMapping.fetch({ headers }, { staleTime: 0 })) ?? undefined;
    } catch {
      // worker not reachable — treat the layout as new
    }

    updateFile(file.name, { phase: "mapping", headers, rawRows: data, suggestedMapping });
  }

  async function parseCsvAndContinue(csvStringOrFile: string | File, file: File) {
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
      updateFile(file.name, { phase: "error", message });
      toast.error(`"${file.name}": ${message}`);
      return;
    }
    await applyParsedRows(file, parsed.data, parsed.headers);
  }

  async function processFile(file: File) {
    updateFile(file.name, { phase: "parsing" });

    const ext = file.name.split(".").pop()?.toLowerCase();

    if (ext === "xlsx" || ext === "xls") {
      let buffer: ArrayBuffer;
      try {
        buffer = await file.arrayBuffer();
      } catch (err) {
        const message = err instanceof Error ? err.message : "Could not read file";
        updateFile(file.name, { phase: "error", message });
        toast.error(`"${file.name}": ${message}`);
        return;
      }

      let sheetNames: string[];
      try {
        sheetNames = getSheetNames(buffer);
      } catch {
        const message = "Could not read Excel file. It may be malformed or password-protected.";
        updateFile(file.name, { phase: "error", message });
        toast.error(`"${file.name}": ${message}`);
        return;
      }

      if (sheetNames.length === 0) {
        const message = "The Excel file contains no sheets.";
        updateFile(file.name, { phase: "error", message });
        toast.error(`"${file.name}": ${message}`);
        return;
      }

      // Always show SheetSelector so the user can set the header row
      setSheetPicker({
        file,
        sheetNames,
        buffer,
        getPreviewRows: (sheetName) => getSheetPreviewRows(buffer, sheetName)
      });
      return;
    } else {
      await parseCsvAndContinue(file, file);
    }
  }

  async function handleSheetSelect(sheetName: string, headerRow: number) {
    if (!sheetPicker) return;
    const { file, buffer } = sheetPicker;
    setSheetPicker(null);

    let csvString: string;
    try {
      csvString = xlsxToCsvString(buffer, sheetName, headerRow);
    } catch {
      const message = "Could not read Excel file. It may be malformed or password-protected.";
      updateFile(file.name, { phase: "error", message });
      toast.error(`"${file.name}": ${message}`);
      return;
    }

    await parseCsvAndContinue(csvString, file);
  }

  async function handleFiles(dropped: File[]) {
    for (const file of dropped) {
      await processFile(file);
    }
  }

  function handleMappingConfirm(
    fileName: string,
    mapping: ColumnMapping,
    accountId: string,
    positiveAmountType?: TransactionType
  ) {
    const status = fileMap.get(fileName);
    if (status?.phase !== "mapping") return;

    const { transactions: txs, rejected } = buildTransactions(
      status.rawRows,
      mapping,
      fileName,
      accountId,
      positiveAmountType
    );
    updateFile(fileName, {
      phase: "ready",
      transactions: txs,
      rejected,
      headers: status.headers,
      mapping,
      accountId,
      positiveAmountType
    });
    if (positiveAmountType) {
      setPendingSignConventions((prev) => new Map(prev).set(accountId, positiveAmountType));
    }
    setLastUsedAccountId(accountId);
  }

  async function handleUploadAll() {
    let uploaded = 0;
    let failed = 0;

    for (const [fileName, status] of fileMap.entries()) {
      if (status.phase !== "ready") continue;
      updateFile(fileName, { phase: "uploading", rejected: status.rejected });
      try {
        const result = await uploadMutation.mutateAsync({
          transactions: status.transactions,
          sourceFile: fileName,
          headers: status.headers,
          mapping: status.mapping,
          accountId: status.accountId,
          positiveAmountType: status.positiveAmountType
        });
        updateFile(fileName, {
          phase: "done",
          inserted: result.inserted,
          duplicates: result.duplicates,
          rejected: status.rejected
        });
        uploaded++;
        toast(`"${fileName}": inserted ${result.inserted}, skipped ${result.duplicates} duplicates`);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Upload failed";
        updateFile(fileName, { phase: "error", message });
        toast.error(`"${fileName}": ${message}`);
        failed++;
      }
    }

    // Categorizing is the next step, so go there as soon as every file landed.
    // A failure keeps us here — the error only shows on this page.
    if (uploaded === 0 || failed > 0) return;

    // The transaction list has a 30s staleTime; without this the page we are
    // about to open could render a cached list that predates the upload.
    await utils.transactions.invalidate();
    // The upload may have just stored an account's sign convention.
    await utils.accounts.list.invalidate();
    await navigate({ to: "/categorize" });
  }

  const hasReady = [...fileMap.values()].some((s) => s.phase === "ready");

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

      {sheetPicker && (
        <SheetSelector
          sheetNames={sheetPicker.sheetNames}
          getPreviewRows={sheetPicker.getPreviewRows}
          onSelect={handleSheetSelect}
          onCancel={() => {
            updateFile(sheetPicker.file.name, undefined);
            setSheetPicker(null);
          }}
        />
      )}

      {fileMap.size > 0 && (
        <ul className="space-y-4" aria-live="polite" aria-label="File upload status">
          {[...fileMap.entries()].map(([name, status]) => (
            <li key={name} className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm">{name}</span>
                <Badge variant={BADGE_VARIANTS[status.phase]}>{BADGE_LABELS[status.phase]}</Badge>
                {status.phase === "done" && (
                  <span className="text-muted-foreground text-xs">
                    {status.inserted} inserted · {status.duplicates} duplicates
                  </span>
                )}
                {status.phase === "error" && <span className="text-destructive text-xs">{status.message}</span>}
              </div>

              {(status.phase === "ready" || status.phase === "uploading" || status.phase === "done") && (
                <RejectedRows fileName={name} rejected={status.rejected} />
              )}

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
                    onConfirm={(mapping, accountId, positiveAmountType) =>
                      handleMappingConfirm(name, mapping, accountId, positiveAmountType)
                    }
                    onCancel={() => updateFile(name, undefined)}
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
