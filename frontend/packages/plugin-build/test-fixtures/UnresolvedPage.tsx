type LocalButtonProps = {
  extensions?: boolean;
};

function LocalButton(_props: LocalButtonProps) {
  return null;
}

/** A private local component has no public extension identity. */
export function UnresolvedPage() {
  return <LocalButton extensions={false} />;
}
