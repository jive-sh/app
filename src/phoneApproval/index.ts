import { api } from "@jive-sh/server-client";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { server } from "../server";
import type { PhoneApproval } from "./interface";

/** The channel `@jive-sh/server` pushes sign-in requests on; Android drops a push naming a channel that does not exist. */
const SIGN_IN_REQUEST_CHANNEL = "sign-in-requests";

// A request that arrives while the app is open still shows, since it may be the one the person is waiting for.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

async function ensureChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(SIGN_IN_REQUEST_CHANNEL, {
    name: "Sign-in requests",
    description: "A program asks to sign in to your Jive account",
    importance: Notifications.AndroidImportance.MAX,
  });
}

// Created at launch too: pushes reach a phone already on the list after a reinstall, before anyone opens the toggle.
void ensureChannel();

/** This phone's Expo push token, which needs the EAS project id the build carries. */
async function expoPushToken(): Promise<string> {
  const projectId = Constants.expoConfig?.extra?.eas?.projectId;
  if (typeof projectId !== "string") throw new Error("This build carries no EAS project id, so it cannot receive pushes.");
  return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
}

export const phoneApproval: PhoneApproval = {
  supported: true,
  async isOn(sessionToken) {
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) return false;
    const [token, devices] = await Promise.all([expoPushToken(), server.query(api.approvalDevices.list, { sessionToken })]);
    return devices?.some((device) => device.expoPushToken === token) ?? false;
  },
  async turnOn(sessionToken) {
    await ensureChannel();
    const permission = await Notifications.requestPermissionsAsync();
    if (!permission.granted) throw new Error("Jive needs permission to notify you, to show sign-in requests. Allow it in Settings.");
    const label = Device.modelName ?? "Phone";
    await server.mutation(api.approvalDevices.enable, { sessionToken, expoPushToken: await expoPushToken(), label });
  },
  async pushTokenIfAllowed() {
    return (await Notifications.getPermissionsAsync()).granted ? await expoPushToken() : undefined;
  },
  async turnOff(sessionToken) {
    await server.mutation(api.approvalDevices.disable, { sessionToken, expoPushToken: await expoPushToken() });
  },
};
