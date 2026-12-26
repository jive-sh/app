export const breaks = [
  { what: "a link that opened the app is ignored", file: "src/place/index.ts", from: `    if (Option.isSome(maybeUrl)) openLink(maybeUrl.value);\n`, to: ``, tests: "src/pages/accountPages.test.tsx" },
];
