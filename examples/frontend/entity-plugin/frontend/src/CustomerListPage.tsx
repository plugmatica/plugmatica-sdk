import {
  ownerEntity,
  PluginMessage,
  usePluginApi,
  usePluginI18n,
  type EntityListResponse,
} from "@plugmatica/plugin-sdk";
import {
  CollectionBlock,
  useAsyncResource,
  useResourceTable,
} from "@plugmatica/blocks";
import { Button, Page, PageHeader, Stack } from "@plugmatica/ui-kit";
import * as React from "react";

import type { Customer } from "./model";

// Static descriptors retain stable, compiler-visible column keys and i18n IDs.
const columns = [
  {
    accessorKey: "name",
    header: () => <PluginMessage id="$common.fields.name" />,
  },
  {
    accessorKey: "email",
    header: () => <PluginMessage id="$common.fields.email" />,
  },
] as const;

const PAGE_SIZE = 50;
const firstPage = () => ({ index: 0, cursors: [null] as (string | null)[] });
const selectCustomers = (page: EntityListResponse<Customer>) =>
  page.items.map((item) => item.value);

export default function CustomerListPage() {
  const api = usePluginApi();
  const { t } = usePluginI18n();
  // Cursor history is local UI state, never a fabricated total or a client-side
  // slice of one server page. Scope it to the host-provided API owner.
  const [paging, setPaging] = React.useState(() => ({
    owner: api,
    ...firstPage(),
  }));
  const current =
    paging.owner === api ? paging : { owner: api, ...firstPage() };
  const cursor = current.cursors[current.index] ?? null;

  const load = React.useCallback(
    (signal: AbortSignal) =>
      ownerEntity<Customer>(api, "customer").list(
        { limit: PAGE_SIZE, cursor },
        { signal },
      ),
    [api, cursor],
  );
  const resource = useAsyncResource(load, { scopeKey: api });
  const table = useResourceTable(resource, selectCustomers);

  const previous = () => {
    if (resource.loading || resource.error || current.index === 0) return;
    setPaging({ ...current, index: current.index - 1 });
  };
  const next = () => {
    const nextCursor = resource.value?.nextCursor;
    if (resource.loading || resource.error || !nextCursor) return;
    setPaging({
      owner: api,
      index: current.index + 1,
      cursors: [...current.cursors.slice(0, current.index + 1), nextCursor],
    });
  };

  return (
    <Page>
      <PageHeader
        title={t("customers.title")}
        description={t("customers.description")}
      />
      <CollectionBlock<Customer>
        {...table}
        extension="customer.list.table"
        columns={columns}
        getRowId={(customer) => customer.pid}
        hidePagination
        empty={{ title: t("customers.empty") }}
      />
      {(current.index > 0 || Boolean(resource.value?.nextCursor)) && (
        <Stack direction="row" gap="sm">
          <Button
            extension="customer.list.previous"
            variant="outlined"
            disabled={
              resource.loading || Boolean(resource.error) || current.index === 0
            }
            onClick={previous}
          >
            {t("$common.actions.previous")}
          </Button>
          <Button
            extension="customer.list.next"
            variant="outlined"
            disabled={
              resource.loading ||
              Boolean(resource.error) ||
              !resource.value?.nextCursor
            }
            onClick={next}
          >
            {t("$common.actions.next")}
          </Button>
        </Stack>
      )}
    </Page>
  );
}
