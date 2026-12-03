import { MessageSquareWarning } from "lucide-react-native";
import { useTranslation } from "react-i18next";

import { SectionIntroduction } from "@/components/layout/section-introduction";

export function ComplaintsScreen() {
  const { t } = useTranslation();
  return <SectionIntroduction icon={MessageSquareWarning} title={t("complaints.title")} description={t("complaints.description")} />;
}
