import {
  Badge,
  Input,
  NumberInput,
  Select,
  Stack,
  Switch,
  Textarea,
  Typography,
} from "@plugmatica/ui-kit";
import * as React from "react";
import {
  applyConnectionConfigPreset,
  connectionConfigHasPreset,
} from "./connectionEditorModel";
import { parseConnectionJsonDraft } from "./connectionConfigJsonModel";

type Property = {
  type?: string | string[];
  title?: string;
  description?: string;
  properties?: Record<string, Property>;
  required?: string[];
  enum?: unknown[];
  const?: unknown;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  [key: string]: unknown;
};

const asObject = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const kindOf = (schema: Property): string => {
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  return (
    types.find((type) => type && type !== "null") ??
    (schema.properties ? "object" : "string")
  );
};

function JsonValueField({
  schema,
  value,
  onChange,
  label,
  invalidMessage,
  onInvalidChange,
}: {
  schema: Property;
  value: unknown;
  onChange: (value: unknown) => void;
  label: string;
  invalidMessage: string;
  onInvalidChange?: (invalid: boolean) => void;
}) {
  const fallback = kindOf(schema) === "array" ? [] : {};
  const [draft, setDraft] = React.useState(() =>
    JSON.stringify(value ?? fallback, null, 2),
  );
  const [invalid, setInvalid] = React.useState(false);
  const errorId = React.useId();
  // The parent's controlled-value echo must not pretty-print a valid draft as
  // someone is typing: that would jump the caret and lose their chosen spacing.
  const lastEmitted = React.useRef<unknown>(undefined);
  React.useEffect(() => {
    if (value === lastEmitted.current) return;
    lastEmitted.current = undefined;
    setDraft(JSON.stringify(value ?? fallback, null, 2));
    setInvalid(false);
    onInvalidChange?.(false);
    // This is a value-sync effect, not a callback-identity effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <Stack gap="xs">
      <Textarea
        aria-label={label}
        value={draft}
        rows={5}
        invalid={invalid}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          const result = parseConnectionJsonDraft(
            next,
            kindOf(schema) === "array",
          );
          setInvalid(!result.valid);
          onInvalidChange?.(!result.valid);
          if (result.valid) {
            lastEmitted.current = result.value;
            onChange(result.value);
          }
        }}
      />
      {invalid ? (
        <Typography.Text id={errorId} role="alert" color="danger" size="sm">
          {invalidMessage}
        </Typography.Text>
      ) : null}
    </Stack>
  );
}

/** Renders host-managed Connection type schemas without importing Workflow or provider code. */
export function ConnectionConfigFields({
  schema,
  value,
  onChange,
  onFieldBlur,
  labels,
  onInvalidFieldChange,
}: {
  schema: Record<string, unknown>;
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  onFieldBlur?: (field: string, value: unknown) => void;
  labels?: { required?: string; jsonInvalid?: string; presetHint?: string };
  onInvalidFieldChange?: (fieldPath: string, invalid: boolean) => void;
}) {
  const object = schema as Property;
  const required = new Set(object.required ?? []);
  const set = (key: string, next: unknown) => {
    if (key === "__proto__" || key === "constructor" || key === "prototype")
      return;
    if (connectionConfigHasPreset(schema, key)) {
      onChange(applyConnectionConfigPreset(schema, value, key, next));
      return;
    }
    const copy = { ...value };
    if (next === undefined) delete copy[key];
    else copy[key] = next;
    onChange(copy);
  };
  return (
    <Stack gap="md" align="stretch">
      {Object.entries(object.properties ?? {}).map(([key, field]) => {
        if (
          key === "__proto__" ||
          key === "constructor" ||
          key === "prototype" ||
          field["x-plugmatica-ui"] === "hidden" ||
          "const" in field
        )
          return null;
        const kind = kindOf(field);
        const label = field.title ?? key;
        const current = value[key];
        const preset = connectionConfigHasPreset(schema, key);
        const readonly = field["x-plugmatica-ui"] === "readonly";
        const optional = !required.has(key);
        const empty = current === undefined || current === null;
        return (
          <Stack key={key} gap="xs" align="stretch">
            <Stack direction="row" align="center" gap="sm">
              <Typography.Text weight="medium">{label}</Typography.Text>
              {!optional ? (
                <Badge size="sm" variant="warning">
                  {labels?.required ?? "Required"}
                </Badge>
              ) : null}
            </Stack>
            {field.description ? (
              <Typography.Text color="muted" size="sm">
                {field.description}
              </Typography.Text>
            ) : null}
            {preset ? (
              <Typography.Text color="muted" size="sm">
                {labels?.presetHint ??
                  "Selecting an option also updates related configuration fields."}
              </Typography.Text>
            ) : null}
            {readonly ? (
              <Input
                aria-label={label}
                value={
                  typeof current === "string" ? current : String(current ?? "")
                }
                readOnly
              />
            ) : field.enum ? (
              <Select
                value={empty ? "" : String(current)}
                aria-label={label}
                required={!optional}
                placeholder={label}
                options={field.enum.map((item) => ({
                  value: String(item),
                  label: String(item),
                }))}
                onValueChange={(next) =>
                  set(
                    key,
                    field.enum?.find((item) => String(item) === next) ?? next,
                  )
                }
              />
            ) : kind === "boolean" ? (
              <Switch
                checked={current === true}
                label={label}
                onCheckedChange={(checked) => set(key, checked)}
              />
            ) : kind === "integer" || kind === "number" ? (
              <NumberInput
                aria-label={label}
                aria-required={!optional}
                value={typeof current === "number" ? current : null}
                min={field.minimum}
                max={field.maximum}
                precision={kind === "integer" ? 0 : undefined}
                commitMode="change"
                placeholder={String(field["x-plugmatica-placeholder"] ?? "")}
                onValueChange={(next) => set(key, next ?? undefined)}
              />
            ) : kind === "object" && field.properties ? (
              <ConnectionConfigFields
                schema={field}
                value={asObject(current)}
                onChange={(next) => set(key, next)}
                labels={labels}
                onInvalidFieldChange={(path, invalid) =>
                  onInvalidFieldChange?.(`${key}.${path}`, invalid)
                }
                onFieldBlur={(path, next) =>
                  onFieldBlur?.(`${key}.${path}`, next)
                }
              />
            ) : kind === "object" || kind === "array" ? (
              <JsonValueField
                schema={field}
                value={current}
                label={label}
                invalidMessage={labels?.jsonInvalid ?? "Enter valid JSON."}
                onInvalidChange={(invalid) =>
                  onInvalidFieldChange?.(key, invalid)
                }
                onChange={(next) => set(key, next)}
              />
            ) : field["x-plugmatica-ui"] === "multiline" ? (
              <Textarea
                aria-label={label}
                aria-required={!optional}
                value={String(current ?? "")}
                onChange={(event) =>
                  set(key, event.target.value || (optional ? undefined : ""))
                }
                onBlur={(event) =>
                  onFieldBlur?.(key, event.currentTarget.value)
                }
              />
            ) : (
              <Input
                aria-label={label}
                aria-required={!optional}
                value={String(current ?? "")}
                placeholder={String(field["x-plugmatica-placeholder"] ?? label)}
                onChange={(event) =>
                  set(key, event.target.value || (optional ? undefined : ""))
                }
                onBlur={(event) =>
                  onFieldBlur?.(key, event.currentTarget.value)
                }
              />
            )}
          </Stack>
        );
      })}
    </Stack>
  );
}
