# Deploying to the cloud (Render + MongoDB Atlas)

Runs the agent 24/7 without your Mac. About 20 minutes, once.

| Piece | Service | Cost |
|---|---|---|
| App (dashboard + hourly agent) | [Render](https://render.com) web service | Free, or Starter ($7/month) to never sleep |
| Database | [MongoDB Atlas](https://www.mongodb.com/atlas) M0 | Free (512 MB) |

What changes in the cloud:

- **Password login** on the dashboard (`APP_PASSWORD`). Without it the app refuses to start in production.
- **CV and Gmail login live in the database** (`STORAGE=mongo`), encrypted Gmail token as before, because Render keeps no files between restarts.
- **Mac notifications** don't exist in the cloud: you get the **email to yourself** (phone) instead.
- **Only one copy may run.** Turn off the Mac autostart once the cloud works (step 7), or both would email HR.

---

## 1. Database: MongoDB Atlas

1. Sign up at https://www.mongodb.com/cloud/atlas/register → create a **Free (M0)** cluster, region **Mumbai (ap-south-1)**.
2. **Database Access** → Add user (password auth). Save the password.
3. **Network Access** → Add IP → **Allow access from anywhere** (`0.0.0.0/0`). Render's free plan has no fixed IP; the password protects it.
4. **Connect → Drivers** → copy the connection string. Put the database name before the `?`:
   ```
   mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/salesforce_career_agent?retryWrites=true&w=majority
   ```
5. Add it to your local `.env` (never committed):
   ```
   CLOUD_MONGODB_URI=mongodb+srv://...
   ```

## 2. Copy your data to Atlas

```bash
npm run cloud:migrate
```
Copies jobs, profile, skills, applications, emails and settings, plus your CV and the encrypted Gmail login. Your local database is not changed. It refuses to overwrite a cloud database that already has jobs (use `-- --force` to do that on purpose).

## 3. App: Render

1. Sign up at https://render.com with GitHub and allow access to the **salesforce-career-agent** repository.
2. **New → Blueprint** → pick the repository. Render reads `render.yaml`.
3. Note the address it will use, e.g. `https://salesforce-career-agent.onrender.com`.

## 4. Settings for Render

```bash
npm run cloud:prepare -- --url=https://salesforce-career-agent.onrender.com
```
Writes `secrets/render.env` (git-ignored, values never printed) and a dashboard password (`CLOUD_APP_PASSWORD` in `.env`).
In Render → the service → **Environment → Add from .env** → paste the contents of `secrets/render.env` → **Save**. Render redeploys.

## 5. Google sign-in

Google Cloud Console → **APIs & Services → Credentials** → your OAuth client → **Authorized redirect URIs** → add
`https://<your-app>.onrender.com/api/auth/google/callback` → Save. Keep the localhost one too.

## 6. Check it

Open the Render address → log in with `CLOUD_APP_PASSWORD` → Settings shows Gmail connected and the hourly watch on.
If Gmail shows disconnected, click **Reconnect Gmail** once.

## 7. Switch the Mac off and point the extension at the cloud

```bash
npm run autostart -- uninstall                                   # stop the Mac copy (no double emails)
npm run extension:setup -- --api=https://<your-app>.onrender.com  # extension talks to the cloud
```
Reload the extension in `chrome://extensions`.

## Keeping the free plan awake

Render's free plan sleeps after 15 minutes without visits, and a sleeping app misses the hourly run.
Either switch the service to **Starter**, or create a free monitor at https://cron-job.org (or UptimeRobot) that opens
`https://<your-app>.onrender.com/health` **every 10 minutes**. One service running all month fits in the free 750 hours.

## Updating

Every `git push` to `main` redeploys automatically. Logs: Render → the service → **Logs**.
