/** Attribute log events in order. Unknown ownership fails closed; only an identified uiautomator lifetime is exempt. */
export function crashEvidence(log: string, packageName: string) {
  const lines = log.split("\n");
  const lifetimes = new Map<string, { name: string; since: number }>();
  const own = (name: string) => name === packageName || name.startsWith(packageName + ":");
  const pidOf = (line: string) => /^\S+\s+\S+\s+(\d+)\s+\d+\s+[VDIWEF]\s/.exec(line)?.[1];
  const events: Array<{ line: string; pid?: string; process?: string; identityLine?: string; attribution: "application" | "tooling" | "unknown"; fails: boolean }> = [];
  for (const [i, line] of lines.entries()) {
    const pid = pidOf(line);
    const started = /Start proc (\d+):([^/\s]+)/.exec(line);
    if (started !== null) lifetimes.set(started[1]!, { name: started[2]!, since: i });
    const died = /Process ([^\s]+) \(pid (\d+)\) has died/.exec(line);
    if (died !== null) lifetimes.delete(died[2]!);
    const namedProcess = /Process: ([^,\s]+), PID: (\d+)/.exec(line);
    if (namedProcess !== null) lifetimes.set(namedProcess[2]!, { name: namedProcess[1]!, since: i });
    if (pid !== undefined && />>>>>> START .*RuntimeInit/.test(line)) lifetimes.delete(pid);
    if (pid !== undefined && line.includes("Calling main entry com.android.commands.uiautomator.Launcher")) {
      lifetimes.set(pid, { name: "com.android.commands.uiautomator.Launcher", since: i });
    }
    if (!/FATAL EXCEPTION|Fatal signal|E ReactNativeJS|JavascriptException|UnsatisfiedLink|Invariant Violation/.test(line) || /ART : |: Verification of /.test(line)) continue;
    let process = pid === undefined ? undefined : lifetimes.get(pid)?.name;
    let identityLine = pid === undefined ? undefined : lines[lifetimes.get(pid)?.since ?? -1];
    // Java crash metadata follows the exception header. It overrides an old PID identity, including PID reuse.
    for (const next of lines.slice(i, i + 40)) {
      const nextStart = /Start proc (\d+):/.exec(next);
      if (nextStart?.[1] === pid) break;
      if (pidOf(next) !== pid) continue;
      if (/>>>>>> START .*RuntimeInit/.test(next)) break;
      const named = /Process: ([^,\s]+), PID: (\d+)/.exec(next);
      if (named !== null && named[2] === pid) { process = named[1]; identityLine = next; break; }
    }
    const native = />>> ([^\s]+) <<</.exec(line);
    if (native !== null) { process = native[1]; identityLine = line; }
    const attribution = process !== undefined && own(process) ? "application" : process === "com.android.commands.uiautomator.Launcher" ? "tooling" : "unknown";
    events.push({ line, pid, process, identityLine, attribution, fails: attribution !== "tooling" });
  }
  return events;
}
