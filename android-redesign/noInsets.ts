// Copies y and z only: what React Native reports when the window has no insets yet.
import { StatusBar } from "react-native";
(StatusBar as { currentHeight?: number }).currentHeight = 0;
