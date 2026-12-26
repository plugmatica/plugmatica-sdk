import * as React from "react";
import type { PluginManagedResourceApi } from "@plugmatica/plugin-sdk";
import {
  Badge,
  Button,
  Callout,
  Input,
  List,
  Select,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Stack,
  Typography,
  type ListItemData,
} from "@plugmatica/ui-kit";
import { ResourceError, ResourceLoading } from "../ResourceFeedback";
import { useAsyncResource } from "../useAsyncResource";
import { resourceErrorStatus } from "../internal/resourceErrorStatus";
import { useOverlayFocus } from "../internal/useOverlayFocus";
import {
  ConnectionEditorForm,
  type ConnectionEditorLabels,
} from "./ConnectionEditorForm";
import {
  connectionAuthoringTypes,
  createConnectionDraft,
  editConnectionDraft,
  saveConnectionDraft,
  type ConnectionEditorDraft,
} from "./connectionEditorModel";
import { connectionCataloguePresentation } from "./connectionCatalogueModel";
import {
  compatibleConnectionOptions,
  currentPickerSelection,
  searchConnectionOptions,
  type ConnectionPickerCompatibility,
  type ConnectionPickerOption,
  type ConnectionPickerSelection,
  type PickerConnection,
  type PickerConnectionType,
} from "./connectionPickerModel";

export type {
  ConnectionPickerCompatibility,
  ConnectionPickerSelection,
} from "./connectionPickerModel";
export { compatibleConnectionOptions } from "./connectionPickerModel";

/** Host-approved public catalogue snapshot (never secret values), for draft UIs with their own state lifecycle. */
export type ConnectionPickerInventory = {
  profiles: PickerConnection[];
  descriptors: PickerConnectionType[];
};

type PickerView = "browse" | "manage" | "create" | "edit" | "detail";
type ConnectionCommand = "test" | "reconnect";

/** Caller-provided copy for the picker and its optional inline authoring subviews. */
export interface ConnectionPickerLabels {
  title: string;
  description: string;
  search: string;
  category: string;
  allCategories: string;
  refresh: string;
  cancel: string;
  loading: string;
  noConnections: string;
  noMatches: string;
  unavailable: string;
  disabled: string;
  unhealthy: string;
  selected: string;
  defaultTitle: string;
  defaultDescription: string;
  missingSelection: string;
  selectionFailed: string;
  showMore: string;
  accessDenied: string;
  count: (shown: number, total: number) => string;
  health: Partial<
    Record<
      | "ready"
      | "missing"
      | "incompatible"
      | "disabled"
      | "unhealthy"
      | "unknown",
      string
    >
  >;
  create: string;
  manage: string;
  details: string;
  edit: string;
  back: string;
  save: string;
  saving: string;
  saved: string;
  saveFailed: string;
  authoringDenied: string;
  test: string;
  reconnect: string;
  testing: string;
  reconnecting: string;
  testPassed: string;
  testFailed: string;
  reconnectPassed: string;
  reconnectFailed: string;
  actionFailed: string;
  useConnection: string;
  credentialsHint: string;
  configuredCredentials: (count: number) => string;
  form: Partial<ConnectionEditorLabels>;
}

