export interface CrashReport {
  readonly kind: "workflow-render" | "uncaught-js" | "expo-recovery";
  readonly at: number;
  readonly release?: string;
  readonly runtime: string;
  readonly updateId?: string;
  readonly stack: string[];
}

/** Keep symbol names and bundle offsets. Error messages, URL paths and source arguments can carry user data. */
export function scriptFrames(stack: string): string[] {
  return stack.split("\n").flatMap((line) => {
    const frame = /^\s*at\s+(?:(?:async|new) )?([\w$.<>-]+)(?: \((address at )?([^()]*):(\d+):(\d+)\))?\s*$/.exec(line);
    if (frame === null) return [];
    const [, symbol, bytecode, location, row, column] = frame;
    if (location === undefined) return [symbol!.slice(0, 160)];
    const file = location.split(/[/\\]/).at(-1);
    const safeFile = file !== undefined && /^[\w.-]+\.(?:bundle|hbc|js)$/.test(file) ? file
      : bytecode === undefined ? undefined : "index.android.bundle";
    return safeFile === undefined ? [] : [`${symbol} (${safeFile}:${row}:${column})`.slice(0, 160)];
  }).slice(0, 12);
}

/** React Native's Android ExceptionsManager embeds its formatted JS stack in the Expo recovery message. */
export function recoveryScriptFrames(message: string): string[] {
  const marker = ", stack:\n";
  const start = message.lastIndexOf(marker);
  if (start === -1) return [];
  return message.slice(start + marker.length).split("\n").flatMap((line) => {
    const frame = /^([\w$.<>-]+)@(?:(seg-\d+(?:_\d+)?\.js|\d+\.js):)?(\d+):(\d+)\s*$/.exec(line);
    return frame === null ? [] : [`${frame[1]} (${frame[2] ?? "index.android.bundle"}:${frame[3]}:${frame[4]})`.slice(0, 160)];
  }).slice(0, 12);
}

export function recoverableNativeFrames(stack: readonly string[]): string[] {
  return stack.filter((frame) => /^[\w$.]+\([\w.:-]+\)$/.test(frame)).slice(0, 12).map((frame) => frame.slice(0, 160));
}
