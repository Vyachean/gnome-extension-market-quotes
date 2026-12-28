import St from "gi://St";
import Clutter from "gi://Clutter";
import type { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import type { IndicatorOptions } from "./settings.js";

import { symbols } from "./indicator-display.js";

export function createStaleIcon(extension: Extension): St.Icon {
  const icon = new St.Icon({
    icon_name: "document-open-recent-symbolic",
    style_class: "system-status-icon",
    y_align: Clutter.ActorAlign.CENTER,
  });
  icon.hide();
  icon.accessible_name = extension.gettext("Last known rate");
  return icon;
}

export function showQuoteStatus(status: St.Label, staleIcon: St.Icon, hasRate: boolean): void {
  if (hasRate) {
    status.hide();
    staleIcon.show();
  } else {
    staleIcon.hide();
    status.show();
    status.text = symbols.error;
  }
}

export function showFailureStatus(
  options: IndicatorOptions,
  stale: boolean,
  lastError: unknown,
  status: St.Label,
  staleIcon: St.Icon,
  hasRate: boolean,
): void {
  if (options.show_change && !stale && lastError === undefined) {
    return;
  }
  showQuoteStatus(status, staleIcon, hasRate);
}
