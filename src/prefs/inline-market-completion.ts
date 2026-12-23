import Gio from "gi://Gio";
import GLib from "gi://GLib";
import type Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import type { IndicatorOptions } from "../settings.js";
import { getProvider } from "../providers/index.js";
import type { ProviderSuggestions } from "../providers/base-provider.js";
import { validateSymbol } from "../validation.js";
import { catalogCandidates } from "./catalog-candidates.js";
import { attachSuggestionKeys, attachTextChanges } from "./inline-market-completion-keys.js";
import { loadProviderCatalog, readCachedProviderCatalog } from "./provider-catalog.js";
import type { Translate } from "./indicator-editor.js";

const BASE_DEBOUNCE_MS = 350;
const MAX_SUGGESTIONS = 12;
const SUGGESTIONS_HEIGHT = 240;
type Field = "base" | "quote";
interface CompletionField {
  readonly field: Field;
  readonly list: Gtk.ListBox;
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
  active: Gio.Cancellable | undefined;
  generation: number;
  debounce: number;
  requestKey: string | undefined;
  disposed: boolean;
}

function clearList(list: Gtk.ListBox): void {
  let child = list.get_first_child();
  while (child !== null) {
    const next = child.get_next_sibling();
    list.remove(child);
    child = next;
  }
}

function cancel(context: CompletionContext): void {
  context.generation += 1;
  context.active?.cancel();
  context.active = undefined;
  context.requestKey = undefined;
}

function selectSuggestion(state: CompletionField, value: string): void {
  state.row.text = value;
  state.dismissed = true;
  state.popover.popdown();
}

function refresh(context: CompletionContext): void {
  for (const state of context.fields) {
    clearList(state.list);
    if (context.catalog === undefined) {
      continue;
    }
    const values = catalogCandidates(
      context.catalog,
      state.field,
      state.row.text,
      context.options.base,
    );
    for (const value of values.slice(0, MAX_SUGGESTIONS)) {
      const item = new Gtk.Button({ halign: Gtk.Align.FILL, has_frame: false, label: value });
      item.connect("clicked", () => {
        selectSuggestion(state, value);
      });
      state.list.append(item);
    }
    if (values.length === 0) {
      state.popover.popdown();
    }
  }
}

function isDebouncedBaseRequest(context: CompletionContext, field: Field): boolean {
  return field === "base" && getProvider(context.options.api).catalogBaseConditioned;
}

function request(context: CompletionContext, requestedBase: string): void {
  const { api: key } = context.options;
  const { catalogBaseConditioned, catalogUrl, loadCatalog } = getProvider(key);
  if (context.disposed || catalogUrl === undefined || loadCatalog === undefined) {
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
    refresh(context);
    for (const state of context.fields) {
      state.row.set_tooltip_text(
        stale ? context.translate("Offline suggestions from the last validated catalog.") : "",
      );
      if (state.focused && !state.dismissed && state.list.get_first_child() !== null) {
        state.popover.popup();
      }
    }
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
      if (valid()) {
        for (const state of context.fields) {
          state.row.set_tooltip_text(
            context.translate("Suggestions unavailable; enter a value manually."),
          );
        }
      }
    })
    .finally(() => {
      if (context.active === cancellable) {
        context.active = undefined;
        context.requestKey = undefined;
      }
    });
}

function createSuggestionsButton(context: CompletionContext, state: CompletionField): Gtk.Button {
  const button = new Gtk.Button({
    icon_name: "pan-down-symbolic",
    tooltip_text: context.translate("Show market suggestions"),
    valign: Gtk.Align.CENTER,
  });
  button.connect("clicked", () => {
    state.focused = true;
    state.dismissed = false;
    request(context, context.options.base);
    refresh(context);
    if (state.list.get_first_child() !== null) {
      state.popover.popup();
    }
  });
  return button;
}

function attachField(context: CompletionContext, row: Adw.EntryRow, field: Field): void {
  const popover = new Gtk.Popover({ autohide: true, has_arrow: false });
  const list = new Gtk.ListBox({ selection_mode: Gtk.SelectionMode.NONE });
  const scroller = new Gtk.ScrolledWindow({
    max_content_height: SUGGESTIONS_HEIGHT,
    min_content_height: 0,
    propagate_natural_height: true,
    vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
  });
  scroller.set_child(list);
  popover.set_child(scroller);
  popover.set_parent(row);
  const state: CompletionField = {
    dismissed: false,
    field,
    focused: false,
    list,
    popover,
    row,
  };
  context.fields.push(state);
  popover.connect("closed", () => {
    if (state.focused) {
      state.dismissed = true;
    }
  });
  const show = (): void => {
    refresh(context);
    if (list.get_first_child() !== null) {
      popover.popup();
    }
  };
  row.add_suffix(createSuggestionsButton(context, state));
  const focus = new Gtk.EventControllerFocus();
  focus.connect("enter", () => {
    state.focused = true;
    state.dismissed = false;
    if (context.catalog === undefined) {
      request(context, context.options.base);
    }
    show();
  });
  focus.connect("leave", () => {
    state.focused = false;
    state.dismissed = false;
    popover.popdown();
  });
  row.add_controller(focus);
  attachSuggestionKeys(
    row,
    popover,
    list,
    show,
    () => {
      state.dismissed = true;
    },
    (index) => {
      const child = list.get_row_at_index(index)?.get_child();
      if (child instanceof Gtk.Button) {
        child.emit("clicked");
      }
    },
  );
  attachTextChanges(row, () => {
    if (isDebouncedBaseRequest(context, field)) {
      context.catalog = undefined;
      cancel(context);
      for (const item of context.fields) {
        clearList(item.list);
      }
      if (context.debounce !== 0) {
        GLib.Source.remove(context.debounce);
      }
      context.debounce = GLib.timeout_add(GLib.PRIORITY_DEFAULT, BASE_DEBOUNCE_MS, () => {
        context.debounce = 0;
        request(context, context.options.base);
        return GLib.SOURCE_REMOVE;
      });
    }
    refresh(context);
    state.dismissed = false;
    if (state.focused && list.get_first_child() !== null) {
      show();
    } else if (
      state.focused &&
      context.catalog === undefined &&
      !isDebouncedBaseRequest(context, field)
    ) {
      request(context, context.options.base);
    }
  });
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
      if (context.debounce !== 0) {
        GLib.Source.remove(context.debounce);
        context.debounce = 0;
      }
      context.catalog = undefined;
      for (const state of context.fields) {
        clearList(state.list);
        state.popover.popdown();
      }
    }
  });
  return {
    dispose: () => {
      context.disposed = true;
      cancel(context);
      if (context.debounce !== 0) {
        GLib.Source.remove(context.debounce);
      }
      for (const state of context.fields) {
        state.popover.popdown();
        state.popover.unparent();
      }
    },
    providerChanged: () => {
      context.catalog = undefined;
      cancel(context);
      if (context.debounce !== 0) {
        GLib.Source.remove(context.debounce);
        context.debounce = 0;
      }
      for (const state of context.fields) {
        clearList(state.list);
        state.popover.popdown();
        state.row.set_tooltip_text("");
      }
    },
  };
}
