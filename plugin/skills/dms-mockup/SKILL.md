---
name: dms-mockup
description: Mocks up AntelopeJS DMS apps in mockups/<name>/spec.json before any page is built: interviews the user, matches every wish to a DMS block or a custom sketch, and applies the user's annotations on the mockup. Use when the user wants to mock up, sketch or prototype a DMS app or page, from scratch or over an existing database, or has commented on a mockup.
---

# DMS mockups

A mockup is `mockups/<name>/spec.json` in the project: the pages of an app as trees of real DMS blocks, with **fixtures** standing in for their data and **sketch** nodes standing in for the custom parts. The dev-only `/mockup` page of the running DMS draws the spec with the real renderer and redraws it on every save, with no typecheck and no reload. The user comments on any element there; the comments land in `mockups/<name>/annotations.json`. [SPEC.md](SPEC.md) holds the file formats.

The mockup is done when the user approves it. Building the real pages from it is **dms-mockup-build**.

## Detect what the project has

- **The block catalog.** With the builder MCP (`builder_catalog` among your tools, see **dms-builder-mcp**), `builder_catalog`. Without it, the catalog of the running DMS (`GET /api/block-preview/types`, or the spec schema at `GET /api/mockup/schema`), else the schema file `@antelopejs/dms` ships ([SPEC.md](SPEC.md) _Schema_). The running DMS lists the blocks of the installed modules too; the file lists the core blocks only.
- **The preview.** `/mockup?name=<name>` answers while `ajs project dev` runs. When it does not, write and validate the spec all the same, show the user each page as a text outline (one line per block, sketches marked _Custom_), and tell them `ajs project dev` turns it into a live preview.
- **Annotations.** When `mockup_annotations` is among your tools, it lists them and `mockup_resolve_annotation` resolves one. Without them, use the HTTP API of the running DMS, else edit `mockups/<name>/annotations.json` directly ([SPEC.md](SPEC.md) _annotations.json_).
- **Writing the spec.** When `mockup_write_spec` and `mockup_patch_spec` are among your tools, every write of the spec goes through them: `mockup_write_spec` creates the mockup (and rewrites it only when the user asks to start over), `mockup_patch_spec` (RFC 6902 operations) makes every other change. Both validate and write `spec.json` only, and Safe mode allows them, as it allows `mockup_resolve_annotation` and `mockup_read_spec`. `mockup_read_spec` (`{ mockup, path? }`, `path` a JSON pointer, the whole spec when left out) is read-only: read only the parts you need with it, and never probe the spec with JSON-patch `test` operations or temporary keys. Without them, write the file directly.
- **The asking tool**: `ask_user` in the dms-assistant chat, your harness's question tool elsewhere (`AskUserQuestion` in Claude Code), else one closed question in chat. Batch questions: up to 4 per call.

## 1. Interview

Collect the user's **wishes**: each thing a screen must show or let someone do. Ask, in as few rounds as the answers allow:

- what the app is for, and who opens it (roles);
- the pages, and for each the question it answers or the job it does;
- the data each page shows: entities, their main fields, the figures that matter;
- the actions: create, edit, approve, export, …;
- a reference: a screenshot, a Figma frame, another product. When there is one, frame it once as **dms-best-practices** _Design-fidelity protocol_ step 1 says.

When the project already has a database or resources (`builder_list_resources`, `database_connections`), read their names and fields first, never their rows, and ask only what they do not answer. Over a database, read the Builder's **proposal** too: `builder_mapping` for the relations a module maps, else `builder_analyse_database` (`detail` naming the relations you mock up), and its `access`. Data pages follow **dms-page-design**: its shapes, layout, naming and _Tables_ rules decide the blocks of an analytics or table page, and _Group pages into sections_ the menu. A mockup over a database always has the dashboard of **dms-page-design** _The analytics dashboard_, asked for or not: its KPI cards and charts read fixtures that stand for aggregates of the relations' measures, time axes and category columns.

The interview is done when every page has a purpose, its data and its actions, every wish names the page it lives on, and a mockup over a database lists its dashboard first.

## 2. Check every wish against the catalog

For each wish, find the closest DMS block or composition in the catalog, with the mapping table of **dms-best-practices** [REFERENCE.md](../dms-best-practices/REFERENCE.md). Then:

