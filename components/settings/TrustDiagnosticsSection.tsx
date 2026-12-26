import React, { useEffect, useState } from "react";
import { View, StyleSheet } from "react-native";
import { ThemedText } from "@/components/ThemedText";
import { Colors } from "@/constants/Colors";
import {
  formatNativeTrustCallSummary,
  runTrustDiagnosticsSuite,
} from "@/services/trustDiagnostics";

/** v22: non-focusable diagnostics; reads TM counters AFTER JS + native self-checks finish. */
export const TrustDiagnosticsSection: React.FC = () => {
  const [diag, setDiag] = useState("自檢完成後讀取…");
  const [jsCheck, setJsCheck] = useState("自檢中…");
  const [nativeCheck, setNativeCheck] = useState("自檢中…");
  useEffect(() => {
    let alive = true;
    runTrustDiagnosticsSuite().then((result) => {
      if (!alive) return;
      setJsCheck(result.jsSelfCheck);
      setNativeCheck(result.nativeSelfCheck);
      setDiag(result.diagnostics);
    });
    return () => {
      alive = false;
    };
  }, []);
  return (
    <View style={styles.card} accessible={false}>
      <ThemedText style={styles.title}>憑證信任診斷（ffzy）</ThemedText>
      <ThemedText style={styles.line}>{diag}</ThemedText>
      <ThemedText style={styles.line}>{formatNativeTrustCallSummary(diag)}</ThemedText>
      <ThemedText style={styles.line}>JS fetch 自檢：{jsCheck}</ThemedText>
      <ThemedText style={styles.line}>原生 TLS 自檢：{nativeCheck}</ThemedText>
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
