import type { RuntimeNavigationItem } from "./navigation";

/**
 * Supported shell layout modes for applications and pages.
 * @category Runtime contracts
 */
export type RuntimeLayoutMode =
  "default" | "full_width" | "full_screen" | "blank";

type RuntimeAppDescriptor = {
  key: string;
  label: string;
  description: string | null;
  icon: string | null;
  path: string;
  category: string | null;
  pinned: boolean;
  order: number;
  /** Permission keys required by the backend shell contract. */
  permissions: string[];
  layout: RuntimeLayoutMode;
};

/**
 * Lightweight application entry returned by the shell bootstrap.
 *
 * It deliberately contains no plugin, page, navigation or extension graph.
 * `generation` identifies the immutable application composition so the shell
 * can safely reuse a matching per-app bootstrap response.
 * @category Runtime contracts
 */
export type RuntimeAppSummary = RuntimeAppDescriptor & {
  /** Canonical route prefixes owned by this effective runtime app. */
  matchPaths: string[];
  /** Immutable generation token for this application composition. */
  generation: string;
};

/**
 * Complete application descriptor returned by the per-app bootstrap.
 * @category Runtime contracts
 */
export type RuntimeApp = RuntimeAppDescriptor & {
  /** Effective navigation tree for the application. */
  navigation: RuntimeNavigationItem[];
};
