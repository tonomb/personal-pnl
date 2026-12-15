import { Command } from "@commander-js/extra-typings";
import Table from "cli-table3";

import { getRepoRoot } from "../path";
import { getOutcome, SHFMT_SKIPPED_EXIT_CODE } from "../proc";

export const checkCmd = new Command("check")
  .description("Check for issues with deps/lint/types/format. If no options are provided, all checks are run.")

  .option("-r, --root", "Run checks from root of repo. Defaults to cwd", false)
  .option("-d, --deps", "Check for dependency issues with Syncpack")
  .option("-l, --lint", "Check for lint issues with oxlint")
  .option("-t, --types", "Check for TypeScript issues")
  .option("-b, --boundaries", "Check package boundaries and layering with dependency-cruiser")
  .option(
    "-f, --format",
    "Check for formatting issues with oxfmt. Also checks shell scripts if shfmt and rg (ripgrep) are available"
  )

  .option("--continue", "Use --continue when executing turbo commands", false)

  .action(async ({ root, deps, lint, types, boundaries, format, continue: useContinue }) => {
    const repoRoot = getRepoRoot();
    if (root) {
      cd(repoRoot);
    }

    // Run all if none are selected
    if (!deps && !lint && !types && !boundaries && !format) {
      deps = true;
      lint = true;
      types = true;
      boundaries = true;
      format = true;
    }

    const cwd = process.cwd();
    const runFromRoot = cwd === repoRoot;
    const cwdName = path.basename(cwd);

    const turboFlags = [
      // use all available CPU cores
      "--concurrency=100%"
    ] satisfies string[];

    if (useContinue) {
      turboFlags.push("--continue");
    }

    const checks = {
      deps: ["syncpack", "lint"],
      // oxlint lints the current dir and children, using the root .oxlintrc.json
      lint: ["oxlint", "--deny-warnings"],
      types: ["turbo", turboFlags, "check:types"].flat(),
      boundaries: ["depcruise", "packages", "apps"],
      format: ["oxfmt", "--check", "."],
      formatShell: ["runx", "shfmt", "check", "--skip-if-unavailable"]
    } as const satisfies { [key: string]: string[] };

    type TableRow = [string, string, string, string];
    const table = new Table({
      head: [
        chalk.whiteBright("Name"),
        chalk.whiteBright("Command"),
        chalk.whiteBright("Outcome"),
        chalk.whiteBright("Ran From")
      ] satisfies TableRow
    });

    $.stdio = "inherit";
    $.verbose = true;
    $.nothrow = true;

    let didErr = false;
    function getAndCheckOutcome({ exitCode, skippedCode }: { exitCode: number | null; skippedCode?: number }): string {
      if (exitCode !== 0 && exitCode !== skippedCode) {
        didErr = true;
      }
      return getOutcome({ exitCode, skippedCode });
    }

    if (deps) {
      const exitCode = await $({
        cwd: repoRoot // Must be run from root
      })`${checks.deps}`.exitCode;
      table.push(["deps", checks.deps.join(" "), getAndCheckOutcome({ exitCode }), "Root"] satisfies TableRow);
    }

    if (lint) {
      const exitCode = await $`${checks.lint}`.exitCode;
      table.push([
        "lint",
        checks.lint.join(" "),
        getAndCheckOutcome({ exitCode }),
        runFromRoot ? "Root" : `cwd (${cwdName})`
      ] satisfies TableRow);
    }

    if (types) {
      const exitCode = await $`${checks.types}`.exitCode;
      table.push([
        "types",
        checks.types.join(" "),
        getAndCheckOutcome({ exitCode }),
        runFromRoot ? "Root" : `cwd (${cwdName})`
      ] satisfies TableRow);
    }

    if (boundaries) {
      const exitCode = await $({
        cwd: repoRoot // Must be run from root
      })`${checks.boundaries}`.exitCode;
      table.push([
        "boundaries",
        checks.boundaries.join(" "),
        getAndCheckOutcome({ exitCode }),
        "Root"
      ] satisfies TableRow);
    }

    if (format) {
      echo(chalk.dim("checking formatting with oxfmt (and shfmt if available)..."));

      const [oxfmtProc, shfmtProc] = await Promise.all([
        $({
          cwd: repoRoot // Must be run from root
        })`${checks.format}`,

        $({
          cwd: repoRoot // Must be run from root
        })`${checks.formatShell}`
      ]);

      table.push(
        [
          "format",
          checks.format.join(" "),
          getAndCheckOutcome({ exitCode: oxfmtProc.exitCode }),
          "Root"
        ] satisfies TableRow,
        [
          "format shell",
          checks.formatShell.join(" "),
          getAndCheckOutcome({
            exitCode: shfmtProc.exitCode,
            skippedCode: SHFMT_SKIPPED_EXIT_CODE
          }),
          "Root"
        ] satisfies TableRow
      );
    }

    echo(table.toString());
    if (didErr) {
      process.exit(1);
    }
  });
