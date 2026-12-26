import type { PluginManagedResourceApi } from "@plugmatica/plugin-sdk";

// Use the host-owned managed-resource contract; Blocks must not import core-sdk.
type ConnectionProfile = Awaited<
  ReturnType<PluginManagedResourceApi["listConnections"]>
>[number];
type ConnectionTypeDescriptor = Awaited<
  ReturnType<PluginManagedResourceApi["listConnectionTypes"]>
>[number];

/**
 * Public, source-less Connection catalogue projection. This is a presentation
 * layer, never an authorization, compatibility, health or secret boundary.
 */
export type ConnectionCatalogueHealth =
  "all" | "ready" | "attention" | "disabled";
export type ConnectionCatalogueFilter = {
  capability?: string;
  category?: string;
  health?: ConnectionCatalogueHealth;
  query?: string;
};
export type ConnectionCataloguePresentation = {
  category: string;
  categoryLabel: string;
  provider: string;
  icon: string;
  documentationUrl: string | null;
};
export type ConnectionCatalogueEntry = {
  profile: ConnectionProfile;
  descriptor: ConnectionTypeDescriptor | null;
  presentation: ConnectionCataloguePresentation;
};
export type ConnectionCatalogueGroup = {
  category: string;
  label: string;
  entries: ConnectionCatalogueEntry[];
};
export type ConnectionCatalogueTypeGroup = {
  category: string;
  label: string;
  types: ConnectionTypeDescriptor[];
};

const slug = /^[a-z][a-z0-9-]{0,31}$/u;
const safeIcon = /^[A-Z][A-Za-z0-9]{0,31}$/u;
const safeDocumentation =
  /^https:\/\/[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?:\/[\w\-./~%]*)?(?:\?[\w\-=&.%]*)?$/iu;

export function connectionCatalogueCategoryLabel(category: string): string {
  return category === "other"
    ? "Other"
    : category
        .split("-")
        .filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ");
}

/** Never render arbitrary provider-supplied icon paths or navigation schemes. */
export function connectionCataloguePresentation(
  descriptor: ConnectionTypeDescriptor | null | undefined,
): ConnectionCataloguePresentation {
  const metadata = descriptor?.catalogue;
  const category =
    typeof metadata?.category === "string" && slug.test(metadata.category)
      ? metadata.category
      : "other";
  const provider =
    typeof metadata?.providerName === "string" &&
    metadata.providerName.trim() === metadata.providerName &&
    metadata.providerName.length <= 80 &&
    metadata.providerName.length > 0 &&
    !/[\x00-\x1f\x7f]/u.test(metadata.providerName)
      ? metadata.providerName
      : (descriptor?.title ?? "Provider unavailable");
  return {
    category,
    categoryLabel: connectionCatalogueCategoryLabel(category),
    provider,
    icon:
      typeof metadata?.icon === "string" && safeIcon.test(metadata.icon)
        ? metadata.icon
        : "Plug",
    documentationUrl:
      typeof metadata?.documentationUrl === "string" &&
      metadata.documentationUrl.length <= 512 &&
      safeDocumentation.test(metadata.documentationUrl)
        ? metadata.documentationUrl
        : null,
  };
}

/** Conflicting installed identities are not resolved by catalogue ordering. */
export function uniqueConnectionCatalogueTypes(
  descriptors: readonly ConnectionTypeDescriptor[],
): Map<string, ConnectionTypeDescriptor> {
  const result = new Map<string, ConnectionTypeDescriptor>();
  const conflicts = new Set<string>();
  for (const descriptor of descriptors) {
    if (result.has(descriptor.key)) conflicts.add(descriptor.key);
    else result.set(descriptor.key, descriptor);
  }
  for (const key of conflicts) result.delete(key);
  return result;
}

function queryTokens(value: string): string[] {
  return value
    .slice(0, 160)
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 12);
}

