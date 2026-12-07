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
| **Email HR from this post** | Reads the post (or the text you selected), finds the HR email, role and company, writes an email → **Open in Gmail with my CV** → Gmail opens with the email and your CV attached → check it → Send. |
| **Mark as applied** | Adds the job to **My applications** (status, search, CSV export, and CSV import from your own Excel/Sheets list: "Download sample CSV" shows the format). |

### Paste a LinkedIn post link

Paste a post link into the box at the top of the popup and click **Read**. Any of these work: `linkedin.com/posts/…`, `in.linkedin.com/…`, the app's `lnkd.in/…` short links, or a whole "Check out this post…" share message. You can also paste the post text itself.

- The first time, Chrome asks to allow **linkedin.com**. Click Allow.
- Public posts are read in about a second, with no tab and without sending your LinkedIn login.
- If a post needs a login, it opens the post in a hidden tab, reads it and closes the tab. For that, be logged in to LinkedIn in Chrome.

### Paste a job from WhatsApp, email or any site

Found a job in a WhatsApp group, an email or any website? Copy the whole message, paste it into the **"Or paste a job description / message"** box in the popup, and click **Read & write email** (or press Cmd/Ctrl + Enter). It finds the HR email, role, company and experience and writes the email, the same as for a LinkedIn post. Nothing is downloaded and no permission is needed.

- WhatsApp formatting (`*bold*`, `_italic_`) is ignored, and emails written as `hr [at] company [dot] com` are understood.
- If the message has an apply link, it is saved with the job in **My applications**.
- Check the role and company boxes before sending: you can edit anything.

### Your CV in Gmail

**Open in Gmail with my CV** opens Gmail with the email written and your saved CV attached (the first time, Chrome asks to allow mail.google.com). A note in Gmail confirms it. Gmail opens in **your** account: the Gmail address in your profile, or the optional **Gmail account to send from** (use this for a Google Workspace / company address, or if your profile email isn't Gmail). You must be logged in to that account in Chrome. If Gmail ever refuses the file, the note says so: attach it with the paperclip. **Other email app** can't carry attachments; use **Download my CV to attach** there.

Tip: on an open post, click "…see more" first, or select the post text, then click **Email HR from this post**.

### Import your existing applications (CSV)

**My applications → Download sample CSV** gives an example. Save your Excel/Google Sheet as CSV with these columns, then click **Import CSV**:

| Column | Required | Example |
|---|---|---|
| Date | no (empty = today) | `2026-11-28` or `28/11/2026` |
| **Role** | **yes** | Salesforce Developer |
| **Company** | **yes** | Example Tech Pvt Ltd |
| How | no | Email to HR, LinkedIn, Naukri |
| Contact | no | hr@example.com |
| Status | no (empty = Applied) | Applied, Interview, Offer, Rejected, No reply |
| Link | no | https://… |

Other header names such as "Job Title", "Company Name", "URL" or "Stage" also work. Rows already in your list are skipped, so importing twice is safe.

### Backup and moving to another computer

**Options → Your data → Download a backup** saves your profile, CV and applications as one file. **Restore a backup** loads it on another browser. Restoring replaces only what the file contains.

## Privacy

See [PRIVACY.md](PRIVACY.md). Permissions: `activeTab`, `scripting`, `storage`, plus `linkedin.com` / `lnkd.in` only if you use "paste a link", and `mail.google.com` only if you use "Open in Gmail with my CV" (each asked at that moment). It can't contact any other website.

## Development

Code: `lib/rules.js` (which field gets which value), `lib/autofill.js` (fills the page), `lib/compose.js` (reads posts, writes the email), `lib/linkedin.js` (reads a pasted LinkedIn link's page), `lib/gmailAttach.js` + `background.js` (attach the CV in Gmail), `lib/store.js` (browser storage, CSV import/export), `popup.*`, `options.*`.
Tests (from the repository root): `npm test`. Package for the store: `npm run extension:package` → `dist/apply-assistant-<version>.zip`.
