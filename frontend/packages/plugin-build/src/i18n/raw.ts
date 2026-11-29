/**
 * Known semantic UI properties whose string values are user-facing copy.
 * Shared by strict scanning and the opt-in source fixer so they cannot drift.
 */
export const TRANSLATABLE_UI_PROPS = new Set([
  "label",
  "title",
  "description",
  "placeholder",
  "aria-label",
  "emptyText",
  "loadingText",
  "helperText",
  "caption",
  "header",
]);
