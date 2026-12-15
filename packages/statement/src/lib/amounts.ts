import { toCents } from "@pnl/money";

/**
 * The one supported number format: digits, optionally grouped in threes by
 * commas ("1,234,567"), then an optional point with at most 2 decimals; or a
 * bare fraction (".5"). Anything else (a decimal comma, a misplaced comma, a
 * third decimal) can't be read exactly, so it is rejected rather than guessed.
 */
const UNSIGNED_NUMBER = /^(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{0,2})?|\.\d{1,2})$/;

/**
 * A bank-formatted amount cell → signed integer cents (ADR-0001), or null when
 * the cell is blank or can't be read exactly. Accepts a currency symbol, comma
 * thousands separators, spaces, a leading sign and accounting parentheses:
 * "$1,234.56", "(45.00)", "-$45.00". European formats ("1.234,56") and more
 * than 2 decimals are rejected, never misread.
 */
export function parseAmountCents(raw: string): number | null {
  let s = raw.replace(/[\s$]/g, "");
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

  const cents = toCents(s.replace(/,/g, ""));
  return negative ? -cents : cents;
}
