import { Option, pipe, Schema } from "effect";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { ignore } from "../ignore";
import type { PhoneApproval } from "./interface";

/** The channel `@jive-sh/server` pushes sign-in requests on; Android drops a push naming a channel that does not exist. */
const SIGN_IN_REQUEST_CHANNEL = "sign-in-requests";

// A request that arrives while the app is open still shows, since it may be the one the person is waiting for.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

/** Creates the channel. Android changes nothing when it is already there. */
async function ensureChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(SIGN_IN_REQUEST_CHANNEL, {
    name: "Sign-in requests",
    description: "Sign-in requests",
    importance: Notifications.AndroidImportance.MAX,
  });
}

// Created at launch too: pushes reach a phone already on the list after a reinstall, before anyone opens the toggle.
// One that fails is tried again as soon as the app asks for its push token, at a launch or a return.
ensureChannel().catch(ignore);

/** The EAS project a build names in its configuration, which Expo types `any`. */
const ProjectConfig = Schema.Struct({ extra: Schema.Struct({ eas: Schema.Struct({ projectId: Schema.String }) }) });
const getProjectId = (): Option.Option<string> =>
  pipe(
    Option.fromNullOr(Constants.expoConfig),
    Option.flatMap(Schema.decodeUnknownOption(ProjectConfig)),
    Option.map(({ extra }) => extra.eas.projectId),
  );

/** This phone's Expo push token, which needs the EAS project id the build carries. */
async function expoPushToken(): Promise<string> {
  const projectId = Option.getOrThrowWith(getProjectId(), () => new Error("This build carries no EAS project id, so it cannot receive pushes."));
  return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
}

const tokenIf = async (mayNotify: boolean): Promise<Option.Option<string>> => (mayNotify ? Option.some(await expoPushToken()) : Option.none());

export const phoneApproval: PhoneApproval = {
  supported: true,
  async askForPushToken() {
    await ensureChannel();
    return tokenIf((await Notifications.requestPermissionsAsync()).granted);
  },
  async getPushTokenIfAllowed() {
    await ensureChannel().catch(ignore);
    return tokenIf((await Notifications.getPermissionsAsync()).granted);
  },
};
