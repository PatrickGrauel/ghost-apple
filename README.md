# Ghost Apple

A personal browser extension that creates and manages iCloud Hide My Email addresses. Not affiliated with Apple.

**Status: early version.** A button in email fields fills in the address you already have for the site, or creates one, labels it with the site's domain and fills it in. The right-click menu and a shortcut (Control+Shift+G on a Mac, Alt+Shift+G elsewhere) do the same in any text field. The popup lists, searches, copies, creates, relabels, deactivates and reactivates addresses. A welcome page helps with signing in after installing. It runs in Firefox and Firefox-based browsers such as Zen (142 or later), and in Chrome (127 or later).

To change the shortcut, open `about:addons`, then the gear menu, then **Manage Extension Shortcuts**.

## Develop

Needs Node 24 or later.

```bash
npm install
npm run build          # writes dist/firefox and dist/chrome
npm test               # mocked replies only, never contacts Apple
npm run typecheck
npm run lint:firefox   # Mozilla's add-on linter
```

To load it temporarily, open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and pick `dist/firefox/manifest.json`. It disappears when the browser quits.

## Install in Chrome

1. Run `npm install && npm run build`.
2. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and pick `dist/chrome`.
3. Reload pages that were already open.

It stays installed as long as the folder does. After building again, press the reload button on its card.

## Install permanently in Firefox

Firefox only keeps add-ons signed by Mozilla. Signing is free and does not have to list the add-on publicly.

1. Raise `version` in `package.json`. Each upload needs a new version.
2. Run `npm run build && npm run package:firefox && npm run package:source`.
3. Sign in at <https://addons.mozilla.org/developers/>, choose **Submit a New Add-on**, then **On your own**, and upload `ghost_apple-<version>.zip` from `web-ext-artifacts`.
4. When asked whether you use a bundler, say yes and upload `source.zip`. To rebuild from it, reviewers run `npm ci && npm run build` with Node 24 and compare `dist/firefox`.
5. Download the signed `.xpi` and open it in the browser.

## Layout

- `src/icloud/client.ts`: every iCloud call and all knowledge of Apple's API. See [docs/icloud-api.md](docs/icloud-api.md).
- `src/address-cache.ts`: when to reuse the address list and when to ask iCloud again.
- `src/background.ts`: runs iCloud calls for the popup and web pages, and handles the menu item and shortcut.
- `src/content.ts`: the button in email fields. `src/email-field.ts` decides which fields get it.
- `src/popup.*`: the popup. `src/welcome.*`: the page that opens after installing. `src/theme.css`: the look they share.
- `src/manifest.json`: written for Firefox. `scripts/build.ts` adapts it for Chrome.

## Privacy

- Ghost Apple talks only to `icloud.com`. It has no analytics and logs nothing.
- It remembers your address list in memory so that it opens quickly, and forgets it when the browser quits. Nothing is written to disk. The list is fetched once when the browser starts, and refreshed when you open the popup or when it is over five minutes old.
- It never reads cookies or sees your password. You sign in on Apple's page and the browser attaches the session itself.
- The label, usually the site's domain, is sent to Apple when you create or relabel an address. The manifest therefore declares `browsingActivity`.

| Permission | Why |
|---|---|
| `https://*.icloud.com/*` | Call iCloud. The mail server's name differs per account. |
| `declarativeNetRequestWithHostAccess` | Set the `Origin` header iCloud requires, on Ghost Apple's own requests only. |
| All `https` sites | Notice when you enter an email field and show the button. Your address list is compared on your Mac. Apple is told the site only when you create an address. Does not run on Apple's own sites. |
| `storage` | Remember the address list until the browser quits. |
| `contextMenus` | Add “Fill in a decoy address” to the right-click menu of text fields. |
| `activeTab` | Read the current site's domain when you open the popup. |

## Licence

[MIT](LICENSE)
