# Salesforce Career Agent

A personal AI job-search agent for a Salesforce Developer, plus **Apply Assistant**, a free Chrome extension anyone can use.

This repository has two parts:

| | **Career Agent** (personal) | **[Apply Assistant](public-extension/README.md)** (public) |
|---|---|---|
| What | Finds jobs every hour, scores them, drafts HR emails in Gmail, tracks replies | Autofills job forms, attaches your CV, writes HR emails from LinkedIn posts, tracks applications |
| Runs on | Your Mac (Node + MongoDB + dashboard) | Just Chrome: no server, no account |
| For | One person, set up once | Anyone: install and fill your profile |

![Dashboard](docs/linkedin-post-2-dashboard.png)

---

## Career Agent: what it does

1. **Finds** Salesforce jobs every hour: Salesforce Careers, your LinkedIn/Naukri/Indeed alert emails, Adzuna, Jooble, Greenhouse/Lever company boards.
2. **Scores** each job against your profile (role, required experience, skills, location): 0–100 plus a recommendation. An optional AI model (Gemini) cross-checks the rules.
3. **Emails HR** from your own Gmail with your CV attached, labelled **"Apply in Companies"**. Drafts by default; auto-send only if you turn it on.
4. **Notifies you** right away when there's something new: a Mac notification and an email to yourself with one-click links to the drafts.
5. **Tracks** applications, replies, interviews and follow-ups.
6. **Advises** which skills to learn next, based on the jobs it found.

**From a hiring post:** click **Email HR from this post** in the Chrome extension, or paste the post link. The agent writes a short, natural email from your profile and saves it as a Gmail draft with your CV.

Jobs on LinkedIn/Naukri/Indeed are never auto-applied. The extension fills those forms when you click, and **you** press Submit.

Everything runs on your Mac. Your data stays in your local MongoDB. Only job descriptions (never your CV) are sent to the AI provider, if you configure one.

> **Full guide:** [docs/GUIDE.md](docs/GUIDE.md) covers how every part works, which code does what, and every command.
> **Cloud (optional, not required):** [docs/DEPLOY.md](docs/DEPLOY.md) explains running it 24/7 on Render + MongoDB Atlas with a password login. It's off unless you set `APP_PASSWORD`.

## Architecture

```
                 ┌───────────────────────── your Mac ─────────────────────────┐
 Job sources     │  Scheduler (node-cron, Asia/Kolkata)                        │
 ─────────────   │   hourly watch: discover → analyse → draft → notify         │
 Salesforce  ──► │                                                             │
 Careers         │  1. Discovery   src/collectors/* → src/services/discovery   │
 Gmail job   ──► │  2. Analysis    src/intelligence/* (rules) + src/ai/* (LLM) │──► MongoDB
 alerts          │  3. Outreach    src/services/outreach → Gmail API (drafts)  │   (jobs, profile,
 Adzuna /    ──► │  4. Notify      src/services/notify (Mac + email to you)    │    skills, emails,
 Jooble /        │  5. Replies     Gmail API → classify → update application   │    settings)
 Greenhouse /    │                                                             │
 Lever           │  Express API (src/routes) ◄──► React dashboard (client/)    │
                 │        ▲                                                    │
                 │        └── Chrome extension (extension/): autofill, CV,     │
                 │            "Email HR from this post", paste a post link     │
                 └─────────────────────────────────────────────────────────────┘
```

| Folder | What's inside |
|---|---|
| `src/collectors/` | One file per job source; `normalize.js` turns them into one job shape |
| `src/intelligence/` | Rule-based scoring: experience parsing, skill matching, role classification |
| `src/ai/` | Optional LLM fact extraction (provider-agnostic client, prompts, schema) |
| `src/services/` | The agents: discovery, analysis, outreach, notify, scheduler, posts, career advice |
| `src/integrations/gmail/` | Google OAuth (encrypted token), drafts, sending, reading replies |
| `src/outreach/` | Email writing (3 natural variants, only your real skills), MIME, send window |
| `src/routes/`, `src/models/` | Express API and Mongoose models |
| `client/` | React + Vite dashboard: Jobs (newest first), Ready to apply, HR outreach, Applications, Skill gaps, Settings |
| `extension/` | Private Chrome extension, paired with the local agent |
| `public-extension/` | **Apply Assistant**, the standalone public extension |
| `test/` | Automated tests (separate test databases, fake Gmail and AI; no real email is ever sent) |

Stack: Node 20 (Express 5, ESM), MongoDB/Mongoose, zod, node-cron, googleapis, React 19 + Vite, Chrome Manifest V3.

