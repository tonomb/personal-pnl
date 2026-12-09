import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockNavigate = vi.fn();

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, ...props }: any) => (
    <a href={String(to)} {...props}>
      {children}
    </a>
  ),
  useNavigate: () => mockNavigate
}));

const mockMutateAsync = vi.fn();
const mockInvalidate = vi.fn();
const mockGetMappingFetch = vi.fn();

vi.mock("@/lib/trpc", () => ({
  trpc: {
    transactions: {
      upload: {
        useMutation: () => ({ mutateAsync: mockMutateAsync, isPending: false })
      }
    },
    accounts: {
      list: {
        useQuery: () => ({ data: ACCOUNTS })
      }
    },
    useUtils: () => ({
      transactions: {
        getMapping: { fetch: mockGetMappingFetch },
        invalidate: mockInvalidate
      },
      accounts: {
        list: { invalidate: vi.fn() }
      }
    })
  }
}));

import { UploadPage } from "./UploadPage";

import type { AccountWithBenefits } from "@pnl/types";

const ACCOUNTS: AccountWithBenefits[] = [
  {
    id: "acc-1",
    name: "Checking",
    institution: "Bank",
    type: "CHECKING",
    currency: "MXN",
    last4: "1234",
    color: "#3b82f6",
    positiveAmountType: null,
    createdAt: "2024-01-01T00:00:00.000Z",
    benefits: []
  }
];

const CSV = "Date,Desc,Amt\n2024-01-01,Coffee,-4.50\n";

function makeCsvFile(name = "bank.csv", content = CSV) {
  return new File([content], name, { type: "text/csv" });
}

/** Drops a CSV, maps its columns, and picks an account — leaving the file "Ready". */
async function dropAndMap(
  user: ReturnType<typeof userEvent.setup>,
  file: File,
  positiveAmounts: "DEBIT" | "CREDIT" = "CREDIT"
) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  await user.upload(input, [file]);

  await screen.findByRole("combobox", { name: /^date$/i });
  await user.selectOptions(screen.getByRole("combobox", { name: /^date$/i }), "Date");
  await user.selectOptions(screen.getByRole("combobox", { name: /^description$/i }), "Desc");
  await user.selectOptions(screen.getByRole("combobox", { name: /^amount$/i }), "Amt");
  await user.click(screen.getByRole("combobox", { name: /account/i }));
  await user.click(await screen.findByRole("option", { name: /checking/i }));
  await user.selectOptions(screen.getByRole("combobox", { name: /positive amounts are/i }), positiveAmounts);
  await user.click(screen.getByRole("button", { name: /confirm mapping/i }));
}