function matchesTokens(
  fields: readonly (string | undefined | null)[],
  tokens: readonly string[],
): boolean {
  if (!tokens.length) return true;
  const haystack = fields
    .filter(Boolean)
    .join(" ")
    .slice(0, 2048)
    .toLocaleLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

/** Public fields only: no config JSON, secretMetadata values or OAuth grant state. */
export function connectionCatalogueSearchFields(
  profile: Pick<
    ConnectionProfile,
    "profileKey" | "resourceType" | "health" | "transport"
  >,
  descriptor: ConnectionTypeDescriptor | null,
): string[] {
  const meta = connectionCataloguePresentation(descriptor);
  return [
    profile.profileKey,
    profile.resourceType,
    profile.health,
    profile.transport,
    descriptor?.title ?? "",
    descriptor?.description ?? "",
    meta.provider,
    meta.category,
    meta.categoryLabel,
    ...(descriptor?.capabilities ?? []),
  ];
}

export function connectionCatalogueTypeGroups(
  descriptors: readonly ConnectionTypeDescriptor[],
  capability = "",
  query = "",
): ConnectionCatalogueTypeGroup[] {
  const tokens = queryTokens(query);
  const buckets = new Map<string, ConnectionCatalogueTypeGroup>();
  for (const descriptor of uniqueConnectionCatalogueTypes(
    descriptors,
  ).values()) {
    if (capability && !descriptor.capabilities.includes(capability)) continue;
    const presentation = connectionCataloguePresentation(descriptor);
    if (
      !matchesTokens(
        [
          descriptor.key,
          descriptor.title,
          descriptor.description,
          descriptor.transport,
          presentation.provider,
          presentation.category,
          presentation.categoryLabel,
          ...descriptor.capabilities,
        ],
        tokens,
      )
    )
      continue;
    const group = buckets.get(presentation.category) ?? {
      category: presentation.category,
      label: presentation.categoryLabel,
      types: [],
    };
    group.types.push(descriptor);
    buckets.set(presentation.category, group);
  }
  return [...buckets.values()]
    .map((group) => ({
      ...group,
      types: group.types.sort(
        (a, b) =>
          connectionCataloguePresentation(a).provider.localeCompare(
            connectionCataloguePresentation(b).provider,
          ) ||
          a.title.localeCompare(b.title) ||
          a.key.localeCompare(b.key),
      ),
    }))
    .sort(
      (a, b) =>
        a.label.localeCompare(b.label) || a.category.localeCompare(b.category),
    );
}

export function buildConnectionCatalogue(
  profiles: readonly ConnectionProfile[],
  descriptors: readonly ConnectionTypeDescriptor[],
  filter: ConnectionCatalogueFilter = {},
): { entries: ConnectionCatalogueEntry[]; groups: ConnectionCatalogueGroup[] } {
  const types = uniqueConnectionCatalogueTypes(descriptors);
  const tokens = queryTokens(filter.query ?? "");
  const entries: ConnectionCatalogueEntry[] = [];
  for (const profile of profiles) {
    const descriptor = types.get(profile.resourceType) ?? null;
    // Authoritative capabilities are signed installed descriptor metadata. No
    // capability may be inferred from stale profile snapshots or unknown types.
    if (
      filter.capability &&
      !descriptor?.capabilities.includes(filter.capability)
    )
      continue;
    const presentation = connectionCataloguePresentation(descriptor);
    if (
      filter.category &&
      filter.category !== "all" &&
      filter.category !== presentation.category
    )
      continue;
    const status =
      !profile.enabled || profile.health === "disabled"
        ? "disabled"
        : profile.health === "ready" && profile.ownerAvailable && descriptor
          ? "ready"
          : "attention";
    if (filter.health && filter.health !== "all" && status !== filter.health)
      continue;
    if (
      !matchesTokens(
        connectionCatalogueSearchFields(profile, descriptor),
        tokens,
      )
    )
      continue;
    entries.push({ profile, descriptor, presentation });
  }
  entries.sort(
    (a, b) =>
      a.presentation.categoryLabel.localeCompare(
        b.presentation.categoryLabel,
      ) ||
      a.presentation.provider.localeCompare(b.presentation.provider) ||
      a.profile.profileKey.localeCompare(b.profile.profileKey) ||
      a.profile.pid.localeCompare(b.profile.pid),
  );
  const buckets = new Map<string, ConnectionCatalogueGroup>();
  for (const entry of entries) {
    const { category, categoryLabel } = entry.presentation;
    const group = buckets.get(category) ?? {
      category,
      label: categoryLabel,
      entries: [],
    };
    group.entries.push(entry);
    buckets.set(category, group);
  }
  return { entries, groups: [...buckets.values()] };
}
