import { describe, expect, test } from "bun:test";
import { Array as Arr, Option } from "effect";
import { createBuildUpdater, DOWNLOAD_PROBLEM, type BuildSource, type RequiredBuild } from "./buildUpdater";

const APK = "https://expo.dev/artifacts/eas/new.apk";
const newer = { buildId: "new", runtimeVersion: "0.9.0", artifactUrl: APK };
const linksTo = (android: object) => ({ android });

interface Phone {
  readonly maybeRunning: Option.Option<string>;
  readonly installLinks: () => Promise<unknown>;
  readonly maybeOpened: Option.Option<string>;
  readonly storageFails: boolean;
  readonly openFails: () => boolean;
}
const USUAL: Phone = {
  maybeRunning: Option.some("0.8.0"),
  installLinks: async () => linksTo(newer),
  maybeOpened: Option.none(),
  storageFails: false,
  openFails: () => false,
};

const phone = ({ maybeRunning, installLinks, maybeOpened, storageFails, openFails }: Phone = USUAL) => {
  const states: Array<RequiredBuild> = [];
  const browser: Array<string> = [];
  const recorded: Array<string> = [];
  const kept = { maybeOpened };
  const source: BuildSource = {
    maybeRunningRuntime: maybeRunning,
    readInstallLinks: installLinks,
    async getOpenedBuildId() {
      if (storageFails) throw new Error("no keystore");
      return kept.maybeOpened;
    },
    async saveOpenedBuildId(buildId) {
      if (storageFails) throw new Error("no keystore");
      kept.maybeOpened = Option.some(buildId);
    },
    async openInBrowser(url) {
      if (openFails()) throw new Error("No Activity found to handle Intent");
      browser.push(url);
    },
    recordOpened: () => recorded.push("newBuildFetched"),
  };
  const updater = createBuildUpdater({ source, onState: (state) => states.push(state) });
  return { updater, states, last: () => Arr.last(states), browser, recorded, kept };
};

const required = (maybeDownloadProblem: Option.Option<string>) => Option.some<RequiredBuild>({ kind: "required", build: newer, maybeDownloadProblem });

describe("the update page", () => {
  test("replaces the app when jive.sh names a build on a newer runtime, and hands its APK to the browser once by itself", async () => {
    const { updater, last, browser, recorded, kept } = phone();
    await updater.check();
    expect(last()).toEqual(required(Option.none()));
    expect(browser).toEqual([APK]);
    expect(recorded).toEqual(["newBuildFetched"]);
    expect(kept.maybeOpened).toEqual(Option.some("new"));
    await updater.check();
    expect(browser).toEqual([APK]);
    expect(last()).toEqual(required(Option.none()));
  });

  test("doesn't open a build it already opened by itself on an earlier launch", async () => {
    const { updater, last, browser } = phone({ ...USUAL, maybeOpened: Option.some("new") });
    await updater.check();
    expect(last()).toEqual(required(Option.none()));
    expect(browser).toEqual([]);
  });

  test("opens a newer build than the one it opened before", async () => {
    const { updater, browser } = phone({ ...USUAL, maybeOpened: Option.some("older") });
    await updater.check();
    expect(browser).toEqual([APK]);
  });

  test("hands the APK to the browser again on each tap of its button", async () => {
    const { updater, browser } = phone({ ...USUAL, maybeOpened: Option.some("new") });
    await updater.check();
    await updater.download(newer);
    await updater.download(newer);
    expect(browser).toEqual([APK, APK]);
  });

  test("still opens the download when the phone's storage fails", async () => {
    const { updater, browser } = phone({ ...USUAL, storageFails: true });
    await updater.check();
    expect(browser).toEqual([APK]);
  });

  test("says so when the download doesn't open, by itself or from the button, and clears it once one does", async () => {
    let fails = true;
    const { updater, last, browser } = phone({ ...USUAL, openFails: () => fails });
    await updater.check();
    expect(last()).toEqual(required(Option.some(DOWNLOAD_PROBLEM)));
    await updater.download(newer);
    expect(last()).toEqual(required(Option.some(DOWNLOAD_PROBLEM)));
    fails = false;
    await updater.download(newer);
    expect(last()).toEqual(required(Option.none()));
    expect(browser).toEqual([APK]);
  });

  test.each([
    { name: "the same runtime", installLinks: async () => linksTo({ ...newer, runtimeVersion: "0.8.0" }) },
    { name: "an older runtime", installLinks: async () => linksTo({ ...newer, runtimeVersion: "0.7.0" }) },
    { name: "a file that isn't install links", installLinks: async () => "<html>" },
    { name: "an Android build without its APK", installLinks: async () => linksTo({ buildId: "new", runtimeVersion: "0.9.0" }) },
  ])("shows the app for $name", async ({ installLinks }) => {
    const { updater, states, browser } = phone({ ...USUAL, installLinks });
    await updater.check();
    expect(states).toEqual([{ kind: "none" }]);
    expect(browser).toEqual([]);
  });

  test("shows the app when install links can't be read at launch, and keeps the page up when they can't later", async () => {
    let reachable = false;
    const { updater, states, last, browser } = phone({
      ...USUAL,
      installLinks: async () => {
        if (!reachable) throw new Error("offline");
        return linksTo(newer);
      },
    });
    await updater.check();
    expect(states).toEqual([]);
    reachable = true;
    await updater.check();
    const seen = states.length;
    reachable = false;
    await updater.check();
    expect(states.length).toBe(seen);
    expect(last()).toEqual(required(Option.none()));
    expect(browser).toEqual([APK]);
  });

  test("goes back to the app once jive.sh no longer names a newer build", async () => {
    let offered = newer;
    const { updater, last } = phone({ ...USUAL, installLinks: async () => linksTo(offered) });
    await updater.check();
    offered = { ...newer, runtimeVersion: "0.8.0" };
    await updater.check();
    expect(last()).toEqual(Option.some({ kind: "none" }));
  });

  test("checks nothing where updates are off", async () => {
    let read = false;
    const { updater, states } = phone({
      ...USUAL,
      maybeRunning: Option.none(),
      installLinks: async () => {
        read = true;
        return linksTo(newer);
      },
    });
    await updater.check();
    expect(read).toBe(false);
    expect(states).toEqual([]);
  });
});
