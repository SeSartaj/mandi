import { Check, Languages, X } from "lucide-react-native";
import { useState } from "react";
import { ActivityIndicator, Modal, Pressable, View } from "react-native";
import { useTranslation } from "react-i18next";
import { SlideInDown, SlideOutDown } from "react-native-reanimated";

import { Icon } from "@/components/ui/icon";
import { NativeOnlyAnimatedView } from "@/components/ui/native-only-animated-view";
import { Text } from "@/components/ui/text";
import { useAppLanguage } from "../../hooks/use-app-language";
import { useAppTheme } from "@/features/theme";
import type { LanguageCode } from "../../types";

/** Language codes are Latin abbreviations, so they never mirror. */
const LTR_TEXT = { writingDirection: "ltr" } as const;

interface LanguageSelectorModalProps {
  visible: boolean;
  onClose: () => void;
}

export function LanguageSelectorModal({
  visible,
  onClose,
}: LanguageSelectorModalProps) {
  const { t } = useTranslation();
  const { language, languageInfo, supportedLanguages, changeLanguage } =
    useAppLanguage();
  const { colors } = useAppTheme();

  const [pendingCode, setPendingCode] = useState<LanguageCode | null>(null);

  // Resetting while rendering is the sanctioned way to drop state tied to a
  // prop that changed; an effect would paint one stale frame first.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (!visible) setPendingCode(null);
  }

  const select = async (code: LanguageCode) => {
    if (pendingCode) return;
    if (code === language) {
      onClose();
      return;
    }

    setPendingCode(code);
    try {
      await changeLanguage(code);
      onClose();
    } catch {
      // The provider already reported the failure; keep the sheet open so the
      // selection can be retried.
      setPendingCode(null);
    }
  };

  return (
    <Modal
      animationType="fade"
      onRequestClose={onClose}
      presentationStyle="overFullScreen"
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View className="flex-1 justify-end">
        <Pressable
          accessibilityLabel={t("common.close")}
          accessibilityRole="button"
          className="absolute inset-0 bg-overlay/60"
          onPress={onClose}
        />

        <NativeOnlyAnimatedView
          entering={SlideInDown.duration(240)}
          exiting={SlideOutDown.duration(180)}
        >
          <View
            className="gap-5 rounded-t-3xl border-t border-border bg-popover px-safe-offset-5 pb-safe-offset-6 pt-3"
            // A modal renders outside the root view on iOS, so it does not
            // inherit the app's layout direction and has to set its own.
            style={{ direction: languageInfo.direction }}
          >
            <View className="h-1.5 w-12 self-center rounded-full bg-muted-foreground/30" />

            <View className="flex-row items-start justify-between gap-3">
              <View className="shrink flex-row items-center gap-3">
                <View className="rounded-2xl bg-primary/10 p-3">
                  <Icon as={Languages} className="text-primary" size={22} />
                </View>
                <View className="shrink gap-0.5">
                  <Text className="text-xl font-bold text-popover-foreground">
                    {t("settings.language.selectorTitle")}
                  </Text>
                  <Text className="text-sm leading-5 text-muted-foreground">
                    {t("settings.language.description")}
                  </Text>
                </View>
              </View>

              <Pressable
                accessibilityLabel={t("common.close")}
                accessibilityRole="button"
                className="size-11 items-center justify-center rounded-full bg-muted active:opacity-70"
                onPress={onClose}
              >
                <Icon as={X} className="text-muted-foreground" size={20} />
              </Pressable>
            </View>

            <View
              accessibilityLabel={t("settings.language.selectorTitle")}
              accessibilityRole="radiogroup"
              className="gap-2"
            >
              {supportedLanguages.map((item) => {
                const selected = item.code === language;
                const pending = pendingCode === item.code;
                const disabled = pendingCode !== null && !pending;

                return (
                  <Pressable
                    accessibilityLabel={
                      selected
                        ? t("accessibility.selectedLanguage", {
                            language: item.nativeName,
                          })
                        : t("accessibility.selectLanguage", {
                            language: item.nativeName,
                          })
                    }
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected, disabled, selected }}
                    className={`min-h-16 justify-center rounded-2xl border px-3 py-2 active:opacity-80 ${
                      selected
                        ? "border-primary bg-primary/10"
                        : "border-border bg-card"
                    } ${disabled ? "opacity-50" : ""}`}
                    disabled={disabled}
                    key={item.code}
                    onPress={() => void select(item.code)}
                  >
                    <View className="flex-row items-center gap-3">
                      <View
                        className={`size-11 items-center justify-center rounded-xl ${
                          selected ? "bg-primary" : "bg-muted"
                        }`}
                      >
                        <Text
                          className={`text-sm font-bold uppercase ${
                            selected
                              ? "text-primary-foreground"
                              : "text-muted-foreground"
                          }`}
                          style={LTR_TEXT}
                        >
                          {item.code}
                        </Text>
                      </View>

                      <View className="shrink gap-0.5">
                        <Text className="text-base font-semibold text-card-foreground">
                          {item.nativeName}
                        </Text>
                        {item.label !== item.nativeName ? (
                          <Text className="text-sm text-muted-foreground">
                            {item.label}
                          </Text>
                        ) : null}
                      </View>

                      <View className="grow" />

                      {pending ? (
                        <ActivityIndicator color={colors.primary} size="small" />
                      ) : selected ? (
                        <View className="rounded-full bg-primary p-1">
                          <Icon
                            as={Check}
                            className="text-primary-foreground"
                            size={16}
                          />
                        </View>
                      ) : (
                        <View className="size-6 rounded-full border-2 border-muted-foreground/40" />
                      )}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </NativeOnlyAnimatedView>
      </View>
    </Modal>
  );
}
