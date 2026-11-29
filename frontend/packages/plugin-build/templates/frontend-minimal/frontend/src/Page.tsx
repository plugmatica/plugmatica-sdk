import { usePluginI18n } from "@plugmatica/plugin-sdk";
import { Card, Stack, Typography } from "@plugmatica/ui-kit";

export default function Page() {
  const { t } = usePluginI18n();
  return (
    <Stack gap="lg">
      <Typography.Text as="h1" size="2xl" weight="semibold">
        {t("page.title")}
      </Typography.Text>
      <Card>
        <Typography.Text>{t("page.body")}</Typography.Text>
      </Card>
    </Stack>
  );
}
