import type St from "gi://St";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import {
  formatQuotePopup,
  formatQuotePopupDetails,
  type QuotePresentation,
  type SchedulePresentation,
} from "./indicator-display.js";

const displayedDetails = new WeakMap<PopupMenu.PopupSubMenuMenuItem, string>();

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
  const signature = details.join("\n");
  if (displayedDetails.get(state.detailsMenu) !== signature) {
    state.detailsMenu.menu.removeAll();
    for (const detail of details) {
      const item = new PopupMenu.PopupMenuItem(detail, {
        activate: false,
        can_focus: false,
        hover: false,
      });
      state.detailsMenu.menu.addMenuItem(item);
    }
    displayedDetails.set(state.detailsMenu, signature);
  }
  state.detailsMenu.actor.visible = details.length > 0;
}
