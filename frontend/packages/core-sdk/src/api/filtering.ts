/**
 * Comparison operators supported by portable API filter rules.
 * @category API DTOs
 */
export type FilterOperator =
  "eq" | "neq" | "contains" | "startsWith" | "endsWith" | "in";

/**
 * Value shapes accepted by portable API filters.
 * @category API DTOs
 */
export type FilterValue =
  string | number | boolean | null | Array<string | number>;

/**
 * One field-level filter condition for a list or query request.
 * @category API DTOs
 */
export type FilterRule = {
  /** Field name to evaluate. */
  field: string;
  /** Comparison operation applied to the field. */
  operator: FilterOperator;
  /** Value used by the selected comparison operator. */
  value: FilterValue;
};

/**
 * Collection of filter rules applied together by an API query.
 * @category API DTOs
 */
export type FilterSet = {
  /** Filter rules applied by the query. */
  rules: FilterRule[];
};
