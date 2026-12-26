/**
 * Validate an explicit, full-document external navigation destination.
 * SPA navigation must continue to use PluginNavigationApi.navigate().
 * Only secure browser destinations, never javascript:/data:/relative URLs,
 * may cross this host-managed boundary.
 */
export function assertExternalNavigationUrl(destination: string): string {
  if (typeof destination !== "string" || destination.length > 4096) {
    throw new Error("External navigation URL is invalid.");
  }
  let url: URL;
  try {
    url = new URL(destination);
  } catch {
    throw new Error("External navigation URL is invalid.");
  }
  if (
    url.protocol !== "https:" ||
    !url.hostname ||
    (url.port && url.port !== "443") ||
    url.username ||
    url.password ||
    url.hash ||
    !url.hostname.includes(".") ||
    url.hostname === "localhost"
  ) {
    throw new Error(
      "External navigation requires a public HTTPS URL without credentials or fragments.",
    );
  }
  return url.toString();
}
