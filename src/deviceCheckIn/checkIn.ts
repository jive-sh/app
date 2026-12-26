import { Option, pipe, Schema } from "effect";
import type { ThisDevice } from "./interface";

const AT_MOST_EVERY_MS = 60_000;
const WAIT_AT_MOST_MS = 3_000;

/** Which code the app runs: its APK's runtime version and channel, and the update it launched, none for the APK's own code. */
const RunningApp = pipe(
  Schema.Struct({
    runtime: Schema.String,
    maybeChannel: Schema.OptionFromOptionalKey(Schema.String),
    maybeUpdate: Schema.OptionFromOptionalKey(Schema.Struct({ id: Schema.String, publishedAt: Schema.Number })),
    /** What its last finished update check ended in. */
    maybeUpdateCheck: Schema.OptionFromOptionalKey(Schema.String),
  }),
  Schema.encodeKeys({ maybeChannel: "channel", maybeUpdate: "update", maybeUpdateCheck: "updateCheck" }),
);

/** What code the device runs: @jive-sh/app's release and, in the app, what its APK is. */
const RunningReport = pipe(
  Schema.Struct({ release: Schema.String, maybeApp: Schema.OptionFromOptionalKey(RunningApp) }),
  Schema.encodeKeys({ maybeApp: "app" }),
);
export type RunningReport = typeof RunningReport.Type;

/** What `POST /device-check-in` takes. A key the phone has nothing for is left out of the JSON. */
const CheckInBody = pipe(
  Schema.Struct({
    sessionToken: Schema.String,
    deviceSecret: Schema.String,
    kind: Schema.Literals(["phone", "browser"]),
    osName: Schema.String,
    maybeExpoPushToken: Schema.OptionFromOptionalKey(Schema.String),
    running: RunningReport,
  }),
  Schema.encodeKeys({ maybeExpoPushToken: "expoPushToken" }),
);
export type CheckInBody = typeof CheckInBody.Type;
export const writeCheckIn = Schema.encodeSync(Schema.fromJsonString(CheckInBody));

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
  readonly getSessionToken: () => Promise<Option.Option<string>>;
  readonly running: () => RunningReport;
  readonly post: (body: CheckInBody) => Promise<unknown>;
  readonly now: () => number;
  readonly isVisible: () => boolean;
}): CheckIns {
  const { device, getSessionToken, running, post, now, isVisible } = input;
  let last = Number.NEGATIVE_INFINITY;
  let maybeMaking = Option.none<Promise<void>>();

  const report = (): Promise<void> => {
    const made = make().finally(() => {
      if (Option.exists(maybeMaking, (making) => making === made)) maybeMaking = Option.none();
    });
    maybeMaking = Option.some(made);
    return made;
  };

  const make = async (): Promise<void> => {
    if (!isVisible()) return;
    try {
      const maybeSessionToken = await getSessionToken();
      if (Option.isNone(maybeSessionToken)) {
        last = Number.NEGATIVE_INFINITY;
        return;
      }
      const sessionToken = maybeSessionToken.value;
      const deviceSecret = await device.readSecret();
      // A phone whose push token can't be read still checks in, without one.
      const maybeExpoPushToken = await device.getPushToken().catch(() => Option.none<string>());
      if (!Option.contains(await getSessionToken(), sessionToken) || !isVisible()) return;
      last = now();
      await post({ sessionToken, deviceSecret, kind: device.kind, osName: device.osName, maybeExpoPushToken, running: running() });
    } catch {
      // Nothing to show: the pages work without it.
    }
  };

  return {
    signedIn: report,
    async seen() {
      if (Option.isSome(maybeMaking)) return maybeMaking.value;
      if (now() - last < AT_MOST_EVERY_MS) return;
      await report();
    },
    async updateChecked() {
      if (Option.isSome(maybeMaking)) await maybeMaking.value;
      await report();
    },
    async settled() {
      if (Option.isNone(maybeMaking)) return;
      await Promise.race([
        maybeMaking.value,
        new Promise<void>((resolve) => {
          setTimeout(resolve, WAIT_AT_MOST_MS);
        }),
      ]);
    },
  };
}
