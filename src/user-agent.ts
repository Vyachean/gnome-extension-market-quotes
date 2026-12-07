const MAX_VERSION_LENGTH = 64;
const VERSION_TOKEN = /^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/u;

function checkedVersion(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") {
    return "unknown";
  }
  if (typeof value === "number" && (!Number.isFinite(value) || value < 0)) {
    return "unknown";
  }
  const text = String(value);
  return text.length <= MAX_VERSION_LENGTH && VERSION_TOKEN.test(text) ? text : "unknown";
}

/** Metadata values never enter an HTTP header without bounded token validation. */
export function getDefaultUserAgent(metadata: unknown, gnomeVersion: unknown): string {
  let version: unknown;
  if (typeof metadata === "object" && metadata !== null) {
    // Read own data properties only; do not invoke accessors.
    const property = Object.getOwnPropertyDescriptor(metadata, "version");
    if (property !== undefined && Object.hasOwn(property, "value")) {
      const raw: unknown = property.value;
      version = raw;
    }
  }
  const release = checkedVersion(version);
  const shell = checkedVersion(gnomeVersion);
  return `gnome-shell-market-quotes/${release}/Gnome${shell} (https://github.com/Vyachean/gnome-extension-market-quotes)`;
}
