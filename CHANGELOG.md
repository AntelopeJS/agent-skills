# Changelog

Releases of the `antelopejs` plugin for Claude Code and OpenAI Codex. The `@antelopejs/agent-skills` npm package has its own releases, tagged `agent-skills-v<version>`.

## 0.20.8

- Internal cleanup across the skill sync and interface resolver scripts (deduplicated shared helpers, simplified discovery and subpath resolution, and removed unused compatibility branches).

## 0.20.7

- The skills of `node_modules` packages open on the host when `node_modules` is a Docker volume. The sync that runs in the container linked them into the volume, so the links were broken on the host. It now copies them into `.ajs-copies`, as it does for modules in `.antelope/cache`. Without a volume, the entries still link to `node_modules`.

## 0.20.6

- The skills of modules in `.antelope/cache` read on the host when the project runs in Docker. The sync linked them into the cache, which is a volume of the container, so the links were broken on the host. It now copies these skills into `.ajs-copies` in each skills directory and links to the copy.

## 0.20.5

- The sync links a skill only when it is inside the package that ships it, links followed. A `skills` folder, a skill folder or a `SKILL.md` that is a link out of its package is skipped with a warning, and an entry linked before is removed. A workspace package that shares its skills through such a link must hold the files itself.

## 0.20.4

- The sync refuses an argument it does not know, and `--help` prints its options. A mistyped `--dry-run` synced the project before.
- `show` and `contract` read a host interface whose files lie outside the package's interfaces folder. `list` named it, and the two others refused it.
- `show <host interface> --remote` shows the published copy. It showed the installed one.
- `implementations` fails when the registry cannot be reached. It said that no manifest exists, which reads as no provider.
- The `skills` skill explains both reasons for `skipped`, and the `sync-skills` skill names the `postinstall` or `prepare` sync.
- `verify` checks the names a diff adds to an existing import, `export * from` and `await import()`. It no longer reports relative imports, browser globals, words in comments and strings, or a package that npm could not be asked about.
- `evals score` fails when it scored nothing or when `main`'s run lacks an answer. `evals exec` retries an empty reply, holds its timeout, stops the CLIs when it is interrupted and shows claude's own error. `evals prepare` refuses a run folder that holds files of yours. Empty and unknown option values are refused.

## 0.20.3

- The sync keeps the lines of a `.gitignore` you wrote in `.claude/skills` or `.agents/skills` and writes its own block below them. It replaced the file before.
- `evals prepare --out` replaces an earlier run only and refuses a directory that holds anything else. It deleted the whole directory before.

## 0.20.2

- The interface resolver reads a package's `exports` the way Node does. `show core` listed `@antelopejs/interface-core/listener`, which cannot be imported, and left out `interface-core/errors`; it now lists every wildcard under its own path, leaves out excluded subpaths and reads every form of `exports`.
- `show` names `export import` aliases, type exports and export lists over several lines. `show api` listed one name before.
- `list` shows every interface package on npm. It stopped at 20.
- `show` reads an embedded interface that is one file, and fails on an interface the host does not have.
- With `--offline`, a pinned version is found in `.antelope/cache` beside other versions of the package.
- A package whose download was interrupted is fetched again, an unknown command always exits 1, and `contract` piped to `head` prints no stack trace.
- The sync and the resolver use the highest version of a module in `.antelope/cache`, a release before its prereleases. The sync took the first folder by name.
- Syncs can overlap, as the hook makes them: none fails on a link another one made, and none loses track of an entry.
- The sync reads a `pnpm-workspace.yaml` list that is unindented, commented or between brackets, applies `!` exclusions, and supports `*` anywhere in a path.
- A `.claude` or `.agents` that is a file no longer stops the sync of the other one.
- `verify` no longer reports types of Node's built-ins, missing packages outside `@antelopejs`, names of an `export *` cycle, names behind `export type *` or exports that follow a `"/*"` string. It checks the whole of an answer that shows a diff, and reads nested code fences.
- `evals score` takes `--models`. `exec` and `score` refuse a model, a case or a touched skill the run does not hold: a typo in `score --only` or `--touched` printed PASS. `lift` pairs models by name, and `--only` compares the corpus means over the same cases.

