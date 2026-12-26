import * as React from "react";
import type { FieldValues } from "react-hook-form";
import { Card, type CardProps } from "@plugmatica/ui-kit";
import { FormBlock, type FormBlockProps } from "./FormBlock";

/** A settings card with a local, independently submitted form definition. */
export interface SettingsBlockProps<TValues extends FieldValues> extends Omit<
  CardProps,
  "children"
> {
  form: FormBlockProps<TValues>;
}

/** Card + FormBlock; it never merges unrelated settings into one transaction. */
export function SettingsBlock<TValues extends FieldValues>({
  form,
  ...card
}: SettingsBlockProps<TValues>) {
  // FormBlock already marks its form busy; announce the same state at the
  // containing settings-card boundary without overriding an explicit owner ARIA prop.
  const busy = Boolean(form.pending || form.form.formState.isSubmitting);
  return (
    <Card {...card} aria-busy={card["aria-busy"] ?? (busy || undefined)}>
      <FormBlock<TValues> {...form} />
    </Card>
  );
}
