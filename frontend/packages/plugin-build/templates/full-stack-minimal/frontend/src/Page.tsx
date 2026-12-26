import * as React from "react";
import { usePluginApi, usePluginI18n } from "@plugmatica/plugin-sdk";
import { Callout, Stack, Typography } from "@plugmatica/ui-kit";

type Greeting = { message: string };

export default function Page() {
  const { t } = usePluginI18n();
  const api = usePluginApi();
  const [greeting, setGreeting] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    let active = true;
    api
      .get<Greeting>("/hello")
      .then((result) => {
        if (active) setGreeting(result.message);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [api]);

  return (
    <Stack gap="lg">
      <Typography.Text as="h1" size="2xl" weight="semibold">
        {t("page.title")}
      </Typography.Text>
      <Callout>{t("page.body")}</Callout>
      <Callout>
        {failed
          ? t("page.backend.error")
          : (greeting ?? t("page.backend.loading"))}
      </Callout>
    </Stack>
  );
}
