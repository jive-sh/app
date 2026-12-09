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
    const frame = /^\s*at\s+([\w$.[\]<>-]+)\s+\((?:address at )?(?:.*[/\\])?([\w.-]+\.(?:bundle|hbc|js)):(\d+):(\d+)\)\s*$/.exec(line);
    return frame === null ? [] : [`${frame[1]} (${frame[2]}:${frame[3]}:${frame[4]})`.slice(0, 160)];
  }).slice(0, 12);
}

export function recoverableNativeFrames(stack: readonly string[]): string[] {
  return stack.filter((frame) => /^[\w$.]+\([\w.:-]+\)$/.test(frame)).slice(0, 12).map((frame) => frame.slice(0, 160));
}
