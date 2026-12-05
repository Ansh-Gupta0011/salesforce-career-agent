# Salesforce Career Agent: Complete Guide

How the agent works, which part of the code does what, and how to control every part.

**Contents**

1. [The big picture](#1-the-big-picture)
2. [Running and stopping](#2-running-and-stopping)
3. [The agents, one by one](#3-the-agents-one-by-one)
4. [Dashboard pages](#4-dashboard-pages)
5. [The Chrome extension](#5-the-chrome-extension)
6. [Daily automation (scheduler)](#6-daily-automation-scheduler)
7. [Command reference](#7-command-reference)
8. [Configuration: `.env` vs Settings page](#8-configuration-env-vs-settings-page)
9. [Data: what is stored where](#9-data-what-is-stored-where)
10. [API reference](#10-api-reference)
11. [Safety and privacy rules](#11-safety-and-privacy-rules)
12. [Tests](#12-tests)
13. [Troubleshooting](#13-troubleshooting)
14. [File map](#14-file-map)

---

## 1. The big picture

### What happens each day

```
 07:00  FIND JOBS        Salesforce Careers · Gmail job alerts · Adzuna · Jooble · Greenhouse/Lever
          │              → normalise, de-duplicate, close expired jobs
          ▼
 08:00  SCORE JOBS       rules: experience, role, skills, location  (+ optional AI cross-check)
          │              → score 0–100 + Strong / Possible / Stretch / Low / Not Suitable
          ▼
 10:30  EMAIL HR         Strong (and Possible ≥ 70) jobs with a known HR email
 Mon–Fri                 → Gmail draft or send, CV attached, label "Apply in Companies"
          │              jobs without an HR email → "Ready to Apply" (you apply on the site,
          │              the Chrome extension fills the form)
          ▼
 18:00  CHECK REPLIES    drafts you sent, HR replies (interview / rejection / question), bounces
                         → Application Tracker updated, follow-up 7 days later if no reply

 Any time   Dashboard: review jobs, edit profile, track applications, see skill gaps
```

### How the parts connect

```
                    ┌────────────────────────── your Mac ────────────────────────────┐
  Job sites ───────►│  Collectors ─► Discovery Agent ─► MongoDB (jobs)                │
  Gmail alerts ────►│                                        │                        │
                    │                    Analysis Agent ◄────┘ ──► AI provider*        │
                    │                        │ (rules decide; AI only extracts facts) │
                    │                        ▼                                        │
                    │  Contact Resolver ─► Outreach Agent ──────────────► Gmail API ───┼──► HR inbox
                    │  (posting, careers page, Hunter*)        ▲                      │
                    │                    Reply Sync ◄──────────┘ (replies, bounces)   │
                    │                        │                                        │
                    │  Express API (localhost:5050) ◄── Dashboard (React)             │
                    │        ▲                     ◄── Chrome extension (paired key)  │
                    │  Scheduler (node-cron) runs the agents on time                 │
                    └─────────────────────────────────────────────────────────────────┘
  * optional; only job data is sent, never your CV or profile
```

**One rule ties it together:** every agent works in two modes. A **preview** (dry run) does all the work and writes nothing. **Apply** saves results and, for outreach, touches Gmail. Command-line runs default to preview. Scheduled runs and dashboard buttons apply.

---

## 2. Running and stopping

| How | Command | Address | Use when |
|---|---|---|---|
| One process | `npm run app` | http://localhost:5050 (dashboard + API) | Normal daily use |
| Development | `npm run dev` + `npm run client:dev` (two terminals) | API :5050, dashboard http://localhost:5173 | Changing code (auto-reload) |
| At login | `npm run autostart -- install` | http://localhost:5050 | Hands-free daily runs |

- **Stop:** press `Ctrl+C` in the terminal. Autostart: `npm run autostart -- uninstall`.
- **Status:** dashboard **System status** card, or `curl http://localhost:5050/api/health`.
- **Logs:** printed in the terminal and appended to `logs/app.log`. Autostart writes to `logs/autostart.out.log` and `logs/autostart.err.log`.
- **Only one copy** can use port 5050. Stop `npm run dev` before `npm run app` or autostart.

Startup sequence (`src/server.js`): connect to MongoDB, start the Express app (`src/app.js`) on `127.0.0.1:5050` (not reachable from other devices), then start the scheduler if it's enabled in Settings.

---

## 3. The agents, one by one

Each agent below lists what it does, the code that does it, how to run it, and where the results go.

### Agent 1: Job Discovery

**What:** pulls jobs from every enabled source, converts them to one format, removes duplicates, saves new ones and marks jobs that disappeared as closed.

| Step | Code |
|---|---|
| Run all sources, isolate failures, de-duplicate within the run | `src/services/discovery/discoveryAgent.js` → `runDiscovery()` |
| Save / merge / close jobs | `src/services/discovery/jobRepository.js` → `saveJobs()`, `expireJobs()` |
| Common format + validation (zod) + helpers | `src/collectors/normalize.js` → `NormalizedJobSchema`, `finalizeJob()` |
| HTTP with timeout, retries, polite rate limit, key redaction | `src/utils/http.js` |

**Sources** (`src/collectors/index.js`):

| Source | File | Needs | Notes |
|---|---|---|---|
| Salesforce Careers | `salesforceCareers.js` | nothing | Public JSON feed, India only. A complete listing, so unseen jobs are closed |
| Gmail job alerts | `gmailAlerts.js` + `gmailAlertParser.js` | Gmail connected | Reads LinkedIn/Naukri/Indeed alert emails (last 3 days). Title/company/location only (no full description) |
| Adzuna | `adzuna.js` | `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | India API; snippet descriptions |
| Jooble | `jooble.js` | `JOOBLE_API_KEY` | Snippet descriptions |
| Greenhouse / Lever | `greenhouse.js`, `lever.js` | Company boards listed in `src/config/sources.js` | Public board APIs; full descriptions |

**De-duplication rules** (`jobRepository.js`):
1. Same source + same job ID → same job.
2. Same cleaned URL → same job.
3. Same company + title + location from a **different** source → merged into one job, with both sources listed.

Same-source jobs with identical titles are kept separate, because Salesforce posts several openings with the same title (for example JR347355 and JR362083).

**Closing jobs:** a job is closed when it disappears from a complete listing, its deadline passes, or no source has shown it for 30 days (`DISCOVERY_STALE_DAYS`). A feed that suddenly drops more than half its jobs is treated as a glitch and closes nothing.

**Run it:**
- Command: `npm run collect` (preview), `npm run collect -- --apply`, `npm run collect -- --source=gmail,salesforce`
- Dashboard: **Settings → Run now → Find new jobs** (or **Find & score jobs**)
- Scheduled: 07:00 daily
- Writes to: `jobs` (new and changed jobs get `needsAnalysis: true`), and `agentexecutions`

---

### Agents 2–4: Job Analysis, Matching and Recommendation

**What:** reads each job and decides how well it fits you. The deterministic rules always make the final decision; the AI, if enabled, can only add evidence, and every claim is checked against the posting.

| Step | Code | Key idea |
|---|---|---|
| Split the description into sections (requirements, preferred, about…) | `src/intelligence/text.js` | Company "About us" text is ignored |
| Experience required | `src/intelligence/experience.js` | **Overall minimum = highest *required* number** ("2+ hands-on, 7+ overall" → 7). Preferred years never count. Not stated → "Unverified" |
| Role, seniority, Salesforce relevance | `src/intelligence/classify.js` | Title first. The employer being Salesforce is not enough to count as Salesforce work |
| Skills required / preferred / optional | `src/intelligence/skills.js` | ~60 Salesforce and tech skills; classified by section and wording ("must", "is a plus") |
| Score + recommendation | `src/intelligence/scoring.js` | See below |
| Put it together (pure function, no DB) | `src/intelligence/analyzeJob.js` → `analyzeJob()` | `ANALYZER_VERSION` change → everything re-scored |
| AI fact extraction (optional) | `src/ai/extractJobFacts.js`, `src/ai/prompts/jobAnalysis.js`, `src/ai/schema.js` | Only the job description is sent |
| AI provider adapters | `src/ai/llmClient.js`, `src/ai/providers/{gemini,openai,anthropic}.js` | Chosen by `LLM_PROVIDER` |
| Check AI claims + merge conservatively | `src/intelligence/reconcile.js` | Quotes must exist in the posting; AI can never *lower* an experience requirement |
| Batch runner, caching, AI call limit | `src/services/analysis/analysisAgent.js` → `runAnalysis()` | AI results cached per description; profile changes re-score for free |
| Your profile for matching | `src/services/analysis/candidateContext.js` | Skills from the Skill collection |

**Scoring (out of 100):** skills 40 · role 25 · experience 20 · location 15.

**Recommendation:**

| Rule (checked in this order) | Result |
|---|---|
| Not Salesforce work; architect; manager/director; customer success; requires people management; needs more than your experience + 3 years | **Not Suitable** (hard rule, beats any score) |
| Score ≥ 70 / ≥ 50 / below | Strong / Possible / Low |
| Needs your experience + 1 year | at most **Possible** |
| Needs your experience + 2–3 years | **Stretch Role** (if score ≥ 35) |
| Senior/Lead title with unstated experience; snippet-only job with unstated experience | capped at Stretch / Possible |

With 1.8 years this means: up to 2 years required = strong alignment, 3 = possible, 4–5 = stretch, more than 5 = not suitable. The thresholds move automatically when you update your experience.

**Run it:**
- Command: `npm run analyze` (preview, no AI cost), `-- --apply`, `-- --all` (re-score everything), `-- --llm` (include AI in a preview), `-- --no-llm`
- Dashboard: **Dashboard → Score now** (rules only, fast), or **Settings → Run now → Score jobs**
- Scheduled: 08:00 daily
- Writes to: `jobs.matchScore`, `recommendation`, `requiredExperience`, `skills`, `analysis.*`, `llmAnalysis` (AI cache)
- Check the AI: `npm run llm:eval` compares it with 39 hand-labelled real job descriptions

---

### Agent 7: Outreach (email HR)

**What:** for qualifying jobs, finds an HR address, writes the application email from your profile, and creates a Gmail draft (or sends it in auto mode) with your CV and the label. It sends one follow-up after 7 days.

| Step | Code |
|---|---|
| Choose jobs, apply every safety limit, draft/send, update the tracker | `src/services/outreach/outreachAgent.js` → `runOutreach()` |
| Find the HR address (tiers below) | `src/services/contacts/contactResolver.js` |
| Company website domain (never a job board) | `src/services/contacts/domain.js` |
| robots.txt check before reading a careers page | `src/services/contacts/robots.js` |
| Email text + validator (no unsupported skills or years) | `src/outreach/compose.js` |
| Build the email with CV attachment, header-injection safe | `src/outreach/mime.js` |
| Send window, day boundaries in India time | `src/outreach/time.js` |
| Gmail calls (draft, send, label, read thread) | `src/integrations/gmail/gmailClient.js` |
| Gmail sign-in, encrypted token | `src/integrations/gmail/auth.js`, `tokenStore.js` |

**Which jobs:** active, recommendation in the Settings list (default Strong + Possible), score ≥ minimum (default 70), no red flags, not dismissed, not already applied, and the company not emailed in the last 60 days.

**HR address tiers** (first match wins):

| Tier | Source | Auto-send allowed? |
|---|---|---|
| 1 | Email in the job posting, or one **you added** with "Add HR email" | Yes |
| 2 | careers@/hr@-style address on the company's own careers or contact page (respects robots.txt) | Yes |
| 3 | Hunter.io *generic* company address, confidence ≥ 80, verified "valid" (needs `HUNTER_API_KEY`) | Yes |
| 4 | Common address (careers@, hr@, jobs@) only if the domain has mail servers **and** a verifier says "valid" | **Draft only** |
| — | Nothing found | Job goes to **Ready to Apply** |

Personal named addresses are never collected. Paid lookups are limited per run (`CONTACT_LOOKUPS_PER_RUN`) and skipped in previews.

**Run it:**
- Preview: `npm run outreach`, or **HR Outreach → Preview (sends nothing)**
- Apply: `npm run outreach -- --apply`, or **HR Outreach → Run outreach now**
- One job: open the job → **HR contact → Add HR email → Draft application email in Gmail** (always a draft)
- Approve a draft: **HR Outreach → Approve & send**, or send it from Gmail
- Scheduled: 10:30 Mon–Fri
- Writes to: `outreaches`, `hrcontacts`, `applications`, Gmail (drafts/sent mail + label)

---

### Apply from a hiring post (LinkedIn or anywhere)

**What:** turns a hiring post into a job, an HR contact and a **Gmail draft** with your CV and the label. Sending is a separate click.

| Step | Code |
|---|---|
| Read role, company, location, experience, emails from the post | `src/services/posts/postParser.js` → `parsePost()` |
| Preview (writes nothing) and draft | `src/services/posts/postOutreach.js` → `previewPost()`, `draftFromPost()` |
| API | `src/routes/posts.js`: `POST /api/posts/preview`, `POST /api/posts/draft`; send = `POST /api/outreach/:id/send` |
| Email wording (3 natural variants, "nearly 2 years", "LWC") | `src/outreach/compose.js` |

- **From LinkedIn:** open the post, select its text (optional), click the extension → **Email HR from this post** → check the role, company and recipient → **Create Gmail draft** → **Send now** (asks to confirm) or send it from Gmail. The extension reads the post body, not the comments.
- **From the dashboard:** HR Outreach → **Apply from a hiring post** → paste the link and the post text → **Check post** → **Create Gmail draft** → **Send now**.
- The server never opens LinkedIn or other social sites (they need your login); other links it can fetch itself.
- Several emails in a post → you pick one. No email → add one yourself. A bounced/blocked address is refused. The same post is never emailed twice.

### Agent 5: Application Tracking (+ Gmail reply sync)

**What:** keeps every application's status, dates, recruiter, notes and interviews, and updates them from Gmail automatically.

| Step | Code |
|---|---|
| Gmail sync: drafts you sent or deleted, replies, bounces | `src/services/outreach/replySync.js` → `runReplySync()`, `classifyMessage()` |
| Status rules, interviews, reminders | `src/services/applications/workflow.js` |
| Tracker API | `src/routes/applications.js` |

**Automatic updates from Gmail:** a draft you sent becomes **Applied**; a draft you deleted is cancelled. An interview reply becomes **Interview Scheduled**, and a rejection becomes **Rejected** (marked "detected automatically — please confirm"). A bounce blocks that address forever and counts toward the bounce safety stop.

**Reminders:** follow-ups due, interviews in the next 7 days, and applications with no news for 14+ days. They show on the tracker and the dashboard.

**Run it:** `npm run replies` (preview) / `-- --apply`; **HR Outreach → Check Gmail for replies**; scheduled 18:00. Manual edits: **Application Tracker → Open**.

---

### Agent 6: Career Improvement (skill gaps)

**What:** across the Salesforce development and consulting jobs found, it finds which skills you don't list come up most, re-scores every job as if you had each one, and counts how many recommendations would improve.

- Code: `src/services/career/skillGap.js` → `computeSkillGaps()`; API `GET /api/career/skill-gaps` (`src/routes/career.js`)
- Where: **Skill Gap Analysis** page (calculated live, nothing stored)
- Learning links are Trailhead *searches*, never invented course URLs. Needs at least 5 relevant jobs.

---

## 4. Dashboard pages

React app in `client/src`. Every page talks to the API through `client/src/api/client.js`.

| Page (file) | Shows | Main API calls |
|---|---|---|
| Dashboard (`pages/Dashboard.jsx`) | Counts, "needs attention", jobs-by-recommendation chart, system status, top matches, **Score now** | `/api/stats`, `/api/health`, `/api/applications/reminders`, `/api/analysis/*` |
| Recommended / All Jobs (`pages/JobsPage.jsx`) | Job cards + filters (kept in the URL) | `/api/jobs`, `/api/jobs/facets` |
| Job Details (`pages/JobDetails.jsx`) | Why this recommendation, score breakdown, experience quotes, skills, **HR contact**, description | `/api/jobs/:id`, `/api/jobs/:id/contact`, `/api/outreach/job/:id/draft` |
| Ready to Apply (`pages/ReadyToApply.jsx`) | Good jobs with no usable HR email: Apply on site / Mark applied / Add HR email / Not interested | `/api/outreach/ready`, `/api/applications` |
| HR Outreach (`pages/Outreach.jsx`) | Setup checklist, settings summary, Preview, Run, Check replies, email log with Approve & send | `/api/outreach/*` |
| Application Tracker (`pages/Applications.jsx`) | Status tabs, details, interviews, timeline, HR emails | `/api/applications/*` |
| Skill Gap Analysis (`pages/SkillGaps.jsx`) | Skill shares, what to learn next, experience market | `/api/career/skill-gaps` |
| Candidate Profile (`pages/Profile.jsx`) | Profile, skills, CV upload | `/api/candidate/*` |
| Settings (`pages/Settings.jsx`) | Daily automation, outreach limits, job search, AI limit, Run now, recent activity | `/api/settings/*` |

---

## 5. The Chrome extension

Folder: `extension/`. Loaded unpacked in Chrome. It only works while the agent is running.

| File | Role |
|---|---|
| `manifest.json` | Permissions: `activeTab`, `scripting`, and `localhost:5050` only. It can only touch the tab you clicked in |
| `popup.html/.js/.css` | The popup: **Autofill this page**, **Attach CV**, **Mark as applied** |
| `fieldRules.js` | Pure rules: which label means which profile fact; never answers unknowns |
| `autofill.js` | Fills empty visible fields with framework-safe events, highlights them, never submits |
| `config.local.js` | API address + pairing key (generated, private, git-ignored) |

Backend side: `src/routes/extension.js` (profile, match, CV), protected by the pairing key (`EXTENSION_TOKEN`, see `src/middleware/localOnly.js`).

- **Fills:** name, email, 10-digit phone, city, total and Salesforce experience, expected CTC, notice period, qualification, current role, skills, and a cover note (for jobs in your list).
- **Leaves for you:** current CTC, tool-specific years ("years with LWC"), yes/no questions, LinkedIn URL. Required ones are listed in the popup.
- **"Mark as applied"** on a page that isn't in your list asks before saving it as a job.
- **Practice page:** http://localhost:5050/demo/apply-form (development mode only).
- **Re-pair** after changing the key: `npm run extension:setup`, restart the agent, reload the extension.

---

## 6. Daily automation (scheduler)

| Part | Code |
|---|---|
| Timetable + catch-up (node-cron, India time) | `src/services/scheduler/scheduler.js` |
| Runs one agent with current settings, one at a time, always records the result | `src/services/scheduler/runner.js` → `runAgentTask()`, `runPipeline()` |
| Effective settings (.env defaults + Settings page) | `src/services/settings.js`, model `src/models/Settings.js` |

- **On/off and times:** Settings → Daily automation → **Save** (the schedule reloads immediately).
- **Defaults:** find 07:00, score 08:00, email 10:30 Mon–Fri, replies 18:00.
- **Catch-up:** every 30 minutes, any of find/score/replies that hasn't succeeded in the last 24 hours runs now. Useful after the Mac was asleep. Email sending stays inside its send window.
- **Blocked or crashed runs** (for example Gmail not connected) are recorded with the reason in Settings → Recent activity.
- **It only runs while the agent process runs.** Use `npm run autostart -- install` for hands-free operation.

---

## 7. Command reference

Run from `~/salesforce-career-agent`. Options after `--` (for example `npm run collect -- --apply`).

| Command | Options | Does | Writes |
|---|---|---|---|
| `npm run app` | — | Build dashboard + run everything on :5050 | — |
| `npm run dev` | — | Backend with auto-reload | — |
| `npm start` | — | Backend without auto-reload | — |
| `npm run client:dev` / `client:build` | — | Dashboard dev server (:5173) / production build | `client/dist` |
| `npm run collect` | `--apply`, `--source=a,b` (`salesforce`, `gmail`, `adzuna`, `jooble`, `greenhouse`, `lever`) | Agent 1 | jobs (with `--apply`) |
| `npm run analyze` | `--apply`, `--all`, `--limit=N`, `--llm`, `--no-llm` | Agents 2–4 | jobs (with `--apply`) |
| `npm run outreach` | `--apply` | Agent 7 | outreach, contacts, applications, Gmail (with `--apply`) |
| `npm run replies` | `--apply` | Gmail reply sync | outreach, applications (with `--apply`) |
| `npm run llm:eval` | `--limit=N` | AI accuracy vs 39 labelled real postings (costs AI calls) | — |
| `npm run seed` | — | Create the baseline profile + 18 skills if missing | candidates, skills |
| `npm run backfill` | `--apply` | Add Phase-1 fields to very old job records | jobs |
| `npm run extension:setup` | `--rotate` | Create/rotate the extension pairing key | `.env`, `extension/config.local.js` |
| `npm run autostart` | `install`, `status`, `uninstall` | macOS start-at-login | `~/Library/LaunchAgents` |
| `npm test` | — | All tests (separate `*-test` databases, fake Gmail/AI) | test DBs only |

---

## 8. Configuration: `.env` vs Settings page

- **`.env`** (secrets + defaults; restart after editing). The template with comments is `.env.example`; validation is in `src/config/env.js` (the app refuses to start on a bad value).
- **Settings page** (stored in the `settings` collection) overrides these **without a restart**: outreach mode, daily limit, send window, minimum score, which recommendations to email, follow-up days, search keywords/locations, AI calls per run, scheduler on/off and times. Secrets are never stored there.

| Group | Variables |
|---|---|
| Core | `PORT`, `MONGODB_URI`, `TZ`, `LOG_LEVEL`, `NODE_ENV` |
| AI | `LLM_PROVIDER` (none/gemini/openai/anthropic), `LLM_API_KEY`, `LLM_MODEL`, `LLM_MAX_CALLS_PER_RUN`, `LLM_TIMEOUT_MS`, `LLM_THINKING_LEVEL` |
| Job sources | `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, `JOOBLE_API_KEY`, `DISCOVERY_STALE_DAYS`, `GMAIL_ALERT_LOOKBACK_DAYS` |
| Gmail | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `TOKEN_ENCRYPTION_KEY`, `GMAIL_LABEL_NAME` |
| Outreach | `OUTREACH_MODE`, `OUTREACH_DAILY_CAP`, `OUTREACH_SEND_WINDOW`, `OUTREACH_COMPANY_COOLDOWN_DAYS`, `OUTREACH_BOUNCE_KILL_SWITCH`, `OUTREACH_RECOMMENDATIONS`, `OUTREACH_MIN_SCORE`, `OUTREACH_FOLLOW_UP_DAYS`, `OUTREACH_GAP_MINUTES` |
| Contact lookup | `HUNTER_API_KEY`, `ZEROBOUNCE_API_KEY`, `CONTACT_LOOKUPS_PER_RUN` |
| Scheduler defaults | `SCHEDULER_ENABLED`, `CRON_DISCOVERY`, `CRON_ANALYSIS`, `CRON_OUTREACH`, `CRON_REPLY_SYNC` |
| Extension | `EXTENSION_TOKEN` (created by `npm run extension:setup`) |
| Run mode | `SERVE_CLIENT=true` (set by `npm run app` / autostart) |

Static search sources (Greenhouse/Lever boards, Gmail alert senders) live in `src/config/sources.js`. The baseline profile used by `npm run seed` is in `src/config/candidateBaseline.js`.

---

## 9. Data: what is stored where

MongoDB database from `MONGODB_URI`. Models are in `src/models/`; shared enums in `constants.js`.

| Collection (model) | Holds | Written by |
|---|---|---|
| `jobs` (`Job.js`) | Job details, sources, experience/skills found, score, recommendation, AI cache, HR contact lookup, open/closed | Discovery, Analysis, "Add HR email", extension |
| `candidates` (`Candidate.js`) | Your profile + CV metadata; `profileVersion` goes up when matching-relevant fields change | Profile page, seed |
| `skills` (`Skill.js`) | Your skills (name, aliases, proficiency) | Profile page, seed |
| `applications` (`Application.js`) | Status, history, recruiter, interviews, notes, follow-up date | Tracker, outreach, reply sync, extension |
| `outreaches` (`Outreach.js`) | Every HR email: recipient, text, Gmail IDs, status, reply | Outreach, reply sync |
| `hrcontacts` (`HRContact.js`) | HR addresses, where they came from, verification, bounce/do-not-contact | Contact resolver, "Add HR email" |
| `agentexecutions` (`AgentExecution.js`) | Every agent run: status, counts, errors (auto-deleted after 180 days) | All agents, runner |
| `settings` (`Settings.js`) | Your Settings-page choices | Settings page |

**Files outside the database:**
- `uploads/cv/`: your CV, readable only by your user account
- `secrets/gmail-token.enc.json`: the Gmail login, AES-256 encrypted with `TOKEN_ENCRYPTION_KEY`
- `extension/config.local.js`: the extension pairing key
- `logs/`: logs
- `backups/`: dated backups made before each phase and before data removals

---

## 10. API reference

Base: `http://localhost:5050`. Reads (`GET`) are open to the local dashboard. **Every write** needs the header `X-Requested-With: career-agent`, plus a local origin or the extension pairing key (`src/middleware/localOnly.js`). Limits: 600 requests/min overall, 10/min for buttons that start real work (`src/middleware/rateLimit.js`).

| Area | Endpoints | File |
|---|---|---|
| Health | `GET /health`, `GET /api/health` | `src/app.js` |
| Jobs | `GET /api/jobs` (filters: `recommendation, roleCategory, workMode, q, location, company, source, minScore, maxExperience, postedWithinDays, includeClosed, sort, page, limit`), `GET /api/jobs/facets`, `GET /api/jobs/:id`, `POST /api/jobs/score`, `POST /api/jobs`, `POST /api/jobs/:id/contact` | `routes/jobs.js` |
| Stats | `GET /api/stats` | `routes/stats.js` |
| Profile | `GET/PUT /api/candidate`, `POST/PATCH/DELETE /api/candidate/skills[/:id]`, `POST/GET /api/candidate/cv` | `routes/candidate.js` |
| Scoring | `GET /api/analysis/status`, `POST /api/analysis/rescore` | `routes/analysis.js` |
| Hiring posts | `POST /api/posts/preview`, `POST /api/posts/draft` | `routes/posts.js` |
| Outreach | `GET /api/outreach/readiness`, `GET /api/outreach`, `GET /api/outreach/ready`, `POST /api/outreach/preview`, `POST /api/outreach/run`, `POST /api/outreach/sync`, `POST /api/outreach/job/:jobId/draft`, `POST /api/outreach/:id/send`, `POST /api/outreach/:id/cancel` | `routes/outreach.js` |
| Tracker | `GET /api/applications[?status=]`, `GET /api/applications/reminders`, `GET /api/applications/:id`, `POST /api/applications`, `POST /api/applications/dismiss`, `PATCH /api/applications/:id`, `POST/PATCH/DELETE /api/applications/:id/interviews[/:iid]` | `routes/applications.js` |
| Career | `GET /api/career/skill-gaps` | `routes/career.js` |
| Settings & runs | `GET/PUT /api/settings`, `GET /api/settings/schedule`, `GET /api/settings/runs`, `POST /api/settings/runs/:agent` (`discovery`, `analysis`, `outreach`, `replies`, `pipeline`) | `routes/settings.js` |
| Gmail sign-in | `GET /api/auth/google/start`, `GET /api/auth/google/callback`, `GET /api/auth/google/status`, `DELETE /api/auth/google` | `routes/auth.js` |
| Extension | `GET /api/extension/profile[?url=]`, `GET /api/extension/match?url=`, `GET /api/extension/cv` (pairing key required) | `routes/extension.js` |
| Practice form | `GET /demo/apply-form` (not in production) | `routes/demo.js` |

---

## 11. Safety and privacy rules

| Rule | Enforced in |
|---|---|
| Nothing is sent to HR in draft mode; auto mode needs an explicit Settings change (with confirmation) | `outreachAgent.js`, `pages/Settings.jsx` |
| Max emails/day (follow-ups included), send window, 3–8 min gaps, one company per 60 days | `outreachAgent.js`, `time.js` |
| Same job is never emailed twice: the record is saved before Gmail is called (unique index) | `models/Outreach.js` |
| Outreach stops after 2 bounces in 24 hours, or on any Gmail permission error | `outreachAgent.js` |
| Guessed addresses are verified and only ever drafted; personal addresses are never collected | `contactResolver.js`, `models/HRContact.js` |
| Emails can't mention skills or years that aren't on your profile | `compose.js` → `validateEmail()` |
| AI never decides eligibility; its claims need quotes found in the posting; prompt injection is tested | `reconcile.js`, `test/llm.test.js` |
| Only job descriptions go to the AI provider (never your CV or profile) | `src/ai/prompts/jobAnalysis.js` |
| Server listens on 127.0.0.1 only; writes need the client header; other websites are refused | `server.js`, `localOnly.js` |
| Gmail login and CV stored privately; API keys hidden in logs | `tokenStore.js`, `routes/candidate.js`, `utils/http.js` |
| No bots on LinkedIn/Naukri/Indeed, no CAPTCHA bypass; the extension never submits | `extension/` |

---

## 12. Tests

`npm test` runs 296 tests in about a minute. They use separate `*-test` databases (dropped afterwards), a simulated Gmail (`test/fixtures/fakeGmail.js`) and fake AI responses (`test/fixtures/llm-facts.js`). Tests never use your real Gmail, AI key or database.

| Area | Test files |
|---|---|
| Experience parsing on 39 hand-labelled **real** Salesforce postings, plus squashed-text robustness | `experience.test.js`, fixtures `real-salesforce-jds.json`, `real-jd-labels.js` |
| Classification, skills, scoring, recommendations | `analyzer.test.js`, `analysis.integration.test.js` |
| Collectors, de-duplication, expiry | `collectors.test.js`, `discovery.integration.test.js`, `gmailAlerts.test.js` |
| AI providers, verification, prompt injection, caching | `llm.test.js`, `llm.integration.test.js` |
| Outreach, contacts, reply sync, hiring posts | `outreach.unit.test.js`, `outreach.integration.test.js`, `posts.test.js` |
| Dashboard API, tracker, skill gaps | `api.integration.test.js`, `applications.api.test.js`, `skillGap.test.js`, `app.test.js` |
| Extension | `extension.rules.test.js`, `extension.autofill.test.js` (simulated browser), `extension.api.test.js` |
| Settings, scheduler, runner, rate limit, one-process mode | `phase8.test.js` |

---

## 13. Troubleshooting

| Symptom | Cause → fix |
|---|---|
| Dashboard page "can't be reached" | Agent not running. `npm run app` (then :5050), or `npm run dev` + `npm run client:dev` (then :5173) |
| HR Outreach says "Reconnect Gmail" | Google expires Testing-mode logins after about 7 days. Click **Reconnect Gmail** |
| Gmail sign-in "access denied" / "redirect_uri_mismatch" | Your Gmail isn't a Test user in Google Cloud → Audience; or the redirect URI isn't exactly `http://localhost:5050/api/auth/google/callback` |
| AI errors 403 / 429 | Gemini free tier refused or quota used up. Jobs still get rule-based scores. Lower **AI calls per scoring run** to ~10, enable billing, or set `LLM_PROVIDER=none` |
| AI timeouts | Slow provider. `LLM_TIMEOUT_MS` (default 180000); keep `LLM_THINKING_LEVEL=low` |
| "Apply" opens a blank page | That job's link is broken or a placeholder. Check the source on the Job Details page |
| Outreach preview shows nobody | No job meets the rules (Strong/Possible ≥ 70 with an HR email). Add HR emails, or get more jobs via alerts |
| Extension: "not paired" / "Invalid pairing key" | `npm run extension:setup`, restart the agent, reload the extension in chrome://extensions |
| Extension can't reach the agent | Start the agent; the extension only talks to `localhost:5050` |
| Scheduled tasks didn't run | Scheduler off (Settings), the agent wasn't running, or the Mac was asleep (catch-up runs within 30 min of waking). Check Settings → Recent activity |
| App refuses to start: "Invalid environment configuration" | A `.env` value is malformed; the message names it |
| Port 5050 in use | Another copy is running (`npm run dev`, `npm run app` or autostart). Stop one |

---

## 14. File map

```
salesforce-career-agent/
├── src/
│   ├── server.js                 start: DB → API on 127.0.0.1:5050 → scheduler
│   ├── app.js                    Express app: security headers, rate limits, routes, dashboard (npm run app)
│   ├── config/                   env.js (validated settings) · database.js · sources.js · candidateBaseline.js
│   ├── collectors/               one file per job source + normalize.js (common format) + gmailAlertParser.js
│   ├── intelligence/             text · experience · classify · skills · scoring · reconcile · analyzeJob
│   ├── ai/                       llmClient · providers/{gemini,openai,anthropic} · prompts · schema · extractJobFacts
│   ├── outreach/                 compose (email + validator) · mime (raw email) · time (IST window)
│   ├── integrations/gmail/       auth (OAuth) · tokenStore (encrypted) · gmailClient (API adapter)
│   ├── services/
│   │   ├── discovery/            discoveryAgent · jobRepository (dedupe, expiry)
│   │   ├── analysis/             analysisAgent (batch, AI cache) · candidateContext
│   │   ├── contacts/             contactResolver (tiers) · domain · robots
│   │   ├── outreach/             outreachAgent · replySync
│   │   ├── applications/         workflow (status rules, reminders)
│   │   ├── career/               skillGap
│   │   ├── scheduler/            scheduler (cron + catch-up) · runner (locks, run records)
│   │   ├── jobs/                 jobQuery (dashboard filters)
│   │   └── settings.js           .env defaults + Settings page
│   ├── models/                   Job · Candidate · Skill · Application · Outreach · HRContact · AgentExecution · Settings
│   ├── routes/                   one file per API area (see section 10)
│   ├── middleware/               localOnly (CSRF + extension key) · rateLimit · errorHandler
│   ├── jobs/                     CLI: collectJobs · analyzeJobs · runOutreach
│   ├── scripts/                  seedCandidate · backfillJobs · evalLlm · setupExtension · autostart
│   └── utils/                    http (timeouts, retries, redaction) · logger
├── client/src/                   React dashboard: pages/, components/, api/client.js, index.css
├── extension/                    Chrome extension (manifest, popup, fieldRules, autofill)
├── test/                         296 tests + fixtures (real Salesforce postings, fake Gmail, fake AI)
├── docs/GUIDE.md                 this guide
├── .env / .env.example           settings and secrets (.env is git-ignored)
├── uploads/ secrets/ logs/ backups/   private runtime files (git-ignored)
└── package.json                  all npm commands
```

**Legacy files (not used, kept for reference):** `src/services/jobCollector.js`, `src/services/jobMatcher.js` and `jobMatcher.backup.js` are the original collector and matcher from before Phase 2–3. They've been replaced by `src/collectors/` and `src/intelligence/`.