- **A block covers it** (through its options or a composition): use it. A difference the theme or the options handle is no question.
- **Nothing covers it, or the user asked for exactly this look**: propose the choice as **dms-best-practices** _Before any custom block_ says, with the closest DMS option beside a **sketch** of the custom part, one closed question per element or batch: _Keep the DMS block_ / _Adjust it through its options_ / _Build a custom block_. Only _Build a custom block_ puts a sketch in the spec.
- **A whole page no arrangement of blocks draws** goes through the same choice, then the mockup cuts it by block when it is made: a page of blocks where each part is the block that draws it, or a sketch for a part no block draws, one sketch per block the part stands for (never one sketch of the whole page, never a part left for the build to cut).
- **A DMS module covers it** (the table of **dms-best-practices** _Match the need_: mails, tenants and SaaS, media, automation, translations): write its catalog id in the spec's top-level `modules` ([SPEC.md](SPEC.md) _Modules_), such as `"mailing"`, and sketch no copy of what the module provides. Its admin pages come with the module; sketch only the pages of the app that read its data.
- **A brand wish** (a colour, a logo, a font, rounder corners) belongs to the design system, never to a sketch or a block's options. With `design_update` among your tools, apply it as **dms-builder-mcp** _Design system_ says (a colour by name is its palette, `theme.roles.primary: "violet"`, never a value you pick), and tell the user the running dashboard changes with the mockup. Without it, list it in your report for the build.
- **A sidebar part no module provides** (a plan card, a help box) is a **sidebar widget** ([SPEC.md](SPEC.md) _Sidebar widgets_).

This step is done when every wish maps to a block, a composition, or a sketch the user chose.

## 3. Write the spec live

The user watches the mockup fill in `/mockup?name=<name>`, so write it in small saves, never as one big spec: each save redraws the viewer in under a second, while one call that types the whole spec shows nothing until it ends and, when it fails validation, loses all of it. Follow [SPEC.md](SPEC.md) _Writing in steps_:

1. **Create it empty.** `mockup_write_spec` with `pages: []`, the `title`, the `categories` that **dms-page-design** _Group pages into sections_ gives the app, and the `source` (`claude-code` in Claude Code, `codex` in Codex, left out when you cannot tell which harness runs you). `<name>` is kebab case, from the app or the area: `crm`, `stock-dashboard`. Over a database, write `data` with the connection and the `access` the proposal answers ([SPEC.md](SPEC.md) _Connection access_). Give the user the link `/mockup?name=<name>` now, before any page exists. A mockup of an existing app starts empty too, never from a copy of its pages: it holds only the pages you add or convert, its sidebar shows only those and their sections, and a page with no `category` shows under the default _PAGES_ heading.
2. **Add the pages one at a time**, each as a skeleton: one `mockup_patch_spec` with `add` at `/pages/-`, the page with its `category` and all its blocks in reading order, a sub-page right after its parent, each with an `id` and a title, and its data as `$generate` fixtures. **To change an existing page**, call `mockup_from_page` with `{ pageRef, into: "<current mockup>" }` (`pageRef` as `builder_list_pages` lists it): it brings the live page into the mockup at its real section and order, with `livePage`, `liveRoutes` and samples shaped as each block reads them, on real data by default. Then edit it with `mockup_patch_spec`. Never copy an existing page into the spec by hand. It refuses a page already in the mockup unless `replace: true`. Without `into`, `mockup_from_page` makes the page's own single-page mockup, only when the user asks for just that page. It runs only while `ajs project dev` runs. Add a new page at its menu place (`/pages/<i>`, with its `category`), not at the end by default. A page that does not sit in the dashboard frame names its `layout` ([SPEC.md](SPEC.md) _Layouts_): `form-page` for a page that only holds a form, `settings` for a settings page, `empty` with its options for a full-screen page such as a kiosk or a counter terminal. Leave `layout` out for the default frame, and never write it in the page's `options`.
3. **Fill each page section by section**: 2 or 3 related blocks per patch (the KPI row, then the table, then the form). Never one call per block, never the whole spec in one call.
4. **Data.** Use `$generate` with the default 8 rows. Write hand values only where a figure must read true: a KPI headline, a total repeated on another page. Every block's data, hand-written or generated, sits in the page's `fixtures`, shaped as [SPEC.md](SPEC.md) _Fixture shapes_ says for its block, and the block reads it with `fetchUrl: "fixture:<key>"`: never inline a series or a list of items in a block's options (`staticItems`, `staticDataset`), which nests the payload deep enough to break its JSON, and never dig through `node_modules` for a block's data shape: the table says it. Date hand-written rows that should look recent in the last 30 days, as `$generate` dates are. A `KpiCard` or `ChartCard` fixture gets a `delta` or `previousValue` only on a page with a `PeriodSelector`: the built card shows no change figure elsewhere, so leave them out, or add a `PeriodSelector` when the user wants change figures. Keep entities, names and figures coherent across pages, and over existing resources use the columns and types they declare.
5. **Tables.** Give each `TableView` its `caption` and every feature **dms-page-design** _Tables_ gives its data, written as [SPEC.md](SPEC.md) _Tables_ says: badges and prices as column `display` (a rating 1 to 5 is a `badge`, 1 and 2 `error`, 3 `warning`, 4 and 5 `success`, never a cell display), status tabs as `tabsFrom`, the board, cards or groups with the default display, and the saved views. Over a database, write what the proposal holds: a column it draws as a badge is a badge, its relation's `tabs` are `tabsFrom`, a price is a price. The proposal shows how many values a badge draws, never which: write that many items, each a value of the column's fixture, toned as _Tables_ says, or a native enum's labels when the schema declares them.
6. **Links, sub-pages and forms.** The mockup clicks through like the app: write every detail page, form and link that **dms-page-design** _Records, forms and links_ decides, as [SPEC.md](SPEC.md) _Links and sub-pages_, _Table forms_ and _Archive mode_ say. A table on a page with a `route` that lists the open row's children (an order's lines) takes `routeParamFilters` on the route parameter ([SPEC.md](SPEC.md) _Tables on a record page_), never a query in its fixture key nor one page per record. A header button that opens a page takes `target: { "type": "page", "url": "page:<id>" }`, and one that asks before it acts takes the `confirm` dialog the user wants ([SPEC.md](SPEC.md) _Header buttons_). A button whose action is not a page (an API call, a quick action, a drawer) keeps no `target`: note what it does for the build. On a `read` connection the tables write nothing; on `read-write`, propose each table's add, edit, delete or archive actions as **dms-page-design** _Records, forms and links_ decides from the proposal's `writes`, with the `formContainer` it picks, as **dms-external-database** _Connection access_ says.
7. **Sketches.** One per custom part the user chose, cut by block when you write it: one sketch per block the part stands for, kept to that element, as [SPEC.md](SPEC.md) _Sketches_ says. A sketch that leads to another page links to it with `<a href="page:<id>">`. Draw each empty, error or loading design the part must handle as a state, so the build handles it too.
8. **A failed patch** costs only that patch: its `errors` name the nodes. Fix it and send it again, never rewrite the spec. A value refused as not one of an enum's allowed values (the error lists them): pick the closest allowed value yourself, send it, and say in your reply which value you replaced with which (a `refunded` badge tone `pink` becomes `warning`); ask the user only when none is close. A call refused because its input "could not be parsed as JSON" never reached the mockup: never send that payload again as it was. Send the same change as two smaller patches, the page's `fixtures` in one and its blocks in the other, or half its blocks in each.

