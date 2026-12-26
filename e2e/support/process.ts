import { Effect, Option, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

/**
 * This machine's environment without any `CONVEX_*` variable, plus anonymous mode: a deploy key or deployment named
 * there outranks anonymous mode and would point the Convex CLI at a cloud deployment instead of the local backend.
 */
export const localConvexEnvironment: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    Object.entries(process.env).flatMap((entry) =>
      entry[0].startsWith("CONVEX_") ? [] : Option.toArray(Option.map(Option.fromUndefinedOr(entry[1]), (value) => [entry[0], value])),
    ),
  ),
  CONVEX_AGENT_MODE: "anonymous",
};

/** Runs a command to completion and returns its output; fails with the output when it exits non-zero. */
export const runToCompletion = Effect.fn(function* (input: { readonly command: string; readonly args: ReadonlyArray<string>; readonly cwd: string }) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(
        ChildProcess.make(input.command, [...input.args], {
          cwd: input.cwd,
          env: localConvexEnvironment,
          extendEnv: false,
          stdin: "ignore",
        }),
      );
      const output = yield* Stream.mkString(Stream.decodeText(handle.all));
      const exitCode = yield* handle.exitCode;
      if (exitCode !== 0) return yield* Effect.fail(`${input.command} ${input.args.join(" ")} exited ${exitCode}:\n${output}`);
      return output;
    }),
  );
});
