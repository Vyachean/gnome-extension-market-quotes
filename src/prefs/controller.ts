import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import type Gio from "gi://Gio";
import { INDICATORS_KEY, MAX_ACTIVE_INDICATORS } from "../settings.js";
import {
  loadDrafts,
  moveDraft,
  newDraft,
  planSave,
  promoteOverflow,
  sameSettings,
  type IndicatorDraft,
} from "./drafts.js";
import { disposeIndicatorEditor, indicatorEditor, type Translate } from "./indicator-editor.js";
import { overflowRow } from "./overflow-row.js";
import { storageRefusal, storeIndicators, type StoreOutcome } from "./settings-write.js";
import { createCommitTimer } from "./commit-timer.js";
import { markRow, saveStatus } from "./save-status.js";

/** Quiet period after the last text edit before a valid value is written. */
const COMMIT_DEBOUNCE_MS = 400;

/**
 * Saves valid edits reactively. Text entry is debounced; discrete changes, structural actions and
 * close write immediately. Every write compares against the last known stored configuration first.
 */
export class PreferencesController {
  private readonly settings: Gio.Settings;
  private readonly translate: Translate;
  private readonly group: Adw.PreferencesGroup;
  private readonly status: Adw.ActionRow;
  private readonly reloadButton: Gtk.Button;
  private readonly addButton: Gtk.Button;
  private readonly rows = new Map<IndicatorDraft, Adw.ExpanderRow>();
  private readonly settingsSignal: number;
  private readonly commitTimer = createCommitTimer(COMMIT_DEBOUNCE_MS, () => {
    this.commit(false);
  });
  private baseline: string[];
  private drafts: IndicatorDraft[];
  private overflow: string[];
  private overflowRow: Adw.ActionRow | undefined;
  private writing = false;
  private closed = false;
  public constructor(settings: Gio.Settings, translate: Translate, page: Adw.PreferencesPage) {
    this.settings = settings;
    this.translate = translate;
    this.baseline = settings.get_strv(INDICATORS_KEY);
    this.drafts = loadDrafts(this.baseline.slice(0, MAX_ACTIVE_INDICATORS));
    this.overflow = this.baseline.slice(MAX_ACTIVE_INDICATORS);
    this.group = new Adw.PreferencesGroup({ title: translate("Indicators") });
    this.status = new Adw.ActionRow({ use_markup: false, visible: false });
    this.reloadButton = new Gtk.Button({
      label: translate("Discard and reload"),
      valign: Gtk.Align.CENTER,
      visible: false,
    });
    this.reloadButton.connect("clicked", () => {
      this.reload();
    });
    this.status.add_suffix(this.reloadButton);
    this.group.add(this.status);
    this.addButton = new Gtk.Button({
      icon_name: "list-add-symbolic",
      tooltip_text: translate("Add indicator"),
    });
    this.addButton.connect("clicked", () => {
      if (this.canAdd()) {
        const draft = newDraft();
        this.structural(() => {
          this.drafts.push(draft);
        }, draft);
      }
    });
    this.group.set_header_suffix(this.addButton);
    page.add(this.group);
    this.settingsSignal = settings.connect("changed::indicators", () => {
      if (!this.writing && !this.closed) {
        this.externalChanged(this.hasPendingEdits());
      }
    });
    this.render();
  }

  private hasPendingEdits(): boolean {
    return this.drafts.some((draft) => draft.edited);
  }

  private canAdd(): boolean {
    return this.overflow.length === 0 && this.drafts.length < MAX_ACTIVE_INDICATORS;
  }

  private setStatus(message: string | undefined, offerReload = false): void {
    this.status.visible = message !== undefined;
    this.status.title = message ?? "";
    this.reloadButton.visible = offerReload;
  }

  /** Reports stored settings that differ from the baseline; reloads only when nothing is pending. */
  private externalChanged(pending: boolean): boolean {
    if (sameSettings(this.baseline, this.settings.get_strv(INDICATORS_KEY))) {
      return false;
    }
    if (pending) {
      this.setStatus(
        this.translate(
          "Settings changed elsewhere. Reload saved values to see them; your pending edits were not saved.",
        ),
        true,
      );
    } else {
      this.reload();
    }
    return true;
  }

  private edited(draft: IndicatorDraft, immediate: boolean): void {
    if (this.closed) {
      return;
    }
    const row = this.rows.get(draft);
    if (row !== undefined) {
      markRow(draft, row, this.translate);
    }
    if (immediate) {
      this.commitTimer.cancel();
      this.commit(false);
    } else {
      this.commitTimer.schedule();
    }
  }