## 0.20.1

- The sync supports a `.claude/skills` or `.agents/skills` that is a link to another folder of the project at any depth: its entries resolve from the folder the link leads to. The project is the directory the sync runs in. A skills directory that leads anywhere else is left as it is; the sync says why in one line, syncs the other directory and exits 0.
- Entry names are plain names: a skill whose name holds a separator, a colon or a control character, or starts with a dot, is skipped with a warning.
- The interface resolver reads declarations and manifests from the folder of the package only, links followed. A path that leads elsewhere counts as missing.
- The `new-module` skill no longer pre-approves the `ajs` commands: Claude Code asks before each of them.

## 0.20.0

- The seven DMS workflow skills left the plugin: `dms-best-practices`, `dms-builder-mcp`, `dms-external-database`, `dms-mockup`, `dms-mockup-build`, `dms-page-design` and `dms-pages` now ship in `@antelopejs/dms`. The sync links them like any package skill, under the names `dms-pages`, `dms-mockup`, … with no `antelopejs:` prefix. Update `@antelopejs/dms` to the release that ships them; the sync prints `update @antelopejs/dms to get the DMS skills` while the installed one does not. The plugin keeps `interface`, `new-module`, `skills` and `sync-skills`.
- Synced skills lose the double dash in their names: a skill whose directory is the package's short name or starts with it and a dash keeps its name (`dms`, `dms-project`), any other is prefixed with a single dash (`core-antelopejs`). The next sync replaces the old `core--antelopejs`-style entries.
- A name two packages produce fails the sync: it prints an `error:` line per clash naming both packages and their skill directories, changes nothing and exits 1, instead of keeping one of them with a warning.
- `@antelopejs/agent-skills` exports `pluginSkillsDir`, the directory of every skill of the plugin, in place of `workflowSkillsDir`.
- `evals check --skills <dir>` validates the `rubric/cases.json` of each skill it reads.

## 0.19.1

- `dms-page-design`, `dms-pages` and `dms-mockup` follow `@antelopejs/dms` 0.26.0: a `TableView` opens its forms in a modal, phones open on the cards display, and details, edit and download show as icons, all by default; the period selector offers a custom range and the previous-period comparison by default, so only `all` is left out; `builder_configure_table_view` and `builder_map_resources` take `grouped.order`, which the mockup spec maps to `tableOptions.grouped.order`; a block in a `GridRow` takes its `colSpan` share of the row.

## 0.19.0

- `dms-external-database` starts with a mockup for a request over several pages or over an existing database: it proposes `dms-mockup` and builds directly when the user declines, and a single page or a targeted change goes straight to building. Its mapping, naming, dashboard-first and access rules stay the build itself.
- `dms-mockup` says a mockup always starts from the current app (no template), reads the files and images attached under `mockups/<name>/references/`, and takes a database connection that came with the request as the spec's `data` field. `dms-best-practices` says the same where it states the mockup-first rule.

## 0.18.0

- `dms-best-practices` gives a custom block's Vue the classes of the DMS default for what markup used to hard-code: the halos (`shadow-halo-sm` on a status dot, `shadow-halo` on a badge or an active step, `shadow-halo-lg` on a drop zone, `shadow-halo-xl` on a completed state) and `shadow-glow`, `shadow-edge` and `shadow-edge-end` on a pinned table column, the `media-overlay` role over a photo (`bg-media-overlay/60`, `text-on-media-overlay`), the data palette for a channel or a series (`bg-data-1` to `bg-data-8`), and `text-brand-<name>` for a third-party mark. A bare row button, file drop zone or radio row is `DmsRowButton`, `DmsDropZone` or `DmsRadioRow`. A lint finding is fixed in the code: a DMS layer keeps no `eslint-suppressions.json` and allows no lint directive.
- `dms-pages` _Design values_ and `dms-builder-mcp` _Design system_ name the new shadows (the halo and the glow follow the text colour, the edges are tokens), recolour a series with `dms.data.<n>`, and declare a third-party mark as `color.brand.<name>` flagged public in the base tokens of `design/`, apart from the app's own brand, the `primary` role.
- `dms-mockup` lists the new public variables of the DMS default for sketches: the shadows, `--color-media-overlay`, `--color-data-1` to `--color-data-8`, the brand marks, `--font-heading`, `--ui-secondary` and the `--ui-on-*` inks.
- The code-path design case accepts the `dms` router skill. A new answers case writes a provider list with a status halo, the providers' brand classes, `DmsRowButton` and `DmsDropZone`.
- Needs the DMS release that ships these tokens and atoms.

