import { startActivityAsync } from "expo-intent-launcher";

export async function launchOdkCollect(): Promise<void> {
  await startActivityAsync("android.intent.action.VIEW", {
    type: "vnd.android.cursor.dir/vnd.odk.form",
    packageName: "org.odk.collect.android",
  });
}
