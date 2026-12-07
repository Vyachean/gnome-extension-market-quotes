/** Interpolate documented indicator placeholders; never execute object methods. */
export function formatTemplate(
  template: string,
  fields: Readonly<Record<string, string | number | undefined>>,
  segment: (value: string) => string,
): string {
  let mode: "implicit" | "explicit" | undefined;
  let index = 0;
  return template.replaceAll(
    /([{}])\1|[{](.*?)(?:!(.+?))?[}]/g,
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
      const field = implicit ? String(index++) : key.replace(/^0\./, "");
      const value =
        field === "0" ? String(fields) : Object.hasOwn(fields, field) ? String(fields[field]) : "";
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
