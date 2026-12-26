import { Array as Arr, Option } from "effect";

const at = (row: ReadonlyArray<number>, index: number) => Option.getOrElse(Arr.get(row, index), () => 0);

/** For each pair of places, how many lines the two texts still share from there on. */
function sharedFrom(before: ReadonlyArray<string>, after: ReadonlyArray<string>): ReadonlyArray<ReadonlyArray<number>> {
  const rows: Array<ReadonlyArray<number>> = [[]];
  let below: ReadonlyArray<number> = [];
  for (const old of before.toReversed()) {
    const row = after.map(() => 0);
    after.toReversed().forEach((line, fromEnd) => {
      const column = after.length - 1 - fromEnd;
      row[column] = line === old ? at(below, column + 1) + 1 : Math.max(at(below, column), at(row, column + 1));
    });
    rows.unshift(row);
    below = row;
  }
  return rows;
}

/** The lines that left (`-`) and came (`+`), each run of them under the line of `after` where it is. */
export function changesBetween(before: string, after: string): string {
  const [old, now] = [before.split("\n"), after.split("\n")];
  const shared = sharedFrom(old, now);
  const sharedAt = (left: number, right: number) =>
    at(
      Option.getOrElse(Arr.get(shared, left), () => []),
      right,
    );
  const lineAt = (lines: ReadonlyArray<string>, index: number) => Option.getOrElse(Arr.get(lines, index), () => "");
  const changes: Array<string> = [];
  let [left, right, isInRun] = [0, 0, false];
  while (left < old.length || right < now.length) {
    if (left < old.length && right < now.length && lineAt(old, left) === lineAt(now, right)) {
      left++;
      right++;
      isInRun = false;
      continue;
    }
    if (!isInRun) changes.push(`@ ${right + 1}`);
    isInRun = true;
    if (left < old.length && (right === now.length || sharedAt(left + 1, right) >= sharedAt(left, right + 1))) changes.push(`-${lineAt(old, left++)}`);
    else changes.push(`+${lineAt(now, right++)}`);
  }
  return changes.join("\n");
}