describe("UploadPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMappingFetch.mockResolvedValue(null);
    mockMutateAsync.mockResolvedValue({ inserted: 1, duplicates: 0 });
  });

  it("redirects to categorize once every file uploads", async () => {
    const user = userEvent.setup();
    render(<UploadPage />);

    await dropAndMap(user, makeCsvFile());
    await user.click(await screen.findByRole("button", { name: /upload all/i }));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: "/categorize" }));
  });

  it("invalidates the cached transaction list before redirecting", async () => {
    const user = userEvent.setup();
    render(<UploadPage />);

    await dropAndMap(user, makeCsvFile());
    await user.click(await screen.findByRole("button", { name: /upload all/i }));

    await waitFor(() => expect(mockInvalidate).toHaveBeenCalled());
    expect(mockInvalidate.mock.invocationCallOrder[0]!).toBeLessThan(mockNavigate.mock.invocationCallOrder[0]!);
  });

  it("stays on the page when the upload fails", async () => {
    mockMutateAsync.mockRejectedValue(new Error("Worker unreachable"));
    const user = userEvent.setup();
    render(<UploadPage />);

    await dropAndMap(user, makeCsvFile());
    await user.click(await screen.findByRole("button", { name: /upload all/i }));

    expect(await screen.findByText("Worker unreachable")).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("does not redirect before the user uploads anything", async () => {
    const user = userEvent.setup();
    render(<UploadPage />);

    await dropAndMap(user, makeCsvFile());

    expect(screen.getByRole("button", { name: /upload all/i })).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("uploads identical rows in one file as separate transactions", async () => {
    const user = userEvent.setup();
    render(<UploadPage />);

    const csv = "Date,Desc,Amt\n2026-01-30,PASE SANTA FE,11.00\n2026-01-30,PASE SANTA FE,11.00\n";
    await dropAndMap(user, makeCsvFile("tolls.csv", csv));
    await user.click(await screen.findByRole("button", { name: /upload all/i }));

    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalled());
    const { transactions } = mockMutateAsync.mock.calls[0]![0];
    expect(transactions).toHaveLength(2);
    expect(transactions[0].id).not.toBe(transactions[1].id);
  });

  it("looks up a saved mapping by the file's headers and sends headers with the chosen mapping", async () => {
    const user = userEvent.setup();
    render(<UploadPage />);

    await dropAndMap(user, makeCsvFile());
    await user.click(await screen.findByRole("button", { name: /upload all/i }));

    expect(mockGetMappingFetch).toHaveBeenCalledWith({ headers: ["Date", "Desc", "Amt"] }, expect.anything());
    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalled());
    const input = mockMutateAsync.mock.calls[0]![0];
    expect(input.headers).toEqual(["Date", "Desc", "Amt"]);
    expect(input.mapping).toEqual({ kind: "amount", date: "Date", description: "Desc", amount: "Amt" });
  });

  it("reads a file with a saved Debit / Credit mapping through its Debit and Credit columns", async () => {
    mockGetMappingFetch.mockResolvedValue({
      kind: "debit-credit",
      date: "Date",
      description: "Desc",
      debit: "Out",
      credit: "In"
    });
    const user = userEvent.setup();
    render(<UploadPage />);

    const csv = "Date,Desc,Out,In\n2026-01-30,UBER EATS,350.72,\n2026-01-31,PAYROLL,,1000.00\n";
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, [makeCsvFile("bbva.csv", csv)]);
    await screen.findByRole("combobox", { name: /^debit$/i });
    await user.click(screen.getByRole("combobox", { name: /account/i }));
    await user.click(await screen.findByRole("option", { name: /checking/i }));
    await user.click(screen.getByRole("button", { name: /confirm mapping/i }));
    await user.click(await screen.findByRole("button", { name: /upload all/i }));

    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalled());
    const sent = mockMutateAsync.mock.calls[0]![0];
    expect(sent.mapping.kind).toBe("debit-credit");
    expect(sent.positiveAmountType).toBeUndefined();
    expect(sent.transactions.map((t: { type: string; amount: number }) => [t.type, t.amount])).toEqual([
      ["DEBIT", 350.72],
      ["CREDIT", 1000]
    ]);
  });

  it("shows each file's rejected rows with reason and row number, and uploads only the readable rows", async () => {
    const user = userEvent.setup();
    render(<UploadPage />);

    const csv = [
      "Date,Desc,Amt",
      "2026-01-30,UBER EATS,350.72",
      "Saldo inicial,,5000.00",
      "2026-01-31,,12.00",
      "2026-01-31,OXXO,",
      "2026-01-31,OXXO,0.00"
    ].join("\n");
    await dropAndMap(user, makeCsvFile("bank.csv", csv));

    const rejected = await screen.findByRole("list", { name: /rejected rows in bank\.csv/i });
    expect(Array.from(rejected.querySelectorAll("li"), (li) => li.textContent)).toEqual([
      "Row 2: invalid date",
      "Row 3: missing description",
      "Row 4: invalid amount",
      "Row 5: invalid amount"
    ]);

    await user.click(screen.getByRole("button", { name: /upload all/i }));
    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalled());
    const { transactions } = mockMutateAsync.mock.calls[0]![0];
    expect(transactions.map((t: { description: string; amount: number }) => [t.description, t.amount])).toEqual([
      ["UBER EATS", 350.72]
    ]);
    expect(await screen.findByRole("list", { name: /rejected rows in bank\.csv/i })).toBeInTheDocument();
  });

  it("types amounts by the sign convention answered for the account and sends it to be saved", async () => {
    const user = userEvent.setup();
    render(<UploadPage />);

    const csv = "Date,Desc,Amt\n2026-01-30,UBER EATS,350.72\n2026-01-29,GRACIAS POR SU PAGO,-44317.81\n";
    await dropAndMap(user, makeCsvFile("amex.csv", csv), "DEBIT");
    await user.click(await screen.findByRole("button", { name: /upload all/i }));

    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalled());
    const input = mockMutateAsync.mock.calls[0]![0];
    expect(input.positiveAmountType).toBe("DEBIT");
    expect(input.transactions.map((t: { type: string }) => t.type)).toEqual(["DEBIT", "CREDIT"]);
  });
});
