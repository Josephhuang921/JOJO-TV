import React from "react";
import { View, Text, Pressable, StyleSheet, Platform } from "react-native";
import { Colors } from "@/constants/Colors";
import { AppErrorLogManager } from "@/utils/errorLog";

interface AppErrorBoundaryProps {
  children: React.ReactNode;
  /** Logical scope name (e.g. "root", "home", "live", "play") for diagnostics. */
  scope?: string;
  /** Optional navigation callback to return home (when rendered inside expo-router). */
  onGoHome?: () => void;
  /** Optional callback triggered when the user chooses to retry. */
  onRetry?: () => void;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: "",
    };
  }

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const message =
      error instanceof Error && error.message
        ? error.message
        : typeof error === "string" && error
        ? error
        : "頁面發生未預期的錯誤";
    return {
      hasError: true,
      errorMessage: message.slice(0, 240),
    };
  }

  componentDidCatch(error: unknown, errorInfo: React.ErrorInfo): void {
    const scope = this.props.scope || "root";
    AppErrorLogManager.record({
      type: "js",
      message: error,
      page: scope,
      stage: errorInfo?.componentStack ? "react_render" : "error_boundary",
    }).catch(() => {});
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: "" });
    this.props.onRetry?.();
  };

  private handleGoHome = () => {
    this.setState({ hasError: false, errorMessage: "" });
    this.props.onGoHome?.();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const scopeLabel = this.props.scope && this.props.scope !== "root" ? `（${this.props.scope}）` : "";

    return (
      <View style={styles.container}>
        <View style={styles.card}>
          <Text style={styles.title}>畫面發生異常{scopeLabel}</Text>
          <Text style={styles.message} numberOfLines={4}>
            {this.state.errorMessage || "請嘗試重試或返回首頁。詳細資訊已記錄於設定頁診斷區。"}
          </Text>
          <View style={styles.actions}>
            <Pressable
              focusable={true}
              hasTVPreferredFocus={true}
              android_ripple={Platform.isTV ? { color: "transparent" } : undefined}
              onPress={this.handleRetry}
              style={({ focused }) => [
                styles.button,
                styles.primaryButton,
                focused && styles.buttonFocused,
              ]}
              accessibilityRole="button"
              accessibilityLabel="重試"
            >
              {({ focused }) => (
                <Text style={[styles.buttonText, focused && styles.buttonTextFocused]}>重試</Text>
              )}
            </Pressable>

            {this.props.onGoHome ? (
              <Pressable
                focusable={true}
                android_ripple={Platform.isTV ? { color: "transparent" } : undefined}
                onPress={this.handleGoHome}
                style={({ focused }) => [styles.button, focused && styles.buttonFocused]}
                accessibilityRole="button"
                accessibilityLabel="返回首頁"
              >
                {({ focused }) => (
                  <Text style={[styles.buttonText, focused && styles.buttonTextFocused]}>
                    返回首頁
                  </Text>
                )}
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.dark.background,
    justifyContent: "center",
    alignItems: "center",
    padding: 32,
  },
  card: {
    width: "100%",
    maxWidth: 560,
    backgroundColor: Colors.dark.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    padding: 28,
    alignItems: "center",
  },
  title: {
    color: "#FFFFFF",
    fontSize: 22,
    fontWeight: "800",
    marginBottom: 12,
    textAlign: "center",
  },
  message: {
    color: Colors.dark.textMuted,
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 24,
    textAlign: "center",
  },
  actions: {
    flexDirection: "row",
    gap: 16,
    justifyContent: "center",
    flexWrap: "wrap",
  },
  button: {
    minWidth: 128,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 3,
    borderColor: Colors.dark.border,
    backgroundColor: Colors.dark.surfaceElevated,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryButton: {
    backgroundColor: Colors.dark.primary,
    borderColor: "transparent",
  },
  buttonFocused: {
    borderColor: Colors.dark.focusBorder,
    backgroundColor: "rgba(0, 187, 94, 0.36)",
  },
  buttonText: {
    color: Colors.dark.text,
    fontSize: 16,
    fontWeight: "700",
  },
  buttonTextFocused: {
    color: "#FFFFFF",
  },
});

export default AppErrorBoundary;
