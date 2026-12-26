import type { PluginManagedResourceApi } from "@plugmatica/plugin-sdk";
import {
  connectionCataloguePresentation,
  connectionCatalogueSearchFields,
} from "./connectionCatalogueModel";

/** Host-owned public resource types. No Settings or integration plugin implementation is imported. */
export type PickerConnection = Awaited<
  ReturnType<PluginManagedResourceApi["listConnections"]>
>[number];
export type PickerConnectionType = Awaited<
  ReturnType<PluginManagedResourceApi["listConnectionTypes"]>
>[number];

export interface ConnectionPickerCompatibility {
  compatibleTypes?: readonly string[];
  compatibleCapabilities?: readonly string[];
}

/** A default binding is a semantic choice, not a special connection pid. */
export type ConnectionPickerSelection =
  | { kind: "connection"; pid: string }
  | { kind: "platform-default"; bindingKey: string };

export type ConnectionPickerUnavailableReason =
  "provider" | "disabled" | "health" | null;
export type ConnectionPickerOption = {
  profile: PickerConnection;
  descriptor: PickerConnectionType | null;
  unavailableReason: ConnectionPickerUnavailableReason;
  selectable: boolean;
};

/** A missing descriptor must never be treated as proof of a required capability. */
export function compatibleConnectionOptions(
  profiles: readonly PickerConnection[],
  descriptors: readonly PickerConnectionType[],
  compatibility: ConnectionPickerCompatibility = {},
): ConnectionPickerOption[] {
  // A conflicting type identity is not trustworthy regardless of catalogue
  // ordering. Never infer a capability or allow selection from either copy.
  const types = new Map<string, PickerConnectionType>();
  const ambiguousTypes = new Set<string>();
  for (const descriptor of descriptors) {
    if (types.has(descriptor.key)) ambiguousTypes.add(descriptor.key);
    else types.set(descriptor.key, descriptor);
  }
  for (const key of ambiguousTypes) types.delete(key);
  const requiredTypes = compatibility.compatibleTypes ?? [];
  const requiredCapabilities = compatibility.compatibleCapabilities ?? [];

  return profiles
    .filter((profile) => {
      if (requiredTypes.length && !requiredTypes.includes(profile.resourceType))
        return false;
      const descriptor = types.get(profile.resourceType);
      return requiredCapabilities.every(
        (capability) => descriptor?.capabilities.includes(capability) === true,
      );
    })
    .map((profile) => {
      const descriptor = types.get(profile.resourceType) ?? null;
      const unavailableReason: ConnectionPickerUnavailableReason =
        !descriptor || !profile.ownerAvailable
          ? "provider"
          : !profile.enabled || profile.health === "disabled"
            ? "disabled"
            : ["missing", "incompatible", "unhealthy"].includes(profile.health)
              ? "health"
              : null;
      return {
        profile,
        descriptor,
        unavailableReason,
        selectable: unavailableReason === null,
      };
    })
    .sort(
      (a, b) =>
        connectionCataloguePresentation(
          a.descriptor,
        ).categoryLabel.localeCompare(
          connectionCataloguePresentation(b.descriptor).categoryLabel,
        ) ||
        connectionCataloguePresentation(a.descriptor).provider.localeCompare(
          connectionCataloguePresentation(b.descriptor).provider,
        ) ||
        a.profile.profileKey.localeCompare(b.profile.profileKey, undefined, {
          sensitivity: "base",
        }) ||
        a.profile.pid.localeCompare(b.profile.pid),
    );
}

/** AND search on public metadata only; never inspect config or secret metadata. */
export function searchConnectionOptions(
  options: readonly ConnectionPickerOption[],
  query: string,
): ConnectionPickerOption[] {
  // Bound search work independent of untrusted user input size. Catalogue rows
  // already contain only public metadata, never connection config/secrets.
  const tokens = query
    .slice(0, 160)
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 12);
  if (!tokens.length) return [...options];
  return options.filter(({ profile, descriptor }) => {
    const searchable = connectionCatalogueSearchFields(profile, descriptor)
      .filter(Boolean)
      .join(" ")
      .slice(0, 2048)
      .toLocaleLowerCase();
    return tokens.every((token) => searchable.includes(token));
  });
}

/** Missing pid is the platform-default *only* when the node declares a binding key. */
export function currentPickerSelection(
  connectionPid: string | null | undefined,
  defaultBindingKey: string | null | undefined,
  allowDefault: boolean,
): ConnectionPickerSelection | null {
  if (connectionPid) return { kind: "connection", pid: connectionPid };
  if (allowDefault && defaultBindingKey?.trim()) {
    return { kind: "platform-default", bindingKey: defaultBindingKey.trim() };
  }
  return null;
}
