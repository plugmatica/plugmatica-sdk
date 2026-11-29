/**
 * Resolved Module Federation remote name and entry URL for a plugin.
 */
export type FederatedRemoteDescriptor = {
  /**
   * Stable field/remote/contribution name.
   */
  name: string;
  /**
   * Resolved remote entry URL.
   */
  entry: string;
};

/**
 * Host callback used to resolve a plugin identifier to a federated remote descriptor.
 *
 * @param pluginIdentifier Plugin identifier to resolve/load.
 * @returns Result returned by ResolveFederatedRemote.
 */
export type ResolveFederatedRemote = (
  pluginIdentifier: string,
) => FederatedRemoteDescriptor | null | undefined;

/**
 * Host callback used to load one exposed module from a federated plugin.
 *
 * @param pluginIdentifier Plugin identifier to resolve/load.
 * @param module Module Federation expose name.
 * @param remoteUrl Optional explicit remote entry URL.
 * @param remoteName Optional explicit Module Federation remote name.
 * @returns Result returned by FederatedModuleLoader.
 */
export type FederatedModuleLoader = (
  pluginIdentifier: string,
  module: string,
  remoteUrl?: string,
  remoteName?: string,
) => Promise<unknown>;
