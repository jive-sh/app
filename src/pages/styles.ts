import { StyleSheet } from "react-native";

export const styles = StyleSheet.create({
  container: { alignItems: "center", flex: 1, gap: 8, justifyContent: "center", padding: 24 },
  title: { fontSize: 32, fontWeight: "600" },
  subtitle: { fontSize: 16, opacity: 0.7 },
  panel: { alignItems: "center", gap: 12, marginTop: 24, minWidth: 260 },
  handle: { fontSize: 24, fontWeight: "500" },
  code: { fontFamily: "monospace", fontSize: 28, fontWeight: "600", letterSpacing: 2 },
  note: { fontSize: 14, opacity: 0.6, textAlign: "center" },
  primary: { backgroundColor: "#111", borderRadius: 8, paddingHorizontal: 20, paddingVertical: 12 },
  primaryLabel: { color: "#fff", fontSize: 16, fontWeight: "500" },
  secondary: { borderColor: "#ccc", borderRadius: 8, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 12 },
  secondaryLabel: { fontSize: 16 },
  error: { color: "#b00", fontSize: 14, marginTop: 16, maxWidth: 360, textAlign: "center" },
});
