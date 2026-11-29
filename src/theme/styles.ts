import { Platform, StatusBar, StyleSheet } from "react-native";
import type { Palette } from "./palettes";

/** Room for the status bar, which Android draws over the page. */
const TOP_INSET = Platform.OS === "android" ? (typeof StatusBar.currentHeight === "number" ? StatusBar.currentHeight : 24) + 16 : 24;

/** The pages' styles in one palette's colours; no colour is written here, only `palette` fields. */
export function stylesFor(palette: Palette) {
  return StyleSheet.create({
    screen: { backgroundColor: palette.background, flex: 1 },
    scrollContent: { flexGrow: 1, paddingTop: TOP_INSET },
    container: { alignItems: "center", flex: 1, gap: 8, justifyContent: "center", padding: 24 },
    title: { color: palette.text, fontSize: 32, fontWeight: "600" },
    subtitle: { color: palette.mutedText, fontSize: 16 },
    panel: { alignItems: "center", gap: 12, marginTop: 24, minWidth: 260 },
    handle: { color: palette.text, fontSize: 24, fontWeight: "500" },
    note: { color: palette.mutedText, fontSize: 14, maxWidth: 360, textAlign: "center" },
    primary: { backgroundColor: palette.primaryBackground, borderColor: palette.primaryBackground, borderRadius: 8, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 12 },
    primaryLabel: { color: palette.primaryText, fontSize: 16, fontWeight: "500" },
    secondary: { borderColor: palette.border, borderRadius: 8, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 12 },
    secondaryLabel: { color: palette.text, fontSize: 16 },
    /** A smaller button, for a row's actions. */
    smallPrimary: { backgroundColor: palette.primaryBackground, borderColor: palette.primaryBackground, borderRadius: 6, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 6 },
    smallPrimaryLabel: { color: palette.primaryText, fontSize: 14, fontWeight: "500" },
    smallSecondary: { borderColor: palette.border, borderRadius: 6, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 6 },
    smallSecondaryLabel: { color: palette.text, fontSize: 14 },
    publicKey: { color: palette.text, fontFamily: "monospace", fontSize: 13, maxWidth: 360 },
    error: { color: palette.errorText, fontSize: 14, marginTop: 16, maxWidth: 360, textAlign: "center" },
    details: { alignSelf: "stretch", gap: 8, maxWidth: 360 },
    detailRow: { flexDirection: "row", gap: 12 },
    detailLabel: { color: palette.mutedText, fontSize: 14, width: 104 },
    detailValues: { flex: 1, gap: 2 },
    detailValue: { color: palette.text, fontSize: 14 },
    /** Bold beside the ✓, so trusted reads at a glance; the symbol and words carry it for anyone who can't see green. */
    trusted: { color: palette.trustedText, fontWeight: "600" },
    /** Text on a box far from the page in lightness, unlike the plain trusted row in shape as well as colour. */
    notTrusted: { alignSelf: "flex-start", backgroundColor: palette.notTrustedBackground, borderRadius: 4, color: palette.notTrustedText, fontWeight: "600", paddingHorizontal: 6 },
    trust: { alignSelf: "stretch", gap: 8, maxWidth: 360 },
    checkboxRow: { alignItems: "center", flexDirection: "row", gap: 8 },
    checkbox: { alignItems: "center", borderColor: palette.border, borderRadius: 4, borderWidth: 1, height: 20, justifyContent: "center", width: 20 },
    checkboxTicked: { backgroundColor: palette.primaryBackground, borderColor: palette.primaryBackground },
    checkboxMark: { color: palette.primaryText, fontSize: 14, lineHeight: 16 },
    checkboxLabel: { color: palette.text, fontSize: 16 },
    input: { borderColor: palette.border, borderRadius: 8, borderWidth: 1, color: palette.text, fontSize: 16, paddingHorizontal: 12, paddingVertical: 8 },
    inputDisabled: { color: palette.disabledText },
    /** One machine or organization: an outlined card, its rows left-aligned. */
    card: { alignSelf: "stretch", borderColor: palette.border, borderRadius: 8, borderWidth: 1, gap: 8, maxWidth: 360, padding: 12 },
    cardTitle: { color: palette.text, fontSize: 16, fontWeight: "600" },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    /** System, Light and Dark side by side; the chosen one filled and marked ✓. */
    segments: { flexDirection: "row", gap: 8 },
    versionLine: { color: palette.mutedText, fontSize: 12, paddingBottom: 32, paddingHorizontal: 24, paddingTop: 16, textAlign: "center" },
  });
}

export type Styles = ReturnType<typeof stylesFor>;