const english: ConnectionPickerLabels = {
  title: "Choose a connection",
  description: "Select a connection without leaving this page.",
  search: "Search connections",
  category: "Provider category",
  allCategories: "All categories",
  refresh: "Refresh",
  cancel: "Cancel",
  loading: "Loading connections",
  noConnections: "No compatible connections were found.",
  noMatches: "No connections match your search.",
  unavailable: "Provider unavailable",
  disabled: "Disabled",
  unhealthy: "Not ready",
  selected: "Selected",
  defaultTitle: "Use platform default",
  defaultDescription: "Follow this node's declared platform default binding.",
  missingSelection:
    "The selected connection is no longer available. Choose another connection.",
  selectionFailed:
    "Unable to select the connection. Refresh the list and try again.",
  showMore: "Show more",
  accessDenied: "You do not have permission to view connections.",
  count: (shown, total) => `Showing ${shown} of ${total} connections`,
  health: {
    ready: "Ready",
    missing: "Missing configuration",
    incompatible: "Incompatible",
    disabled: "Disabled",
    unhealthy: "Unhealthy",
    unknown: "Not tested",
  },
  create: "Create connection",
  manage: "Manage connections",
  details: "Connection details",
  edit: "Edit connection",
  back: "Back",
  save: "Save connection",
  saving: "Saving…",
  saved: "Connection saved. Test it or explicitly choose to use it.",
  saveFailed: "Could not save the connection. Check the form and try again.",
  authoringDenied: "You do not have permission to manage this connection.",
  test: "Test",
  reconnect: "Reconnect",
  testing: "Testing…",
  reconnecting: "Reconnecting…",
  testPassed: "Connection test passed.",
  testFailed:
    "Connection test failed. Check the configuration or credentials and retry.",
  reconnectPassed: "Connection reconnected.",
  reconnectFailed:
    "Connection could not reconnect. Retry after checking its configuration.",
  actionFailed:
    "Connection action failed. Retry after checking your permissions and configuration.",
  useConnection: "Use this connection",
  credentialsHint:
    "Stored credentials are write-only. Editing can replace them, but never read them.",
  configuredCredentials: (count) => `${count} credential field(s) configured`,
  form: {},
};

const PAGE_SIZE = 50;

export interface ConnectionPickerSheetProps extends ConnectionPickerCompatibility {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** The public, host-managed capability; never an integration or Settings private API. */
  managedResources: PluginManagedResourceApi;
  currentConnectionPid?: string | null;
  allowDefault?: boolean;
  defaultBindingKey?: string;
  /** Opt in only on trusted, writable surfaces. The backend still authorises each mutation. */
  enableAuthoring?: boolean;
  onSelect(selection: ConnectionPickerSelection): void | Promise<void>;
  /** Optional catalogue sync; never calls the owner's draft-save or route navigation. */
  onInventoryChange?(inventory: ConnectionPickerInventory): void;
  labels?: Partial<ConnectionPickerLabels>;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}

/**
 * Workflow-safe Connection catalogue + optional in-place authoring.
 * Merely saving, testing, reconnecting or dismissing NEVER updates the host draft.
 * The explicit selection callback is the only way to change a Workflow binding.
 */
