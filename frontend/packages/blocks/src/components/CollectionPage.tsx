import * as React from "react";
import {
  Page,
  PageHeader,
  type PageProps,
  type PageHeaderProps,
} from "@plugmatica/ui-kit";
import { CollectionBlock, type CollectionBlockProps } from "./CollectionBlock";

/** Page, heading and collection configured with data rather than nested JSX. */
export interface CollectionPageProps<TRow> extends Omit<PageProps, "children"> {
  /** Static local object. Title/actions are the existing PageHeader API. */
  header: PageHeaderProps;
  /** Static local object. Columns and row actions remain statically discoverable. */
  table: CollectionBlockProps<TRow>;
  /** Escape hatch for domain-specific summaries, not required for ordinary lists. */
  beforeTable?: React.ReactNode;
  /** Escape hatch for related information or an editor owned by this plugin. */
  afterTable?: React.ReactNode;
}

/** Standard Page + PageHeader + CollectionBlock; no router or inferred endpoints. */
export function CollectionPage<TRow>({
  header,
  table,
  beforeTable,
  afterTable,
  ...page
}: CollectionPageProps<TRow>) {
  return (
    <Page {...page}>
      <PageHeader key="header" {...header} />
      {/* Keep semantic extension anchors stable as optional sections come and go. */}
      {beforeTable == null ? null : (
        <React.Fragment key="before-table">{beforeTable}</React.Fragment>
      )}
      <CollectionBlock<TRow> key="table" {...table} />
      {afterTable == null ? null : (
        <React.Fragment key="after-table">{afterTable}</React.Fragment>
      )}
    </Page>
  );
}
