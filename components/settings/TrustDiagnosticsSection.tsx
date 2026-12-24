import React, { useEffect, useState } from "react";
import { View, StyleSheet } from "react-native";
import { ThemedText } from "@/components/ThemedText";
import { Colors } from "@/constants/Colors";
import { getTrustDiagnostics, selfCheckFfzyTls } from "@/services/trustDiagnostics";

/** v19: non-focusable diagnostics so ffzy SSL state is visible on the TV. */
export const TrustDiagnosticsSection: React.FC = () => {
  const [diag, setDiag] = useState("讀取中…");
  const [selfCheck, setSelfCheck] = useState("自檢中…");
  useEffect(() => {
    let alive = true;
    getTrustDiagnostics().then((d) => alive && setDiag(d));
    selfCheckFfzyTls().then((r) => alive && setSelfCheck(r));
    return () => {
      alive = false;
    };
  }, []);
  return (
    <View style={styles.card} accessible={false}>
      <ThemedText style={styles.title}>憑證信任診斷（ffzy）</ThemedText>
      <ThemedText style={styles.line}>{diag}</ThemedText>
      <ThemedText style={styles.line}>ffzy 自檢：{selfCheck}</ThemedText>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    padding: 16,
    marginBottom: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    backgroundColor: Colors.dark.surface,
  },
  title: { fontSize: 16, fontWeight: "bold", color: Colors.dark.text, marginBottom: 6 },
  line: { fontSize: 13, color: Colors.dark.textMuted, marginTop: 2 },
});