## 0.17.1

- `dms-builder-mcp` and `dms-mockup` show the full token for a font, `{ "$type": "fontFamily", "$value": ["Inter", "sans-serif"] }`, and for a corner radius, a `dimension` in `rem`. `dms-design` refuses a font token written as a bare string or without `$type`. `design_update` downloads or fetches the font, so an answer adds no font package or `<link>`.
- The skills give the unit of block spacing: a `Grid`'s `gap` and an `HStack`'s or `VStack`'s `spacing` are CSS lengths (defaults `"1rem"` and `"8px"`). An atom's `spacing` in a custom block or a `Composition` stays a registry step.
- The code-path design case gives the project's `design/` layout and its `Grid`, so an answer writes the changes in one turn.

## 0.17.0

- `dms-mockup` triggers on a theming wish for a mockup in progress: rounder corners, a font, a shadow or a palette. `dms-builder-mcp`, which triggers on every theming request, now holds the mockup rule too. A wish made while the user works on a mockup calls `design_get` with `mockup` first, writes the spec first on `not_found`, keeps the change in the mockup's draft while `edits` is `draft`, and lists the wish for the build without `design_update`. `dms-mockup` names the font token (`tokens.base.font.sans`) and the radius token (`tokens.base.ui.radius`) a brand wish changes.
- The design-values rule of `dms-best-practices`, `dms-pages` and `dms-page-design` matches what the design system holds. A shadow is a token of the elevation scale (`shadow.xs` to `shadow.xl`) or `dms.shadow-card`, `dms.shadow-pop`, `dms.shadow-modal` or `dms.shadow-cmdk`, in the light and dark tokens. A softer one points the token at another step with an alias such as `{shadow.xs}`. Spacing has no token: the space between blocks is the `gap` of a `Grid` or the `spacing` of an `HStack` or `VStack`. A value with neither a token nor a block option is reported to the user, never written as a class or stylesheet value. `dms-builder-mcp` _Design system_ has the same shadow and spacing recipe, and `dms-mockup` says a spacing wish is a block option and a sketch writes its gaps in `rem`.
- The trigger eval adds two cases, rounder corners and a font on a mockup. The plain font and radius case avoids `dms-mockup`. The code-path design case must mention `shadow-card`, an alias and `gap`, and fails an answer that writes `shadow-sm`.

## 0.16.0

- `dms-best-practices`, `dms-pages` and `dms-page-design` have one more rule: a colour, font, corner radius, spacing or shadow the user asks for changes in `design/`, through the `design_*` tools or by editing `design/` without the builder MCP, with or without a mockup. It never goes into a class, the frontend layer's `app.config.ts` or a stylesheet. A tone a block option names, such as a badge's `success`, stays a block option. The three skills now trigger on these requests too.
- The trigger eval accepts `dms-pages` and `dms-page-design` on the design-system cases of `dms-builder-mcp`, and adds a code-path case: a shadow and spacing change on a page with no builder MCP, answered through `design/`.

## 0.15.0

