import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AccountSelector } from "@/components/accounts/AccountSelector";
import { normalizeDate } from "@pnl/statement";

import type { AccountWithBenefits, ColumnMapping, TransactionType } from "@pnl/types";

type MappingKind = ColumnMapping["kind"];
type MappedField = "date" | "description" | "amount" | "debit" | "credit";
/** The form while the user is still picking columns: any field may be unset. */
type ChosenColumns = Partial<Record<MappedField, string>>;

/** The finished mapping, or null while a column of this kind is still unpicked. */
function finishedMapping(kind: MappingKind, cols: ChosenColumns): ColumnMapping | null {
  const { date, description, amount, debit, credit } = cols;
  if (!date || !description) return null;
  if (kind === "amount") return amount ? { kind, date, description, amount } : null;
  return debit && credit ? { kind, date, description, debit, credit } : null;
}

interface ColumnMapperProps {
  fileName: string;
  headers: string[];
  previewRows: string[][];
  accounts: AccountWithBenefits[];
  initialAccountId?: string | null;
  initialMapping?: ColumnMapping;
  /**
   * `positiveAmountType` is the Type a positive amount gets — the account's
   * stored convention, or the user's answer when the account has none yet.
   * Undefined in Debit / Credit column mode, where the columns decide.
   */
  onConfirm: (mapping: ColumnMapping, accountId: string, positiveAmountType?: TransactionType) => void;
  onCancel: () => void;
}

const POSITIVE_AMOUNT_LABELS: Record<TransactionType, string> = {
  DEBIT: "Money out (charges, withdrawals)",
  CREDIT: "Money in (deposits, payments)"
};

function FieldSelect({
  label,
  value,
  headers,
  onChange
}: {
  label: string;
  value: string | undefined;
  headers: string[];
  onChange: (v: string) => void;
}) {
  const id = label.toLowerCase().replace(/\s+/g, "-");
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <select
        id={id}
        aria-label={label}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus:border-ring focus:ring-2 focus:ring-ring/50"
      >
        <option value="">— select —</option>
        {headers.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
    </div>
  );
}

