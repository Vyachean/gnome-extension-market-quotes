import Adw from "gi://Adw";

import { format, formatHelpRows } from "../format/format.js";
import type { Translate } from "./indicator-editor.js";

const FORMAT_EXAMPLE = "{b}/{q} {v}";
const FORMAT_EXAMPLE_VALUE = 1234.56;

/** Collapsible placeholder reference beneath the Format field; all rows are plain text. */
export function formatHelpRow(translate: Translate): Adw.ExpanderRow {
  const help = new Adw.ExpanderRow({ title: translate("Format help"), use_markup: false });
  help.set_name("format-help");
  const example = format(FORMAT_EXAMPLE_VALUE, {
    base: "BTC",
    format: FORMAT_EXAMPLE,
    quote: "USD",
  });
  help.add_row(
    new Adw.ActionRow({
      subtitle: `${FORMAT_EXAMPLE} → ${example}`,
      title: translate("Example"),
      title_lines: 0,
      use_markup: false,
    }),
  );
  for (const [placeholder, description] of formatHelpRows(translate)) {
    help.add_row(
      new Adw.ActionRow({
        subtitle: description,
        title: placeholder,
        title_lines: 0,
        use_markup: false,
      }),
    );
  }
  return help;
}
