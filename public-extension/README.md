# Apply Assistant (Chrome extension)

Fill job applications in one click, attach your CV, email HR from hiring posts, and track where you applied.
Works on its own: **no server, no account**. Everything stays in your browser. The only thing it ever downloads is a LinkedIn post you paste the link of.

| | |
|---|---|
| ![Email HR](store/screenshot-1-email-hr.png) | ![Tracker](store/screenshot-3-tracker.png) |

## Install

**Chrome Web Store:** _link coming after review_

**From GitHub (any Chromium browser):**
1. Download this repository (Code → Download ZIP) and unzip it, or download `apply-assistant-<version>.zip` from Releases and unzip it.
2. Open `chrome://extensions` → turn on **Developer mode** (top right).
3. Click **Load unpacked** → choose the `public-extension` folder.
4. Pin the extension, click it → **Set up my profile**.

## Use

| Button | What happens |
|---|---|
| **Autofill this form** | Fills empty fields it recognises from your profile; outlines them in blue; lists required questions it left for you. Never submits. |
| **Attach my CV** | Puts your saved CV in the page's resume upload field. |
| **Email HR from this post** | Reads the post (or the text you selected), finds the HR email, role and company, writes an email → **Open in Gmail** → attach CV → Send. |
| **Mark as applied** | Adds the job to **My applications** (status, search, CSV export, and CSV import from your own Excel/Sheets list: "Download sample CSV" shows the format). |

**Just paste a link:** paste a LinkedIn post link into the box at the top of the popup and click **Read**. It reads the post in about a second (falling back to a hidden tab if the post needs a login) and writes the email (the first time, Chrome asks to allow linkedin.com; you must be logged in to LinkedIn). You can also paste the post text itself.

Tip: on an open post, click "…see more" first, or select the post text, then click **Email HR from this post**.

## Privacy

See [PRIVACY.md](PRIVACY.md). Permissions: `activeTab`, `scripting`, `storage`, plus `linkedin.com` only if you use "paste a link" (asked at that moment).

## Development

Code: `lib/rules.js` (which field gets which value), `lib/autofill.js` (fills the page), `lib/compose.js` (reads posts, writes the email), `lib/store.js` (browser storage), `popup.*`, `options.*`.
Tests (from the repository root): `npm test`. Package for the store: `npm run extension:package` → `dist/apply-assistant-<version>.zip`.
