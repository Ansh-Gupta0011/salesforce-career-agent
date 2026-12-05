import express from 'express';

/*
 * GET /demo/apply-form — a practice application form for trying the Chrome
 * extension without a real job. Two steps (like LinkedIn Easy Apply), mixed
 * label styles (like Naukri/Indeed), questions the agent must NOT answer, and
 * a resume upload. Nothing is sent anywhere: "Submit" only shows what would
 * have been submitted. Not served in production.
 */

const router = express.Router();

export const DEMO_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Practice application form — Career Agent</title>
<style>
  :root { color-scheme: light dark; --bg:#f5f6f8; --card:#fcfcfb; --text:#0b0b0b; --muted:#52514e; --border:#e2e2de; --accent:#2a78d6; }
  @media (prefers-color-scheme: dark) { :root { --bg:#121211; --card:#1a1a19; --text:#f0efec; --muted:#c3c2b7; --border:#383835; --accent:#3987e5; } }
  body { margin:0; background:var(--bg); color:var(--text); font:15px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif; }
  main { max-width:640px; margin:32px auto; padding:0 16px; }
  .note { background:var(--card); border:1px solid var(--border); border-left:4px solid var(--accent); border-radius:10px; padding:12px 14px; margin-bottom:16px; font-size:14px; }
  form { background:var(--card); border:1px solid var(--border); border-radius:12px; padding:20px; }
  h1 { font-size:22px; margin:0 0 4px; } h2 { font-size:16px; margin:0 0 12px; }
  .field { display:grid; gap:4px; margin-bottom:14px; }
  label, .q { font-size:14px; color:var(--muted); }
  input, select, textarea { font:inherit; padding:8px 10px; border:1px solid var(--border); border-radius:8px; background:var(--card); color:var(--text); }
  textarea { min-height:110px; }
  .row { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
  .actions { display:flex; gap:8px; justify-content:flex-end; margin-top:8px; }
  button { font:inherit; padding:8px 14px; border-radius:8px; border:1px solid var(--border); background:var(--card); color:var(--text); cursor:pointer; }
  button.primary { background:var(--accent); border-color:var(--accent); color:#fff; }
  .hidden { display:none; }
  pre { white-space:pre-wrap; background:var(--card); border:1px solid var(--border); border-radius:10px; padding:12px; font-size:13px; }
  @media (max-width:560px) { .row { grid-template-columns:1fr; } }
</style>
</head>
<body>
<main>
  <h1>Salesforce Developer — Practice Co. (Jaipur)</h1>
  <p class="note">Practice form for the Career Agent extension. Click the extension → <strong>Autofill this page</strong>, check the blue-outlined fields, then try step 2. Nothing is sent anywhere. Please don't use “Mark as applied” here; it would save this practice job to your list.</p>

  <form id="apply" novalidate>
    <section id="step1">
      <h2>Step 1 of 2 — Contact details</h2>
      <div class="row">
        <div class="field"><label for="first">First name *</label><input id="first" name="first" required></div>
        <div class="field"><label for="last">Last name *</label><input id="last" name="last" required></div>
      </div>
      <div class="field"><label for="email">Email address *</label><input id="email" type="email" required></div>
      <div class="row">
        <div class="field"><label for="cc">Phone country code</label><select id="cc"><option>+91 India</option><option>+1 USA</option></select></div>
        <div class="field"><label for="phone">Mobile phone number *</label><input id="phone" type="tel" required></div>
      </div>
      <div class="field"><span class="q">Current Location</span><input name="location" placeholder="City"></div>
      <div class="field"><label for="resume">Upload your resume (PDF)</label><input id="resume" type="file" accept=".pdf,application/pdf"></div>
      <div class="actions"><button type="button" class="primary" id="next">Next</button></div>
    </section>

    <section id="step2" class="hidden">
      <h2>Step 2 of 2 — Screening questions</h2>
      <div class="field"><label for="total">How many years of work experience do you have? *</label><input id="total" type="number" required></div>
      <div class="field"><label for="sf">How many years of work experience do you have with Salesforce? *</label><input id="sf" type="number" step="0.1" required></div>
      <div class="field"><label for="lwc">How many years of work experience do you have with Lightning Web Components? *</label><input id="lwc" type="number" required></div>
      <div class="row">
        <div class="field"><label for="cctc">Current CTC (in Lakhs) *</label><input id="cctc" type="number" required></div>
        <div class="field"><label for="ectc">Expected CTC (in Lakhs) *</label><input id="ectc" type="number" required></div>
      </div>
      <div class="field"><label for="notice">Notice Period *</label>
        <select id="notice" required><option value="">Select</option><option>Immediate</option><option>15 Days or less</option><option>1 Month</option><option>2 Months</option><option>3 Months</option></select></div>
      <div class="field"><label for="edu">Highest Qualification</label>
        <select id="edu"><option value="">Select</option><option>Graduate</option><option>Post Graduate</option><option>Doctorate</option></select></div>
      <fieldset class="field" style="border:none;padding:0"><legend class="q">Are you willing to relocate to Jaipur? *</legend>
        <label><input type="radio" name="relocate" value="yes" required> Yes</label>
        <label><input type="radio" name="relocate" value="no"> No</label></fieldset>
      <div class="field"><label for="why">Why should we hire you?</label><textarea id="why"></textarea></div>
      <div class="field"><label for="li">LinkedIn profile URL</label><input id="li" type="url"></div>
      <div class="actions"><button type="button" id="back">Back</button><button type="submit" class="primary">Submit application</button></div>
    </section>
  </form>

  <pre id="output" class="hidden"></pre>
</main>
<script>
  const $ = id => document.getElementById(id);
  $('next').addEventListener('click', () => { $('step1').classList.add('hidden'); $('step2').classList.remove('hidden'); window.scrollTo(0, 0); });
  $('back').addEventListener('click', () => { $('step2').classList.add('hidden'); $('step1').classList.remove('hidden'); });
  $('apply').addEventListener('submit', event => {
    event.preventDefault();
    const data = {};
    for (const el of $('apply').elements) {
      if (!el.id && !el.name) continue;
      if (el.type === 'radio') { if (el.checked) data[el.name] = el.value; continue; }
      if (el.type === 'file') { data[el.id] = el.files[0] ? el.files[0].name + ' (' + el.files[0].size + ' bytes)' : ''; continue; }
      if (el.tagName !== 'BUTTON') data[el.id || el.name] = el.value;
    }
    $('output').textContent = 'Practice only — nothing was sent. This is what the form contained:\\n\\n' + JSON.stringify(data, null, 2);
    $('output').classList.remove('hidden');
  });
</script>
</body>
</html>`;

router.get('/apply-form', (req, res) => {
    res.type('html').send(DEMO_PAGE);
});

export default router;