export function ConnectionPickerSheet({
  open,
  onOpenChange,
  managedResources,
  currentConnectionPid,
  compatibleTypes,
  compatibleCapabilities,
  allowDefault = false,
  defaultBindingKey,
  enableAuthoring = false,
  onSelect,
  onInventoryChange,
  labels,
  returnFocusRef,
}: ConnectionPickerSheetProps) {
  const copy = {
    ...english,
    ...labels,
    health: { ...english.health, ...labels?.health },
    form: { ...english.form, ...labels?.form },
  };
  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState("all");
  const [visibleCount, setVisibleCount] = React.useState(PAGE_SIZE);
  const [view, setView] = React.useState<PickerView>("browse");
  const [draft, setDraft] = React.useState<ConnectionEditorDraft>(() =>
    createConnectionDraft(null),
  );
  const [detail, setDetail] = React.useState<PickerConnection | null>(null);
  const [selecting, setSelecting] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [formValid, setFormValid] = React.useState(true);
  const [action, setAction] = React.useState<ConnectionCommand | null>(null);
  const [loadingDetail, setLoadingDetail] = React.useState(false);
  const [selectionError, setSelectionError] = React.useState<string | null>(
    null,
  );
  const [authoringError, setAuthoringError] = React.useState<string | null>(
    null,
  );
  const [actionFeedback, setActionFeedback] = React.useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const selectionLock = React.useRef(false);
  const actionLock = React.useRef(false);
  const session = React.useRef(0);
  const searchRef = React.useRef<HTMLInputElement>(null);
  const viewFocusRef = React.useRef<HTMLDivElement>(null);
  const focus = useOverlayFocus(open, returnFocusRef);

  const load = React.useCallback(async () => {
    const [descriptors, profiles] = await Promise.all([
      managedResources.listConnectionTypes(),
      managedResources.listConnections(),
    ]);
    return { descriptors, profiles };
  }, [managedResources]);
  const resource = useAsyncResource(load, {
    enabled: open,
    scopeKey: managedResources,
  });
  const inventoryListener = React.useRef(onInventoryChange);
  inventoryListener.current = onInventoryChange;
  React.useEffect(() => {
    if (open && resource.value && !resource.error)
      inventoryListener.current?.(resource.value);
  }, [open, resource.value, resource.error]);

  React.useEffect(() => {
    ++session.current;
    selectionLock.current = false;
    actionLock.current = false;
    setSelecting(false);
    setSaving(false);
    setFormValid(true);
    setAction(null);
    setLoadingDetail(false);
    setSelectionError(null);
    setAuthoringError(null);
    setActionFeedback(null);
    setDetail(null);
    setDraft(createConnectionDraft(null));
    setView("browse");
    setQuery("");
    setCategory("all");
    setVisibleCount(PAGE_SIZE);
  }, [open, managedResources]);

  React.useEffect(
    () => () => {
      ++session.current;
      selectionLock.current = false;
      actionLock.current = false;
    },
    [],
  );
  React.useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [query, category, compatibleTypes, compatibleCapabilities]);
  React.useEffect(() => {
    if (!open) return;
    if (view === "browse") searchRef.current?.focus();
    else viewFocusRef.current?.focus();
  }, [open, view]);

  const compatibility = { compatibleTypes, compatibleCapabilities };
  const options = React.useMemo(
    () =>
      compatibleConnectionOptions(
        resource.value?.profiles ?? [],
        resource.value?.descriptors ?? [],
        compatibility,
      ),
    [resource.value, compatibleTypes, compatibleCapabilities],
  );
  const authoringTypes = React.useMemo(
    () =>
      connectionAuthoringTypes(
        resource.value?.descriptors ?? [],
        compatibility,
      ),
    [resource.value, compatibleTypes, compatibleCapabilities],
  );
  const categories = React.useMemo(
    () =>
      [
        ...new Map(
          options.map(({ descriptor }) => {
            const meta = connectionCataloguePresentation(descriptor);
            return [meta.category, meta.categoryLabel] as const;
          }),
        ).entries(),
      ].sort((a, b) => a[1].localeCompare(b[1])),
    [options],
  );
  const filtered = React.useMemo(
    () =>
      searchConnectionOptions(options, query).filter(
        ({ descriptor }) =>
          category === "all" ||
          connectionCataloguePresentation(descriptor).category === category,
      ),
    [options, query, category],
  );
  const shown = filtered.slice(0, visibleCount);
  const selected = currentPickerSelection(
    currentConnectionPid,
    defaultBindingKey,
    allowDefault,
  );
  const canUseDefault = Boolean(allowDefault && defaultBindingKey?.trim());
  const selectedProfile =
    selected?.kind === "connection"
      ? options.find((item) => item.profile.pid === selected.pid)
      : undefined;
  const missingSelection =
    selected?.kind === "connection" &&
    (!selectedProfile || !selectedProfile.selectable);
  const busy = selecting || saving || loadingDetail || Boolean(action);
  const blocked = resource.loading || Boolean(resource.error) || busy;
  const isDenied = [401, 403].includes(
    resourceErrorStatus(resource.error) ?? 0,
  );
  const descriptor = detail
    ? resource.value?.descriptors.find(
        (item) => item.key === detail.resourceType,
      )
    : null;
  const detailOption = detail
    ? compatibleConnectionOptions(
        [detail],
        resource.value?.descriptors ?? [],
        compatibility,
      )[0]
    : null;

  const changeView = (next: PickerView) => {
    if (busy) return;
    setSelectionError(null);
    setAuthoringError(null);
    setActionFeedback(null);
    setView(next);
  };
  const chooseDetail = async (option: ConnectionPickerOption) => {
    if (!enableAuthoring || !option.descriptor || actionLock.current || busy)
      return;
    const token = session.current;
    actionLock.current = true;
    setLoadingDetail(true);
    setAuthoringError(null);
    try {
      // Re-check server state before opening the editor, not cached row data.
      const latest = await managedResources.getConnection(option.profile.pid);
      if (token !== session.current) return;
      if (latest.resourceType !== option.profile.resourceType) {
        setAuthoringError(copy.missingSelection);
        void resource.refresh();
        return;
      }
      setDetail(latest);
      setView("detail");
    } catch (error) {
      if (token !== session.current) return;
      setAuthoringError(
        [401, 403].includes(resourceErrorStatus(error) ?? 0)
          ? copy.authoringDenied
          : copy.missingSelection,
      );
      void resource.refresh();
    } finally {
      if (token === session.current) {
        actionLock.current = false;
        setLoadingDetail(false);
      }
    }
  };
  const startCreate = () => {
    if (!enableAuthoring || !authoringTypes.length || busy) return;
    setDetail(null);
    setDraft(createConnectionDraft(authoringTypes[0]));
    setFormValid(true);
    changeView("create");
  };
  const startEdit = () => {
    if (!detail || !descriptor || busy) return;
    setDraft(editConnectionDraft(detail));
    setFormValid(true);
    changeView("edit");
  };

  const save = async () => {
    if (
      !enableAuthoring ||
      actionLock.current ||
      !open ||
      !formValid ||
      !draft.profileKey.trim() ||
      !authoringTypes.some((type) => type.key === draft.resourceType) ||
      (view === "edit" &&
        (detail?.resourceType !== draft.resourceType ||
          detail.profileKey !== draft.profileKey))
    )
      return;
    const token = session.current;
    actionLock.current = true;
    setSaving(true);
    setAuthoringError(null);
    setActionFeedback(null);
    try {
      const saved = await saveConnectionDraft(managedResources, draft);
      if (token !== session.current) return;
      // Clearing state on success ensures secrets cannot be read back or reused.
      setDraft(editConnectionDraft(saved));
      setDetail(saved);
      setView("detail");
      setActionFeedback({ ok: true, message: copy.saved });
      void resource.refresh();
    } catch (error) {
      if (token !== session.current) return;
      setAuthoringError(
        [401, 403].includes(resourceErrorStatus(error) ?? 0)
          ? copy.authoringDenied
          : copy.saveFailed,
      );
    } finally {
      if (token === session.current) {
        actionLock.current = false;
        setSaving(false);
      }
    }
  };

  const runCommand = async (command: ConnectionCommand) => {
    if (
      !enableAuthoring ||
      !detail ||
      actionLock.current ||
      !open ||
      (command === "test" ? !descriptor?.healthTest : !descriptor?.reconnect)
    )
      return;
    const token = session.current;
    actionLock.current = true;
    setAction(command);
    setAuthoringError(null);
    setActionFeedback(null);
    try {
      const result =
        command === "test"
          ? await managedResources.testConnection(detail.pid)
          : await managedResources.reconnectConnection(detail.pid);
      if (token !== session.current) return;
      setActionFeedback({
        ok: result.ok,
        message:
          command === "test"
            ? result.ok
              ? copy.testPassed
              : copy.testFailed
            : result.ok
              ? copy.reconnectPassed
              : copy.reconnectFailed,
      });
      // A failed test can update server health and still allows correction/retry.
      try {
        const latest = await managedResources.getConnection(detail.pid);
        if (token === session.current) setDetail(latest);
      } catch {
        /* Keep the detail screen and test feedback available. */
      }
      if (token === session.current) void resource.refresh();
    } catch (error) {
      if (token !== session.current) return;
      setAuthoringError(
        [401, 403].includes(resourceErrorStatus(error) ?? 0)
          ? copy.authoringDenied
          : copy.actionFailed,
      );
    } finally {
      if (token === session.current) {
        actionLock.current = false;
        setAction(null);
      }
    }
  };

  const select = async (selection: ConnectionPickerSelection) => {
    if (selectionLock.current || !open || blocked || !resource.value) return;
    const token = session.current;
    selectionLock.current = true;
    setSelecting(true);
    setSelectionError(null);
    try {
      if (selection.kind === "platform-default") {
        if (
          !canUseDefault ||
          selection.bindingKey !== defaultBindingKey?.trim()
        )
          return;
      } else {
        const latest = await managedResources.getConnection(selection.pid);
        if (token !== session.current) return;
        const updated = compatibleConnectionOptions(
          [latest],
          resource.value.descriptors,
          compatibility,
        )[0];
        if (!updated?.selectable || latest.pid !== selection.pid) {
          setSelectionError(copy.missingSelection);
          void resource.refresh();
          return;
        }
      }
      if (token !== session.current) return;
      await onSelect(selection);
      if (token === session.current) onOpenChange(false);
    } catch (error) {
      if (token !== session.current) return;
      const status = resourceErrorStatus(error);
      setSelectionError(
        status === 404
          ? copy.missingSelection
          : status === 401 || status === 403
            ? copy.accessDenied
            : copy.selectionFailed,
      );
      if (status === 404) void resource.refresh();
    } finally {
      if (token === session.current) {
        selectionLock.current = false;
        setSelecting(false);
      }
    }
  };

  const defaultVisible =
    canUseDefault &&
    category === "all" &&
    (!query.trim() ||
      `${copy.defaultTitle} ${copy.defaultDescription}`
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()));
  const defaultItem: ListItemData | null = defaultVisible
    ? {
        id: `default:${defaultBindingKey}`,
        title: copy.defaultTitle,
        description: copy.defaultDescription,
        metadata:
          selected?.kind === "platform-default" ? (
            <Badge variant="secondary">{copy.selected}</Badge>
          ) : undefined,
        disabled: blocked,
        data: {
          kind: "platform-default",
          bindingKey: defaultBindingKey!.trim(),
        } satisfies ConnectionPickerSelection,
      }
    : null;
  const items: ListItemData[] = [
    ...(defaultItem ? [defaultItem] : []),
    ...shown.map((option: ConnectionPickerOption): ListItemData => {
      const profile = option.profile;
      const status =
        option.unavailableReason === "provider"
          ? copy.unavailable
          : option.unavailableReason === "disabled"
            ? copy.disabled
            : option.unavailableReason === "health"
              ? copy.unhealthy
              : (copy.health[profile.health] ?? profile.health);
      const isSelected =
        selected?.kind === "connection" && selected.pid === profile.pid;
      return {
        id: `connection:${profile.pid}`,
        title: profile.profileKey,
        description: `${connectionCataloguePresentation(option.descriptor).provider} · ${option.descriptor?.title ?? profile.resourceType} · ${status}`,
        metadata: isSelected ? (
          <Badge variant="secondary">{copy.selected}</Badge>
        ) : undefined,
        disabled: blocked || !option.selectable,
        data: {
          kind: "connection",
          pid: profile.pid,
        } satisfies ConnectionPickerSelection,
      };
    }),
  ];

  const canUseDetail = Boolean(detailOption?.selectable && !blocked);
  const title =
    view === "browse"
      ? copy.title
      : view === "manage"
        ? copy.manage
        : view === "create"
          ? copy.create
          : view === "edit"
            ? copy.edit
            : copy.details;
  const description =
    view === "browse"
      ? copy.description
      : view === "create" || view === "edit"
        ? copy.credentialsHint
        : (detail?.profileKey ?? copy.description);

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <SheetContent
        side="right"
        size="lg"
        closeButton={!busy}
        aria-busy={busy || undefined}
        onOpenAutoFocus={(event) => {
          focus.onOpenAutoFocus();
          if (searchRef.current) {
            event.preventDefault();
            searchRef.current.focus();
          }
        }}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <SheetBody>
          <Stack gap="md" align="stretch">
            {view !== "browse" ? (
              <div ref={viewFocusRef} tabIndex={-1} aria-label={title} />
            ) : null}
            {view === "browse" || view === "manage" ? (
              <>
                {enableAuthoring && view === "browse" && !resource.error ? (
                  <Stack direction="row" gap="sm" align="center" wrap>
                    <Button
                      color="primary"
                      disabled={blocked || authoringTypes.length === 0}
                      onClick={startCreate}
                    >
                      {copy.create}
                    </Button>
                    <Button
                      variant="outlined"
                      disabled={blocked || options.length === 0}
                      onClick={() => changeView("manage")}
                    >
                      {copy.manage}
                    </Button>
                  </Stack>
                ) : null}
                <Stack direction="row" gap="sm" align="center" wrap>
                  <Input
                    ref={searchRef}
                    aria-label={copy.search}
                    placeholder={copy.search}
                    value={query}
                    onChange={(event) =>
                      setQuery(event.target.value.slice(0, 160))
                    }
                  />
                  <Select
                    aria-label={copy.category}
                    value={category}
                    options={[
                      { value: "all", label: copy.allCategories },
                      ...categories.map(([value, label]) => ({ value, label })),
                    ]}
                    onValueChange={setCategory}
                  />
                </Stack>
                {missingSelection && view === "browse" ? (
                  <Callout
                    variant="warning"
                    role="status"
                    title={copy.missingSelection}
                  />
                ) : null}
                {resource.error ? (
                  <ResourceError
                    error={resource.error}
                    title={isDenied ? copy.accessDenied : undefined}
                    retry={resource.refresh}
                  />
                ) : null}
                {resource.loading && !resource.value ? (
                  <Stack gap="xs" align="center">
                    <ResourceLoading />
                    <Typography.Text color="muted" size="sm">
                      {copy.loading}
                    </Typography.Text>
                  </Stack>
                ) : null}
                {resource.value && !resource.error ? (
                  <>
                    <Typography.Text color="muted" size="sm" role="status">
                      {copy.count(shown.length, filtered.length)}
                    </Typography.Text>
                    {view === "browse" ? (
                      <List
                        density="compact"
                        variant="outline"
                        aria-label={copy.title}
                        items={items}
                        onItemSelect={(item) => {
                          void select(item.data as ConnectionPickerSelection);
                        }}
                        emptyContent={
                          <Typography.Text color="muted">
                            {options.length === 0
                              ? copy.noConnections
                              : copy.noMatches}
                          </Typography.Text>
                        }
                      />
                    ) : (
                      <Stack gap="sm" align="stretch">
                        {shown.length === 0 ? (
                          <Typography.Text color="muted">
                            {options.length === 0
                              ? copy.noConnections
                              : copy.noMatches}
                          </Typography.Text>
                        ) : null}
                        {shown.map((option) => (
                          <Stack
                            key={option.profile.pid}
                            direction="row"
                            gap="sm"
                            align="center"
                            justify="between"
                          >
                            <Stack gap="xs" align="stretch">
                              <Typography.Text weight="medium">
                                {option.profile.profileKey}
                              </Typography.Text>
                              <Typography.Text size="sm" color="muted">
                                {
                                  connectionCataloguePresentation(
                                    option.descriptor,
                                  ).provider
                                }{" "}
                                · {option.descriptor?.title ?? copy.unavailable}
                              </Typography.Text>
                            </Stack>
                            <Button
                              variant="outlined"
                              disabled={
                                blocked ||
                                !option.descriptor ||
                                !option.profile.ownerAvailable
                              }
                              onClick={() => {
                                void chooseDetail(option);
                              }}
                            >
                              {copy.details}
                            </Button>
                          </Stack>
                        ))}
                      </Stack>
                    )}
                    {shown.length < filtered.length ? (
                      <Button
                        variant="outlined"
                        disabled={blocked}
                        onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                      >
                        {copy.showMore}
                      </Button>
                    ) : null}
                  </>
                ) : null}
              </>
            ) : null}
            {view === "create" || view === "edit" ? (
              <ConnectionEditorForm
                types={authoringTypes}
                draft={draft}
                editing={view === "edit" ? detail : null}
                onChange={setDraft}
                onValidityChange={setFormValid}
                disabled={saving}
                labels={copy.form}
              />
            ) : null}
            {view === "detail" && detail ? (
              <Stack gap="sm" align="stretch">
                <Typography.Text weight="medium">
                  {detail.profileKey}
                </Typography.Text>
                <Typography.Text color="muted" size="sm">
                  {descriptor?.title ?? copy.unavailable} ·{" "}
                  {copy.health[detail.health] ?? detail.health}
                </Typography.Text>
                <Typography.Text color="muted" size="sm">
                  {copy.configuredCredentials(detail.secretMetadata.length)}
                </Typography.Text>
                <Typography.Text color="muted" size="sm">
                  {copy.credentialsHint}
                </Typography.Text>
                <Stack direction="row" gap="sm" align="center" wrap>
                  <Button
                    variant="outlined"
                    disabled={blocked || !descriptor}
                    onClick={startEdit}
                  >
                    {copy.edit}
                  </Button>
                  {descriptor?.healthTest ? (
                    <Button
                      variant="outlined"
                      disabled={blocked}
                      onClick={() => {
                        void runCommand("test");
                      }}
                    >
                      {action === "test" ? copy.testing : copy.test}
                    </Button>
                  ) : null}
                  {descriptor?.reconnect ? (
                    <Button
                      variant="outlined"
                      disabled={blocked}
                      onClick={() => {
                        void runCommand("reconnect");
                      }}
                    >
                      {action === "reconnect"
                        ? copy.reconnecting
                        : copy.reconnect}
                    </Button>
                  ) : null}
                </Stack>
                <Button
                  color="primary"
                  disabled={!canUseDetail}
                  onClick={() => {
                    void select({ kind: "connection", pid: detail.pid });
                  }}
                >
                  {copy.useConnection}
                </Button>
              </Stack>
            ) : null}
            {resource.error && view !== "browse" && view !== "manage" ? (
              <ResourceError
                error={resource.error}
                title={isDenied ? copy.accessDenied : undefined}
                retry={resource.refresh}
              />
            ) : null}
            {selectionError ? (
              <Callout variant="danger" role="alert" title={selectionError} />
            ) : null}
            {authoringError ? (
              <Callout role="alert" variant="danger" title={authoringError} />
            ) : null}
            {actionFeedback ? (
              <Callout
                role="status"
                variant={actionFeedback.ok ? "success" : "danger"}
                title={actionFeedback.message}
              />
            ) : null}
          </Stack>
        </SheetBody>
        <SheetFooter>
          {view === "browse" ? (
            <>
              <Button
                variant="outlined"
                disabled={busy}
                onClick={() => onOpenChange(false)}
              >
                {copy.cancel}
              </Button>
              <Button
                variant="outlined"
                disabled={resource.loading || busy}
                onClick={() => {
                  setSelectionError(null);
                  void resource.refresh();
                }}
              >
                {copy.refresh}
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="outlined"
                disabled={busy}
                onClick={() => {
                  if (view === "edit") {
                    setDraft(createConnectionDraft(null));
                    changeView("detail");
                  } else if (view === "detail") {
                    setDetail(null);
                    changeView("manage");
                  } else {
                    setDraft(createConnectionDraft(null));
                    changeView("browse");
                  }
                }}
              >
                {copy.back}
              </Button>
              {view === "create" || view === "edit" ? (
                <Button
                  color="primary"
                  disabled={
                    busy ||
                    !formValid ||
                    !draft.profileKey.trim() ||
                    !authoringTypes.some(
                      (type) => type.key === draft.resourceType,
                    )
                  }
                  onClick={() => {
                    void save();
                  }}
                >
                  {saving ? copy.saving : copy.save}
                </Button>
              ) : null}
            </>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
