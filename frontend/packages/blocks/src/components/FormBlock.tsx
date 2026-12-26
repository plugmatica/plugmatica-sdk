import * as React from "react";
import type { FieldValues } from "react-hook-form";
import {
  Button,
  Form,
  Grid,
  SheetBody,
  SheetFooter,
  useUiI18n,
  FormInput,
  FormTextArea,
  FormInputNumber,
  FormSelect,
  FormCheckbox,
  FormSwitch,
  FormDatePicker,
  FormDateTimePicker,
  FormTimePicker,
  FormSlider,
  type ActionDefinition,
  type ActionInvocationPayload,
  type FormProps,
  type GridProps,
} from "@plugmatica/ui-kit";
import { ResourceError } from "../ResourceFeedback";
import { assertStableKeys } from "../internal/definitions";

/** Control props are the real UI-kit props, not a second field schema. */
type Field<Kind extends string, Props> = Omit<Props, "label" | "children"> & {
  kind: Kind;
  /** Every ordinary control has a visible, localized label. */
  label: string;
  /** Hide presentation while retaining registration, identity and its current value. */
  hidden?: boolean;
};

/** Typed, props-first controls. `name` is a React Hook Form path into TValues. */
export type FieldDefinition<TValues extends FieldValues> =
  | Field<"text", React.ComponentProps<typeof FormInput<TValues>>>
  | Field<"textarea", React.ComponentProps<typeof FormTextArea<TValues>>>
  | Field<"number", React.ComponentProps<typeof FormInputNumber<TValues>>>
  | Field<"select", React.ComponentProps<typeof FormSelect<TValues>>>
  | Field<"checkbox", React.ComponentProps<typeof FormCheckbox<TValues>>>
  | Field<"switch", React.ComponentProps<typeof FormSwitch<TValues>>>
  | Field<"date", React.ComponentProps<typeof FormDatePicker<TValues>>>
  | Field<"datetime", React.ComponentProps<typeof FormDateTimePicker<TValues>>>
  | Field<"time", React.ComponentProps<typeof FormTimePicker<TValues>>>
  | Field<"slider", React.ComponentProps<typeof FormSlider<TValues>>>;

/** Native form intent plus the platform's structured action presentation. */
export interface FormActionDefinition extends ActionDefinition {
  type?: "button" | "submit" | "reset";
}

/** Owner-side action binding; descriptions remain inspectable by builders. */
export type FormActionHandler = (
  action: Readonly<FormActionDefinition>,
  payload: ActionInvocationPayload,
) => unknown | Promise<unknown>;

/** Form, fields, validation, error feedback and ordered actions as one definition. */
export interface FormBlockProps<TValues extends FieldValues> extends Omit<
  FormProps<TValues, unknown>,
  "children"
> {
  fields: readonly FieldDefinition<TValues>[];
  actions: readonly FormActionDefinition[];
  onAction?: FormActionHandler;
  /** Optional responsive UI-kit Grid. Omitting it gives the standard form stack. */
  fieldLayout?: Omit<GridProps, "children">;
  /** EditorSheet selects sheet: scrollable fields and persistent footer actions. */
  presentation?: "inline" | "sheet";
  /** External mutation state, in addition to RHF's submission state. */
  pending?: boolean;
  disabled?: boolean;
  /** Safe generic feedback; server text is never rendered from this object. */
  error?: unknown;
  /** Exceptional domain controls still belong to the same UI-kit Form scope. */
  extraFields?: React.ReactNode;
}

function renderField<TValues extends FieldValues>(
  field: FieldDefinition<TValues>,
  disabled: boolean,
): React.ReactElement {
  // Destructuring inside each case retains the discriminated control type.
  // Compiler-private metadata is deliberately retained in the spread.
  switch (field.kind) {
    case "text": {
      const { kind: _kind, hidden: _hidden, ...props } = field;
      return (
        <Form.Input<TValues> {...props} disabled={disabled || props.disabled} />
      );
    }
    case "textarea": {
      const { kind: _kind, hidden: _hidden, ...props } = field;
      return (
        <Form.TextArea<TValues>
          {...props}
          disabled={disabled || props.disabled}
        />
      );
    }
    case "number": {
      const { kind: _kind, hidden: _hidden, ...props } = field;
      return (
        <Form.InputNumber<TValues>
          {...props}
          disabled={disabled || props.disabled}
        />
      );
    }
    case "select": {
      const { kind: _kind, hidden: _hidden, ...props } = field;
      return (
        <Form.Select<TValues>
          {...props}
          disabled={disabled || props.disabled}
        />
      );
    }
    case "checkbox": {
      const { kind: _kind, hidden: _hidden, ...props } = field;
      return (
        <Form.Checkbox<TValues>
          {...props}
          disabled={disabled || props.disabled}
        />
      );
    }
    case "switch": {
      const { kind: _kind, hidden: _hidden, ...props } = field;
      return (
        <Form.Switch<TValues>
          {...props}
          disabled={disabled || props.disabled}
        />
      );
    }
    case "date": {
      const { kind: _kind, hidden: _hidden, ...props } = field;
      return (
        <Form.DatePicker<TValues>
          {...props}
          disabled={disabled || props.disabled}
        />
      );
    }
    case "datetime": {
      const { kind: _kind, hidden: _hidden, ...props } = field;
      return (
        <Form.DateTimePicker<TValues>
          {...props}
          disabled={disabled || props.disabled}
        />
      );
    }
    case "time": {
      const { kind: _kind, hidden: _hidden, ...props } = field;
      return (
        <Form.TimePicker<TValues>
          {...props}
          disabled={disabled || props.disabled}
        />
      );
    }
    case "slider": {
      const { kind: _kind, hidden: _hidden, ...props } = field;
      return (
        <Form.Slider<TValues>
          {...props}
          disabled={disabled || props.disabled}
        />
      );
    }
    default:
      throw new TypeError("Unsupported FormBlock field kind.");
  }
}

