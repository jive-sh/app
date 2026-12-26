/**
 * Every Tamagui component the app draws with, each from the entry that holds it and nothing else. The app never imports
 * `tamagui` itself: that entry loads every component, and its Sheet loads `react-native-safe-area-context`, a native
 * module the installed app (runtime 0.5.0) doesn't carry. An update that loaded it would not reach that app.
 */
export { Text as CoreText, FontLanguage, TamaguiProvider, Theme, createTamagui, styled } from "@tamagui/core";
export { Image } from "@tamagui/image";
export { ScrollView } from "@tamagui/scroll-view";
export { Spinner } from "@tamagui/spinner";
export { XStack, YStack, type XStackProps } from "@tamagui/stacks";
export { Button, type ButtonProps } from "tamagui/button";
export { Checkbox } from "tamagui/checkbox";
export { Input, type InputProps } from "tamagui/input";
export { Label } from "tamagui/label";