export function ColumnMapper({
  fileName,
  headers,
  previewRows,
  accounts,
  initialAccountId,
  initialMapping,
  onConfirm,
  onCancel
}: ColumnMapperProps) {
  const [kind, setKind] = useState<MappingKind>(initialMapping?.kind ?? "amount");
  const [cols, setCols] = useState<ChosenColumns>(() => {
    if (!initialMapping) return {};
    const { kind: _kind, ...chosen } = initialMapping;
    return chosen;
  });
  const useDebitCredit = kind === "debit-credit";
  const [accountId, setAccountId] = useState<string | null>(initialAccountId ?? null);
  const [chosenPositiveAmountType, setChosenPositiveAmountType] = useState<TransactionType | undefined>();

  function set(field: MappedField, value: string) {
    setCols((prev) => ({ ...prev, [field]: value || undefined }));
  }

  // A single Amount column needs to know what a positive number means. The
  // account remembers that after its first upload; until then we ask here.
  const account = accounts.find((a) => a.id === accountId);
  const needsSignConvention = !useDebitCredit && Boolean(account);
  const positiveAmountType = needsSignConvention
    ? (account?.positiveAmountType ?? chosenPositiveAmountType)
    : undefined;

  const mapping = finishedMapping(kind, cols);
  const isValid = Boolean(mapping && accountId && (!needsSignConvention || positiveAmountType));

  // Columns to show in preview: only mapped ones
  const previewCols: Array<{ field: string; col: string }> = [
    cols.date ? { field: "Date", col: cols.date } : null,
    cols.description ? { field: "Description", col: cols.description } : null,
    useDebitCredit && cols.debit ? { field: "Debit", col: cols.debit } : null,
    useDebitCredit && cols.credit ? { field: "Credit", col: cols.credit } : null,
    !useDebitCredit && cols.amount ? { field: "Amount", col: cols.amount } : null
  ].filter(Boolean) as Array<{ field: string; col: string }>;

  return (
    <div className="space-y-4 rounded-xl border p-4">
      <p className="text-sm font-medium">
        Map columns for <span className="font-mono">{fileName}</span>
      </p>

      {initialMapping && (
        <p className="text-muted-foreground text-xs">
          Columns auto-filled from a previous upload — pick an account and confirm.
        </p>
      )}

      {/* Account */}
      <div className="flex flex-col gap-1 max-w-xs">
        <label className="text-xs font-medium text-muted-foreground">Account</label>
        <AccountSelector value={accountId} onChange={setAccountId} accounts={accounts} />
      </div>

      {/* Mapping selects */}
      <div className="flex flex-wrap gap-4">
        <FieldSelect label="Date" value={cols.date} headers={headers} onChange={(v) => set("date", v)} />
        <FieldSelect
          label="Description"
          value={cols.description}
          headers={headers}
          onChange={(v) => set("description", v)}
        />
        {useDebitCredit ? (
          <>
            <FieldSelect label="Debit" value={cols.debit} headers={headers} onChange={(v) => set("debit", v)} />
            <FieldSelect label="Credit" value={cols.credit} headers={headers} onChange={(v) => set("credit", v)} />
          </>
        ) : (
          <FieldSelect label="Amount" value={cols.amount} headers={headers} onChange={(v) => set("amount", v)} />
        )}
      </div>

      {/* Toggle debit/credit mode */}
      <button
        type="button"
        onClick={() => {
          setKind(useDebitCredit ? "amount" : "debit-credit");
          setCols(({ date, description }) => ({ date, description }));
        }}
        className="text-xs text-muted-foreground underline underline-offset-2"
      >
        {useDebitCredit ? "Use single Amount column" : "Use separate Debit / Credit columns"}
      </button>

      {/* Sign convention — asked once per account */}
      {needsSignConvention &&
        (account?.positiveAmountType ? (
          <p className="text-muted-foreground text-xs">
            Positive amounts on {account.name} are read as{" "}
            {POSITIVE_AMOUNT_LABELS[account.positiveAmountType].toLowerCase()}.
          </p>
        ) : (
          <div className="flex max-w-xs flex-col gap-1">
            <label htmlFor="positive-amounts" className="text-xs font-medium text-muted-foreground">
              Positive amounts are
            </label>
            <select
              id="positive-amounts"
              aria-label="Positive amounts are"
              value={chosenPositiveAmountType ?? ""}
              onChange={(e) =>
                setChosenPositiveAmountType((e.target.value || undefined) as TransactionType | undefined)
              }
              className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus:border-ring focus:ring-2 focus:ring-ring/50"
            >
              <option value="">— select —</option>
              <option value="DEBIT">{POSITIVE_AMOUNT_LABELS.DEBIT}</option>
              <option value="CREDIT">{POSITIVE_AMOUNT_LABELS.CREDIT}</option>
            </select>
            <p className="text-muted-foreground text-xs">
              Asked once — saved on {account?.name} for every later statement from this account.
            </p>
          </div>
        ))}

      {/* Preview table */}
      {previewCols.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              {previewCols.map(({ field }) => (
                <TableHead key={field}>{field}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {previewRows.map((row, i) => (
              <TableRow key={i}>
                {previewCols.map(({ field, col }) => {
                  const colIndex = headers.indexOf(col);
                  const raw = row[colIndex] ?? "";
                  if (field === "Date") {
                    const normalized = normalizeDate(raw);
                    return (
                      <TableCell key={col}>
                        {normalized ?? (
                          <span className="text-destructive" title={`Cannot parse: "${raw}"`}>
                            {raw}
                          </span>
                        )}
                      </TableCell>
                    );
                  }
                  return <TableCell key={col}>{raw}</TableCell>;
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {/* Actions */}
      <div className="flex gap-2">
        <Button
          disabled={!isValid}
          onClick={() => mapping && accountId && onConfirm(mapping, accountId, positiveAmountType)}
        >
          Confirm mapping
        </Button>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
