import { userInfo } from "node:os";
import { join } from "node:path";
import { Option } from "effect";
import { logWarning } from "../support/log";

/** Result of one raw `adb` process invocation. */
export interface AdbOutput {
  readonly stdout: Uint8Array;
  readonly stderr: string;
  readonly code: number;
}

/** Runs one `adb` command with an explicit timeout and environment. */
export type AdbRunner = (input: {
  readonly args: ReadonlyArray<string>;
  readonly timeoutSeconds: number;
  readonly env: Readonly<Record<string, string>>;
}) => Promise<AdbOutput>;

export interface AdbClientOptions {
  readonly timeoutSeconds: number;
  readonly diagnosticsPath: string;
}

/** Injectable system dependencies for testing transport recovery without a live emulator. */
export interface AdbClientDependencies {
  readonly run: AdbRunner;
  readonly sleep: (milliseconds: number) => Promise<void>;
  readonly log: (line: string) => void;
  readonly writeFile: (path: string, content: string) => Promise<void>;
}

export interface AdbClient {
  readonly bytes: (...args: ReadonlyArray<string>) => Promise<Uint8Array>;
  readonly text: (...args: ReadonlyArray<string>) => Promise<string>;
  readonly textWithTimeout: (timeoutSeconds: number, ...args: ReadonlyArray<string>) => Promise<string>;
  readonly shell: (...args: ReadonlyArray<string>) => Promise<string>;
  readonly reverse: (remote: string, local: string) => Promise<void>;
  readonly removeReverse: (remote: string) => Promise<void>;
  readonly forward: (local: string, remote: string) => Promise<void>;
  readonly invalidateForward: (local: string) => void;
  readonly writeDiagnostics: (reason: string) => Promise<void>;
  readonly saveLogcat: (path: string) => Promise<void>;
}

const TRANSIENT_TRANSPORT_PATTERNS: ReadonlyArray<RegExp> = [
  /\bdevice offline\b/i,
  /\bdevice '[^']*' not found\b/i,
  /\bdevice not found\b/i,
  /\bno devices\/emulators found\b/i,
  /\berror:\s*closed\b/i,
  /\bprotocol fault\b/i,
  /\bcannot connect to daemon\b/i,
  /\bconnection reset by peer\b/i,
  /\bbroken pipe\b/i,
];

/** Whether `adb` failed because the host-to-emulator transport dropped rather than because the guest command failed. */
export const isTransientTransportError = (stderr: string): boolean => TRANSIENT_TRANSPORT_PATTERNS.some((pattern) => pattern.test(stderr));

/**
 * Keeps the real user home and `.android` directory for `adb` even when tests override `HOME` to isolate app state,
 * so `adb` always finds the runner's `adbkey` and emulator console token, with mDNS discovery disabled.
 */
export function adbEnvironment(): Readonly<Record<string, string>> {
  const home = userInfo().homedir;
  return {
    ...Object.fromEntries(
      Object.entries(process.env).flatMap((entry) => Option.toArray(Option.map(Option.fromUndefinedOr(entry[1]), (present) => [entry[0], present]))),
    ),
    HOME: home,
    ANDROID_USER_HOME: join(home, ".android"),
    ADB_MDNS: "0",
    ADB_MDNS_OPENSCREEN: "0",
  };
}

const defaultRunner: AdbRunner = async ({ args, timeoutSeconds, env }) => {
  const command = Bun.spawn(["timeout", String(timeoutSeconds), "adb", ...args], { env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(command.stdout).bytes(), new Response(command.stderr).text(), command.exited]);
  return { stdout, stderr, code };
};

const defaultWriteFile = async (path: string, content: string) => {
  await Bun.write(path, content);
};

const defaultDependencies: AdbClientDependencies = {
  run: defaultRunner,
  sleep: (milliseconds: number) => Bun.sleep(milliseconds),
  log: logWarning,
  writeFile: defaultWriteFile,
};

const decoder = new TextDecoder();
const MAX_RECOVERY_ATTEMPTS = 3;

