type LocalButtonProps = {
  extension?: string;
};

function LocalButton(_props: LocalButtonProps) {
  return null;
}

export function UnresolvedPage() {
  return <LocalButton extension="broken-refresh" />;
}
