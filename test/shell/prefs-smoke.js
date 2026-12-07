import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import Gio from "gi://Gio";
import GLib from "gi://GLib";

function assert(condition, description) {
  if (!condition) throw new Error(description);
}

function* descendants(widget) {
  yield widget;
  for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) {
    yield* descendants(child);
  }
}

function find(root, predicate, description) {
  const widget = [...descendants(root)].find(predicate);
  assert(widget !== undefined, "Missing widget: " + description);
  return widget;
}

function button(root, label) {
  return find(root, widget => widget instanceof Gtk.Button && widget.label === label, label);
}

function settle() {
  return new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
  }));
}

Adw.init();
const root = Gio.File.new_for_path(ARGV[0]);
const schemas = Gio.SettingsSchemaSource.new_from_directory(
  root.get_child("schemas").get_path(), Gio.SettingsSchemaSource.get_default(), false,
);
const schema = schemas.lookup("org.gnome.shell.extensions.bitcoin-markets", false);
assert(schema !== null, "Packaged schema missing");
const settings = new Gio.Settings({ settings_schema: schema });
const { PreferencesController } = await import(root.get_child("prefs/controller.js").get_uri());
const initial = JSON.stringify({ api: "coinbase", base: "BTC", quote: "USD", format: "{q} {v}" });
settings.set_boolean("first-run", false);
settings.set_strv("indicators", [initial, "invalid JSON"]);

const window = new Adw.PreferencesWindow({ default_width: 600, default_height: 700 });
const page = new Adw.PreferencesPage({ title: "Indicators" });
const controller = new PreferencesController(settings, text => text, page);
window.add(page);
window.connect("close-request", () => controller.close(window));
window.present();
await settle();

function rows() {
  return [...descendants(page)].filter(widget => widget instanceof Adw.ExpanderRow);
}

function quote() {
  const [first] = rows();
  assert(first !== undefined, "No indicator editor");
  first.expanded = true;
  return find(first, widget => widget instanceof Adw.EntryRow && widget.title === "Quote", "Quote");
}

try {
  assert(window.get_mapped(), "Preferences not mapped");
  assert(rows().length === 2, "Malformed saved row not preserved");
  quote().text = "GEL";
  assert(settings.get_strv("indicators")[0] === initial, "Draft persisted before Apply");
  button(page, "Apply").emit("clicked");
  await settle();
  assert(JSON.parse(settings.get_strv("indicators")[0]).quote === "GEL", "Valid edit not saved");
  assert(settings.get_strv("indicators")[1] === "invalid JSON", "Invalid row was modified");

  quote().text = "USD&bad=1";
  const saved = JSON.stringify(settings.get_strv("indicators"));
  button(page, "Apply").emit("clicked");
  assert(JSON.stringify(settings.get_strv("indicators")) === saved, "Invalid edit saved");
  button(page, "Discard and reload").emit("clicked");
  assert(quote().text === "GEL", "Reload failed");

  quote().text = "EUR";
  settings.set_strv("indicators", [initial]);
  button(page, "Apply").emit("clicked");
  assert(settings.get_strv("indicators")[0] === initial, "External settings overwritten");
  button(page, "Discard and reload").emit("clicked");
  const add = find(page, widget => widget instanceof Gtk.Button && widget.icon_name === "list-add-symbolic", "Add");
  add.emit("clicked");
  assert(rows().length === 2, "Add row failed");
  const second = rows()[1];
  second.expanded = true;
  button(second, "Move up").emit("clicked");
  assert(rows()[0].title !== rows()[1].title, "Unexpected duplicate labels");
  button(rows()[0], "Remove").emit("clicked");
  assert(rows().length === 1, "Remove failed");
  button(page, "Apply").emit("clicked");
  assert(settings.get_strv("indicators").length === 1, "Wrong persisted count");
  assert(JSON.parse(settings.get_strv("indicators")[0]).api === "coinbase", "Reorder/remove failed");
  print("BITCOIN_PREFS_SMOKE_OK");
} finally {
  window.destroy();
}
