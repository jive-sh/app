import { Option } from "effect";
import * as SecureStore from "expo-secure-store";

const key = "jive.session.place";

export const getLastPlace = async () => Option.fromNullOr(await SecureStore.getItemAsync(key));
export const saveLastPlace = (snapshot: string) => SecureStore.setItemAsync(key, snapshot);
export const forgetLastPlace = () => SecureStore.deleteItemAsync(key);
