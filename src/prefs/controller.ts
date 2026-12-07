import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import type Gio from "gi://Gio";
import type { ExtensionPreferences } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

import { FIRST_RUN_KEY, INDICATORS_KEY } from "../settings.js";
import {
  loadDrafts,
  moveDraft,
  newDraft,
  sameSettings,
  serializeDrafts,
  type IndicatorDraft,
} from "./drafts.js";
import { indicatorEditor, type Translate } from "./indicator-editor.js";

type PreferencesWindow = Parameters<ExtensionPreferences["fillPreferencesWindow"]>[0];

export class PreferencesController {
  private readonly settings: Gio.Settings;
  private readonly translate: Translate;
  private readonly group: Adw.PreferencesGroup;
  private readonly status: Adw.ActionRow;
  private readonly saveButton: Gtk.Button;
  private readonly rows = new Map<IndicatorDraft, Adw.ExpanderRow>();
  private baseline: string[];
  private drafts: IndicatorDraft[];
  private dirty = false;
  private confirming = false;

  public constructor(settings: Gio.Settings, translate: Translate, page: Adw.PreferencesPage) {
    this.settings = settings;
    this.translate = translate;
    this.baseline = settings.get_strv(INDICATORS_KEY);
    this.drafts = loadDrafts(this.baseline);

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
    const add = new Gtk.Button({
      icon_name: "list-add-symbolic",
      tooltip_text: translate("Add indicator"),
    });
    add.connect("clicked", () => {
      const draft = newDraft();
      this.drafts.push(draft);
      this.markDirty();
      this.render(draft);
    });
    this.group.set_header_suffix(add);
    page.add(this.group);
    this.render();
  }

  private markDirty(): void {
    this.dirty = true;
    this.saveButton.sensitive = true;
    this.status.subtitle = this.translate("Unsaved changes");
  }

  private render(expand?: IndicatorDraft): void {
    const expanded = new Set<IndicatorDraft>();
    for (const [draft, row] of this.rows) {
      if (row.expanded) {
        expanded.add(draft);
      }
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
    this.drafts = loadDrafts(this.baseline);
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
      const next = serializeDrafts(this.drafts);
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
      for (const [index, raw] of next.entries()) {
        const draft = this.drafts[index];
        if (draft !== undefined) {
          draft.raw = raw;
          draft.edited = false;
        }
      }
      this.dirty = false;
      this.saveButton.sensitive = false;
      this.status.subtitle = this.translate("Changes applied");
    } catch {
      this.status.subtitle = this.translate(
        "Cannot apply changes. Check the indicator values and format.",
      );
    }
  }

  public close(window: PreferencesWindow): boolean {
    if (!this.dirty) {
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
        window.close();
      }
    });
    dialog.present(window);
    return true;
  }
}
