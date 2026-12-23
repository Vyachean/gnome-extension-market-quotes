import St from "gi://St";
import Clutter from "gi://Clutter";
import type { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";

import type { PriceData, Subscriber } from "./api-service.js";
import * as ApiService from "./api-service.js";
import { format } from "./format/format.js";
import { direction, formatStatusError, MAX_ERROR_LENGTH, symbols } from "./indicator-display.js";
import { getProvider } from "./providers/index.js";
import type { IndicatorOptions } from "./settings.js";
import {
  createCalculatorMenuItems,
  updateCalculatorFields,
  updateCalculatorHint,
} from "./quick-calculator-view.js";

const CENTER_ALIGNMENT = 0.5;
const DATE_LENGTH = 10;

/** Owns one native panel button; no custom GObject subclass or registration. */
export class MarketIndicator implements Subscriber {
  public readonly button: PanelMenu.Button;
  public options: IndicatorOptions;
  private readonly extension: Extension;
  private readonly indicatorView: St.Label;
  private readonly statusView: St.Label;
  private readonly popupStatus: PopupMenu.PopupMenuItem;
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
      this.popupStatus.label.set_style("max-width: 12em;");
      this.popupStatus.label.clutter_text.set_line_wrap(true);
      menu.addMenuItem(this.popupStatus);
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

      const refresh = new PopupMenu.PopupMenuItem(extension.gettext("Refresh"));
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
    this.displayStatus(symbols.error);
    this.updatePopup();
    this.updateCalculatorHint();
  }

  public onUpdateError(error: unknown): void {
    this.refreshState = "idle";
    this.lastError = error;
    if (this.indicatorView.text === "") {
      this.indicatorView.text = "–";
    }
    this.displayStatus(symbols.error);
    this.updatePopup();
    this.updateCalculatorHint();
  }

  public onUpdatePriceData(priceData: PriceData[]): void {
    this.refreshState = "idle";
    const [current, previous] = priceData;
    if (current === undefined) {
      return;
    }

    if (this.options.show_change) {
      const change =
        previous === undefined ? symbols.unchanged : direction(previous.value, current.value);
      this.displayStatus(change);
    } else {
      this.statusView.hide();
    }

    this.indicatorView.text = format(current.value, this.options);
    if (Number.isFinite(current.value) && current.value > 0) {
      this.calculatorRate = current.value;
      this.lastUpdate = current.date;
      this.observedAt = current.observedAt;
      this.stale = false;
      this.lastError = undefined;
    } else {
      // Keep the last usable conversion rate, but surface this incoming quote
      // Mark it unavailable/outdated instead of replacing the good value.
      this.stale = true;
      this.lastError = new TypeError("Received an invalid quote rate");
    }
    this.updatePopup();
    this.recalculateDerived();
  }

  public destroy(): void {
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

  private recalculateDerived(): void {
    this.calculating = true;
    updateCalculatorFields(
      this.baseEntry,
      this.quoteEntry,
      this.editedSide,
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
    this.statusView.show();
    this.statusView.text = text;
  }

  private updatePopup(): void {
    const error = this.lastError;
    let text = this.providerLabel;
    if (this.refreshState === "queued") {
      text += `\n${this.extension.gettext("Refresh queued")}`;
    }
    if (this.refreshState === "cooldown") {
      text += `\n${this.extension.gettext("Refresh waiting for request cooldown")}`;
    }
    if (this.refreshState === "loading") {
      text += `\n${this.extension.gettext("Refreshing quote")}`;
    }
    if (this.refreshState === "offline") {
      text += `\n${this.extension.gettext("Offline; refresh will resume when connected")}`;
    }
    if (this.lastUpdate !== undefined) {
      text += `\n${this.extension.gettext("Last received quote")}: ${this.lastUpdate.toLocaleString()}`;
    }
    if (this.observedAt !== undefined) {
      text += `\n${this.extension.gettext("Reference rate date")}: ${this.observedAt.toISOString().slice(0, DATE_LENGTH)}`;
    }
    if (this.stale) {
      text += `\n${this.extension.gettext("Quote is outdated")}`;
    }
    if (error !== undefined) {
      const message = formatStatusError(error, (value) => this.extension.gettext(value));
      text += `\n\n${message.slice(0, MAX_ERROR_LENGTH)}`;
    }
    this.popupStatus.label.clutter_text.set_text(text);
  }
}
