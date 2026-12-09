import { render, screen, waitFor, within } from "@testing-library/react";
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

// Excel parsing is stubbed: an ".xlsx" test file holds CSV text, and "converting" it
// just decodes that text, so each workbook yields its own distinct rows.
vi.mock("@/lib/xlsx", () => ({
  getSheetNames: () => ["Sheet1"],
  getSheetPreviewRows: () => [],
  xlsxToCsvString: (buffer: ArrayBuffer) => new TextDecoder().decode(buffer)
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

function makeXlsxFile(name: string, content = CSV) {
  return new File([content], name, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  });
}

function fileInput() {
  return document.querySelector('input[type="file"]') as HTMLInputElement;
}

/** The status row for each dropped file, in drop order: "name" + badge text. */
function fileRows() {
  return within(screen.getByRole("list", { name: /file upload status/i }))
    .queryAllByRole("listitem")
    .map((li) => li.firstElementChild?.textContent ?? "");
}

function makeCsvFile(name = "bank.csv", content = CSV) {
  return new File([content], name, { type: "text/csv" });
}

/** Drops a CSV, maps its columns, and picks an account — leaving the file "Ready". */
async function dropAndMap(
  user: ReturnType<typeof userEvent.setup>,
  file: File,
  positiveAmounts: "DEBIT" | "CREDIT" = "CREDIT"
) {
  await user.upload(fileInput(), [file]);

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

  describe("dropping several files at once", () => {
    it("asks for each Excel file's import options in turn", async () => {
      const user = userEvent.setup();
      render(<UploadPage />);

      await user.upload(fileInput(), [
        makeXlsxFile("AMEX 2026-11.xlsx"),
        makeXlsxFile("BBVA Credito 2026-11.xlsx"),
        makeXlsxFile("BBVA Debito 2026-11.xlsx")
      ]);

      for (const name of ["AMEX 2026-11.xlsx", "BBVA Credito 2026-11.xlsx", "BBVA Debito 2026-11.xlsx"]) {
        const picker = await screen.findByRole("group", { name: `Import options for ${name}` });
        await user.click(within(picker).getByRole("button", { name: /confirm/i }));
      }

      await waitFor(() =>
        expect(fileRows()).toEqual([
          "AMEX 2026-11.xlsxNeeds mapping",
          "BBVA Credito 2026-11.xlsxNeeds mapping",
          "BBVA Debito 2026-11.xlsxNeeds mapping"
        ])
      );
      expect(screen.queryByRole("group", { name: /import options/i })).not.toBeInTheDocument();
    });

    it("handles a mix of CSV and Excel files", async () => {
      const user = userEvent.setup();
      render(<UploadPage />);

      await user.upload(fileInput(), [makeCsvFile("bank.csv"), makeXlsxFile("card.xlsx")]);

      const picker = await screen.findByRole("group", { name: "Import options for card.xlsx" });
      await user.click(within(picker).getByRole("button", { name: /confirm/i }));

      await waitFor(() => expect(fileRows()).toEqual(["bank.csvNeeds mapping", "card.xlsxNeeds mapping"]));
    });

    it("tracks two files with the same name separately", async () => {
      const user = userEvent.setup();
      render(<UploadPage />);

      await user.upload(fileInput(), [makeXlsxFile("statement.xlsx"), makeXlsxFile("statement.xlsx")]);

      for (let i = 0; i < 2; i++) {
        const picker = await screen.findByRole("group", { name: "Import options for statement.xlsx" });
        await user.click(within(picker).getByRole("button", { name: /confirm/i }));
      }

      await waitFor(() => expect(fileRows()).toEqual(["statement.xlsxNeeds mapping", "statement.xlsxNeeds mapping"]));
    });

    it("cancelling one file's import options leaves the others alone", async () => {
      const user = userEvent.setup();
      render(<UploadPage />);

      await user.upload(fileInput(), [makeXlsxFile("a.xlsx"), makeXlsxFile("b.xlsx"), makeXlsxFile("c.xlsx")]);

      const first = await screen.findByRole("group", { name: "Import options for a.xlsx" });
      await user.click(within(first).getByRole("button", { name: /confirm/i }));
      const second = await screen.findByRole("group", { name: "Import options for b.xlsx" });
      await user.click(within(second).getByRole("button", { name: /cancel/i }));
      const third = await screen.findByRole("group", { name: "Import options for c.xlsx" });
      await user.click(within(third).getByRole("button", { name: /confirm/i }));

      await waitFor(() => expect(fileRows()).toEqual(["a.xlsxNeeds mapping", "c.xlsxNeeds mapping"]));
    });
  });
});
