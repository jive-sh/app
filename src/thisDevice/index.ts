import * as Device from "expo-device";

/** The name this device is listed under until the server keeps one: the phone's model. */
export const thisDeviceName: string = Device.modelName ?? "This phone";
