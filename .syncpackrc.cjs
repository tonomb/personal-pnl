// @ts-check
/** @type {import("syncpack").RcFile} */
const config = {
  indent: "\t",
  lintFormatting: false, // handled by oxfmt
  versionGroups: [
    {
      label: "local packages",
      packages: ["**"],
      dependencies: ["$LOCAL"],
      dependencyTypes: ["!local"], // Exclude the local package itself
      pinVersion: "workspace:*"
    },
    {
      // packages/tools needs the TS JS API, which TypeScript 7 doesn't ship.
      label: "typescript 6 API alias",
      packages: ["@repo/tools"],
      dependencies: ["typescript"],
      isIgnored: true
    }
  ],
  semverGroups: [
    {
      label: "pin all deps",
      range: "",
      dependencies: ["**"],
      packages: ["**"],
      // url is not supported so we need to exclude it
      // to allow using deps from pkg.pr.new
      specifierTypes: ["!url"]
    }
  ]
};

module.exports = config;
