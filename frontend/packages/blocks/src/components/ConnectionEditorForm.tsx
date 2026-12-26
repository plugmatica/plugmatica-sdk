import * as React from "react";
import type { PluginManagedResourceApi } from "@plugmatica/plugin-sdk";
import { Input, Select, Stack, Switch, Typography } from "@plugmatica/ui-kit";
import { ConnectionConfigFields } from "./ConnectionConfigFields";
import { connectionCataloguePresentation } from "./connectionCatalogueModel";
import {
  createConnectionDraft,
  missingRequiredConnectionSecrets,
  splitConnectionHostPort,
  type ConnectionEditorDraft,
} from "./connectionEditorModel";

type ConnectionProfile = Awaited<
  ReturnType<PluginManagedResourceApi["getConnection"]>
>;
type ConnectionType = Awaited<
  ReturnType<PluginManagedResourceApi["listConnectionTypes"]>
>[number];

export interface ConnectionEditorLabels {
  type: string;
  selectType: string;
  name: string;
  namePlaceholder: string;
  enabled: string;
  enabledDescription: string;
  secretConfigured: string;
  secretKeepExisting: string;
  secretRequired: string;
  testDeclared: (name: string) => string;
  required: string;
  jsonInvalid: string;
  presetHint: string;
}

export const defaultConnectionEditorLabels: ConnectionEditorLabels = {
  type: "Connection type",
  selectType: "Select connection type",
  name: "Name",
  namePlaceholder: "e.g. operations-mailbox",
  enabled: "Enabled",
  enabledDescription:
    "Disabled connections cannot be used by active workflows.",
  secretConfigured: "Credential stored. Enter a value only to replace it.",
  secretKeepExisting: "Leave blank to keep the stored credential",
  secretRequired:
    "A credential is required before this Connection can be enabled.",
  testDeclared: (name) => `Live test available: ${name}`,
  required: "Required",
  jsonInvalid: "Enter valid JSON before saving.",
  presetHint: "Selecting an option also updates related configuration fields.",
};

function schemaProperties(
  schema: Record<string, unknown>,
): Record<string, Record<string, unknown>> {
  const properties = schema.properties;
  return properties &&
    typeof properties === "object" &&
    !Array.isArray(properties)
    ? (properties as Record<string, Record<string, unknown>>)
    : {};
}

/**
 * Descriptor-driven form shared between full Settings administration and contextual authoring.
 * No provider-specific code; credentials are never read, and blank edits retain old secrets.
 */
