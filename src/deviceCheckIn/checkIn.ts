import type { ThisDevice } from "./interface";

const AT_MOST_EVERY_MS = 60_000;
const WAIT_AT_MOST_MS = 3_000;

/**
 * What code the device runs, as `POST /device-check-in` takes it: @jive-sh/app's release and, in the app, the APK's
 * runtime version and channel, the update it launched (absent for the APK's own code) and what its last finished
 * update check ended in.
 */
export interface RunningReport {
  readonly release: string;
  readonly app?: {
    readonly runtime: string;
    readonly channel?: string;
    readonly update?: { readonly id: string; readonly publishedAt: number };
    readonly updateCheck?: string;
  };
}

export interface CheckInBody {
  readonly sessionToken: string;
  readonly deviceSecret: string;
  readonly kind: ThisDevice["kind"];
  readonly osName: string;
  readonly expoPushToken?: string;
  readonly running: RunningReport;
}

export interface CheckIns {
  /** A session was just opened here: say now which device it is on. */
  signedIn(): Promise<void>;
  /** The app was launched or came to the front: say so, at most once a minute. */
  seen(): Promise<void>;
  /** An update check just finished: say now what runs and what the check ended in. */
  updateChecked(): Promise<void>;
  /** Ends once no check-in is being made, or after three seconds: what is read next names this device if it can. */
  settled(): Promise<void>;
}

/**
 * When this device reports itself to the server (`POST /device-check-in`). It never fails a page: a check-in that can't
 * be made is dropped, and the next launch or return makes one.
 */
export function createCheckIns(input: {
  readonly device: ThisDevice;
  readonly readSessionToken: () => Promise<string | undefined>;
  readonly running: () => RunningReport;
  readonly post: (body: CheckInBody) => Promise<unknown>;
  readonly now: () => number;
  readonly isVisible?: () => boolean;
}): CheckIns {
  const { device, readSessionToken, running, post, now, isVisible = () => true } = input;
  let last = Number.NEGATIVE_INFINITY;
  let making: Promise<void> | undefined;

  const report = (): Promise<void> => {
    const made = make().finally(() => { if (making === made) making = undefined; });
    making = made;
    return made;
  };

  const make = async (): Promise<void> => {
    if (!isVisible()) return;
    try {
      const sessionToken = await readSessionToken();
      if (sessionToken === undefined) {
        last = Number.NEGATIVE_INFINITY;
        return;
      }
      const deviceSecret = await device.readSecret();
      const expoPushToken = await device.readPushToken().catch(() => undefined);
      if (await readSessionToken() !== sessionToken || !isVisible()) return;
      last = now();
      await post({ sessionToken, deviceSecret, kind: device.kind, osName: device.osName, ...(expoPushToken === undefined ? {} : { expoPushToken }), running: running() });
    } catch {
      // Nothing to show: the pages work without it.
    }
  };

  return {
    signedIn: report,
    async seen() {
      if (making !== undefined) return making;
      if (now() - last < AT_MOST_EVERY_MS) return;
      await report();
    },
    async updateChecked() {
      if (making !== undefined) await making;
      await report();
    },
    async settled() {
      if (making === undefined) return;
      await Promise.race([making, new Promise<void>((resolve) => setTimeout(resolve, WAIT_AT_MOST_MS))]);
    },
  };
}
