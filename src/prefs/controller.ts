import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import type Gio from "gi://Gio";
import type { ExtensionPreferences } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

import { FIRST_RUN_KEY, INDICATORS_KEY, MAX_ACTIVE_INDICATORS } from "../settings.js";
import {
  canApplyDrafts,
  loadDrafts,
  moveDraft,
  newDraft,
  sameSettings,
  serializeDrafts,
  type IndicatorDraft,
} from "./drafts.js";
import { disposeIndicatorEditor, indicatorEditor, type Translate } from "./indicator-editor.js";
import { cancelProviderCatalogRequests } from "./provider-catalog.js";

type PreferencesWindow = Parameters<ExtensionPreferences["fillPreferencesWindow"]>[0];

export class PreferencesController {
  private readonly settings: Gio.Settings;
  private readonly translate: Translate;
  private readonly group: Adw.PreferencesGroup;
  private readonly status: Adw.ActionRow;
  private readonly saveButton: Gtk.Button;
  private readonly addButton: Gtk.Button;
  private readonly rows = new Map<IndicatorDraft, Adw.ExpanderRow>();
  private baseline: string[];
  private drafts: IndicatorDraft[];
  private overflow: string[];
  private dirty = false;
  private confirming = false;

  public constructor(settings: Gio.Settings, translate: Translate, page: Adw.PreferencesPage) {
    this.settings = settings;
    this.translate = translate;
    this.baseline = settings.get_strv(INDICATORS_KEY);
    this.drafts = loadDrafts(this.baseline.slice(0, MAX_ACTIVE_INDICATORS));
    this.overflow = this.baseline.slice(MAX_ACTIVE_INDICATORS);

    const actions = new Adw.PreferencesGroup({ title: translate("Configuration") });
    this.status = new Adw.ActionRow({
      title: translate("Changes are saved only when you apply them."),
      use_markup: false,
    });
    this.saveButton = new Gtk.Button({
      label: translate("Apply"),
      sensitive: false,
      valign: Gtk.Align.CENTER,
    });
    this.saveButton.add_css_class("suggested-action");
    this.saveButton.connect("clicked", () => {
      this.save();
    });
    const reload = new Gtk.Button({
      label: translate("Discard and reload"),
      valign: Gtk.Align.CENTER,
    });
    reload.connect("clicked", () => {
      this.reload();
    });
    this.status.add_suffix(reload);
    this.status.add_suffix(this.saveButton);
    actions.add(this.status);
    page.add(actions);

    this.group = new Adw.PreferencesGroup({ title: translate("Indicators") });
    this.addButton = new Gtk.Button({
      icon_name: "list-add-symbolic",
      tooltip_text: translate("Add indicator"),
    });
    this.addButton.connect("clicked", () => {
      if (!this.canAdd()) {
        return;
      }
      const draft = newDraft();
      this.drafts.push(draft);
      this.markDirty();
      this.render(draft);
    });
    this.group.set_header_suffix(this.addButton);
    page.add(this.group);
    this.render();
  }

  private markDirty(): void {
    this.dirty = true;
    const valid = canApplyDrafts(this.drafts);
    this.saveButton.sensitive = valid;
    this.status.subtitle = valid
      ? this.translate("Unsaved changes")
      : this.translate("Check the indicator values and format.");
  }

  private canAdd(): boolean {
    return this.overflow.length === 0 && this.drafts.length < MAX_ACTIVE_INDICATORS;
  }

