# Interface Languages

LyricDisplay's interface is available in English, Spanish, French, Simplified Chinese, and Japanese. Lyrics, song section names, file names, and anything else a user writes are never translated.

## Writing interface text

Write plain English where the text belongs. There are no keys to invent and usually nothing to import:

```jsx
<Button title="Save song">Save now</Button>
showToast({ title: 'File saved', message: `Saved ${name}` });
```

The English text is the catalog key. During the build, [`scripts/i18n/compiler.js`](../scripts/i18n/compiler.js) finds interface text and routes it through the translation runtime. The catalog script uses the same analysis, so the two always agree on what is translatable.

The compiler recognizes:

- text between JSX tags;
- attributes, properties, variables, and functions named for text, such as `title`, `aria-label`, `description`, `statusLabel`, or `getTooltip`;
- maps and lists named `…_LABELS`, `…_TITLES`, `…_MESSAGES`, and similar;
- arguments of setters such as `setError('…')`, and items pushed to a list named for text, such as `notes.push('…')`;
- `new Error('…')`, `error`, `reason`, and `warnings`, which stay in English where they are created (see below).

A few habits keep text translatable:

- **Write whole sentences.** `` `${count} song${count === 1 ? '' : 's'} added` `` is fine: each form becomes its own message. Do not assemble a sentence from separately stored words, because other languages order and inflect them differently.
- **Never compare displayed text.** `if (label === 'Live')` fails in every other language. Compare the state behind the label. The catalog check rejects comparisons it can see.
- **Pass `getFormattingLocale()` to `Intl` and `toLocale…String`** so that dates and numbers follow the interface language.
- **Leave room.** Spanish and French often run 30% longer than English.

When the compiler cannot tell that something is interface text, name it for what it is or call `t` yourself:

```js
import { t } from '../lib/i18n'; // main/ and shared/ import it from shared/i18n.js
const status = editing ? t('All changes saved') : t('{0} lines', [count]);
```

To keep a string in English, add an `i18n-ignore` comment on the same line or the line above.

## Text from the main process and the server

Logs, API responses, and IPC results stay in English at the source, so diagnostics and error matching do not depend on the language. The renderer translates them when it shows them: toasts, modals, and any value named `error`, `reason`, or `message` go through `translateMessage()`, which matches the finished English text against the catalog.

Native interface text (the tray, message boxes, and the loading and progress windows) is translated in the main process with `t()`. Message boxes opened through `nativeDialog` in [`main/modalBridge.js`](../main/modalBridge.js) are translated for you.

## Updating the catalogs

Catalogs live in [`shared/locales/`](../shared/locales) as flat `{ "English text": "translation" }` files.

```bash
npm run i18n:check   # report missing, unused, and malformed translations
npm run i18n:sync    # add new messages (empty, so English shows) and drop unused ones
```

Run `i18n:sync` after changing interface text and fill in what you can. A missing translation falls back to English and does not fail the tests. Unused entries and broken placeholders do.

In a translation:

- keep every `{0}` value and `<0>…</0>` range, in whatever order the sentence needs;
- keep product and format names (LyricDisplay, NDI, OBS, LRC) as they are;
- use the wording already in the catalog for recurring terms such as output, setlist, stage display, and schedule.

## Adding a language

1. Add it to `SUPPORTED_LANGUAGES` in [`shared/i18n.js`](../shared/i18n.js), named in its own language.
2. Run `npm run i18n:sync` and translate the new catalog.
3. If Space Grotesk lacks the script, set `--font-script` for the language in [`src/index.css`](../src/index.css).

Right-to-left layouts are not supported yet. Traditional Chinese systems use English until there is a catalog for them.

## How the language is chosen

`general.language` in user preferences is `system` or a language code. New installs follow the operating system; installs that existed before languages were added stay in English until someone changes the setting.

The main process resolves the preference at startup and passes it to the backend through the environment. Electron windows read it from the preload script. Phones, browser sources, and the OBS Dock read it from the `lang` attribute of the page the backend serves, so every client uses the desktop app's language. The renderer loads one catalog before any interface module, and English loads none.

The language is fixed until LyricDisplay restarts, so changing it never reloads an output during a service.
