import {
  DEFAULT_WORKFLOW_FIELD_LABELS,
  useWorkflowNodeField,
  type WorkflowNodeFields,
  type WorkflowNodeFieldState,
} from "@plugmatica/plugin-sdk";
import {
  Button,
  Callout,
  CommandDialog,
  Icon,
  Input,
  NumberInput,
  Select,
  Stack,
  Textarea,
  Typography,
} from "@plugmatica/ui-kit";
import * as React from "react";
import { parseWorkflowJsonDraft } from "./workflowJsonDraft";

function primaryType(field: WorkflowNodeFieldState): string | undefined {
  const type = field.schema.type;
  return Array.isArray(type)
    ? type.find((item) => item !== "null")
    : (type as string | undefined);
}
function initialValue(field: WorkflowNodeFieldState): unknown {
  if (field.schema.default !== undefined) return field.schema.default;
  if (field.schema.enum?.length) return field.schema.enum[0];
  const type = primaryType(field);
  if (type === "boolean") return false;
  if (type === "number" || type === "integer") return 0;
  if (type === "object") return {};
  if (type === "array") return [];
  if (type === "null") return null;
  return "";
}

function WorkflowFixedInput({
  field,
  fields,
  label,
}: {
  field: WorkflowNodeFieldState;
  fields: WorkflowNodeFields;
  label: string;
}) {
  const type = primaryType(field);
  const invalid = field.issues.some((issue) => issue.severity === "error");
  if (field.schema.enum?.length) {
    return (
      <Select
        aria-label={label}
        disabled={fields.readOnly}
        triggerProps={{ "aria-invalid": invalid || undefined }}
        value={String(
          field.schema.enum.findIndex((item) => Object.is(item, field.value)),
        )}
        options={field.schema.enum.map((item, index) => ({
          value: String(index),
          label: String(item),
        }))}
        onValueChange={(index: string) =>
          fields.setLiteral(field.path, field.schema.enum?.[Number(index)])
        }
      />
    );
  }
  if (type === "boolean")
    return (
      <Select
        aria-label={label}
        disabled={fields.readOnly}
        triggerProps={{ "aria-invalid": invalid || undefined }}
        value={String(field.value === true)}
        options={[
          { value: "true", label: fields.labels.trueLabel },
          { value: "false", label: fields.labels.falseLabel },
        ]}
        onValueChange={(next: string) =>
          fields.setLiteral(field.path, next === "true")
        }
      />
    );
  if (type === "number" || type === "integer")
    return (
      <NumberInput
        aria-label={label}
        disabled={fields.readOnly}
        invalid={invalid}
        precision={type === "integer" ? 0 : undefined}
        commitMode="change"
        value={typeof field.value === "number" ? field.value : null}
        onValueChange={(value: number | null) => {
          if (value !== null) fields.setLiteral(field.path, value);
        }}
      />
    );
  if (type === "object" || type === "array")
    return (
      <StructuredLiteralInput
        key={field.path}
        field={field}
        fields={fields}
        label={label}
        invalid={invalid}
      />
    );
  return (
    <Input
      aria-label={label}
      disabled={fields.readOnly}
      invalid={invalid}
      value={
        field.value === undefined || field.value === null
          ? ""
          : String(field.value)
      }
      onChange={(event: { target: { value: string } }) =>
        fields.setLiteral(field.path, event.target.value)
      }
    />
  );
}

function StructuredLiteralInput({
  field,
  fields,
  label,
  invalid,
}: {
  field: WorkflowNodeFieldState;
  fields: WorkflowNodeFields;
  label: string;
  invalid: boolean;
}) {
  const encodedValue = JSON.stringify(field.value, null, 2) ?? "";
  const [draft, setDraft] = React.useState(() => encodedValue);
  const [parseError, setParseError] = React.useState(false);
  // A host-controlled write may echo a canonical JSON string on the next
  // render. Do not replace the user's valid formatting/caret with that echo.
  // Only a genuinely new host value should replace the local draft.
  const committedValue = React.useRef(encodedValue);
  React.useEffect(() => {
    if (encodedValue === committedValue.current) return;
    committedValue.current = encodedValue;
    setDraft(encodedValue);
    setParseError(false);
  }, [encodedValue]);
  return (
    <Textarea
      aria-label={label}
      disabled={fields.readOnly}
      invalid={invalid || parseError}
      rows={4}
      value={draft}
      onChange={(event: { target: { value: string } }) => {
        const text = event.target.value;
        setDraft(text);
        const result = parseWorkflowJsonDraft(
          text,
          primaryType(field) === "array" ? "array" : "object",
        );
        if (!result.ok) {
          setParseError(true);
          return;
        }
        const previous = committedValue.current;
        committedValue.current = result.canonical;
        try {
          fields.setLiteral(field.path, result.value);
          setParseError(false);
        } catch {
          // Host validation can reject an oversized or domain-invalid value.
          // Retain the local draft so the user can correct it without data loss.
          committedValue.current = previous;
          setParseError(true);
        }
      }}
    />
  );
}

/**
 * Public Workflow field UI for independently built plugin editors.
 * Field state, source availability, validation, and writes stay host-managed.
 * Using this component cannot create or mutate a managed Connection.
 */
