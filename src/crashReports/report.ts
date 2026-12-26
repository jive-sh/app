import { Array as Arr, Option, pipe, Schema } from "effect";

const CRASH_KINDS = ["workflow-render", "uncaught-js", "expo-recovery"] as const;

/** One crash as the server takes it. The phone keeps it as this same JSON until it is sent, so a later version reads what an earlier one kept. */
export const CrashReport = pipe(
  Schema.Struct({
    kind: Schema.Literals(CRASH_KINDS),
    at: Schema.Number,
    maybeRelease: Schema.OptionFromOptionalKey(Schema.String),
    runtime: Schema.String,
    maybeUpdateId: Schema.OptionFromOptionalKey(Schema.String),
    stack: Schema.Array(Schema.String),
  }),
  Schema.encodeKeys({ maybeRelease: "release", maybeUpdateId: "updateId" }),
);
export type CrashReport = typeof CrashReport.Type;

const MAX_FRAMES = 12;
const MAX_FRAME_LENGTH = 160;

/** The lines that `read` makes something of, cut to what the server takes. */
const framesOf = (lines: ReadonlyArray<string>, read: (line: string) => Option.Option<string>): ReadonlyArray<string> =>
  Arr.getSomes(lines.map(read))
    .slice(0, MAX_FRAMES)
    .map((frame) => frame.slice(0, MAX_FRAME_LENGTH));

const BUNDLE = "index.android.bundle";

/** The file a frame names, without its folders. Bytecode without a file name of its own comes from the app's bundle. */
const getSafeFile = ({ location, isBytecode }: { readonly location: string; readonly isBytecode: boolean }): Option.Option<string> =>
  pipe(
    Arr.last(location.split(/[/\\]/)),
    Option.filter((file) => /^[\w.-]+\.(?:bundle|hbc|js)$/.test(file)),
    Option.orElse(() => (isBytecode ? Option.some(BUNDLE) : Option.none())),
  );

/** `at draw (address at index.android.bundle:1:81)`. */
const readPlacedFrame = (line: string): Option.Option<string> =>
  pipe(
    Option.fromNullOr(/^\s*at\s+(?:(?:async|new) )?([\w$.<>-]+) \(((?:address at )?)([^()]*):(\d+):(\d+)\)\s*$/.exec(line)),
    Option.flatMap(([, symbol = "", address = "", location = "", row = "", column = ""]) =>
      Option.map(getSafeFile({ location, isBytecode: address !== "" }), (file) => `${symbol} (${file}:${row}:${column})`),
    ),
  );
/** `at WorkflowList`, as React lists components. */
const readNamedFrame = (line: string): Option.Option<string> =>
  pipe(
    Option.fromNullOr(/^\s*at\s+(?:(?:async|new) )?([\w$.<>-]+)\s*$/.exec(line)),
    Option.map(([, symbol = ""]) => symbol),
  );
const readScriptFrame = (line: string): Option.Option<string> => Option.orElse(readPlacedFrame(line), () => readNamedFrame(line));

/** Keep symbol names and bundle offsets. Error messages, URL paths and source arguments can carry user data. */
export const scriptFrames = (stack: string): ReadonlyArray<string> => framesOf(stack.split("\n"), readScriptFrame);

const readRecoveryFrame = (line: string): Option.Option<string> =>
  pipe(
    Option.fromNullOr(/^([\w$.<>-]+)@(?:(seg-\d+(?:_\d+)?\.js|\d+\.js):)?(\d+):(\d+)\s*$/.exec(line)),
    Option.map(([, symbol = "", file = BUNDLE, row = "", column = ""]) => `${symbol} (${file}:${row}:${column})`),
  );

/** React Native's Android ExceptionsManager embeds its formatted JS stack in the Expo recovery message. */
export function recoveryScriptFrames(message: string): ReadonlyArray<string> {
  const marker = ", stack:\n";
  const start = message.lastIndexOf(marker);
  return start === -1 ? [] : framesOf(message.slice(start + marker.length).split("\n"), readRecoveryFrame);
}

export const recoverableNativeFrames = (stack: ReadonlyArray<string>): ReadonlyArray<string> =>
  framesOf(
    stack,
    Option.liftPredicate((frame: string) => /^[\w$.]+\([\w.:-]+\)$/.test(frame)),
  );
