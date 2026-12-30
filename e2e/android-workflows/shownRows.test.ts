import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { rowTextProblems } from "../support/rowText";
import { shownRows } from "./shownRows";

type Edges = readonly [left: number, top: number, right: number, bottom: number];
const bounds = ([left, top, right, bottom]: Edges) => `bounds="[${left},${top}][${right},${bottom}]"`;
const text = (shown: string, edges: Edges) => `<node index="0" text="${shown}" class="android.widget.TextView" content-desc="" ${bounds(edges)} />`;
const row = (name: string, edges: Edges, ...texts: ReadonlyArray<string>) =>
  `<node index="0" text="" class="android.widget.CheckBox" content-desc="${name}" ${bounds(edges)}><node index="0" text="" class="android.view.ViewGroup" content-desc="" ${bounds(edges)}>${texts.join("")}</node></node>`;
/** The page under a tab that has the same name as one of its rows. */
const screen = (...rows: ReadonlyArray<string>) =>
  `<?xml version='1.0' ?><hierarchy rotation="0"><node index="0" text="" class="android.view.View" content-desc="Repositories" ${bounds([0, 0, 400, 90])}>${text("Repositories", [10, 10, 390, 80])}</node><node index="1" text="" class="android.widget.ScrollView" content-desc="" ${bounds([0, 100, 800, 900])}>${rows.join("")}</node></hierarchy>`;
const NAMES = ["Repositories", "Pull requests"];
const problemsOf = (xml: string) => rowTextProblems({ rows: shownRows(xml, NAMES), margin: 4 });

const GOOD = screen(
  row(
    "Repositories",
    [0, 100, 800, 300],
    text("Repositories", [80, 124, 600, 168]),
    text("Enabled", [680, 130, 776, 166]),
    text("Needed for: one &amp; two", [80, 176, 776, 276]),
  ),
  row("Pull requests", [0, 300, 800, 420], text("Pull requests", [80, 324, 776, 368])),
);

describe("the rows Android shows", () => {
  test("are read with every text inside them, and nothing of the row after", () => {
    expect(shownRows(GOOD, NAMES)).toEqual([
      {
        name: "Repositories",
        bounds: { left: 0, top: 100, right: 800, bottom: 300 },
        texts: [
          { text: "Repositories", maybeBounds: Option.some({ left: 80, top: 124, right: 600, bottom: 168 }) },
          { text: "Enabled", maybeBounds: Option.some({ left: 680, top: 130, right: 776, bottom: 166 }) },
          { text: "Needed for: one & two", maybeBounds: Option.some({ left: 80, top: 176, right: 776, bottom: 276 }) },
        ],
      },
      {
        name: "Pull requests",
        bounds: { left: 0, top: 300, right: 800, bottom: 420 },
        texts: [{ text: "Pull requests", maybeBounds: Option.some({ left: 80, top: 324, right: 776, bottom: 368 }) }],
      },
    ]);
  });

  test("are found by a label that goes on after a comma, and left out when they aren't there", () => {
    const xml = screen(row("Add the SSH key, To do. For studio.", [0, 0, 100, 100], text("Add the SSH key", [10, 10, 90, 30])));
    expect(shownRows(xml, ["Add the SSH key", "Add the passkey"]).map(({ name }) => name)).toEqual(["Add the SSH key"]);
  });
});

describe("a list's text", () => {
  test("is right inside its own row", () => {
    expect(problemsOf(GOOD)).toEqual([]);
  });

  test("that Android cut at its row's edge, or gave no size, has left the row", () => {
    const xml = screen(
      row(
        "Repositories",
        [0, 100, 800, 196],
        text("Repositories", [80, 100, 600, 126]),
        text("read, write", [80, 130, 776, 164]),
        text("Needed for: dependency updates", [80, 168, 776, 196]),
        text("a second line", [80, 210, 776, 196]),
      ),
      row("Pull requests", [0, 196, 800, 292], text("Pull requests", [80, 220, 776, 264])),
    );
    expect(problemsOf(xml)).toEqual([
      '"Repositories" leaves its row, "Repositories"',
      '"Needed for: dependency updates" leaves its row, "Repositories"',
      '"a second line" leaves its row, "Repositories"',
    ]);
  });

  test("isn't over another text, its row isn't over another, and there is some", () => {
    const xml = screen(
      row("Repositories", [0, 100, 800, 300], text("Repositories", [80, 124, 600, 168]), text("Enabled", [560, 130, 776, 166])),
      row("Pull requests", [0, 280, 800, 420]),
    );
    expect(problemsOf(xml)).toEqual([
      '"Repositories" and "Enabled" are over each other in "Repositories"',
      '"Pull requests" shows no text',
      'The rows "Repositories" and "Pull requests" are over each other',
    ]);
  });
});