/**
 * Shared ADB client for the Android emulator checks.
 *
 * Caches active `forward` bindings to avoid per-poll teardown churn, tracks active `reverse` bindings so a transient
 * emulator transport drop (`host-N: offline`) waits for the emulator to reconnect and restores active port mappings,
 * and writes emulator/ADB diagnostics whenever the transport degrades or a check fails.
 */
export function createAdbClient(options: AdbClientOptions, dependencies: AdbClientDependencies = defaultDependencies): AdbClient {
  const { run, sleep, log, writeFile } = dependencies;
  const env = adbEnvironment();
  const reverses = new Map<string, string>();
  const forwards = new Map<string, string>();
  const diagnosticEntries: Array<string> = [];
  let maybePendingRecovery = Option.none<Promise<boolean>>();

  const recordDiagnostic = async (entry: string) => {
    diagnosticEntries.push(`[${new Date().toISOString()}] ${entry}`);
    await writeFile(options.diagnosticsPath, diagnosticEntries.join("\n") + "\n").catch(() => {});
  };

  const runRaw = (args: ReadonlyArray<string>, timeoutSeconds: number) => run({ args, timeoutSeconds, env });

  const probe = async (args: ReadonlyArray<string>, timeoutSeconds = 10): Promise<string> => {
    try {
      const result = await runRaw(args, timeoutSeconds);
      const out = decoder.decode(result.stdout).trim();
      const err = result.stderr.trim();
      if (result.code === 0) return out === "" ? "(empty)" : out;
      return `exit ${result.code}: ${err === "" ? out : err}`;
    } catch (error) {
      return `threw: ${String(error)}`;
    }
  };

  const writeDiagnostics = async (reason: string): Promise<void> => {
    const [devices, state, reverseList, forwardList, meminfo, adbdLog] = await Promise.all([
      probe(["devices", "-l"]),
      probe(["get-state"]),
      probe(["reverse", "--list"]),
      probe(["forward", "--list"]),
      probe(["shell", "head", "-n", "5", "/proc/meminfo"]),
      probe(["logcat", "-d", "-v", "threadtime", "-t", "40", "-s", "adbd:V"]),
    ]);
    const summary = [
      `=== ADB diagnostics (${reason}) ===`,
      `adb devices -l:\n${devices}`,
      `adb get-state: ${state}`,
      `adb reverse --list: ${reverseList}`,
      `adb forward --list: ${forwardList}`,
      `tracked reverses: ${JSON.stringify(Array.from(reverses.entries()))}`,
      `tracked forwards: ${JSON.stringify(Array.from(forwards.entries()))}`,
      `guest /proc/meminfo:\n${meminfo}`,
      `recent adbd logcat:\n${adbdLog}`,
    ].join("\n");
    log(summary);
    await recordDiagnostic(summary);
  };

  const isOnline = async (): Promise<boolean> => {
    const state = await runRaw(["get-state"], 10);
    return state.code === 0 && decoder.decode(state.stdout).trim() === "device";
  };

  const performRecovery = async (trigger: string): Promise<boolean> => {
    const startedAt = Date.now();
    const devicesBefore = await probe(["devices", "-l"]);
    const notice = `ADB transport degraded (${trigger}); devices before recovery: ${devicesBefore}. Waiting for emulator...`;
    log(notice);
    await recordDiagnostic(notice);

    await runRaw(["wait-for-device"], 15);
    let online = await isOnline();
    if (!online) {
      const reconnect = await probe(["reconnect", "offline"], 10);
      await recordDiagnostic(`adb reconnect offline: ${reconnect}`);
      await sleep(1000);
      await runRaw(["wait-for-device"], 20);
      online = await isOnline();
    }
    if (!online) {
      await writeDiagnostics("transport-recovery-failed");
      return false;
    }

    let restoredReverses = 0;
    for (const [remote, local] of reverses) {
      const restored = await runRaw(["reverse", remote, local], 15);
      if (restored.code !== 0) {
        const message = `Failed to restore adb reverse ${remote} -> ${local} after reconnect: exit ${restored.code}: ${restored.stderr.trim()}`;
        log(message);
        await recordDiagnostic(message);
        return false;
      }
      restoredReverses++;
    }

    let restoredForwards = 0;
    for (const [local, remote] of [...forwards.entries()]) {
      const restored = await runRaw(["forward", local, remote], 15);
      if (restored.code === 0) {
        restoredForwards++;
      } else {
        forwards.delete(local);
      }
    }

    const elapsedMs = Date.now() - startedAt;
    const recovered = `ADB transport recovered in ${elapsedMs}ms; restored ${restoredReverses} reverse and ${restoredForwards} forward binding(s).`;
    log(recovered);
    await recordDiagnostic(recovered);
    return true;
  };

  const recoverTransport = (trigger: string): Promise<boolean> =>
    Option.match(maybePendingRecovery, {
      onSome: (pending) => pending,
      onNone: () => {
        const pending = performRecovery(trigger).finally(() => {
          maybePendingRecovery = Option.none();
        });
        maybePendingRecovery = Option.some(pending);
        return pending;
      },
    });

  const execute = async (timeoutSeconds: number, args: ReadonlyArray<string>): Promise<Uint8Array> => {
    for (let attempt = 0; attempt <= MAX_RECOVERY_ATTEMPTS; attempt++) {
      const result = await runRaw(args, timeoutSeconds);
      if (result.code === 0) return result.stdout;
      const shouldRecover = attempt < MAX_RECOVERY_ATTEMPTS && isTransientTransportError(result.stderr);
      if (!shouldRecover) {
        if (result.code === 124 || isTransientTransportError(result.stderr)) {
          await writeDiagnostics(`adb ${args.join(" ")} exited ${result.code}`);
        }
        throw new Error(`adb ${args.join(" ")} exited ${result.code}: ${result.stderr}`);
      }
      const recovered = await recoverTransport(`adb ${args.join(" ")} exited ${result.code}: ${result.stderr.trim()}`);
      if (!recovered) {
        throw new Error(`adb ${args.join(" ")} exited ${result.code} (recovery failed): ${result.stderr}`);
      }
    }
    throw new Error(`adb ${args.join(" ")} exhausted transport recovery attempts`);
  };

  const bytes = (...args: ReadonlyArray<string>) => execute(options.timeoutSeconds, args);
  const textWithTimeout = async (timeoutSeconds: number, ...args: ReadonlyArray<string>) => decoder.decode(await execute(timeoutSeconds, args));
  const text = (...args: ReadonlyArray<string>) => textWithTimeout(options.timeoutSeconds, ...args);
  const shell = (...args: ReadonlyArray<string>) => text("shell", ...args);

  const reverse = async (remote: string, local: string): Promise<void> => {
    await bytes("reverse", remote, local);
    reverses.set(remote, local);
  };

  const removeReverse = async (remote: string): Promise<void> => {
    reverses.delete(remote);
    try {
      await bytes("reverse", "--remove", remote);
    } catch (error) {
      if (!String(error).includes("not found")) throw error;
    }
  };

  const forward = async (local: string, remote: string): Promise<void> => {
    if (Option.contains(Option.fromUndefinedOr(forwards.get(local)), remote)) return;
    await bytes("forward", local, remote);
    forwards.set(local, remote);
  };

  const invalidateForward = (local: string): void => {
    forwards.delete(local);
  };

  const saveLogcat = async (path: string): Promise<void> => {
    try {
      await writeFile(path, await textWithTimeout(30, "logcat", "-d", "-v", "threadtime"));
    } catch (error) {
      log(`Could not save logcat to ${path}: ${String(error)}`);
      await recordDiagnostic(`Could not save logcat to ${path}: ${String(error)}`);
    }
  };

  return {
    bytes,
    text,
    textWithTimeout,
    shell,
    reverse,
    removeReverse,
    forward,
    invalidateForward,
    writeDiagnostics,
    saveLogcat,
  };
}
