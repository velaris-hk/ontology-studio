# Interface and assistant languages

[Back to the project](../README.md) · [Simplified Chinese introduction](../README.zh-CN.md)

Select **EN** to open the English interface and **ZH** to return to Simplified Chinese. Use the same control inside the workflow editor or a review dialog. A switch leaves the editor mounted, so the current selection, unsaved text and test results stay in place.

The [business glossary](terminology.md) stores each organization's names, definitions, aliases and industry terms. The interface catalog translates controls. Only the glossary can change how Studio resolves a business term.

## Opening a workspace

| Address on the local server | Behavior |
| --- | --- |
| [English](http://127.0.0.1:39850/?lang=en#center) | Start in English and remember the selection. |
| [Simplified Chinese](http://127.0.0.1:39850/?lang=zh-CN#center) | Start in Simplified Chinese and remember the selection. |
| [Browser preference](http://127.0.0.1:39850/#center) | Use the saved language. The initial default is Simplified Chinese. |

The setting is local to this browser and origin. It applies across workspaces without changing tenant settings or permissions. If storage is blocked, the current tab can still switch. An explicit language in the URL takes precedence. The switch updates that parameter and keeps the active page.

## Content and review

Studio ships the [English catalog](../web/i18n/en.json) with the web application. Switching languages makes no translation request. You can search for tools by their English names in English mode. The [renderer](../web/i18n/jsx-runtime.ts) looks up interface text, hints and accessible names when React creates an element.

### During a conversation

The browser sends `X-Studio-Language` with Studio API requests. The [request scope](../src/response-language.ts) accepts `en` and defaults to `zh-CN`. A queued configuration request keeps this preference until the worker interprets it. A follow-up uses the language active when you answer. Two reviewers can use different languages for the same proposal.

For conversational planning, the model receives one request for the primary answer and its counterpart. Studio separates the optional `display` object before parsing the instruction. It accepts only supported text fields. A different question count, a different sequence of numbers or numbered references or Chinese characters in the English counterpart prevent the affected translation from being used. These checks cannot establish that two free-text answers mean the same thing. Verify the structured changes before approving. Follow-up requests include only the original turns. The Helix adapter reads paired prose from the same read-only turn and retains native thread and option identifiers.

The [report renderer](../web/i18n/dialogue.ts) uses the saved simulation counts, model, rule and access versions, and review state. Changing languages never resubmits a proposal, reruns a simulation or approves anything. The [English](v0.39/dialogue-en.png) and [Simplified Chinese](v0.39/dialogue-zh-CN.png) screenshots show one stored proposal.

Original requests, source excerpts, uploaded records, custom names, identifiers, expressions and reviewer comments can contain any language. Existing single-language answers, unrecognized external messages and replies without a usable counterpart can retain their original wording. Studio does not send these to a translation service. Model calls for new requests still depend on the provider configured by the operator.

### Local verification

Ask **Which records are missing links?** to check coverage for records in your scope. Ask **Show all records**, select one and then ask **Show its sources**. In a blank workspace, enter **Machine has ID, name and hours. Machine belongs to Workshop. Workshop has name.** The local parser can preview these explicit field lists and relationships without a model provider.

Run `pnpm test:dialogue` for request isolation, response validation, routing, native replies, English intake and cost confirmations. With Chrome installed, run `pnpm test:dialogue:ui` on the disposable test database. The [local fixture](../tests/dialogue-provider.mjs) supplies model replies. Studio runs its own PostgreSQL queue, simulations and review actions.

| Workspace | Browser checks |
| --- | --- |
| Haohu Retail | Look up missing links, clarify an eligibility rule in both languages and validate it alongside the existing rules. Return it for revision as a second reviewer and confirm the pilot model and records are unchanged. |
| Changqing Manufacturing | Install four sample records after independent review. Ask in Chinese, continue in English, then submit, approve, publish and read back the report. |
| Empty company | Preview two types and one link from English text. Withdraw the preview, check a new proposal from a blank model, publish it with a second reviewer and verify tenant boundaries. |

## Adding interface copy

1. Add the displayed source string and its English counterpart to the catalog. Use complete phrases for dynamic status messages when word order changes. Use the [locale helpers](../web/i18n/locale.ts) for counts, dates, confirmations and search.
2. Keep option values, route keys, input values and API actions stable. Put `translate="no"` on the element directly containing a verbatim value. For built-in examples, keep the original data and localize only its label or editable preview.
3. Run `pnpm check`, `pnpm build` and `pnpm test:language`. Then run `pnpm test:language:ui` with Chrome and the disposable test database. Run database suites one at a time.

The browser check creates a workspace, switches languages in a dialog, searches for a tool, edits a prompt and tests a six-node workflow. It checks the saved trial, page controls, accessible labels, narrow layouts and language persistence. Workflow screenshots are written to `.local/screens/`. Use only synthetic data for public documentation.
