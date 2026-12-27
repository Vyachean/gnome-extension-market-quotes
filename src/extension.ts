import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import { IndicatorCollection } from "./indicator-collection.js";
import * as ApiService from "./api-service.js";
import * as HTTP from "./http.js";
import { removeAllTimeouts } from "./timeouts.js";

export default class MarketQuotesExtension extends Extension {
  private indicatorCollection: IndicatorCollection | null = null;

  public override enable(): void {
    if (this.indicatorCollection !== null) {
      return;
    }
    try {
      ApiService.enable();
      this.indicatorCollection = new IndicatorCollection(this);
    } catch (error) {
      ApiService.destroy();
      this.getLogger().warn("Unable to enable extension", error);
    }
  }

  public override disable(): void {
    const collection = this.indicatorCollection;
    this.indicatorCollection = null;
    try {
      collection?.destroy();
    } finally {
      ApiService.destroy();
      removeAllTimeouts();
      HTTP.destroy();
    }
  }
}
