import { toCents } from "@pnl/money";

// Digits with an optional fractional part, or a bare fraction (".5").
const UNSIGNED_NUMBER = /^(\d+(\.\d*)?|\.\d+)$/;

/**
 * A bank-formatted amount cell → signed integer cents (ADR-0001), or null when
 * the cell is blank or unreadable. Accepts a currency symbol, thousands
 * separators, spaces, a leading sign and accounting parentheses: "$1,234.56",
 * "(45.00)", "-$45.00". European formats ("1.234,56") are out of scope.
 */
export function parseAmountCents(raw: string): number | null {
  let s = raw.replace(/[\s$,]/g, "");
  let negative = false;

  if (s.startsWith("(") && s.endsWith(")")) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-") || s.startsWith("+")) {
    negative = negative !== s.startsWith("-");
    s = s.slice(1);
  }
  if (!UNSIGNED_NUMBER.test(s)) return null;

  const cents = toCents(s);
  return negative ? -cents : cents;
}