export function WorkflowField({
  fields,
  path,
  label,
  description,
}: {
  fields: WorkflowNodeFields;
  path: string;
  label?: string;
  description?: string;
}) {
  const field = useWorkflowNodeField(fields, path);
  const [open, setOpen] = React.useState(false);
  const [draftFormula, setDraftFormula] = React.useState(false);
  React.useEffect(() => {
    setOpen(false);
    setDraftFormula(false);
  }, [fields.nodeId, path]);
  if (!field) return null;
  const copy = fields.labels ?? DEFAULT_WORKFLOW_FIELD_LABELS;
  const fieldLabel = label ?? field.label;
  const formula = draftFormula || field.mode === "formula";
  const invalid = field.issues.some((issue) => issue.severity === "error");
  const source = field.sources.find(
    (item) => item.expression === field.expression.trim(),
  );
  const chooseSource = (expression: string) => {
    fields.setMapping(path, expression);
    setDraftFormula(false);
    setOpen(false);
  };
  const commandItems = field.sources.map((item) => ({
    recommended: item.recommended === true,
    command: {
      id: `${item.nodeId}:${item.expression}`,
      value: `${item.nodeLabel} ${item.fieldLabel} ${item.fieldPath}`,
      keywords: [
        item.nodeLabel,
        item.fieldLabel,
        item.fieldPath,
        item.description ?? "",
      ],
      label: (
        <Stack gap="xs" align="stretch">
          <Typography.Text>
            {item.nodeLabel} → {item.fieldLabel}
          </Typography.Text>
          {item.availability === "conditional" ||
          item.presence === "optional" ? (
            <Typography.Text size="sm" color="muted">
              {item.availability === "conditional"
                ? copy.conditional
                : copy.optional}
            </Typography.Text>
          ) : null}
        </Stack>
      ),
      onSelect: () => chooseSource(item.expression),
    },
  }));
  const preferredItems = commandItems
    .filter((item) => item.recommended)
    .map((item) => item.command);
  const otherItems = commandItems
    .filter((item) => !item.recommended)
    .map((item) => item.command);
  const groups = [
    ...(preferredItems.length
      ? [{ heading: copy.recommended, items: preferredItems }]
      : []),
    ...(otherItems.length ? [{ heading: copy.choose, items: otherItems }] : []),
    {
      heading: copy.formula,
      items: [
        ...(field.supportsFixed
          ? [
              {
                id: `fixed:${path}`,
                value: copy.fixed,
                label: copy.fixed,
                onSelect: () => {
                  fields.setLiteral(path, initialValue(field));
                  setDraftFormula(false);
                  setOpen(false);
                },
              },
            ]
          : []),
        ...(field.supportsExpression
          ? [
              {
                id: `formula:${path}`,
                value: copy.formula,
                label: copy.formula,
                onSelect: () => {
                  setDraftFormula(true);
                  setOpen(false);
                },
              },
            ]
          : []),
        ...(field.mode !== "unset"
          ? [
              {
                id: `clear:${path}`,
                value: copy.clear,
                label: copy.clear,
                onSelect: () => {
                  fields.clear(path);
                  setDraftFormula(false);
                  setOpen(false);
                },
              },
            ]
          : []),
      ],
    },
  ];
  return (
    <Stack
      ref={(element: HTMLDivElement | null) =>
        fields.registerAnchor(path, element)
      }
      gap="xs"
      align="stretch"
    >
      <Stack direction="row" gap="xs" align="center">
        <div style={{ minWidth: 0, width: "38%" }}>
          <Typography.Text size="sm" weight="medium" title={fieldLabel}>
            {fieldLabel}
            {field.required ? " *" : ""}
          </Typography.Text>
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--pm-space-1_5)",
            flex: 1,
            minWidth: 0,
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            {formula ? (
              <Input
                aria-label={fieldLabel}
                placeholder={copy.formula}
                disabled={fields.readOnly}
                invalid={invalid}
                value={field.expression}
                onChange={(event: { target: { value: string } }) =>
                  fields.setMapping(path, event.target.value)
                }
              />
            ) : field.mode === "fixed" && field.supportsFixed ? (
              <WorkflowFixedInput
                field={field}
                fields={fields}
                label={fieldLabel}
              />
            ) : (
              <Button
                size="sm"
                variant="outlined"
                disabled={fields.readOnly}
                aria-label={fieldLabel}
                style={{ width: "100%", justifyContent: "space-between" }}
                trailing={<Icon name="ChevronDown" size={15} />}
                onClick={() => setOpen(true)}
              >
                {source
                  ? `${source.nodeLabel} → ${source.fieldLabel}`
                  : copy.choose}
              </Button>
            )}
          </div>
          {field.mode === "fixed" || formula ? (
            <Button
              size="sm"
              variant="outlined"
              disabled={fields.readOnly}
              aria-label={`${copy.choose}: ${fieldLabel}`}
              leading={<Icon name="ChevronDown" size={15} />}
              onClick={() => setOpen(true)}
            />
          ) : null}
        </div>
      </Stack>
      {(description ?? field.schema.description) ? (
        <Typography.Text size="sm" color="muted">
          {description ?? field.schema.description}
        </Typography.Text>
      ) : null}
      {source?.availability === "conditional" ||
      source?.presence === "optional" ? (
        <Typography.Text size="sm" color="muted">
          {source.availability === "conditional"
            ? copy.conditional
            : copy.optional}
        </Typography.Text>
      ) : null}
      {field.referenceStatus === "unverified" ? (
        <Callout size="sm" variant="warning" title={copy.unverified} />
      ) : null}
      {field.issues.map((issue) => (
        <Callout
          key={`${issue.field ?? path}:${issue.code}:${issue.message}`}
          size="sm"
          variant={issue.severity === "error" ? "danger" : "warning"}
          title={issue.message}
        />
      ))}
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        placeholder={copy.search}
        groups={groups}
        emptyContent={copy.empty}
      />
    </Stack>
  );
}
