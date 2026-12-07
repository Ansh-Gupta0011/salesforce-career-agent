# Apply Assistant – Privacy Policy

_Last updated: 6 December 2026_

Apply Assistant is a Chrome extension that helps you fill job application forms, attach your CV, email HR from hiring posts, and keep a list of jobs you applied to.

## What data it handles

- **Your profile**: details you type in (name, email, phone, location, work experience, skills, links, a short introduction).
- **Your CV**: the file you choose to add.
- **Your applications list**: jobs you mark as applied (title, company, page address, date, status).
- **The page you are on, only when you click a button**: to fill a form, attach your CV, or read a hiring post's text.

## Where it is stored

Everything is stored **only on your device**, in Chrome's extension storage (`chrome.storage.local`).
There is no server and no account. Nothing you enter is sent to the developer or anyone else. The **only** network request the extension can make is to LinkedIn (`linkedin.com`, `lnkd.in`; its pages block every other address), and only when you paste a LinkedIn post link and click Read: it downloads that one public post page, **without your cookies**, to read the post text. If that page needs a login, it opens the post in a hidden tab of your own browser instead, reads it and closes the tab.

When you click **Open in Gmail** or **Other email app**, the email text you wrote is passed to Gmail or your email app in the address it opens, so you can review and send it yourself.

## What it does not do

- No analytics, tracking, advertising or selling of data.
- It never submits forms or sends emails for you.
- It does not read pages in the background: it only acts on the current tab when you click.
- It never fills sensitive fields such as passwords, ID numbers, date of birth or gender.

## Your control

- Edit or delete any detail on the extension's **Profile** page.
- **Your data → Delete everything** removes all of it. Uninstalling the extension also deletes it.
- **Your data → Download a backup** gives you a copy of everything.

## Permissions

- `activeTab` and `scripting`: to fill or read the page you are on, only when you click.
- `storage`: to keep your profile, CV and applications in your browser.
- `mail.google.com` (optional, asked the first time you click "Open in Gmail with my CV"): to put your saved CV into the Gmail compose window the extension just opened. It only adds that one file to the new email; it does not read, store or send anything from your mailbox, and you still press Send yourself.
- `linkedin.com` and `lnkd.in` (LinkedIn's short links) (optional, asked the first time you paste a LinkedIn post link): to open that post in a background tab of your own browser, read its text, and close the tab. The text is used only on your device to write the email; it is not stored or sent anywhere. You can remove this access any time in `chrome://extensions` → Apply Assistant → Details → Site access.

## Contact

Questions: open an issue at https://github.com/Ansh-Gupta0011/salesforce-career-agent/issues
