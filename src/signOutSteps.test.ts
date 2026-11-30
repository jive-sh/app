import { expect, test } from "bun:test";
import { signOutSteps } from "./signOutSteps";

const run = async (change: { readonly turnOff?: "works" | "fails" | "hangs" | "none"; readonly endFails?: boolean } = {}) => {
  const done: Array<string> = [];
  const turnOff = change.turnOff ?? "works";
  const ended = await signOutSteps({
    turnOffApproval: turnOff === "none" ? undefined : async () => {
      if (turnOff === "fails") throw new Error("no Firebase");
      if (turnOff === "hangs") await new Promise(() => undefined);
      done.push("approval off");
    },
    endSession: async () => { if (change.endFails === true) throw new Error("no network"); done.push("session ended"); },
    forget: async () => { done.push("forgotten"); },
    waitAtMostMs: 50,
  }).then(() => "signed out", (cause: Error) => cause.message);
  return { done, ended };
};

test.each([
  { name: "approval off, then the session, then forgotten", change: {}, done: ["approval off", "session ended", "forgotten"], ended: "signed out" },
  { name: "nothing to turn off on the website", change: { turnOff: "none" }, done: ["session ended", "forgotten"], ended: "signed out" },
  { name: "an approval that can't be turned off doesn't keep the person signed in", change: { turnOff: "fails" }, done: ["session ended", "forgotten"], ended: "signed out" },
  { name: "nor one that never answers", change: { turnOff: "hangs" }, done: ["session ended", "forgotten"], ended: "signed out" },
  { name: "a session the server didn't end is kept", change: { endFails: true }, done: ["approval off"], ended: "no network" },
] as const)("$name", async ({ change, done, ended }) => {
  expect(await run(change)).toEqual({ done: [...done], ended });
});
