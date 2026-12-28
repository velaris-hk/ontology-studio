# Interface languages

[Back to the project](../README.md) · [Simplified Chinese introduction](../README.zh-CN.md)

Select **EN** to open the English interface and **ZH** to return to Simplified Chinese. Use the same control inside the workflow editor or a review dialog. A switch leaves the editor mounted, so the current selection, unsaved text and test results stay in place.

## Opening a workspace

| Address on the local server | Behavior |
| --- | --- |
| [English](http://127.0.0.1:39850/?lang=en#center) | Start in English and remember the selection. |
| [Simplified Chinese](http://127.0.0.1:39850/?lang=zh-CN#center) | Start in Simplified Chinese and remember the selection. |
| [Browser preference](http://127.0.0.1:39850/#center) | Use the saved language. The initial default is Simplified Chinese. |

The setting is local to this browser and origin. It applies across workspaces without changing tenant settings or permissions. If storage is blocked, the current tab can still switch. An explicit language in the URL takes precedence. The switch updates that parameter and keeps the active page.

## Content and review

Studio ships the [English catalog](../web/i18n/en.json) with the web application. Switching languages makes no translation request. You can search for tools by their English names in English mode. The [renderer](../web/i18n/jsx-runtime.ts) looks up interface text, hints and accessible names when React creates an element.

Imported values, organization names, source excerpts, comments, generated answers and messages from external services can contain their original language. The switch does not rewrite stored data, rule expressions, exported workflows or approvals. It does not change the language capabilities of a connected assistant or the local request parser.

## Adding interface copy

1. Add the displayed source string and its English counterpart to the catalog. Use complete phrases for dynamic status messages when word order changes. Use the [locale helpers](../web/i18n/locale.ts) for counts, dates, confirmations and search.
2. Keep option values, route keys, input values and API actions stable. Put `translate="no"` on the element directly containing a verbatim value. For built-in examples, keep the original data and localize only its label or editable preview.
3. Run `pnpm check`, `pnpm build` and `pnpm test:language`. Then run `pnpm test:language:ui` with Chrome and the disposable test database. Run database suites one at a time.

The browser check creates a workspace, switches languages in a dialog, searches for a tool, edits a prompt and tests a six-node workflow. It checks the saved trial, page controls, accessible labels, narrow layouts and language persistence. Workflow screenshots are written to `.local/screens/`. Use only synthetic data for public documentation.
