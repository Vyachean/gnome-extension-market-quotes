import type { Translate } from "./indicator-editor.js";

export function translateDocumentation(label: string, translate: Translate): string {
  switch (label) {
    case "API Docs": {
      return translate("API Docs");
    }
    case "Active Markets (JSON)": {
      return translate("Active Markets (JSON)");
    }
    case "Asset Pairs (JSON)": {
      return translate("Asset Pairs (JSON)");
    }
    case "Books (JSON)": {
      return translate("Books (JSON)");
    }
    case "Coins List (JSON)": {
      return translate("Coins List (JSON)");
    }
    case "Market Data": {
      return translate("Market Data");
    }
    case "Pairs (JSON)": {
      return translate("Pairs (JSON)");
    }
    case "Symbols (JSON)": {
      return translate("Symbols (JSON)");
    }
    default: {
      return label;
    }
  }
}
