import St from "gi://St";
import Clutter from "gi://Clutter";
import Pango from "gi://Pango";
import type { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import type { PriceData, Subscriber } from "./api-service.js";
import * as ApiService from "./api-service.js";
import { format } from "./format/format.js";
import { direction, symbols } from "./indicator-display.js";
import { createStaleIcon, showFailureStatus } from "./market-indicator-status.js";
import { renderQuotePopup } from "./market-indicator-popup.js";
import { connectPopupAgeTimer } from "./popup-age-timer.js";
import { getProvider } from "./providers/index.js";
import type { IndicatorOptions } from "./settings.js";
import {
  createCalculatorMenuItems,
  updateCalculatorFields,
  updateCalculatorHint,
} from "./quick-calculator-view.js";
const CENTER_ALIGNMENT = 0.5;
function configureCompactLabel(label: St.Label): void {
  label.set_style("max-width: 18em;");
  label.clutter_text.set_line_wrap(true);
  label.clutter_text.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
}
/** Owns one native panel button; no custom GObject subclass or registration. */
export class MarketIndicator implements Subscriber {
  public readonly button: PanelMenu.Button;
  public options: IndicatorOptions;
  private readonly extension: Extension;
  private readonly indicatorView: St.Label;
  private readonly statusView: St.Label;
  private readonly staleIcon: St.Icon;
  private readonly popupStatus: PopupMenu.PopupMenuItem;
  private readonly popupDetails: PopupMenu.PopupSubMenuMenuItem;
  private readonly baseEntry: St.Entry;
  private readonly quoteEntry: St.Entry;
  private readonly calculatorHint: PopupMenu.PopupMenuItem;
  private readonly baseLabel: St.Label;
  private readonly quoteLabel: St.Label;
  private readonly decimalSeparator: string;
  private calculatorRate: number | undefined;
  private editedSide: "base" | "quote" = "base";
  private calculating = false;
  private providerLabel: string;
  private lastUpdate: Date | undefined;
  private observedAt: Date | undefined;
  private stale = false;
  private lastError: unknown;
  private refreshState: "queued" | "cooldown" | "loading" | "offline" | "idle" = "idle";
  private readonly stopPopupTimer: () => void;
  public constructor(extension: Extension, options: IndicatorOptions) {
    this.extension = extension;
    this.options = options;
    this.providerLabel = getProvider(options.api).getLabel(options);
    this.button = new PanelMenu.Button(
      CENTER_ALIGNMENT,
      extension.gettext("Market Quotes Indicator"),
      false,
    );
    try {
      const layout = new St.BoxLayout();
      this.indicatorView = new St.Label({
        style_class: "market-quotes-indicator",
        y_align: Clutter.ActorAlign.CENTER,
      });
      this.statusView = new St.Label({
        style_class: "market-quotes-status",
        y_align: Clutter.ActorAlign.CENTER,
      });
      this.staleIcon = createStaleIcon(extension);
      layout.add_child(this.staleIcon);
      layout.add_child(this.statusView);
      layout.add_child(this.indicatorView);
      this.button.add_child(layout);
      const { menu } = this.button;
      if (!(menu instanceof PopupMenu.PopupMenu)) {
        throw new TypeError("Panel indicator menu is unavailable");
      }
      this.popupStatus = new PopupMenu.PopupMenuItem("", {
        activate: false,
        can_focus: false,
        hover: false,
      });
      configureCompactLabel(this.popupStatus.label);
      menu.addMenuItem(this.popupStatus);
      this.popupDetails = new PopupMenu.PopupSubMenuMenuItem(extension.gettext("Quote details"));
      menu.addMenuItem(this.popupDetails);
      menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
      const calculator = createCalculatorMenuItems(menu, extension, options, (side) => {
        this.onCalculatorEdit(side);
      });
      calculator.hint.label.add_style_class_name("market-quotes-calculator-hint");
      this.baseEntry = calculator.baseEntry;
      this.quoteEntry = calculator.quoteEntry;
      this.calculatorHint = calculator.hint;
      this.baseLabel = calculator.baseLabel;
      this.quoteLabel = calculator.quoteLabel;
      this.decimalSeparator = calculator.decimalSeparator;
      const refresh = new PopupMenu.PopupMenuItem(extension.gettext("Refresh now"));
      refresh.connect("activate", () => {
        ApiService.requestRefresh(this);
      });
      menu.addMenuItem(refresh);
      const settings = new PopupMenu.PopupMenuItem(extension.gettext("Settings"));
      settings.connect("activate", () => {
        try {
          extension.openPreferences();
        } catch (error: unknown) {
          extension.getLogger().warn("Failed to open preferences", error);
        }
      });
      menu.addMenuItem(settings);
      this.stopPopupTimer = connectPopupAgeTimer(menu, this.updatePopup.bind(this));
      this.clearValue();
    } catch (error: unknown) {
      this.button.destroy();
      throw error;
    }
  }
  public setOptions(options: IndicatorOptions): void {
    const previous = this.options;
    this.providerLabel = getProvider(options.api).getLabel(options);
    this.options = options;
    this.baseEntry.accessible_name = `${options.base} ${this.extension.gettext("Amount")}`;
    this.quoteEntry.accessible_name = `${options.quote} ${this.extension.gettext("Amount")}`;
    this.baseLabel.text = options.base;
    this.quoteLabel.text = options.quote;
    if (
      previous.api !== options.api ||
      previous.base !== options.base ||
      previous.quote !== options.quote
    ) {
      this.calculatorRate = undefined;
      this.calculating = true;
      this.baseEntry.text = "";
      this.quoteEntry.text = "";
      this.calculating = false;
      this.editedSide = "base";
      this.clearValue();
    } else if (this.lastUpdate === undefined) {
      this.indicatorView.text = format(undefined, options);
    }
  }
  public onUpdateStart(): void {
    if (this.refreshState !== "idle") {
      this.refreshState = "loading";
      this.updatePopup();
    }
    if (this.lastUpdate === undefined) {
      this.displayStatus(symbols.refresh);
    }
  }
  public onRefreshQueued(state: "queued" | "cooldown" | "loading" | "offline" | "idle"): void {
    this.refreshState = state;
    this.updatePopup();
  }
  public onUpdateStale(): void {
    this.stale = true;
    showFailureStatus(
      this.options,
      this.stale,
      this.lastError,
      this.statusView,
      this.staleIcon,
      this.calculatorRate !== undefined,
    );
    this.updatePopup();
    this.updateCalculatorHint();
  }
  public onUpdateError(error: unknown): void {
    this.refreshState = "idle";
    this.lastError = error;
    if (this.indicatorView.text === "") {
      this.indicatorView.text = "–";
    }
    showFailureStatus(
      this.options,
      this.stale,
      this.lastError,
      this.statusView,
      this.staleIcon,
      this.calculatorRate !== undefined,
    );
    this.updatePopup();
    this.updateCalculatorHint();
  }
  public onUpdatePriceData(priceData: PriceData[]): void {
    this.refreshState = "idle";
    const [current, previous] = priceData;
    if (current === undefined) {
      return;
    }
    if (!Number.isFinite(current.value) || current.value <= 0) {
      this.stale = true;
      this.lastError = new TypeError("Received an invalid quote rate");
      showFailureStatus(
        this.options,
        this.stale,
        this.lastError,
        this.statusView,
        this.staleIcon,
        this.calculatorRate !== undefined,
      );
      this.updatePopup();
      this.updateCalculatorHint();
      return;
    }
    if (this.options.show_change) {
      const change =
        previous === undefined ? symbols.unchanged : direction(previous.value, current.value);
      this.displayStatus(change);
    } else {
      this.statusView.hide();
      this.staleIcon.hide();
    }
    this.indicatorView.text = format(current.value, this.options);
    this.calculatorRate = current.value;
    this.lastUpdate = current.date;
    this.observedAt = current.observedAt;
    this.stale = false;
    this.lastError = undefined;
    this.updatePopup();
    this.onCalculatorEdit(this.editedSide);
  }

  public onScheduleChanged(): void {
    this.updatePopup();
  }
  public destroy(): void {
    this.stopPopupTimer();
    this.button.destroy();
  }

  private clearValue(): void {
    this.lastUpdate = undefined;
    this.observedAt = undefined;
    this.stale = false;
    this.lastError = undefined;
    this.displayStatus(symbols.refresh);
    this.indicatorView.text = format(undefined, this.options);
    this.calculatorRate = undefined;
    this.updateCalculatorHint();
    this.updatePopup();
  }

  private onCalculatorEdit(side: "base" | "quote"): void {
    if (this.calculating) {
      return;
    }
    this.editedSide = side;
    this.calculating = true;
    updateCalculatorFields(
      this.baseEntry,
      this.quoteEntry,
      side,
      this.calculatorRate,
      this.decimalSeparator,
    );
    this.calculating = false;
    this.updateCalculatorHint();
  }

  private updateCalculatorHint(): void {
    updateCalculatorHint(
      this.calculatorHint,
      this.extension,
      this.options,
      this.calculatorRate,
      this.stale,
      this.lastError !== undefined,
      this.decimalSeparator,
    );
  }

  private displayStatus(text: string): void {
    this.staleIcon.hide();
    this.statusView.show();
    this.statusView.text = text;
  }

  private updatePopup(): void {
    const gettext = (value: string): string => this.extension.gettext(value);
    const schedule = ApiService.getScheduleSnapshot(this);
    renderQuotePopup({
      detailsMenu: this.popupDetails,
      error: this.lastError,
      gettext,
      label: this.popupStatus.label,
      observedAt: this.observedAt,
      provider: this.providerLabel,
      rate: this.calculatorRate,
      receipt: this.lastUpdate,
      refresh: this.refreshState,
      schedule,
      stale: this.stale,
    });
  }
}
