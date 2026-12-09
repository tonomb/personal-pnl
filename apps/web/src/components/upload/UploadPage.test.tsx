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

/** Drops a CSV and maps its columns to the account, leaving the file "Ready". Answers the Sign Convention if asked. */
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
  const signConvention = screen.queryByRole("combobox", { name: /positive amounts are/i });
  if (signConvention) await user.selectOptions(signConvention, positiveAmounts);
  await user.click(screen.getByRole("button", { name: /confirm mapping/i }));
}

describe("UploadPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMappingFetch.mockResolvedValue(null);
    mockMutateAsync.mockResolvedValue({ inserted: 1, duplicates: 0, rejected: [] });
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

  it("sends the file's headers, raw rows and mapping, not Transactions", async () => {
    const user = userEvent.setup();
    render(<UploadPage />);

    const csv = "Date,Desc,Amt\n2026-01-30,PASE SANTA FE,11.00\n2026-01-30,PASE SANTA FE,11.00\n";
    await dropAndMap(user, makeCsvFile("tolls.csv", csv));
    await user.click(await screen.findByRole("button", { name: /upload all/i }));

    expect(mockGetMappingFetch).toHaveBeenCalledWith({ headers: ["Date", "Desc", "Amt"] }, expect.anything());
    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalled());
    expect(mockMutateAsync.mock.calls[0]![0]).toEqual({
      accountId: "acc-1",
      fileName: "tolls.csv",
      headers: ["Date", "Desc", "Amt"],
      rows: [
        { Date: "2026-01-30", Desc: "PASE SANTA FE", Amt: "11.00" },
        { Date: "2026-01-30", Desc: "PASE SANTA FE", Amt: "11.00" }
      ],
      mapping: { kind: "amount", date: "Date", description: "Desc", amount: "Amt" },
      signConvention: "CREDIT"
    });
  });

  it("sends a saved Debit / Credit mapping without a Sign Convention", async () => {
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
    expect(sent.mapping).toEqual({
      kind: "debit-credit",
      date: "Date",
      description: "Desc",
      debit: "Out",
      credit: "In"
    });
    expect(sent.signConvention).toBeUndefined();
    expect(sent.rows).toEqual([
      { Date: "2026-01-30", Desc: "UBER EATS", Out: "350.72", In: "" },
      { Date: "2026-01-31", Desc: "PAYROLL", Out: "", In: "1000.00" }
    ]);
  });

  it("shows each file's inserted, duplicates and rejected counts, and the reason for each rejected row", async () => {
    mockMutateAsync.mockResolvedValue({
      inserted: 1,
      duplicates: 2,
      rejected: [
        { row: 2, reason: "invalid-date" },
        { row: 3, reason: "missing-description" },
        { row: 4, reason: "invalid-amount" },
        { row: 5, reason: "ambiguous-amount" }
      ]
    });
    const user = userEvent.setup();
    render(<UploadPage />);

    await dropAndMap(user, makeCsvFile());
    await user.click(await screen.findByRole("button", { name: /upload all/i }));

    expect(await screen.findByText("1 inserted · 2 duplicates · 4 rejected")).toBeInTheDocument();
    const rejected = screen.getByRole("list", { name: /rejected rows in bank\.csv/i });
    expect(Array.from(rejected.querySelectorAll("li"), (li) => li.textContent)).toEqual([
      "Row 2: invalid date",
      "Row 3: missing description",
      "Row 4: invalid amount",
      "Row 5: both Debit and Credit filled"
    ]);
    // Stays here so the rejected rows can be read.
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("asks the Sign Convention once per new Account in a batch and sends it with every file", async () => {
    const user = userEvent.setup();
    render(<UploadPage />);

    await dropAndMap(user, makeCsvFile("january.csv"), "DEBIT");

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, [makeCsvFile("february.csv")]);
    await screen.findByRole("combobox", { name: /^date$/i });
    await user.selectOptions(screen.getByRole("combobox", { name: /^date$/i }), "Date");
    await user.selectOptions(screen.getByRole("combobox", { name: /^description$/i }), "Desc");
    await user.selectOptions(screen.getByRole("combobox", { name: /^amount$/i }), "Amt");
    expect(screen.queryByRole("combobox", { name: /positive amounts are/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /confirm mapping/i }));
    await user.click(await screen.findByRole("button", { name: /upload all/i }));

    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalledTimes(2));
    expect(mockMutateAsync.mock.calls.map(([sent]) => [sent.fileName, sent.signConvention])).toEqual([
      ["january.csv", "DEBIT"],
      ["february.csv", "DEBIT"]
    ]);
  });
});
