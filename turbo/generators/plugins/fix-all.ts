import { $ } from "zx";

import { catchError, onProcSuccess } from "../helpers/proc";

import type { PlopTypes } from "@turbo/gen";
import type { Answers } from "../answers";

export function fixAll(answers: Answers, _config: any, _plop: PlopTypes.NodePlopAPI) {
  return new Promise((resolve, reject) => {
    console.log("🌀 running pnpm fix...");

    $({
      cwd: answers.turbo.paths.root,
      nothrow: true,
      quiet: true
    })`pnpm runx fix --root --deps --lint --format --workers-types`
      .then(onProcSuccess("pnpm fix", resolve, reject))
      .catch(catchError(reject));
  });
}