export function ConnectionEditorForm({
  types,
  draft,
  editing,
  onChange,
  labels,
  disabled = false,
  onValidityChange,
}: {
  types: readonly ConnectionType[];
  draft: ConnectionEditorDraft;
  editing?: ConnectionProfile | null;
  onChange: (next: ConnectionEditorDraft) => void;
  labels?: Partial<ConnectionEditorLabels>;
  disabled?: boolean;
  onValidityChange?: (valid: boolean) => void;
}) {
  const copy = { ...defaultConnectionEditorLabels, ...labels };
  const [invalidFields, setInvalidFields] = React.useState<Set<string>>(
    () => new Set(),
  );
  const secretErrorBase = React.useId();
  React.useEffect(() => {
    setInvalidFields(new Set());
  }, [draft.resourceType, editing?.pid]);
  const selectedType = types.find((type) => type.key === draft.resourceType);
  const set = (patch: Partial<ConnectionEditorDraft>) =>
    onChange({ ...draft, ...patch });
  const configured = new Set(
    editing?.secretMetadata.map((item) => item.key) ?? [],
  );
  const fields = selectedType
    ? schemaProperties(selectedType.configSchema)
    : {};
  const missingSecrets = missingRequiredConnectionSecrets(
    selectedType?.secretSchema,
    configured,
    draft.secretValues,
  );
  // All connection types share this descriptor-driven rule. Allow disabled
  // incomplete drafts, but never present enabled, credential-less auth as valid.
  const formValid =
    Boolean(selectedType && draft.profileKey.trim()) &&
    invalidFields.size === 0 &&
    (!draft.enabled || missingSecrets.length === 0);
  React.useEffect(() => {
    onValidityChange?.(formValid);
  }, [formValid, onValidityChange]);

  return (
    <fieldset
      disabled={disabled}
      style={{ padding: 0, margin: 0, border: 0, minWidth: 0 }}
    >
      <Stack gap="md" align="stretch">
        <Stack gap="xs" align="stretch">
          <Typography.Text weight="medium">{copy.type}</Typography.Text>
          {types.length === 1 || editing ? (
            <Typography.Text>
              {selectedType?.title ?? draft.resourceType}
            </Typography.Text>
          ) : (
            <Select
              value={draft.resourceType}
              aria-label={copy.type}
              placeholder={copy.selectType}
              options={[...types]
                .sort((a, b) => {
                  const first = connectionCataloguePresentation(a);
                  const second = connectionCataloguePresentation(b);
                  return (
                    first.categoryLabel.localeCompare(second.categoryLabel) ||
                    first.provider.localeCompare(second.provider) ||
                    a.title.localeCompare(b.title)
                  );
                })
                .map((type) => {
                  const meta = connectionCataloguePresentation(type);
                  return {
                    value: type.key,
                    label: `${meta.categoryLabel} · ${meta.provider} · ${type.title}`,
                  };
                })}
              onValueChange={(key) => {
                const type = types.find((item) => item.key === key);
                onChange({
                  ...createConnectionDraft(type ?? null),
                  profileKey: draft.profileKey,
                  enabled: draft.enabled,
                });
              }}
            />
          )}
        </Stack>
        <Stack gap="xs" align="stretch">
          <Typography.Text weight="medium">{copy.name}</Typography.Text>
          <Input
            value={draft.profileKey}
            disabled={Boolean(editing)}
            aria-label={copy.name}
            aria-required="true"
            placeholder={copy.namePlaceholder}
            onChange={(event) => set({ profileKey: event.target.value })}
          />
        </Stack>
        {selectedType?.description ? (
          <Typography.Text color="muted">
            {selectedType.description}
          </Typography.Text>
        ) : null}
        {selectedType ? (
          <ConnectionConfigFields
            schema={selectedType.configSchema}
            value={draft.config}
            onChange={(config) => set({ config })}
            labels={{
              required: copy.required,
              jsonInvalid: copy.jsonInvalid,
              presetHint: copy.presetHint,
            }}
            onInvalidFieldChange={(path, invalid) =>
              setInvalidFields((current) => {
                if (current.has(path) === invalid) return current;
                const next = new Set(current);
                if (invalid) next.add(path);
                else next.delete(path);
                return next;
              })
            }
            onFieldBlur={(field, value) => {
              if (
                field !== "host" ||
                typeof value !== "string" ||
                !("port" in fields)
              )
                return;
              const parsed = splitConnectionHostPort(value);
              if (parsed)
                set({
                  config: {
                    ...draft.config,
                    host: parsed.host,
                    port: parsed.port,
                  },
                });
            }}
          />
        ) : null}
        {selectedType
          ? Object.entries(schemaProperties(selectedType.secretSchema)).map(
              ([key, schema], index) => (
                <Stack key={key} gap="xs" align="stretch">
                  <Typography.Text weight="medium">
                    {String(schema.title ?? key)}
                  </Typography.Text>
                  {schema.description ? (
                    <Typography.Text color="muted" size="sm">
                      {String(schema.description)}
                    </Typography.Text>
                  ) : null}
                  {configured.has(key) ? (
                    <Typography.Text size="sm" color="muted">
                      {copy.secretConfigured}
                    </Typography.Text>
                  ) : null}
                  <Input
                    type="password"
                    autoComplete="new-password"
                    aria-label={String(schema.title ?? key)}
                    aria-required={
                      (draft.enabled && missingSecrets.includes(key)) ||
                      undefined
                    }
                    aria-invalid={
                      (draft.enabled && missingSecrets.includes(key)) ||
                      undefined
                    }
                    aria-describedby={
                      draft.enabled && missingSecrets.includes(key)
                        ? `${secretErrorBase}-${index}`
                        : undefined
                    }
                    value={draft.secretValues[key] ?? ""}
                    placeholder={
                      editing
                        ? copy.secretKeepExisting
                        : String(schema.title ?? key)
                    }
                    onChange={(event) =>
                      set({
                        secretValues: {
                          ...draft.secretValues,
                          [key]: event.target.value,
                        },
                      })
                    }
                  />
                  {draft.enabled && missingSecrets.includes(key) ? (
                    <Typography.Text
                      id={`${secretErrorBase}-${index}`}
                      role="alert"
                      color="danger"
                      size="sm"
                    >
                      {copy.secretRequired}
                    </Typography.Text>
                  ) : null}
                </Stack>
              ),
            )
          : null}
        <Switch
          checked={draft.enabled}
          onCheckedChange={(enabled) => set({ enabled })}
          label={copy.enabled}
          description={copy.enabledDescription}
        />
        {selectedType?.healthTest ? (
          <Typography.Text color="muted">
            {copy.testDeclared(
              selectedType.healthTest.label || selectedType.healthTest.command,
            )}
          </Typography.Text>
        ) : null}
      </Stack>
    </fieldset>
  );
}
