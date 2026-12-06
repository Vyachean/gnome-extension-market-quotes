import { build } from 'esbuild';

const shellRoot = 'resource:///org/gnome/shell/';
const prefsRoot = 'resource:///org/gnome/Shell/Extensions/js/';
const giNamespaces = new Map([
  ['adw-1', 'Adw'], ['gtk-4.0', 'Gtk'], ['gio-2.0', 'Gio'],
  ['glib-2.0', 'GLib'], ['gobject-2.0', 'GObject'], ['soup-3.0', 'Soup'],
  ['st-13', 'St'], ['clutter-13', 'Clutter'],
]);

function gjsImports(root) {
  return {
    name: 'gjs-imports',
    setup(builder) {
      builder.onResolve({ filter: /^@girs\// }, ({ path }) => {
        const key = path.slice('@girs/'.length);
        const namespace = giNamespaces.get(key);
        if (!namespace) throw new Error(`Unmapped GI import: ${path}`);
        const version = key === 'gtk-4.0' ? '?version=4.0' :
          key === 'soup-3.0' ? '?version=3.0' : key === 'adw-1' ? '?version=1' : '';
        return { path: `gi://${namespace}${version}`, external: true };
      });
      builder.onResolve({ filter: /^@gnome-shell\// }, ({ path }) => ({
        path: root + path.slice('@gnome-shell/'.length) + '.js',
        external: true,
      }));
      builder.onResolve({ filter: /^(gi|resource):\/\// }, ({ path }) => ({ path, external: true }));
    },
  };
}

for (const [entryPoint, outfile, root] of [
  ['src/extension.ts', 'dist/extension.js', shellRoot],
  ['src/prefs/prefs.ts', 'dist/prefs.js', prefsRoot],
]) {
  await build({
    entryPoints: [entryPoint],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    target: 'es2022',
    plugins: [gjsImports(root)],
    tsconfig: 'tsconfig.json',
    legalComments: 'inline',
  });
}
