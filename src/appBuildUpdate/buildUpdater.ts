import { Data, Option } from "effect";
import { getNewerBuild, type NewerBuild } from "./newerBuild";

/** What the update page shows: no newer build, or the build to download and why opening it last failed. */
export type RequiredBuild =
  | { readonly kind: "none" }
  | { readonly kind: "required"; readonly build: NewerBuild; readonly maybeDownloadProblem: Option.Option<string> };

/** What reading install links came to. One that can't be read says nothing about which build is newest. */
type Reading = Data.TaggedEnum<{
  Read: { readonly maybeNewer: Option.Option<NewerBuild> };
  Unreachable: {};
}>;
const Reading = Data.taggedEnum<Reading>();

/** Said on the update page when the browser can't be handed the download. */
export const DOWNLOAD_PROBLEM = "The download didn't open. Try again, or download the app from jive.sh in your browser.";

/** The phone, as far as the rules below need it. */
export interface BuildSource {
  /** The installed APK's runtime version; none where updates are off (a development build). */
  readonly maybeRunningRuntime: Option.Option<string>;
  /** `/install-links.json`'s parsed body; fails when it can't be read. */
  readInstallLinks(): Promise<unknown>;
  /** The build this phone last opened by itself, kept across launches. None before the first. */
  getOpenedBuildId(): Promise<Option.Option<string>>;
  saveOpenedBuildId(buildId: string): Promise<void>;
  /** Hands a link to the browser; fails when nothing on the phone opens it. */
  openInBrowser(url: string): Promise<void>;
  /** Tells the device's check-in that a new build was opened by itself. */
  recordOpened(): void;
}

export interface BuildUpdater {
  /** Reads which build jive.sh names; the first time a newer one is seen, opens its download by itself. */
  check(): Promise<void>;
  /** Opens the newer build's download again, from the update page's button. */
  download(build: NewerBuild): Promise<void>;
}

/**
 * The rules of the update page: a build whose runtime is newer than the installed APK's replaces every page with it,
 * and its APK goes to the browser once by itself and again on each tap. A file naming no newer build, or one that doesn't
 * decode, shows the app. One that can't be read changes nothing: at launch the app shows, and a page already up stays.
 */
export function createBuildUpdater(input: { readonly source: BuildSource; readonly onState: (state: RequiredBuild) => void }): BuildUpdater {
  const { source, onState } = input;

  const download = async (build: NewerBuild): Promise<void> => {
    try {
      await source.openInBrowser(build.artifactUrl);
      onState({ kind: "required", build, maybeDownloadProblem: Option.none() });
    } catch {
      onState({ kind: "required", build, maybeDownloadProblem: Option.some(DOWNLOAD_PROBLEM) });
    }
  };

  const readNewerBuild = async (running: string): Promise<Reading> => {
    try {
      return Reading.Read({ maybeNewer: getNewerBuild({ installLinks: await source.readInstallLinks(), runningRuntime: running }) });
    } catch {
      return Reading.Unreachable();
    }
  };

  /**
   * Whether this build was opened by itself before, writing it down when not. Storage that fails counts as not opened,
   * so the download still opens: opening it twice is better than never.
   */
  const openedBefore = async (build: NewerBuild): Promise<boolean> => {
    try {
      if (Option.contains(await source.getOpenedBuildId(), build.buildId)) return true;
      await source.saveOpenedBuildId(build.buildId);
      return false;
    } catch {
      return false;
    }
  };

  return {
    download,
    async check() {
      if (Option.isNone(source.maybeRunningRuntime)) return;
      const reading = await readNewerBuild(source.maybeRunningRuntime.value);
      // What was last seen stays on the screen.
      if (reading._tag === "Unreachable") return;
      if (Option.isNone(reading.maybeNewer)) return onState({ kind: "none" });
      const build = reading.maybeNewer.value;
      onState({ kind: "required", build, maybeDownloadProblem: Option.none() });
      if (await openedBefore(build)) return;
      source.recordOpened();
      await download(build);
    },
  };
}
