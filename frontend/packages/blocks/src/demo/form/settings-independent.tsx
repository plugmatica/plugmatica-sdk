import * as React from "react";
import { SettingsBlock } from "@plugmatica/blocks";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";
import { useForm } from "react-hook-form";

type Digest = { enabled: boolean };
type Locale = { language: string };

/** Independent FormBlock transactions, including one externally pending card. */
export default function IndependentSettingsDemo() {
  const [digestSaved, setDigestSaved] = React.useState(true);
  const [localeSaved, setLocaleSaved] = React.useState("en");
  const [pending, setPending] = React.useState(false);
  const digest = useForm<Digest>({ defaultValues: { enabled: true } });
  const locale = useForm<Locale>({ defaultValues: { language: "en" } });

  return (
    <Stack gap="md">
      <Button
        type="button"
        variant="outlined"
        onClick={() => setPending((v) => !v)}
      >
        {pending
          ? "Release digest save lock"
          : "Simulate a pending digest save"}
      </Button>
      <SettingsBlock<Digest>
        extension="examples.settings.digest"
        title="Digest notifications"
        description="This card becomes busy without blocking the separate locale card."
        form={{
          form: digest,
          pending,
          fields: [{ kind: "switch", name: "enabled", label: "Email digest" }],
          actions: [{ key: "save", type: "submit", label: "Save digest" }],
          onSubmit: (values) => {
            setDigestSaved(values.enabled);
            digest.reset(values);
          },
        }}
      />
      <SettingsBlock<Locale>
        extension="examples.settings.language"
        title="Language"
        description="Change and save this preference independently."
        form={{
          form: locale,
          fields: [
            {
              kind: "select",
              name: "language",
              label: "Language",
              options: [
                { value: "en", label: "English" },
                { value: "fr", label: "French" },
              ],
            },
          ],
          actions: [{ key: "save", type: "submit", label: "Save language" }],
          onSubmit: (values) => {
            setLocaleSaved(values.language);
            locale.reset(values);
          },
        }}
      />
      <Typography.Text color="muted">
        Saved independently: digest {digestSaved ? "on" : "off"}, language{" "}
        {localeSaved}.
      </Typography.Text>
    </Stack>
  );
}
