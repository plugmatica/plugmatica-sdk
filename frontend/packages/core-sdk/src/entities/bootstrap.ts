import type {
  PluginExtensionEvent,
  PluginExtensionProvider,
  PluginExtensionSurface,
} from "@plugmatica/semantic-contracts";
import type { RuntimeExtension } from "./extension";
import type { RuntimeI18nBootstrap, RuntimePluginI18n } from "./i18n";
import type { RuntimeNavigationItem } from "./navigation";
import type {
  RuntimeApp,
  RuntimeAppSummary,
  RuntimeLayoutMode,
} from "./runtimeApp";

/**
 * Browser-safe identity for the actor represented by a runtime session.
 * @category Runtime bootstrap
 */
export type RuntimeActor = {
  /** Discriminator describing the kind of runtime actor. */
  kind: "user" | "api_key" | "system" | "plugin" | "service_account" | "guest";
  /** Stable public identity string for this runtime actor. */
  pid: string;
  /** Human-readable display name for the runtime actor. */
  displayName: string | null;
};

/**
 * Supported guest-session operating modes.
 * @category Runtime bootstrap
 */
export type RuntimeGuestMode = "public" | "kiosk";

/**
 * Guest bootstrap payload containing the guest session and application runtime data.
 * @category Runtime bootstrap
 */
export type RuntimeGuestBootstrapResponse = {
  /** Bearer/session token issued to the guest runtime. */
  sessionToken: string;
  /** Timestamp at which the guest session expires. */
  expiresAt: string;
  /** Maximum guest inactivity period before the session is invalidated. */
  idleTimeoutSeconds: number;
  /** Guest operating mode for the session. */
  mode: RuntimeGuestMode;
  /** Shell/session bootstrap available to the guest. */
  shell: RuntimeBootstrapResponse;
  /** Application bootstrap selected for the guest experience. */
  app: RuntimeAppBootstrapResponse;
};

/**
 * Response returned after a kiosk device is successfully enrolled.
 * @category Runtime bootstrap
 */
export type RuntimeKioskEnrollmentResponse = {
  /** Enrolled kiosk device identity. */
  device: {
    key: string;
    label: string;
  };
  /** Timestamp at which the kiosk device was enrolled. */
  enrolledAt: string;
};

/**
 * Compact shell/session bootstrap returned by GET /api/bootstrap.
 *
 * This is intentionally not an application runtime payload. Plugin remotes,
 * pages, navigation and extension graphs are fetched only for the application
 * that the user enters.
 * @category Runtime bootstrap
 */
export type RuntimeBootstrapResponse = {
  /** Current runtime session and actor metadata. */
  session: RuntimeSession;
  /** Host-projected authoring scope. Requests are still authorized by the server. */
  workflowScope?: { scopeKind: string; scopeKey: string };
  /** Runtime product identity and support links. */
  runtime: RuntimeIdentity;
  /** Brand labels and optional runtime menu. */
  brandContext: RuntimeBootstrapBrandContext;
  /** Current and available locale information. */
  locale: RuntimeLocale;
  /** Localization bootstrap configuration. */
  i18n: RuntimeI18nBootstrap;
  /** Generation token for the effective authorization state. */
  authorizationGeneration: string;
  /** Applications available to the current session. */
  apps: RuntimeAppSummary[];
};

/**
 * Complete runtime payload for one application, returned by
 * GET /api/runtime/apps/:appKey/bootstrap.
 * @category Runtime bootstrap
 */
export type RuntimeAppBootstrapResponse = {
  /** Complete descriptor for the selected runtime application. */
  app: RuntimeApp;
  /** Immutable generation token for the effective application composition. */
  generation: string;
  /** Generation token for the authorization state used to build this application payload. */
  authorizationGeneration: string;
  /** Executable plugins participating in the application. */
  plugins: RuntimePlugin[];
  /** Effective navigation tree for the application. */
  navigation: RuntimeNavigationItem[];
  /** Page modules exposed by the application. */
  pages: RuntimeShellPage[];
  /** Resolved extension graph for the application. */
  extensions: RuntimeExtension[];
};

/**
 * Brand labels and optional menu supplied by the shell bootstrap.
 * @category Runtime bootstrap
 */
export type RuntimeBootstrapBrandContext = {
  /** Primary brand label displayed by the runtime shell. */
  primaryLabel: string;
  /** Optional secondary brand label displayed by the runtime shell. */
  secondaryLabel: string | null;
  /** Optional menu displayed from the runtime brand context. */
  menu: RuntimeBootstrapBrandContextMenu | null;
};

/**
 * Brand-context menu displayed by the runtime shell.
 * @category Runtime bootstrap
 */
export type RuntimeBootstrapBrandContextMenu = {
  /** Optional title displayed for the menu. */
  title: string | null;
  /** Entries contained by this contract. */
  items: RuntimeBootstrapBrandContextMenuItem[];
  /** Optional action displayed in the menu footer. */
  footerAction: RuntimeBootstrapBrandContextAction | null;
};

/**
 * One selectable entry in the runtime brand-context menu.
 * @category Runtime bootstrap
 */
export type RuntimeBootstrapBrandContextMenuItem = {
  /** Stable identifier for this runtime bootstrap brand context menu item. */
  id: string;
  /** Human-readable label displayed for this runtime bootstrap brand context menu item. */
  label: string;
  /** Optional human-readable description of this runtime bootstrap brand context menu item. */
  description: string | null;
  /** Optional icon identifier associated with this runtime bootstrap brand context menu item. */
  icon: string | null;
  /** Whether this runtime bootstrap brand context menu item is currently selected. */
  selected: boolean;
  /** Whether this runtime bootstrap brand context menu item is unavailable for interaction. */
  disabled: boolean;
  /** Runtime route or navigation path associated with this runtime bootstrap brand context menu item. */
  path: string | null;
};

