import { Array as Arr, Option, pipe } from "effect";

interface Named {
  readonly name: string;
  readonly says: RegExp;
}

/** Each by what its user agent says. Many say more than one of these, so the first that fits is the one. */
const BROWSERS: ReadonlyArray<Named> = [
  { name: "Edge", says: /Edg(?:A|iOS)?\// },
  { name: "Opera", says: /OPR\// },
  { name: "Firefox", says: /(?:Firefox|FxiOS)\// },
  { name: "Chrome", says: /(?:Chrome|CriOS)\// },
  { name: "Safari", says: /Version\/[\d.]+.*Safari\// },
];
const SYSTEMS: ReadonlyArray<Named> = [
  { name: "Android", says: /Android/ },
  { name: "iPhone", says: /iPhone|iPod/ },
  { name: "iPad", says: /iPad/ },
  { name: "macOS", says: /Mac OS X|Macintosh/ },
  { name: "Windows", says: /Windows/ },
  { name: "ChromeOS", says: /CrOS/ },
  { name: "Linux", says: /Linux/ },
];

/** The browser and the system it runs on, `Chrome on macOS`, out of its user agent; what it doesn't say is left out. */
export function browserName(userAgent: string): string {
  const getName = (candidates: ReadonlyArray<Named>) =>
    pipe(
      Arr.findFirst(candidates, ({ says }) => says.test(userAgent)),
      Option.map(({ name }) => name),
    );
  const browser = Option.getOrElse(getName(BROWSERS), () => "A browser");
  return Option.match(getName(SYSTEMS), { onNone: () => browser, onSome: (system) => `${browser} on ${system}` });
}
