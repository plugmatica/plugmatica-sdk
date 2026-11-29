import * as React from "react";
import { SettingsBlock } from "@plugmatica/blocks";
import { Stack, Typography } from "@plugmatica/ui-kit";
import { useForm } from "react-hook-form";

type Preferences = { enabled: boolean; frequency: string };

export default function SettingsBlockDemo() {
  const [saved, setSaved] = React.useState<Preferences>({
    enabled: true,
    frequency: "weekly",
  });
  const form = useForm<Preferences>({ defaultValues: saved });

  return (
    <Stack gap="md">
      <SettingsBlock<Preferences>
        extension="preferences.card"
        title="Digest preferences"
        description="This setting is saved independently from the rest of the page."
        form={{
          form,
          fields: [
            { kind: "switch", name: "enabled", label: "Enable digest" },
            {
              kind: "select",
              name: "frequency",
              label: "Frequency",
              options: [
                { value: "daily", label: "Daily" },
                { value: "weekly", label: "Weekly" },
              ],
            },
          ],
          actions: [
            { key: "reset", label: "Reset" },
            { key: "save", type: "submit", label: "Save preferences" },
          ],
          onAction: (action) => {
            if (action.key === "reset") form.reset(saved);
          },
          onSubmit: (values) => {
            setSaved(values);
            form.reset(values);
          },
        }}
      />
      <Typography.Text color="muted">
        Saved value: {saved.enabled ? saved.frequency : "disabled"}
      </Typography.Text>
    </Stack>
  );
}