## Start it

Requirements: Node 20+, MongoDB running locally, the `.env` file (copy `.env.example`; never commit it).

```bash
cd ~/salesforce-career-agent
npm install && npm --prefix client install

# One command: agent + dashboard at http://localhost:5050
npm run app
```

Or, while developing (two terminals, dashboard auto-reloads):

```bash
npm run dev          # backend   http://localhost:5050
npm run client:dev   # dashboard http://localhost:5173
```

Start automatically at Mac login: `npm run autostart -- install` (remove with `-- uninstall`).

## First-time setup checklist

| Step | Where |
|---|---|
| Profile: name, phone, experience, locations, skills, CV (PDF) | Dashboard → **Candidate Profile** |
| Connect Gmail (Google OAuth client in `.env`) | Dashboard → **HR Outreach → Connect Gmail** |
| Job sources: LinkedIn/Naukri/Indeed **email alerts** to that Gmail; optional Adzuna/Jooble keys in `.env` | Job sites / `.env` |
| AI cross-check (optional): `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` | `.env` |
| Chrome extension: `npm run extension:setup`, then **chrome://extensions → Load unpacked → `extension/`** | Terminal + Chrome |
| Hourly watch, notifications, daily times, outreach mode and limits | Dashboard → **Settings** |

## Everyday commands

| Command | What it does | Writes data? |
|---|---|---|
| `npm run app` | Build dashboard + start everything on :5050 | — |
| `npm run dev` / `npm run client:dev` | Backend / dashboard for development | — |
| `npm run collect` | Find jobs (preview) · add `-- --apply` to save · `-- --source=gmail` for one source | only with `--apply` |
| `npm run analyze` | Score jobs (preview) · `-- --apply` to save · `-- --llm` to include AI in a preview | only with `--apply` |
| `npm run outreach` | Who would be emailed (preview) · `-- --apply` to draft/send | only with `--apply` |
| `npm run replies` | Check Gmail replies (preview) · `-- --apply` to update | only with `--apply` |
| `npm run llm:eval` | Measure the AI against 39 hand-labelled real job descriptions | no |
| `npm run extension:setup` | Pair the private Chrome extension (creates key, never printed) | `.env`, `extension/config.local.js` |
| `npm run extension:package` | Build the Apply Assistant zip for the Chrome Web Store / Releases | `dist/` |
| `npm run extension:profile` | Copy your agent profile + CV into a file Apply Assistant can restore | `dist/` (git-ignored) |
| `npm run autostart -- install\|start\|status\|uninstall` | Start at Mac login (launchd); `start` reloads it if it shows "not loaded" | `~/Library/LaunchAgents` |
| `npm run seed` | Create the baseline profile if none exists | profile |
| `npm test` | Run all automated tests | test DBs only |

Most of these are also buttons on the dashboard (**Settings → Run now / Check for new jobs now**, **HR Outreach**, **Dashboard → Score now**).

## Safety defaults

- Outreach starts in **draft mode**. Nothing is sent until you approve, or until you switch to auto mode in Settings. The hourly watch always drafts.
- Auto mode: max 10 emails/day, 10:00–13:00 IST only, 3–8 minutes apart, one company per 60 days, stops after 2 bounces.
- HR addresses are never guessed and sent automatically; guessed addresses are verified and only ever drafted.
- Emails only mention skills and experience that are on your profile. A job you cancelled is never emailed again.
- Architect, manager, director, customer-success and >5-year roles are never recommended.
- No scraping, no CAPTCHA bypass, no auto-apply bots: LinkedIn/Naukri/Indeed jobs come only from your own alert emails.
- Secrets live only in `.env` / `secrets/` (git-ignored); the Gmail token is encrypted.

---

## Apply Assistant (public Chrome extension)

A standalone version anyone can install. It needs no server and no account, and data stays in the user's browser.

- **Autofill this form**: name, contact details, experience, notice period, salary, skills, links. It never fills passwords, ID numbers, date of birth or gender, and never submits.
- **Attach my CV**: puts your saved CV in the form's upload field.
- **Email HR from a post**: open the post and click, **paste a LinkedIn post link**, or **paste a job message** from WhatsApp, email or any site. It finds the HR email, role and company and writes an email. Then **Open in Gmail with my CV** opens Gmail with the email and your CV already attached; you check it and press Send.
- **My applications**: status, search, CSV export, and **CSV import** with a downloadable sample.
- **Your data**: backup, restore, delete everything.

Install, usage and privacy: [public-extension/README.md](public-extension/README.md) · [PRIVACY.md](public-extension/PRIVACY.md)
