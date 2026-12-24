import Gio from "gi://Gio";
import GLib from "gi://GLib";
import type Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import type { IndicatorOptions } from "../settings.js";
import { getProvider } from "../providers/index.js";
import type { ProviderSuggestions } from "../providers/base-provider.js";
import { validateSymbol } from "../validation.js";
import { resetSuggestionSelection } from "./inline-market-completion-keys.js";
import {
  clearPendingDebounce,
  clearSuggestionList,
  refreshSuggestions,
} from "./inline-market-completion-list.js";
import { loadProviderCatalog, readCachedProviderCatalog } from "./provider-catalog.js";
import {
  catalogRequestAvailable,
  createFieldPopover,
  attachFieldInteractions,
  clearSuggestionPopovers,
  detachSuggestionFields,
  handleTextChange as handleFieldTextChange,
  setSuggestionStatus,
  setLoadingStatus,
  renderCatalogResult,
  showCatalogStatus,
  showFieldSuggestions,
  prepareMappedField,
} from "./inline-market-completion-ui.js";
import type { Translate } from "./indicator-editor.js";
const BASE_DEBOUNCE_MS = 350;
type Field = "base" | "quote";
interface CompletionField {
  readonly field: Field;
  readonly list: Gtk.ListBox;
  readonly status: Gtk.Label;
  readonly popover: Gtk.Popover;
  readonly row: Adw.EntryRow;
  focused: boolean;
  dismissed: boolean;
}
interface CompletionContext {
  readonly fields: CompletionField[];
  readonly options: IndicatorOptions;
  readonly translate: Translate;
  catalog: ProviderSuggestions | undefined;
  catalogStale: boolean;
  active: Gio.Cancellable | undefined;
  generation: number;
  debounce: number;
  requestKey: string | undefined;
  disposed: boolean;
}
function cancel(context: CompletionContext): void {
  context.generation += 1;
  context.active?.cancel();
  context.active = undefined;
  context.requestKey = undefined;
}
function request(context: CompletionContext, requestedBase: string): void {
  const { api: key } = context.options;
  const { catalogBaseConditioned, catalogUrl, loadCatalog } = getProvider(key);
  if (context.disposed || catalogUrl === undefined || loadCatalog === undefined) {
    catalogRequestAvailable(context.fields, context.disposed, false, context.translate);
    return;
  }
  let base = requestedBase;
  if (catalogBaseConditioned) {
    try {
      base = validateSymbol(base).toUpperCase();
    } catch {
      return;
    }
  }
  const requestKey = `${key}:${catalogBaseConditioned ? base : ""}`;
  if (context.requestKey === requestKey) {
    return;
  }
  cancel(context);
  context.requestKey = requestKey;
  setSuggestionStatus(
    context.fields,
    context.translate("Loading market suggestions… Manual entry is always available."),
    context.translate("Loading…"),
  );
  const requestGeneration = context.generation;
  const valid = (): boolean =>
    !context.disposed &&
    context.generation === requestGeneration &&
    context.options.api === key &&
    (!catalogBaseConditioned || context.options.base.trim().toUpperCase() === base);
  const showResult = (catalog: ProviderSuggestions, stale: boolean): void => {
    if (!valid()) {
      return;
    }
    context.catalog = catalog;
    context.catalogStale = stale;
    renderCatalogResult(context.fields, catalog, stale, context.options, context.translate);
  };
  const cancellable = new Gio.Cancellable();
  context.active = cancellable;
  readCachedProviderCatalog(key, base)
    .then((cached) => {
      if (cached !== undefined) {
        showResult(cached.catalog, cached.stale);
      }
      return loadProviderCatalog(key, base, cancellable);
    })
    .then((result) => {
      showResult(result.catalog, result.stale);
    })
    .catch(() => {
      if (valid())
        setSuggestionStatus(
          context.fields,
          context.translate("Suggestions unavailable; enter a value manually."),
          context.translate("Unavailable"),
        );
    })
    .finally(() => {
      if (context.active === cancellable) {
        context.active = undefined;
        context.requestKey = undefined;
      }
    });
}
function handleTextChange(
  context: CompletionContext,
  state: CompletionField,
  field: Field,
  show: () => void,
): void {
  if (context.disposed) {
    return;
  }
  const debounced = field === "base" && getProvider(context.options.api).catalogBaseConditioned;
  const invalidateBaseCatalog = (): void => {
    context.catalog = undefined;
    context.catalogStale = false;
    cancel(context);
    for (const item of context.fields) {
      clearSuggestionList(item.list);
      resetSuggestionSelection(item.list);
    }
    clearPendingDebounce(context.debounce);
    context.debounce = GLib.timeout_add(GLib.PRIORITY_DEFAULT, BASE_DEBOUNCE_MS, () => {
      context.debounce = 0;
      request(context, context.options.base);
      return GLib.SOURCE_REMOVE;
    });
  };
  state.dismissed = false;
  handleFieldTextChange(
    debounced,
    invalidateBaseCatalog,
    () => {
      refreshSuggestions(context.fields, context.catalog, context.options);
      if (context.catalog !== undefined) {
        showCatalogStatus(
          context.fields,
          context.catalog,
          context.catalogStale,
          context.options.base,
          context.translate,
        );
      }
    },
    state.focused,
    () => state.list.get_first_child() !== null,
    () => {
      if (context.catalog === undefined) {
        request(context, context.options.base);
      }
    },
    show,
  );
}
function activateSuggestions(context: CompletionContext, state: CompletionField): void {
  if (context.disposed || !state.row.get_mapped() || state.popover.get_parent() !== state.row) {
    return;
  }
  state.focused = true;
  state.dismissed = false;
  if (context.catalog === undefined) {
    setLoadingStatus(context.fields, context.translate);
  }
  request(context, context.options.base);
  refreshSuggestions(context.fields, context.catalog, context.options);
  if (state.list.get_first_child() !== null) {
    prepareMappedField(state, () => context.disposed)();
    state.popover.popup();
  }
}
function attachField(context: CompletionContext, row: Adw.EntryRow, field: Field): void {
  const { list, popover, status } = createFieldPopover(row);
  const state: CompletionField = {
    dismissed: false,
    field,
    focused: false,
    list,
    popover,
    row,
    status,
  };
  context.fields.push(state);
  const show = (): void => {
    showFieldSuggestions(
      context.fields,
      state,
      context.catalog,
      context.options,
      context.translate,
      () => !context.disposed && !state.dismissed && state.focused,
      prepareMappedField(state, () => context.disposed),
    );
  };
  attachFieldInteractions(
    row,
    popover,
    list,
    show,
    context.translate("Show market suggestions"),
    () => {
      activateSuggestions(context, state);
    },
    () => {
      if (context.disposed || !state.focused) {
        return;
      }
      state.focused = false;
      state.dismissed = false;
      state.popover.popdown();
    },
    () => {
      if (context.disposed) {
        return;
      }
      state.dismissed = true;
      if (!context.fields.some((item) => item !== state && item.focused)) {
        cancel(context);
        clearPendingDebounce(context.debounce);
        context.debounce = 0;
      }
    },
    (index) => {
      const child = list.get_row_at_index(index)?.get_child();
      if (child instanceof Gtk.Button) {
        child.emit("clicked");
      }
    },
    () => {
      if (context.disposed) {
        return;
      }
      handleTextChange(context, state, field, show);
    },
  );
}
export function attachInlineMarketCompletion(
  editor: Adw.ExpanderRow,
  options: IndicatorOptions,
  baseRow: Adw.EntryRow,
  quoteRow: Adw.EntryRow,
  translate: Translate,
): { dispose: () => void; providerChanged: () => void } {
  const context: CompletionContext = {
    active: undefined,
    catalog: undefined,
    catalogStale: false,
    debounce: 0,
    disposed: false,
    fields: [],
    generation: 0,
    options,
    requestKey: undefined,
    translate,
  };
  attachField(context, baseRow, "base");
  attachField(context, quoteRow, "quote");
  editor.connect("notify::expanded", () => {
    if (editor.expanded) {
      if (context.fields.some((state) => state.focused)) {
        request(context, options.base);
      }
    } else {
      cancel(context);
      clearPendingDebounce(context.debounce);
      context.debounce = 0;
      context.catalog = undefined;
      clearSuggestionPopovers(context.fields);
    }
  });
  return {
    dispose: () => {
      context.disposed = true;
      cancel(context);
      clearPendingDebounce(context.debounce);
      detachSuggestionFields(context.fields, false);
    },
    providerChanged: () => {
      context.catalog = undefined;
      cancel(context);
      clearPendingDebounce(context.debounce);
      context.debounce = 0;
      detachSuggestionFields(context.fields, true);
    },
  };
}