/**
 * Navigable action displayed in the runtime brand context.
 * @category Runtime bootstrap
 */
export type RuntimeBootstrapBrandContextAction = {
  /** Human-readable label displayed for this runtime bootstrap brand context action. */
  label: string;
  /** Optional icon identifier associated with this runtime bootstrap brand context action. */
  icon: string | null;
  /** Runtime route or navigation path associated with this runtime bootstrap brand context action. */
  path: string | null;
};

/**
 * Actor, user, and guest metadata for the current runtime session.
 * @category Runtime bootstrap
 */
export type RuntimeSession = {
  /** Actor identity represented by the session. */
  actor: RuntimeActor;
  /** Authenticated user profile, or null for sessions without a user. */
  user: RuntimeUser | null;
  /** Guest-session metadata, or null for normal authenticated sessions. */
  guest: RuntimeGuestSession | null;
};

/**
 * Guest-specific session metadata included in the shell bootstrap.
 * @category Runtime bootstrap
 */
export type RuntimeGuestSession = {
  /** Stable key identifying the guest exposure used by the session. */
  exposureKey: string;
  /** Operating mode associated with this runtime contract. */
  mode: RuntimeGuestMode;
};

/**
 * Browser-safe user profile included in a runtime session.
 * @category Runtime bootstrap
 */
export type RuntimeUser = {
  /** Stable public identity string for this runtime user. */
  pid: string;
  /** Email address associated with this runtime user. */
  email: string;
  /** Human-readable name for this runtime user. */
  name: string;
  /** Locale associated with this runtime user, when explicitly set. */
  locale: string | null;
  /** Optional avatar resource path for this runtime user. */
  avatarPath: string | null;
  /** Current status of this runtime user. */
  status: string;
};

/**
 * Runtime product identity and support/documentation links.
 * @category Runtime bootstrap
 */
export type RuntimeIdentity = {
  /** Human-readable name for this runtime identity. */
  name: string;
  /** Runtime-managed logo resource key for the current product identity. */
  logoKey: string;
  /** Documentation and support links associated with the runtime identity. */
  links: RuntimeLinks;
};

/**
 * Documentation and support links exposed by the runtime identity.
 * @category Runtime bootstrap
 */
export type RuntimeLinks = {
  /** Optional developer/documentation URL advertised by the runtime. */
  documentationUrl: string | null;
  /** Optional support URL advertised by the runtime. */
  supportUrl: string | null;
};

/**
 * Current, default, and available runtime locales.
 * @category Runtime bootstrap
 */
export type RuntimeLocale = {
  /** Currently selected runtime locale. */
  current: string;
  /** Default runtime locale. */
  default: string;
  /** Locales available in the current runtime. */
  available: string[];
};

/**
 * Browser-safe frontend module metadata for an executable plugin.
 * @category Runtime bootstrap
 */
export type RuntimePluginFrontend = {
  /** URL or runtime path of the plugin Module Federation remote entry. */
  remoteEntry: string;
  /** Module Federation container/module name for the plugin frontend. */
  moduleName: string;
  /** Frontend modules exposed by the plugin remote. */
  exposes: string[];
  /** Stylesheets that must be loaded with the plugin frontend. */
  styles: string[];

  /**
   * Build-generated standard surfaces plus any explicitly declared custom
   * surfaces. These are included in app bootstrap so the browser can verify
   * that the mounted UI-kit component contract matches the packaged manifest.
   */
  extensionSurfaces: PluginExtensionSurface[];
  /** Events exposed by the plugin frontend contract. */
  extensionEvents: PluginExtensionEvent[];
  /** Providers exposed by the plugin frontend contract. */
  extensionProviders: PluginExtensionProvider[];
};

/**
 * Browser-safe API endpoint metadata for an executable plugin.
 * @category Runtime bootstrap
 */
export type RuntimePluginApi = {
  /** Runtime API base path allocated to the plugin. */
  basePath: string;
};

/**
 * Page module exposed to the runtime shell for one application.
 * @category Runtime bootstrap
 */
export type RuntimeShellPage = {
  /** Stable key identifying this runtime shell page. */
  key: string;
  /** Public key of the application targeted by this entry. */
  appKey: string;
  /** Effective runtime application key associated with the page. */
  runtimeAppKey: string;
  /** Runtime route or navigation path associated with this runtime shell page. */
  path: string;
  /** Stable public key of the plugin associated with this runtime item. */
  pluginIdentifier: string;
  /** Module exported or loaded for this runtime shell page. */
  module: string;
  /** Shell layout mode applied to this runtime shell page. */
  layout: RuntimeLayoutMode | null;
  /** Permission keys required to expose this runtime shell page. */
  permissions: string[];
};

/**
 * Browser-safe executable plugin metadata returned by an app bootstrap.
 * @category Runtime bootstrap
 */
export type RuntimePlugin = {
  /** Stable public plugin key. */
  key: string;
  /** Human-readable plugin name. */
  name: string;
  /** Optional human-readable plugin description. */
  description: string | null;
  /** Executable plugin version selected for the application. */
  version: string;
  /** Frontend module metadata when the plugin has a browser facet. */
  frontend: RuntimePluginFrontend | null;
  /** API endpoint metadata when the plugin exposes runtime HTTP APIs. */
  api: RuntimePluginApi | null;
  /** Localization metadata when the plugin contributes translations. */
  i18n: RuntimePluginI18n | null;
};
