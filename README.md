# SplitView Tabs — Firefox Extension

Tile multiple websites side by side in a single tab. Built to fix three common annoyances with existing split-view extensions:

1. **No refresh on add** — adding a new site to a group appends a new iframe; existing panes are never re-rendered.
2. **Persistent state** — in-iframe navigations are tracked via the `webNavigation` API and saved to storage, so pages stay where you left them even after closing the tab.
3. **Built-in search** — every pane has its own URL/search bar, and there's a global add-bar at the top. Type a URL or plain search terms and press Enter.

## Install (temporary, for development)

1. Open Firefox and go to `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on…**
3. Navigate to the `firefox-splitview` folder and select **manifest.json**
4. The extension icon (coloured grid) appears in the toolbar

## Install (permanent, unsigned)

1. Go to `about:config` and set `xpinstall.signatures.required` to `false`  
   _(only works in Firefox Developer Edition or Nightly)_
2. Zip all files in this folder into a `.xpi` file
3. Drag the `.xpi` onto a Firefox window to install

## Usage

- Click the toolbar icon to open the **popup**
- Create a **group** (a named collection of panes)
- Click **Open** to launch the split view in a new tab
- Use the **top bar** to add sites — type a URL or search terms, press Enter
- Each pane has its own URL bar for navigation and search
- Click **+ Tab** in the popup to add whatever page you're currently viewing to a group (the open split view picks it up live, no refresh)
- Switch layouts with the **⊞ ❘❘ ☰** buttons (grid / columns / rows)

## Settings

In the popup, expand **Settings** to change the search engine URL. Use `%s` as the query placeholder. Default is DuckDuckGo.

## Permissions

| Permission                          | Why                                                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `tabs`                              | Read current tab URL for "Add current tab"                                                                         |
| `storage`                           | Persist groups, pane URLs, settings                                                                                |
| `webRequest` + `webRequestBlocking` | Strip `X-Frame-Options` and CSP `frame-ancestors` so sites can load in iframes (only for splitview tab sub-frames) |
| `webNavigation`                     | Track in-iframe navigations to keep stored URLs up to date                                                         |
| `<all_urls>`                        | Required by webRequest to intercept headers on any domain                                                          |

## Limitations

- Sites that use **JavaScript-based frame-busting** (`if (top !== self) top.location = self.location`) may still break out of iframes. This is a fundamental limitation of any iframe-based approach.
- Some sites may not render correctly inside iframes regardless of header stripping.
