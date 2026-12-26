// Breaks the code on purpose, one break at a time, and says which test fails for each.
// Usage: bun .ci/mutate.ts <breaks file> <shard> <shards> [unit | browser | emulator]. A breaks file exports `breaks`: what,
// file, from, to, tests. One whose tests begin with "browser:" names browser tests, which need the website built again, and
// "emulator" is the Android job. Only the breaks of the named kind run, unit by default.
import { readFileSync, writeFileSync } from "node:fs";

interface Break {
  readonly what: string;
  readonly file: string;
  readonly from: string;
  readonly to: string;
  readonly tests: string;
}
const [file = "", shard = "0", shards = "1", kind = "unit"] = Bun.argv.slice(2);
const { breaks: all }: { breaks: ReadonlyArray<Break> } = await import(file);
const kindOf = ({ tests }: Break) => tests === "emulator" ? "emulator" : tests.startsWith("browser:") ? "browser" : "unit";
const breaks = all.filter((one) => kindOf(one) === kind);
const commandOf = (tests: string) => kind === "emulator" ? ["bash", ".ci/emulator.sh"]
  : kind === "browser" ? ["bash", "-c", `bun run jive:cicd:build > build.log 2>&1 || { echo "the build failed"; tail -5 build.log; exit 1; }; bun run test:browser ${tests.slice("browser:".length).split(" ").map((name) => `./e2e/${name}.e2e.ts`).join(" ")}`]
    : ["bun", "test", ...tests.split(" ")];
let missed = 0;
for (const [index, { what, file: path, from, to, tests }] of breaks.entries()) {
  if (index % Number(shards) !== Number(shard)) continue;
  const text = readFileSync(path, "utf8");
  const count = text.split(from).length - 1;
  if (count !== 1) {
    missed++;
    console.log(`NOT APPLIED (${count} places)  ${what}`);
    continue;
  }
  writeFileSync(path, text.replace(from, () => to));
  const run = Bun.spawnSync(commandOf(tests), { stdout: "pipe", stderr: "pipe", timeout: kind === "unit" ? 240_000 : 3_000_000 });
  writeFileSync(path, text);
  const output = run.stdout.toString() + run.stderr.toString();
  const failed = [...new Set([...output.matchAll(/^\(fail\) (.*?)(?: \[[\d.]+ms\])?$/gm)].map((match) => match[1]))];
  const errors = output.split("\n").filter((line) => (kind === "emulator" ? /^error: / : /error/i).test(line)).slice(0, 5);
  // The Android job names no test: it is caught when the job itself says what it waited for.
  const verdict = failed.length > 0 ? "caught" : run.exitCode === 0 ? "MISSED" : kind === "emulator" ? "caught" : "NO TEST NAMED, exit " + run.exitCode;
  if (verdict !== "caught") missed++;
  console.log(`${verdict}  ${what}\n    ${path}\n    ${failed.slice(0, 2).join("\n    ") || errors.join("\n    ") || output.split("\n").slice(-8).join("\n    ")}`);
}
process.exit(missed === 0 ? 0 : 1);
