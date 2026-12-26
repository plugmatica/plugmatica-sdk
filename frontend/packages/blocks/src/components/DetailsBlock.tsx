import * as React from "react";
import {
  Card,
  DescriptionList,
  Typography,
  useUiI18n,
  type CardProps,
  type DescriptionListProps,
  type DescriptionListItem,
} from "@plugmatica/ui-kit";
import { assertStableKeys } from "../internal/definitions";
import { resolveDetailDisplayValue } from "./detailValueModel";

/** Stable, optionally hidden detail item; zero and false are not missing values. */
export interface DetailDefinition extends Omit<
  DescriptionListItem,
  "key" | "className"
> {
  key: string;
  hidden?: boolean;
}

/** Card + semantic description list, using the existing responsive UI-kit layout. */
export interface DetailsBlockProps extends Omit<CardProps, "children"> {
  items: readonly DetailDefinition[];
  columns?: DescriptionListProps["columns"];
  orientation?: DescriptionListProps["orientation"];
  density?: CardProps["density"];
  emptyValue?: React.ReactNode;
}

/** A read-only record summary. The owning extension is the standard card. */
export function DetailsBlock({
  items,
  columns = 2,
  orientation = "vertical",
  density,
  emptyValue,
  ...card
}: DetailsBlockProps) {
  const { t } = useUiI18n();
  assertStableKeys(
    items.map((item) => item.key),
    "DetailsBlock.items",
  );
  return (
    <Card {...card} density={density}>
      <DescriptionList
        density={density === "compact" ? "compact" : "default"}
        columns={columns}
        orientation={orientation}
        items={items
          .filter((item) => !item.hidden)
          .map(({ hidden: _hidden, ...item }) => ({
            ...item,
            value: resolveDetailDisplayValue(
              item.value,
              emptyValue ?? (
                <Typography.Text color="muted">
                  {t("labels.empty")}
                </Typography.Text>
              ),
              t("labels.yes"),
              t("labels.no"),
            ),
          }))}
      />
    </Card>
  );
}