/** Standard Form composition. Persistence, DTO mapping and success effects stay local. */
export function FormBlock<TValues extends FieldValues>({
  fields,
  actions,
  onAction,
  pending = false,
  disabled = false,
  error,
  extraFields,
  fieldLayout,
  presentation = "inline",
  form,
  onSubmit,
  ...props
}: FormBlockProps<TValues>) {
  const { t } = useUiI18n();
  const [actionError, setActionError] = React.useState<unknown>(null);
  const busy = pending || form.formState.isSubmitting;
  assertStableKeys(
    fields.map((field) => field.name),
    "FormBlock.fields",
  );
  assertStableKeys(
    actions.map((action) => action.key),
    "FormBlock.actions",
  );
  for (const field of fields) {
    if (!field.label.trim())
      throw new Error(
        `FormBlock: field '${field.name}' needs a visible label.`,
      );
  }
  // Preserve a stable wrapper for fields with an explicit hidden prop. React
  // must not unmount/remount the RHF control when hidden toggles (including
  // forms using shouldUnregister). Ordinary fields retain their original DOM.
  // This is presentation only; permissions must be enforced on the server.
  const controls = fields.map((field) => {
    const control = renderField(field, busy || disabled);
    return Object.hasOwn(field, "hidden") ? (
      <div key={field.name} hidden={Boolean(field.hidden)}>
        {control}
      </div>
    ) : (
      React.cloneElement(control, { key: field.name })
    );
  });
  const body = (
    <>
      {error || actionError ? (
        <ResourceError error={error ?? actionError} />
      ) : null}
      <Form.ErrorSummary />
      <Form.Fields>
        {fieldLayout ? <Grid {...fieldLayout}>{controls}</Grid> : controls}
        {extraFields}
      </Form.Fields>
    </>
  );
  const footer = (
    <Form.Actions>
      {actions
        .filter((action) => !action.hidden)
        .map((definition) => {
          const runtime = definition as FormActionDefinition & {
            __pmExtension?: never;
          };
          const submit = definition.type === "submit";
          return (
            <Button
              key={definition.key}
              {...{ __pmExtension: runtime.__pmExtension }}
              extension={definition.extension ?? definition.key}
              extensionOrder={definition.order}
              type={definition.type ?? "button"}
              color={definition.color ?? (submit ? "primary" : "default")}
              variant={definition.variant ?? (submit ? "solid" : "outlined")}
              leading={definition.icon}
              trailing={definition.trailing}
              aria-label={definition.ariaLabel}
              loading={definition.loading || (submit && busy)}
              disabled={disabled || busy || definition.disabled}
              actionData={definition.data}
              action={
                onAction
                  ? (payload) => {
                      setActionError(null);
                      return onAction(definition, payload);
                    }
                  : undefined
              }
              onActionError={setActionError}
            >
              {definition.label}
            </Button>
          );
        })}
    </Form.Actions>
  );
  return (
    <Form<TValues, unknown>
      {...props}
      form={form}
      fill={presentation === "sheet" || props.fill}
      aria-busy={busy || undefined}
      submitErrorMessage={props.submitErrorMessage ?? t("states.requestFailed")}
      onSubmit={(values, event) => {
        if (pending || disabled) return;
        setActionError(null);
        return onSubmit(values, event);
      }}
    >
      {presentation === "sheet" ? (
        <>
          <SheetBody>{body}</SheetBody>
          <SheetFooter>{footer}</SheetFooter>
        </>
      ) : (
        <>
          {body}
          {footer}
        </>
      )}
    </Form>
  );
}
