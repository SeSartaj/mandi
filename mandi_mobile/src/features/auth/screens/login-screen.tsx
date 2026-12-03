import { Stack, router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Text } from "@/components/ui/text";
import { useAuth } from "../hooks/use-auth";
import { getApiErrorMessage } from "../lib/errors";

export function LoginScreen() {
  const { t } = useTranslation();
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function submit() {
    setError("");
    setIsSubmitting(true);
    try {
      await signIn(email.trim(), password);
      router.replace("/(tabs)/(home)");
    } catch (reason) {
      setError(getApiErrorMessage(reason, t("mandi.loginFailed"), t("mandi.connectionFailed")));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <KeyboardAvoidingView className="flex-1 bg-background" behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView contentContainerClassName="flex-grow justify-center px-6 py-12" keyboardShouldPersistTaps="handled">
        <View className="mx-auto w-full max-w-md gap-8">
          <View className="gap-3">
            <View className="size-14 items-center justify-center rounded-2xl bg-primary">
              <Text className="text-2xl font-bold text-primary-foreground">M</Text>
            </View>
            <View className="gap-2">
              <Text className="text-3xl font-bold text-foreground">{t("mandi.appName")}</Text>
              <Text className="text-base leading-6 text-muted-foreground">{t("mandi.loginDescription")}</Text>
            </View>
          </View>

          <View className="gap-5 rounded-3xl border border-border bg-card p-5">
            <View className="gap-2">
              <Text className="text-sm font-medium text-card-foreground">{t("mandi.email")}</Text>
              <TextInput
                accessibilityLabel={t("mandi.email")}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                onChangeText={setEmail}
                placeholder={t("mandi.emailPlaceholder")}
                placeholderTextColor="#8a8f98"
                className="h-12 rounded-xl border border-border bg-background px-4 text-base text-foreground"
                value={email}
              />
            </View>
            <View className="gap-2">
              <Text className="text-sm font-medium text-card-foreground">{t("mandi.password")}</Text>
              <TextInput
                accessibilityLabel={t("mandi.password")}
                autoCapitalize="none"
                autoComplete="current-password"
                onChangeText={setPassword}
                onSubmitEditing={() => void submit()}
                placeholder={t("mandi.passwordPlaceholder")}
                placeholderTextColor="#8a8f98"
                secureTextEntry
                className="h-12 rounded-xl border border-border bg-background px-4 text-base text-foreground"
                value={password}
              />
            </View>
            {error ? <Text accessibilityRole="alert" className="text-sm text-destructive">{error}</Text> : null}
            <Pressable
              accessibilityRole="button"
              disabled={isSubmitting || !email.trim() || !password}
              onPress={() => void submit()}
              className="h-12 flex-row items-center justify-center gap-2 rounded-xl bg-primary active:opacity-80 disabled:opacity-50"
            >
              {isSubmitting ? <ActivityIndicator color="white" /> : null}
              <Text className="font-semibold text-primary-foreground">{t("mandi.signIn")}</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
