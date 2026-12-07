/** Interpolate placeholders without invoking any methods on external objects. */
export function renderTemplate(
  template: string,
  resolve: (key: string) => string,
  segment: (value: string) => string,
): string {
  let mode: "implicit" | "explicit" | undefined;
  let index = 0;
  return template.replaceAll(
    /(?<literal>[{}])\k<literal>|[{](?<key>.*?)(?:!(?<transform>.+?))?[}]/gu,
    (
      _match: string,
      literal: string | undefined,
      key: string,
      transform: string | undefined,
    ): string => {
      if (literal !== undefined) {
        return literal;
      }
      const implicit = key.length === 0;
      const next = implicit ? "implicit" : "explicit";
      if (mode !== undefined && mode !== next) {
        throw new Error("Cannot mix implicit and explicit fields");
      }
      mode = next;
      const field = implicit ? String(index) : key.replace(/^0\./u, "");
      if (implicit) {
        index += 1;
      }
      const value = field === "0" ? "[object Object]" : resolve(field);
      if (transform === undefined) {
        return value;
      }
      if (transform === "segment") {
        return segment(value);
      }
      throw new Error(`Unknown format transformer: ${transform}`);
    },
  );
}

export function formatTemplate(
  template: string,
  fields: Readonly<Record<string, string | number | undefined>>,
  segment: (value: string) => string,
): string {
  return renderTemplate(
    template,
    (key) => (Object.hasOwn(fields, key) ? String(fields[key]) : ""),
    segment,
  );
}
