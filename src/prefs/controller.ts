import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import type Gio from "gi://Gio";
import type { ExtensionPreferences } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";
import {
  FIRST_RUN_KEY,
  INDICATORS_KEY,
  MAX_ACTIVE_INDICATORS,
  configurationWithinLimit,
} from "../settings.js";
import { MAX_SETTINGS_LENGTH } from "../validation.js";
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
type PreferencesWindow = Parameters<ExtensionPreferences["fillPreferencesWindow"]>[0];
const boundedLength = (raws: readonly string[]): number =>
  raws.reduce((n, raw) => n + (raw.length <= MAX_SETTINGS_LENGTH ? raw.length : 0), 0);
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
  private overflowLength = 0;
  private dirty = false;
  private confirming = false;
  private removeOverflow = false;
  private overflowRow: Adw.ActionRow | undefined;
  public constructor(settings: Gio.Settings, translate: Translate, page: Adw.PreferencesPage) {
    this.settings = settings;
    this.translate = translate;
    this.baseline = settings.get_strv(INDICATORS_KEY);
    this.drafts = loadDrafts(this.baseline.slice(0, MAX_ACTIVE_INDICATORS));
    this.overflow = this.baseline.slice(MAX_ACTIVE_INDICATORS);
    this.overflowLength = boundedLength(this.overflow);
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
    this.saveButton.connect("clicked", this.save.bind(this));
    const reload = new Gtk.Button({
      label: translate("Discard and reload"),
      valign: Gtk.Align.CENTER,
    });
    reload.connect("clicked", () => {
      this.reload();
    });
    const statusActions = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6 });
    statusActions.append(reload);
    statusActions.append(this.saveButton);
    this.status.add_suffix(statusActions);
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
    const valid = canApplyDrafts(this.drafts) && this.configurationWithinLimit();
    this.saveButton.sensitive = valid;
    this.status.subtitle = valid
      ? this.translate("Unsaved changes")
      : this.translate("Check the indicator values, format, and configuration size.");
  }
  private configurationWithinLimit(): boolean {
    try {
      return configurationWithinLimit(
        serializeDrafts(this.drafts),
        this.removeOverflow ? 0 : this.overflowLength,
      );
    } catch {
      return false;
    }
  }
  private canAdd(): boolean {
    return this.overflow.length === 0 && this.drafts.length < MAX_ACTIVE_INDICATORS;
  }
  private renderOverflow(): void {
    if (this.overflowRow !== undefined) {
      this.group.remove(this.overflowRow);
      this.overflowRow = undefined;
    }
    if (this.overflow.length === 0) {
      return;
    }
    const overflowRow = new Adw.ActionRow({
      subtitle: this.translate(
        "These raw entries are preserved. Remove them explicitly to repair the configuration limit.",
      ),
      title: this.translate("Inactive saved indicators"),
    });
    const removeOverflow = new Gtk.Button({
      label: this.translate("Remove inactive entries"),
      valign: Gtk.Align.CENTER,
    });
    removeOverflow.add_css_class("destructive-action");
    removeOverflow.sensitive = !this.removeOverflow;
    removeOverflow.connect("clicked", () => {
      this.removeOverflow = true;
      this.markDirty();
      this.render();
    });
    overflowRow.add_suffix(removeOverflow);
    this.group.add(overflowRow);
    this.overflowRow = overflowRow;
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
    this.renderOverflow();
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
    this.overflowLength = boundedLength(this.overflow);
    this.removeOverflow = false;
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
      const previousDrafts = [...this.drafts];
      const previousOverflow = [...this.overflow];
      const next = [...serializeDrafts(this.drafts), ...(this.removeOverflow ? [] : this.overflow)];
      if (!canApplyDrafts(this.drafts) || !configurationWithinLimit(next)) {
        throw new Error("Configuration exceeds aggregate size limit");
      }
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
      this.removeOverflow = false;
      if (
        this.settings.get_boolean(FIRST_RUN_KEY) &&
        !this.settings.set_boolean(FIRST_RUN_KEY, false)
      ) {
        throw new Error("First-run setting is not writable");
      }
      const active = next.slice(0, MAX_ACTIVE_INDICATORS);
      for (const [index, raw] of active.entries()) {
        const draft = this.drafts[index];
        if (draft === undefined) {
          const [loaded] = loadDrafts([raw]);
          if (loaded !== undefined) {
            this.drafts[index] = loaded;
          }
          continue;
        }
        draft.raw = raw;
        draft.edited = false;
      }
      this.drafts.length = active.length;
      this.overflow = next.slice(MAX_ACTIVE_INDICATORS);
      this.overflowLength = boundedLength(this.overflow);
      this.dirty = false;
      this.saveButton.sensitive = false;
      this.status.subtitle = this.translate("Changes applied");
      const membershipChanged =
        previousDrafts.length !== this.drafts.length ||
        previousDrafts.some((draft, index) => this.drafts[index] !== draft);
      const overflowChanged =
        previousOverflow.length !== this.overflow.length ||
        previousOverflow.some((raw, index) => this.overflow[index] !== raw);
      if (membershipChanged || overflowChanged) {
        this.render();
      } else {
        this.addButton.sensitive = this.canAdd();
      }
    } catch {
      this.status.subtitle = this.translate(
        "Cannot apply changes. Check the indicator values and format.",
      );
    }
  }
  public close(window: PreferencesWindow): boolean {
    if (!this.dirty) {
      for (const row of this.rows.values()) {
        disposeIndicatorEditor(row);
      }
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