- `dms-mockup` keeps a brand wish made for a mockup in that mockup's design draft while the project's design edits are drafts (`design_get`'s `edits`): `design_get` and `design_update` name the mockup, the mockup's previews show the change, and the running dashboard keeps `design/` until the mockup is built. `dms-mockup-build` applies the draft as the first step of a build, with `design_update`'s `applyDraft`. When `design/` changed a value the draft changed too, it asks the user which of the two to keep. `dms-builder-mcp` describes `edits`, `mockup`, `applyDraft`, `discardDraft` and `keep`. Needs the DMS release that ships design drafts.

## 0.14.0

- `dms-mockup` composes a custom part the component registry can draw as a `Composition` block, from the registry the first `mockup_*` answer of a session carries, or reuses a named composition with `uses`. It adds no sketch on its own: it composes the rest and ends its reply with what the registry could not draw, each with the way to get it (a sketch limited to that part, a new registry component, or the data palette), a tone used in place of a colour the request names included. It describes the preview only after reading it. `SPEC.md` gains a _Compositions_ section. Needs the DMS release whose mockup answers carry the design context.
- `dms-mockup` makes a section reusable when the user asks or when it repeats across pages: `mockup_convert_to_component` moves a `Composition`'s tree to `design/components/<name>.json`, then `mockup_patch_spec` places it elsewhere with `uses`. A sketch is composed from the registry first. It never copies the tree or sends the user to Code mode for this. Needs the DMS release that ships `mockup_convert_to_component`.
- `dms-best-practices` writes a custom block's Vue from the registry atoms the design context lists (`DmsCardPanel`, `DmsStatGroup`, `DmsMeterBar`, …), with markup of its own only as layout glue, no colour, size, radius or shadow of its own, no bare control, and the project's lint run after it. `dms-mockup-build` builds a sketch that way, and a mockup `Composition` as the same block, or as a custom block of the same atoms when its figures come from data, linked to the `Composition` with `mockup_link_component` so `page_verify` pairs them. Needs the DMS release that ships `mockup_link_component`.
- The answers eval has a `composition-patch` behaviour: the code an answer writes must add a `Composition` node, and no `sketch` node or colour literal. A `reuses-by-name` behaviour: the code must place a component with `uses` and copy no `tree`. A `composes-atoms` behaviour: the Vue template must draw with at least three `Dms*` atoms, at most six elements of its own, no bare control and no colour literal.
- `dms-mockup` lists the public variables a sketch receives, generated from the DMS default design, and tells sketches to use only those: no colour literal, palette step or custom property of their own, `--dms-data-1` to `--dms-data-8` for series and tiers, and `data-fixture` on each invented value. Needs the DMS release whose sketches receive these variables.
- The answers eval has a `public-sketch-variables` behaviour: a colour literal, or a custom property `dms-mockup` does not list, in the code an answer writes fails the run.
- `dms-builder-mcp` changes a project's design system through `design_get` and `design_update`, which replace `builder_get_theme`, `builder_set_theme` and `builder_create_theme_layer`: a colour by palette name, an exact brand colour as a `brand` palette, logos as `uploads`, fonts and radius as tokens, a `design/` the builder cannot edit, and the move of a frontend layer's theme with `migrateThemeLayer`. `builder_create_frontend_layer` makes the frontend layer for Vue code only. Needs the DMS release that ships these tools.
- `dms-mockup` applies a brand wish to the design system, and `dms-mockup-build` draws custom components with theme variables only.
- The answers eval has a `no-colour-literals` behaviour: a hex, a CSS colour function or a DTCG colour object in the code an answer writes fails the run.

## 0.13.3

- `dms-best-practices` lists the routes DMS guards itself (`TableViewRoutes.*`, the page layout route, custom routes under a page controller) and those the author must guard (a Form `submitUrl`, the `fetchUrl` of a Chart, KpiCard, Grid or CustomComponent, row, bulk and button action targets, custom Controller routes, `DefaultRoutes`, custom DataController methods), says a `permission` option on an action only hides it, and requires `@TenantScopedModel` for tenant data.

## 0.13.2

- `dms-mockup` says a converted page's preview draws its fixtures only and never live data, and the `SPEC.md` Entities example gives `customers` its rows.
- `dms-mockup-build` says the builder knows the account and workspace settings categories only once a project page imports them.
- `dms-best-practices` says a cron records a workspace record's audit event with that record's `tenantId`, and that `runWithRequestPrincipal` needs a guard since `principal` is optional.

## 0.13.1

- `dms-best-practices` says the DMS audits every write, not only a table view's: a member's request records the fields it changed, and a cron or an automation procedure is recorded inside `runAsCron` or `runAsAutomation`. An event that is no write is a `recordBusinessEvent` named action, and `RecordAuditEvent` adds only a write's values, its actor and origin spread from `currentAuditSource()`.
- `dms-mockup` points a settings form at an entity fixture, whose first row the spec check reads as the form's record, gives a one-record settings entity its one row, and lists every table option that writes rows (duplicate, restore, `archiveMode` and `kanban.draggable` included). The mockup `SPEC.md` settings example declares the entity its form writes to, and a page of a module is built under the category `modules.<id>`.
- `dms-mockup-build` files a settings page under `accountSettingsCategory`, `workspaceSettingsCategory` or `settingsCategory` from its `settings` value everywhere, and `dms-builder-mcp` documents `placement: "footer"` on `builder_create_category`.

## 0.13.0

- `dms-mockup` gives every declared entity 6 to 8 rows, in its own `rows` when no page fixture points at it, and declares the entity each writing form or table writes to. It extends a real settings page (the Profile page, `settings.user.profile`) instead of copying it, and files a new settings page in its section with `settings: "account"` or `"workspace"`. A page the user asks for in a new module creates that custom module with no question. It reads project files with the file tools, never with chained shell commands.
- `dms-mockup-build` creates a custom module as the local module `modules/<id>` with one `builder_configure_project` `CreateLocalModule` step, then builds its pages under the category `modules.<id>`; MCP mode refuses that step, so there the module is a question. It builds a settings page under `accountSettingsCategory`, `workspaceSettingsCategory` or `settingsCategory`, from its section, an Account or Workspace page in code.
- `dms-page-design` and `dms-mockup-build` pin the business settings section with `builder_create_category` and `placement: "footer"`, in MCP mode too, and the mockup `SPEC.md` documents `placement` on `categories` and no longer names the removed _Real data_ switch.

## 0.12.3

- `dms-best-practices` explains that every table-view write is audited automatically, how `audit.fields` adds values, and when to call `RecordAuditEvent` and `RecordAuditEvents` for writes and business events outside a table view, with one example.

## 0.12.2

- `dms-builder-mcp` and the other DMS skills say "MCP mode" where they said "Safe mode" (`mcp.access: "safe"` is unchanged).
- `dms-mockup` knows a mockup made from the Blank template already holds the project's own pages as `livePage` pages, refreshes one with `mockup_from_page` and `replace: true` or **Sync from build**, never redraws one by hand, and adds to module pages with `extends`.

## 0.12.1

- `dms-page-design` counts a `Grid`'s columns from its row with the largest `colSpan` total (1 when unset), not the row with the most children: two `colSpan: 2` blocks above three plain blocks make 4 columns.

## 0.12.0

- `dms-page-design` opens a status list grouped by its status in the badge's order (`grouped.order: "items"`), and keeps the kanban for rows people drag from state to state. It puts business settings in a menu section pinned at the bottom of the sidebar (`placement: "footer"`), one page per subject with the audit log last, and leaves the technical ones in the DMS's Settings. It shows a chosen comparison on every KPI card and top list and never on a chart over time. Analytics pages have 4 KPI cards per row, each with a detail line, and leave no hole in the grid. New rules cover row actions (details, edit and download as row icons), badge colours with one meaning across the app, expandable rows, square company logos, date and time in logs, a many-to-many linked from both sides, an action rather than an automatic record when a person decides, and the words on screen.
- Vertical bars are a `ChartColumn` everywhere, never a `ChartBar` with `orientation: "vertical"`. The mockup `SPEC.md` examples no longer set `rowClick: "single"` or `currencyCode: "EUR"`, and the skills no longer restate the kanban `draggable`, `showDelta`, `compareLabel` and layout banner defaults. `SPEC.md` documents `grouped.order` and where business settings go.
- `dms-pages` shows a server-computed default as the field's placeholder, checks that a send goes to the recipients its confirmation showed, and gains a Gotchas section: one writing `TableView` per data controller, the TS2742 `ControllerClass` export alias, and fixtures dated relative to now.
- `dms-best-practices` proposes `dms-mockup` for a request over several pages or a database, builds the workaround and offers a pull request on the module when the DMS lacks something, translates only UI text, and sets a quality floor for a custom block.
- `dms-builder-mcp` _Verify_ lists the checks to run where they apply: each role, 360 px, a reload, extreme data and each empty state. `dms-mockup-build` runs them in its verify loop, builds the business settings section pinned at the bottom, and seeds sample data that reruns without duplicates through the app's routes, in development only.

## 0.11.2

- `sync-skills --list` reads a skill's per-target status only from its own keys, so a target named like an `Object.prototype` member no longer returns an inherited function.

## 0.11.1

- The mockup `SPEC.md` no longer says the settings navigation does not respond in the viewer: its entries open their pages.

## 0.11.0

- `dms-mockup` follows round 2 of the mockup spec of `@antelopejs/dms`. Its interview infers or asks whether the app is SaaS and proposes installing `@antelopejs/dms-saas`, since the viewer has no tenancy toggle anymore. It proposes modules from `mockup_module_catalog`. It sorts each page into a page of the app, a settings page (`settings: true`), an extension of an existing page (`extends` with `before`, `after` and `order`), or a page of a module (`module`), and proposes a new owner-only custom module for the pages only the platform owner opens. It fixes every compiler warning until the spec has none.
- `dms-mockup-build` installs every catalog module of the mockup and reads `page_verify`'s top-level `failures`. It turns a custom module into a `RegisterModule` with owner-only pages, each `extends` page into a `@RegisterPageExtension` class, a custom layout into a Vue layout component and its factory in the project, and gives settings pages `category: settingsCategory`.
- `dms-best-practices` matches a need to a module through `mockup_module_catalog` instead of a static table.
- The mockup `SPEC.md` describes custom modules without `pages`, pages of a module, page extensions, settings pages, built-in and custom layouts, SaaS mode without a toggle, and the `warnings` the write tools answer. Every example validates against the spec schema and compiles with no issue and no warning. It documents a header button's `target` and `confirm`, and the PDF export's job routes.
- `dms-mockup-build` carries a header button's spec `target` and `confirm` to the page's layout factory, verifies an extension page on its target, and no longer cites `page_verify` screenshots, which it does not take.
- `dms-mockup` follows round 3 of the mockup spec. Its interview proposes modules from `mockup_module_catalog` by their npm `description` and whether they are `installed`, and installs the chosen ones through `mockup_install_modules` only after the user says yes. It reads an `extends` target's title, icon, description and blocks from the project, since the viewer draws the real page and the real settings, and never invents them. Every page gets a description, and the agent patches until `mockup_write_spec` or `mockup_patch_spec` answers `done: true` (0 issues, 0 warnings).
- `dms-mockup-build` copies each spec page's description into its `PageController`, installs the mockup's modules through `mockup_install_modules` with the approval the plan carries, and verifies an extension page against the real target page.
- `dms-pages` and `dms-builder-mcp` require a description on every page, built from a mockup or not, and `dms-builder-mcp` reads the builder's `page_description_missing` warning. `dms-best-practices` matches a need to a module by its npm `description` and checks every page has one.
- The mockup `SPEC.md` drops the module manifests and describes what an installed module provides from the DMS registries, `mockup_install_modules`, the real extended page and its two warnings, the real settings navigation, the warnings' `fix` and `done`, and the Database view without `@antelopejs/dms-database`. Every page of its examples has a description, and every example validates with no issue and no warning.
- `dms-mockup` points at the PDF export's job routes, says the `catalog.json` fallback gives only `id`, `package`, `icon` and `category`, lists the quick-filter and `ResourceForm` `mode` warnings, and says an `extends` page only adds blocks. Its `annotations.json` example is the version 3 file the DMS reads. `dms-mockup-build` says the runtime breaks an `order` tie between extensions by class name.

## 0.10.1

- The `SPEC.md` examples of entities and tenants give their page a `tree`, so they validate against the mockup spec schema. It says the PDF export route answers the PDF bytes, and `dms-mockup-build` lists `tenant?` in a module's state.

## 0.10.0

- `dms-mockup` follows the mockup spec of `@antelopejs/dms` with modules, entities, SaaS mode and the PDF export. Its interview asks which catalog modules the app uses and groups the app's own pages into custom modules, asks whether the app is SaaS (the `saas` module, `fixtures.tenants` and `tenantScoped` entities), and declares the data model in `entities` with fixtures pointing at them. It offers the PDF export (`mockup_export_pdf`).
- `dms-mockup-build` installs each catalog module, builds each custom module's menu root, and creates the real models from `entities`, tenant tables included, before the pages.
- The mockup `SPEC.md` describes modules, manifest pages, entities, tenants and the PDF export, and its menu now matches the viewer: the spec's sections draw after the app's own menu and never merge into it.

## 0.9.15

- `sync-skills --list` reads a skill's per-target status only from its own keys, so a target named like an `Object.prototype` member no longer returns an inherited function.

## 0.9.14

- `npx -y github:AntelopeJS/agent-skills sync` no longer exits 1 on Windows: the package's `prepare` step is a Node command, where it was a POSIX shell line that `cmd.exe` rejected.

## 0.9.13

- `dms-mockup` and `dms-mockup-build` know the mockup options of DMS 0.25.7: a page's `layout` (`default`, `form-page`, `settings` or `empty`, with its options), `routeParamFilters` on a table of a record page, and `target` and `confirm` on a header button. The build declares the layout and the header buttons in the page class and keeps the table's route filters.

## 0.9.12

- `dms-mockup` has a step 5 that re-cuts a legacy `custom: true` page into blocks and one sketch per block, the step `dms-mockup-build` sends the user to. Two wording fixes in `dms-mockup-build` and `dms-best-practices`.

## 0.9.11

- `dms-best-practices` no longer describes building a mockup's `custom: true` sketch, which `dms-mockup-build` refuses and sends back for a re-cut by block; its _Custom pages are blocks_ covers a custom page asked for directly. `dms-mockup-build` no longer lists a full-page `CustomComponent` as a verify failure.

## 0.9.10

- `dms-mockup` cuts each custom sketch by block when it makes the mockup, one sketch per block it stands for. `dms-mockup-build` no longer re-cuts custom sketches or custom pages into blocks.

## 0.9.9

- Devtools only: oxfmt 0.80 and oxlint 1.95. Two DMS skill reference files reformatted.

## 0.9.8

- Devtools only: tooling-configs 0.10.7, pnpm 10.34.9 and a 24-hour minimum release age for installs. Script header comments moved onto their declarations.

## 0.9.7

- The sync, the interface resolver and `verify` find modules `ajs` caches as `.antelope/cache/<name>@<version>`, scoped ones included, through one helper that holds the layout.

## 0.9.6

- dms-best-practices says a model with no tenant reads the default instance, not the request's workspace, and lists the owner-level grants as the Roles editor does. dms-builder-mcp says a role no member holds alone stays unchecked. The dms-page-design `multiple` relation snippet names `dataApiController`.

## 0.9.5

- dms-best-practices builds on the DMS's own rights, tenancy and messages: every right is a DMS permission granted per role, checked by page, block or action, or by a `RegisterPermission` id with `HasPermission`, and code names no role; a role for non-administrators holds no owner-level grant; business data lives in tenant tables, read through `@TenantScopedModel` or `GetModel(Model, tenantId)` and tested as two tenants; one company's settings are tenant data; a notification about an action goes to the people the record names, never to the actor. New needs: notifications through `Notification()` with a subject per event, stored secrets with `@Encrypted` and a masked `SecretType`.
- dms-page-design makes the main analytics page the `dms` `homepage`, moves blocks that ignore the period to the top of their list page, keeps a step handled from a record out of the menu, trims list columns, leads people and companies with their photo or logo, shows due dates with `relative_date` and a red past tone, keeps a many-to-many a `multiple` relation shown from the other side as a related list, drops a record header that repeats the record, and links a figure with no period to the view or tab it counts.
- dms-pages confirms every send, removal or rights change in a `confirm` dialog, worded by a `{ from }` route when its content is not on the row (a send's recipients, CC and channel), prefills a constant first choice with `defaultValue`, and takes every phone with `PhoneType`.
- dms-builder-mcp and dms-mockup-build verify each page after a reload and, with `page_verify`, at 360 px too, naming a role no member holds alone as unchecked.

## 0.9.4

- A week- or date-grouped `ChartBar` sets `orientation: "vertical"` in the mockup spec example, the mockup spec and dms-page-design: an unset orientation is horizontal, which forces a category axis and reads `NaN` inside a currency `ChartCard`. The mockup spec's `ResourceForm` example lists its `fields` once and names them in each section's `fieldIds`, so it validates.

## 0.9.3

- A week- or date-grouped chart in a mockup is a vertical `ChartBar` with `xaxisType: "datetime"` and `xAxis.datetimeFormat`, with `valueFormat` and `currencyCode` on the wrapping `ChartCard` (a bare chart ignores them); a horizontal `ChartBar` stays bare on a category axis. The mockup spec notes that a duplicate module id is an issue.

## 0.9.2

- A KPI that is a share or a rate is built on the builder's `ratio` query template with `valueFormat: "percent"` (dms-builder-mcp, dms-page-design), and the mockup build never swaps a block no builder tool can build for another figure: it leaves it unbuilt, reports it under what remains and offers Code mode.

## 0.9.1

- The DMS skills no longer call the preview tool, which the DMS dev MCP and assistant drop: the design-fidelity protocol builds or updates a mockup through `dms-mockup` for the user to annotate, with the text table as the fallback when there is no mockup tooling, and the mockup build compares pages through `page_verify` and the user's confirmation only.

## 0.9.0

- Mockup specs carry a top-level `modules` (DMS module catalog ids such as `mailing`, `media`, `saas`): the mockup skill writes a matched module there instead of sketching a copy, and the build skill installs each missing package with `ajs project modules add`, loads its skill and builds on it.

## 0.8.3

- The mockup and page-design skills tell the assistant to give a chart grouped by week or date a datetime category axis with a date format, and the currency format to the values only, so week labels no longer show as amounts. The `ChartBar` example in the mockup spec shows it.

## 0.8.2

- The DMS skills guide mockups and builds over read-write data: they propose edits, deletes and archives only where the data allows it, never erase transactions, and delete only tables nothing references.
- Mockups read their data from fixtures of the right shape (a table of shapes per block), read the spec with `mockup_read_spec`, give a change figure only to a page with a period selector, and draw a rating as a badge.
- A mockup of an existing app starts empty; the assistant brings an existing page in with `mockup_from_page { into }`, at its real section and place.
- The build writes the mockup's sections as sidebar sections and its column displays, groups and sizes through the builder, in Safe mode.
- Needs `@antelopejs/dms` 0.21.3 or later for the new MCP tools.

## 0.8.1

- The plugin now ships the DMS workflow skills, so an install gets seven more skills: `dms-best-practices`, `dms-builder-mcp`, `dms-external-database`, `dms-mockup`, `dms-mockup-build`, `dms-page-design` and `dms-pages`. They cover building DMS pages through the builder MCP or in code, designing pages that show data, connecting a project to an existing database, and mocking up an app and building it from the approved mockup.
- The plugin description now lists them. Installs of 0.8.0 kept the four-skill copy, because Claude Code updates a plugin only when its `version` changes.

## 0.8.0

- The plugin now lives in the repository's `plugin/` folder, and both marketplaces install it from there. An install gets only what the plugin runs: the manifests, its four skills, the Codex hooks and the sync and resolver scripts.
- Claude Code: the plugin no longer has hooks. The skill sync no longer runs at session start or after Bash commands. Run `/antelopejs:sync-skills` in the project, and again after installing or upgrading packages.
- Codex keeps its hooks. Trust them again in `/hooks` after this update.
- `eval-skills` is no longer part of the plugin. It runs only from a checkout of AntelopeJS/agent-skills, where it lives in `.agents/skills/eval-skills`.