  /**
   * Runs a row or overflow action. A refused write rolls the action back so the saved
   * configuration and the visible rows stay in agreement. A successful write also writes every
   * valid pending edit, so the pending text timer is no longer needed.
   */
  private structural(mutate: () => void, expand?: IndicatorDraft): void {
    const previousDrafts = [...this.drafts];
    const previousOverflow = [...this.overflow];
    mutate();
    let shown = expand;
    if (this.commit(true)) {
      this.commitTimer.cancel();
    } else {
      this.drafts = previousDrafts;
      this.overflow = previousOverflow;
      shown = undefined;
    }
    this.render(shown);
  }

  private render(expand?: IndicatorDraft): void {
    this.addButton.sensitive = this.canAdd();
    this.group.description =
      this.overflow.length === 0
        ? ""
        : this.translate("Extra saved indicators are inactive. Remove entries to reveal them.");
    const expanded = new Set<IndicatorDraft>();
    for (const [draft, row] of this.rows) {
      if (row.expanded) {
        expanded.add(draft);
      }
      disposeIndicatorEditor(row);
      this.group.remove(row);
    }
    this.rows.clear();
    if (this.overflowRow !== undefined) {
      this.group.remove(this.overflowRow);
      this.overflowRow = undefined;
    }
    if (this.overflow.length > 0) {
      this.overflowRow = overflowRow(this.translate, () => {
        this.structural(() => {
          this.overflow = [];
        });
      });
      this.group.add(this.overflowRow);
    }
    for (const [index, draft] of this.drafts.entries()) {
      const row = indicatorEditor(
        draft,
        index,
        this.drafts.length,
        {
          changed: (immediate) => {
            this.edited(draft, immediate);
          },
          move: (offset) => {
            this.structural(() => {
              moveDraft(this.drafts, index, offset);
            });
          },
          remove: () => {
            this.structural(() => {
              this.drafts.splice(index, 1);
            });
          },
          reset: () => {
            const replacement = newDraft();
            this.structural(() => {
              this.drafts[index] = replacement;
            }, replacement);
          },
        },
        this.translate,
      );
      markRow(draft, row, this.translate);
      this.rows.set(draft, row);
      this.group.add(row);
      row.expanded = draft === expand || expanded.has(draft);
    }
  }

  private reload(): void {
    this.commitTimer.cancel();
    this.baseline = this.settings.get_strv(INDICATORS_KEY);
    this.drafts = loadDrafts(this.baseline.slice(0, MAX_ACTIVE_INDICATORS));
    this.overflow = this.baseline.slice(MAX_ACTIVE_INDICATORS);
    this.setStatus(undefined);
    this.render();
  }

  /**
   * Writes the valid configuration once, if it differs from storage. Returns false only when a
   * requested structural change was refused, so the caller can roll it back.
   */
  private commit(structural: boolean): boolean {
    if (this.closed) {
      return false;
    }
    const pending = structural || this.hasPendingEdits();
    if (this.externalChanged(pending)) {
      return !pending;
    }
    const plan = planSave(this.drafts, this.overflow);
    let firstRunPending = false;
    if (!sameSettings(this.baseline, plan.raws)) {
      const refusal = storageRefusal(this.settings, plan.raws, this.translate);
      if (refusal !== undefined) {
        this.setStatus(refusal);
        return false;
      }
      let outcome: StoreOutcome;
      this.writing = true;
      try {
        outcome = storeIndicators(this.settings, plan.raws);
      } finally {
        this.writing = false;
      }
      if (outcome === "refused") {
        this.setStatus(this.translate("Settings are not writable."));
        return false;
      }
      // The aggregate is stored, so the UI follows it even when the first-run marker failed.
      firstRunPending = outcome === "partial";
      this.baseline = plan.raws;
    }
    for (const entry of plan.entries) {
      if (entry.valid) {
        entry.draft.raw = entry.raw;
        entry.draft.saved = true;
        entry.draft.edited = false;
      }
    }
    // Stored order is active entries then overflow; move the boundary to match it.
    const remaining = promoteOverflow(this.drafts, this.overflow);
    const promoted = remaining.length !== this.overflow.length;
    this.overflow = remaining;
    if (promoted) {
      this.render();
    }
    this.setStatus(saveStatus(this.translate, firstRunPending, plan.invalid.length));
    return true;
  }

  /**
   * Flushes a valid pending edit synchronously and releases editors. Invalid text is never
   * written. Closing is never blocked, so the window can always close.
   */
  public close(): boolean {
    if (this.closed) {
      return false;
    }
    this.commitTimer.cancel();
    if (this.hasPendingEdits()) {
      this.commit(false);
    }
    this.closed = true;
    this.settings.disconnect(this.settingsSignal);
    for (const row of this.rows.values()) {
      disposeIndicatorEditor(row);
    }
    this.rows.clear();
    return false;
  }
}