Texts are in the user's language. Without `mockup_write_spec` and `mockup_patch_spec`, edit `spec.json` in the same order, one save per step: the file empty first, then each page, then each section.

Validate every save: `mockup_write_spec` and `mockup_patch_spec` answer their `errors`; otherwise `GET /api/mockup/<name>` answers every issue with the JSON pointer of its node ([SPEC.md](SPEC.md) _Validation_); without a running DMS, check the file against the schema. The step is done when the last save has no issue and every page of the interview exists, with its sub-pages and, over a database, the dashboard first with no `category`.

## 4. Iterate on annotations

When the user says they commented, or asks what is left, list the open annotations. For each one:

1. Find the node it is pinned on, and the wish behind it. `mockup_annotations` answers each annotation's block with its JSON pointer and its node: patch from those, and read only the parts of the spec you still need with `mockup_read_spec`, never the whole file and never by probing with `test` operations or temporary keys. Without it, use the file tools, never a shell command: Safe mode refuses shell commands.
2. Change the spec. A request the DMS blocks cannot meet goes through step 2 again, never straight to a sketch.
3. Resolve the annotation, and note what changed for the report.

Save after each batch, as one `mockup_patch_spec` call when it is among your tools: the preview redraws on its own. A patch that fails, or a spec it leaves invalid, is not written: fix it and send it again. Report the annotations you resolved and those you left open, with the question each one raises.

The mockup is done when no annotation is open and the user approves it. Then offer **dms-mockup-build**.

## 5. Re-cut a legacy custom page

A page with `"custom": true` is one whole-page sketch from a mockup written before sketches were cut by block; **dms-mockup-build** refuses it and sends the user here. Read the page with `mockup_read_spec`, then replace it, in one `mockup_patch_spec` call on its index, with a page of the same `id`, `title`, `icon`, `description`, `headerActions`, `layout` and `category`, and a `tree` in reading order:

1. Split its `html` into the parts it draws. A part a DMS block draws (a table, a KPI, a card, a form, a chart) becomes that block over `$generate` fixtures, matched as step 2 says. Only a part no block draws becomes a `sketch` node, one per block, kept to that element as [SPEC.md](SPEC.md) _Sketches_ says, with the `css`, `caption` and `states` that part had.
2. Carry the page's own `states` onto the sketch they belong to, and keep every `page:<id>` link working.
3. Annotations pinned on the old page stay open: list them in your report with the new node each now sits near.

The page is re-cut when it has no `custom: true`, no `html` at its level and a non-empty `tree`, and the last save has no issue. Report the blocks and sketches it became, then offer **dms-mockup-build**.
