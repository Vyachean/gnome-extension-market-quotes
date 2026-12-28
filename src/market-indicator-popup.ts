import type St from "gi://St";
import {
  formatQuotePopup,
  type QuotePresentation,
  type SchedulePresentation,
} from "./indicator-display.js";

export interface PopupQuoteState {
  readonly error: unknown;
  readonly gettext: (text: string) => string;
  readonly label: St.Label;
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
  if (schedule?.online === false) {
    refresh = "offline";
  } else if (schedule?.queued === true) {
    refresh = "queued";
  } else if (schedule?.inFlight === true) {
    refresh = "loading";
  } else if (schedule !== undefined && schedule.cooldownIn > 0) {
    refresh = "cooldown";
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
}
