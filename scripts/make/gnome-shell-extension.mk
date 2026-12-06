ZIPFILE = $(NAME).zip

GIT_VERSION := $(shell git describe --dirty --always)

SOURCE_JAVASCRIPT=$(wildcard dist/*js)

ROLLUP=NODE_OPTIONS=--max_old_space_size=4096 npx rollup

MO_FILES := $(foreach lang,$(LANGUAGES),res/locale/$(lang)/LC_MESSAGES/$(NAME).mo)
PO_FILES := $(foreach lang,$(LANGUAGES),res/locale/$(lang)/$(lang).po)
PO_FILES_UNFMT := $(foreach lang,$(LANGUAGES),res/locale/$(lang)/LC_MESSAGES/unfmt)

EXTENSION_PATH_RELATIVE=.local/share/gnome-shell/extensions/$(UUID)
EXTENSION_PATH = $(HOME)/$(EXTENSION_PATH_RELATIVE)

all: archive

.PHONY: clean
clean:
	rm -rf dist/ $(ZIPFILE)

build: node_modules dist/.built archive

node_modules: package-lock.json
	npm ci
	@touch node_modules

.PHONY: archive
archive: $(ZIPFILE)

$(ZIPFILE): dist/.built res/metadata.json schemas translations
	-rm $(ZIPFILE)
	cd dist/ && zip ../$(ZIPFILE) *.js
	cd res && zip ../$(ZIPFILE) \
	    * \
	    schemas/* \
        $(patsubst res/%,%,$(MO_FILES))

.PHONY: clean_src
clean_src:
	git clean -fx src/

.PHONY: check
check:
	npx tsc --outDir build/

SOURCES = $(wildcard src/*.ts src/**/*.ts) rollup.config.js scripts/rollup/rollup.base.js tsconfig.json

dist/.built: $(SOURCES)
	$(ROLLUP) -c
	@touch $@

.PHONY: watch
watch:
	$(ROLLUP) -c --watch

res/metadata.json: FORCE
	sed 's/_gitversion_/$(GIT_VERSION)/' src/metadata.json > $@

.PHONY: schemas
schemas: res/schemas/gschemas.compiled

.PHONY: lint
lint:
	npx eslint ./src --quiet

.PHONY: package
package:
	make lint
	make archive

.PHONY: uninstall
uninstall:
	rm -rf $(EXTENSION_PATH)

.PHONY: install
install: archive
	rm -rf $(EXTENSION_PATH)
	mkdir -p $(EXTENSION_PATH)
	unzip $(ZIPFILE) -d $(EXTENSION_PATH)

GSCHEMA_STDERR=/tmp/glib-compile-schemas-stderr.log
res/schemas/gschemas.compiled: res/schemas/$(SCHEMA)
	glib-compile-schemas res/schemas/ 2> $(GSCHEMA_STDERR)
	@if [ -s $(GSCHEMA_STDERR) ]; then \
  		cat $(GSCHEMA_STDERR); exit 2; \
  	else \
		rm $(GSCHEMA_STDERR); \
	fi

.PHONY: translations
translations: $(MO_FILES)

res/locale/%/LC_MESSAGES/$(NAME).mo: res/locale/%/*.po $(PO_FILES)
	@msgfmt $(wildcard $<) --output-file=$@

res/locale/%.po: res/locale/$(NAME).pot
	@# NOTE sometimes --no-fuzzy-matching is better
	@if [ -e $@ ]; then \
		echo "merging translations for $@"; \
		msgmerge --backup=none --update $@ $^; \
	else \
		echo "initializing new translation..."; \
		msginit \
		  --no-translator \
		  --input=$^ \
		  --output-file=$@ \
		  --locale=%.utf8; \
	fi

res/locale/$(NAME).pot: FORCE
	npx ts-node scripts/tools/gettext.ts $@

.PHONY: unfmt
unfmt: $(PO_FILES_UNFMT)

res/locale/%/LC_MESSAGES/unfmt: res/locale/%/LC_MESSAGES/$(NAME).mo
	msgunfmt $< --output-file=$@

.PHONY: prefs
prefs: install
	gnome-extensions prefs $(UUID)

.PHONY: restart
restart:
	gjs scripts/tools/restartShell.js

gs_nested:
	MUTTER_DEBUG_DUMMY_MODE_SPECS=1280x768 dbus-run-session -- gnome-shell --nested --wayland


FORCE:
