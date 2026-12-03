import { TabStack } from "@/features/navigation/components/stacks/tab-stack";

export default function InspectionsLayout() {
  return <TabStack screen="inspections" titleKey="navigation.inspections" headerShown={false} />;
}