  private render(expand?: IndicatorDraft): void {
    this.addButton.sensitive = this.canAdd();
    this.group.description =
      this.overflow.length === 0
        ? ""
        : this.translate(
            "Extra saved indicators are inactive. Remove entries and apply to reveal them.",
          );
    const expanded = new Set<IndicatorDraft>();
    for (const [draft, row] of this.rows) {
      if (row.expanded) {
        expanded.add(draft);
      }
      disposeIndicatorEditor(row);
      this.group.remove(row);
    }
    this.rows.clear();
    for (const [index, draft] of this.drafts.entries()) {
      const row = indicatorEditor(
        draft,
        index,
        this.drafts.length,
        {
          changed: () => {
            this.markDirty();
          },
          move: (offset) => {
            if (moveDraft(this.drafts, index, offset)) {
              this.markDirty();
              this.render();
            }
          },
          remove: () => {
            this.drafts.splice(index, 1);
            this.markDirty();
            this.render();
          },
          reset: () => {
            const replacement = newDraft();
            this.drafts[index] = replacement;
            this.markDirty();
            this.render(replacement);
          },
        },
        this.translate,
      );
      this.rows.set(draft, row);
      this.group.add(row);
      row.expanded = draft === expand || expanded.has(draft);
    }
  }

  private reload(): void {
    this.baseline = this.settings.get_strv(INDICATORS_KEY);
    this.drafts = loadDrafts(this.baseline.slice(0, MAX_ACTIVE_INDICATORS));
    this.overflow = this.baseline.slice(MAX_ACTIVE_INDICATORS);
    this.dirty = false;
    this.saveButton.sensitive = false;
    this.status.subtitle = this.translate("Configuration reloaded");
    this.render();
  }

  private save(): void {
    if (!sameSettings(this.baseline, this.settings.get_strv(INDICATORS_KEY))) {
      this.status.subtitle = this.translate(
        "Settings changed elsewhere. Reload before applying changes.",
      );
      return;
    }
    try {
      const next = [...serializeDrafts(this.drafts), ...this.overflow];
      if (
        !this.settings.is_writable(INDICATORS_KEY) ||
        (this.settings.get_boolean(FIRST_RUN_KEY) && !this.settings.is_writable(FIRST_RUN_KEY))
      ) {
        throw new Error("Settings are not writable");
      }
      if (!sameSettings(this.baseline, next) && !this.settings.set_strv(INDICATORS_KEY, next)) {
        throw new Error("Settings are not writable");
      }
      this.baseline = next;
      if (
        this.settings.get_boolean(FIRST_RUN_KEY) &&
        !this.settings.set_boolean(FIRST_RUN_KEY, false)
      ) {
        throw new Error("First-run setting is not writable");
      }
      for (const [index, raw] of next.slice(0, this.drafts.length).entries()) {
        const draft = this.drafts[index];
        if (draft !== undefined) {
          draft.raw = raw;
          draft.edited = false;
        }
      }
      this.dirty = false;
      this.saveButton.sensitive = false;
      this.status.subtitle = this.translate("Changes applied");
      if (this.overflow.length > 0 && this.drafts.length < MAX_ACTIVE_INDICATORS) {
        this.drafts = loadDrafts(next.slice(0, MAX_ACTIVE_INDICATORS));
        this.overflow = next.slice(MAX_ACTIVE_INDICATORS);
        this.render();
      }
    } catch {
      this.status.subtitle = this.translate(
        "Cannot apply changes. Check the indicator values and format.",
      );
    }
  }

  public close(window: PreferencesWindow): boolean {
    if (!this.dirty) {
      cancelProviderCatalogRequests();
      return false;
    }
    if (this.confirming) {
      return true;
    }
    this.confirming = true;
    const dialog = new Adw.AlertDialog({
      body: this.translate("Apply your changes before closing, or discard them."),
      heading: this.translate("Unsaved changes"),
    });
    dialog.add_response("cancel", this.translate("Cancel"));
    dialog.add_response("discard", this.translate("Discard"));
    dialog.set_response_appearance("discard", Adw.ResponseAppearance.DESTRUCTIVE);
    dialog.set_close_response("cancel");
    dialog.connect("response", (_dialog, response) => {
      this.confirming = false;
      if (response === "discard") {
        this.dirty = false;
        cancelProviderCatalogRequests();
        window.close();
      }
    });
    dialog.present(window);
    return true;
  }
}
