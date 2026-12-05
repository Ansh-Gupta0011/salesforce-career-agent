# Salesforce Career Agent

A personal job-search agent for a Salesforce Developer. Every day it can:

1. **Find** Salesforce jobs (Salesforce Careers, your LinkedIn/Naukri/Indeed alert emails, Adzuna, Jooble, company job boards).
2. **Score** each job against your profile: role, required experience, skills, location (0–100 + a recommendation).
3. **Email HR** from your own Gmail with your CV attached, labelled **“Apply in Companies”**: drafts by default, auto-send only if you turn it on.
4. **Track** applications, replies, interviews and follow-ups.
5. **Advise** which skills to learn next, based on the jobs it found.

Found a hiring post with an HR email? Click **Email HR from this post** in the Chrome extension (or paste it on the HR Outreach page): the agent writes a short, natural email from your profile and puts it in Gmail as a draft with your CV.

**For everyone: [Apply Assistant](public-extension/README.md)**, a standalone Chrome extension (no server, no account) that autofills job forms, attaches your CV, emails HR from hiring posts and tracks applications.

Jobs on LinkedIn/Naukri/Indeed are never auto-applied. A Chrome extension fills those forms when you click, and **you** press Submit.

Everything runs on your Mac. Your data stays in your local MongoDB; only job descriptions (never your CV) are sent to the AI provider, if one is configured.

> **Full guide:** [docs/GUIDE.md](docs/GUIDE.md) covers how every part works, which code does what, and every command.
>
> **Run it in the cloud (24/7, with a password login):** [docs/DEPLOY.md](docs/DEPLOY.md) (Render + MongoDB Atlas).

---

## Start it

Requirements: Node 20+, MongoDB running locally, the `.env` file (copy `.env.example`).

```bash
cd ~/salesforce-career-agent

# One command: agent + dashboard at http://localhost:5050
npm run app
```

Or, while developing (two terminals, dashboard auto-reloads):

```bash
npm run dev          # backend   http://localhost:5050
npm run client:dev   # dashboard http://localhost:5173
```

Optional: start automatically at login: `npm run autostart -- install` (remove with `-- uninstall`).

## First-time setup checklist

| Step | Where |
|---|---|
| Profile: name, phone, experience, locations, skills, CV (PDF) | Dashboard → **Candidate Profile** |
| Connect Gmail (Google OAuth client in `.env`) | Dashboard → **HR Outreach → Connect Gmail** |
| Job sources: LinkedIn/Naukri/Indeed **email alerts** to that Gmail; optional Adzuna/Jooble keys in `.env` | Job sites / `.env` |
| AI cross-check (optional): `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` | `.env` |
| Chrome extension: `npm run extension:setup`, then **chrome://extensions → Load unpacked → `extension/`** | Terminal + Chrome |
| Daily automation on/off, times, outreach mode and limits | Dashboard → **Settings** |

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
| `npm run extension:setup` | Pair the Chrome extension (creates key, never printed) | `.env`, `extension/config.local.js` |
| `npm run autostart -- install\|start\|status\|uninstall` | Start at Mac login (launchd); `start` reloads it if it shows "not loaded" | `~/Library/LaunchAgents` |
| `npm run seed` | Create the baseline profile if none exists | profile |
| `npm test` | Run all automated tests (separate test databases, fake Gmail/AI) | test DBs only |

All of these are also available as buttons on the dashboard (**Settings → Run now**, **HR Outreach**, **Dashboard → Score now**).

## Safety defaults

- Outreach starts in **draft mode**. Nothing is sent until you approve, or until you switch to auto mode in Settings.
- Auto mode: max 10 emails/day, 10:00–13:00 IST only, 3–8 min apart, one company per 60 days, stops after 2 bounces.
- HR addresses are never guessed and sent automatically; guessed addresses are verified and only ever drafted.
- Emails only mention skills and experience that are on your profile.
- Architect, manager, director, customer-success, and >5-years roles are never recommended.
