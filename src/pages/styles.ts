import { StyleSheet } from "react-native";

export const styles = StyleSheet.create({
  container: { alignItems: "center", flex: 1, gap: 8, justifyContent: "center", padding: 24 },
  title: { fontSize: 32, fontWeight: "600" },
  subtitle: { fontSize: 16, opacity: 0.7 },
  panel: { alignItems: "center", gap: 12, marginTop: 24, minWidth: 260 },
  handle: { fontSize: 24, fontWeight: "500" },
  note: { fontSize: 14, opacity: 0.6, textAlign: "center" },
  primary: { backgroundColor: "#111", borderRadius: 8, paddingHorizontal: 20, paddingVertical: 12 },
  primaryLabel: { color: "#fff", fontSize: 16, fontWeight: "500" },
  secondary: { borderColor: "#ccc", borderRadius: 8, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 12 },
  secondaryLabel: { fontSize: 16 },
  publicKey: { fontFamily: "monospace", fontSize: 13, maxWidth: 360 },
  error: { color: "#b00", fontSize: 14, marginTop: 16, maxWidth: 360, textAlign: "center" },
  details: { alignSelf: "stretch", gap: 8, maxWidth: 360 },
  detailRow: { flexDirection: "row", gap: 12 },
  detailLabel: { fontSize: 14, opacity: 0.6, width: 84 },
  detailValues: { flex: 1, gap: 2 },
  detailValue: { fontSize: 14 },
  /** Green and bold beside the ✓, so trusted reads at a glance; the symbol and words carry it for anyone who can't see green. */
  trusted: { color: "#137333", fontWeight: "600" },
  /** Dark text on a pale amber box, unlike the plain trusted row in shape as well as color. */
  notTrusted: { alignSelf: "flex-start", backgroundColor: "#fdecc8", borderRadius: 4, color: "#3d2a00", fontWeight: "600", paddingHorizontal: 6 },
  trust: { alignSelf: "stretch", gap: 8, maxWidth: 360 },
  checkboxRow: { alignItems: "center", flexDirection: "row", gap: 8 },
  checkbox: { alignItems: "center", borderColor: "#555", borderRadius: 4, borderWidth: 1, height: 20, justifyContent: "center", width: 20 },
  checkboxTicked: { backgroundColor: "#111", borderColor: "#111" },
  checkboxMark: { color: "#fff", fontSize: 14, lineHeight: 16 },
  checkboxLabel: { fontSize: 16 },
  input: { borderColor: "#ccc", borderRadius: 8, borderWidth: 1, fontSize: 16, paddingHorizontal: 12, paddingVertical: 8 },
  inputDisabled: { color: "#888" },
});
