import type St from "gi://St";
import Pango from "gi://Pango";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import {
  formatQuotePopup,
  formatQuotePopupDetails,
  type QuotePresentation,
  type SchedulePresentation,
} from "./indicator-display.js";

const detailRows = new WeakMap<PopupMenu.PopupSubMenuMenuItem, PopupMenu.PopupMenuItem[]>();
const DETAIL_ROW_COUNT = 3;

export interface PopupQuoteState {
  readonly error: unknown;
  readonly gettext: (text: string) => string;
  readonly label: St.Label;
  readonly detailsMenu: PopupMenu.PopupSubMenuMenuItem;
  readonly observedAt: Date | undefined;
  readonly provider: string;
  readonly rate: number | undefined;
  readonly receipt: Date | undefined;
  readonly refresh: QuotePresentation["refresh"];
  readonly schedule: SchedulePresentation | undefined;
  readonly stale: boolean;
}

export function renderQuotePopup(state: PopupQuoteState): void {
  const { refresh: initialRefresh, schedule } = state;
  let refresh = initialRefresh;
  if (schedule !== undefined) {
    refresh = "idle";
    if (!schedule.online) {
      refresh = "offline";
    } else if (schedule.inFlight) {
      refresh = "loading";
    } else if (schedule.queued) {
      refresh = "queued";
    } else if (schedule.waiting === true) {
      refresh = "waiting";
    } else if (schedule.cooldownIn > 0 && schedule.dueIn <= schedule.cooldownIn) {
      refresh = "cooldown";
    } else if (schedule.dueIn <= 0 && schedule.deadlineIn <= 0) {
      refresh = "waiting";
    }
  }
  state.label.clutter_text.set_text(
    formatQuotePopup(
      state.provider,
      {
        hasError: state.error !== undefined,
        hasRate: state.rate !== undefined,
        refresh,
        stale: state.stale,
      },
      state.receipt,
      state.observedAt,
      state.error,
      state.gettext,
      schedule,
    ),
  );
  const details = formatQuotePopupDetails(
    state.receipt,
    state.observedAt,
    state.error,
    state.gettext,
  );
  let rows = detailRows.get(state.detailsMenu);
  if (rows === undefined) {
    rows = [];
    for (let index = 0; index < DETAIL_ROW_COUNT; index += 1) {
      const item = new PopupMenu.PopupMenuItem("", {
        activate: false,
        can_focus: false,
        hover: false,
      });
      item.label.set_style("max-width: 18em;");
      item.label.clutter_text.set_line_wrap(true);
      item.label.clutter_text.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
      state.detailsMenu.menu.addMenuItem(item);
      rows.push(item);
    }
    detailRows.set(state.detailsMenu, rows);
  }
  for (const [index, row] of rows.entries()) {
    const detail = details[index] ?? "";
    row.label.text = detail;
    row.label.accessible_name = detail;
    row.actor.visible = detail !== "";
  }
  if (details.length === 0 && state.detailsMenu.menu.isOpen) {
    state.detailsMenu.menu.close();
    state.detailsMenu.actor.get_parent()?.grab_key_focus();
  }
  state.detailsMenu.actor.visible = details.length > 0;
}
