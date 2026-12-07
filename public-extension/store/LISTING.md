# Chrome Web Store listing (copy into the developer dashboard)

**Name:** Apply Assistant – Job Form Autofill & HR Email
**Category:** Productivity (Workflow & Planning)
**Language:** English

## Short description (max 132 characters)
Fill job applications in one click, attach your CV, and email HR from hiring posts. Your data stays in your browser.

## Detailed description
Applying for jobs means typing the same details again and again, and writing the same email to every recruiter. Apply Assistant does the repetitive part, and you stay in control.

★ ONE-CLICK AUTOFILL
Enter your details once. On any application form, click "Autofill this form" to fill your name, email, phone, city, experience, notice period, current and expected salary, current company, qualification, skills, LinkedIn, GitHub and portfolio links. Dropdowns like "Notice period" or "Years of experience" are matched too. Filled fields are outlined so you can check them.

★ ATTACH YOUR CV
Add your CV once (PDF or Word). Click "Attach my CV" to put it in the form's upload field.

★ EMAIL HR FROM A HIRING POST
On a hiring post (LinkedIn or any page), click "Email HR from this post". Apply Assistant finds the HR email, the role and the company, and writes a short, natural email from your profile. It only mentions skills you listed. Click "Open in Gmail with my CV": Gmail opens with the email written and your CV attached. You check it and press Send.
Found a job on WhatsApp or another site? Paste the message into the popup and it writes the email the same way. Or paste a LinkedIn post link: Apply Assistant opens it in a hidden tab of your own Chrome, reads it, closes the tab and writes the email.

★ TRACK YOUR APPLICATIONS
"Mark as applied" saves the job to your list. Update the status (Interview, Offer, Rejected…), search, and export to CSV.

★ PRIVATE BY DESIGN
• Everything stays in your browser: no account, no server, no tracking.
• The only network request it ever makes is to open a LinkedIn post link you paste (sent without your cookies). Nothing you enter is sent anywhere.
• It never submits forms or sends emails for you.
• Sensitive questions (ID numbers, date of birth, gender, passwords) are never filled.
• Backup, restore or delete everything anytime.

Open source: https://github.com/Ansh-Gupta0011/salesforce-career-agent

## Privacy practices tab
- **Single purpose:** Helps job seekers apply: fills application forms from the user's own profile, attaches their CV, drafts an email to HR from a hiring post, and keeps a list of applications.
- **activeTab justification:** Fills or reads only the tab the user is on, and only when they click a button in the popup.
- **scripting justification:** Injects the form-filling / post-reading script into that tab when the user clicks.
- **storage justification:** Saves the user's profile, CV and applications list locally in their browser.
- **Optional host permission (mail.google.com) justification:** Requested only when the user clicks "Open in Gmail with my CV". The extension opens a Gmail compose window with the email it wrote and adds the user's saved CV file as an attachment in that window. It does not read, store or send any mailbox content and never presses Send.
- **Optional host permissions (*.linkedin.com, lnkd.in — LinkedIn's own short links) justification:** Requested only when the user pastes a LinkedIn post link and clicks Read. The extension downloads that one post page (without cookies) to read the post text and find the HR email and role; if the page needs a login it opens the post in a background tab of the user's own browser, reads it and closes the tab. Nothing the user entered is sent anywhere.
- **Remote code:** No, all code is in the package.
- **Data usage:** Collects "Personally identifiable information" and "Personal communications"? No: data is stored locally only and never transmitted. Tick: "I do not sell or transfer user data to third parties", "I do not use or transfer user data for purposes unrelated to the item's single purpose", "I do not use or transfer user data to determine creditworthiness or for lending purposes".
- **Privacy policy URL:** https://github.com/Ansh-Gupta0011/salesforce-career-agent/blob/main/public-extension/PRIVACY.md

## Graphics (in this folder)
- Icon 128×128: `../icons/icon128.png`
- Screenshots 1280×800: `screenshot-1-email-hr.png`, `screenshot-2-autofill.png`, `screenshot-3-tracker.png`
- Small promo tile 440×280: `promo-tile-440x280.png`
