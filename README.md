- Deploy first
# Daily Study Log

A small, free, self-hosted study log for a student who learns at home. Each day the student fills in one form covering what they studied, which exercises they did and how hard it was, and uploads photos of their work. A supervisor (parent, sibling, tutor) gets every answer in a Google Sheet and every photo in Google Drive.

There are no accounts, no paid services and no server to maintain. The site is static HTML/JS, and the backend is a Google Apps Script that runs under the supervisor's own Google account.

I built it for one family's homeschool setup and I'm sharing it in case it's useful to someone else. You're welcome to use it, copy it and change it (MIT licence).

> **This repo will not work out of the box.** It contains only the code. Nothing is connected until you create your own Apps Script backend, set your own passcode, and point the site at your backend's URL. The steps are below. Expect about 30 minutes; you only need to edit a few lines, no programming.

---

## What it does

**For the student**
- A daily form, split into study blocks (morning, evening, or as many as you set): subject, section, coursebook and workbook exercises, whether the planned work was finished.
- Photo and PDF uploads for notes and solutions. Photos are shrunk on the device before upload, so it works on a slow connection.
- Answers and picked files are saved on the device until sent, so closing the page loses nothing.
- Unreliable internet is handled: failed sends retry, and a retry never saves the same log twice.
- A passcode login screen.

**For the supervisor**
- A Google Sheet with one row per day, a row per study block, and a row per uploaded file (with links).
- A Drive folder with sub-folders for notes, solutions and maths errors. Files are named by date and time.
- **Day-off codes:** the student can't mark a day as sick or a day off on their own. The supervisor makes a one-time code on `admin.html` and sends it. The student enters the code and fills in a short form, and the Sheet gets a template row. Codes are single-use, tied to one date, expire, and can be cancelled.
- The backend checks the rules too, not just the page, so an edited copy of the site can't skip them.

---

## How it works

```
 Student's browser                  Google (your account)
 ┌──────────────────────┐  HTTPS   ┌──────────────────────────┐
 │ index.html / app.js  │ ───────► │ Apps Script web app      │
 │ admin.html / admin.js│  (JSON)  │ (Code.gs)                │
 │ config.js            │ ◄─────── │  ├─ Google Sheet: answers│
 └──────────────────────┘          │  └─ Google Drive: files  │
   static files, e.g.              └──────────────────────────┘
   GitHub Pages
```

- The site holds **no data and no secrets**. It only sends what the student types to your backend.
- The backend checks the **passcode** (student) or **admin key** (supervisor) on every request before touching the Sheet or Drive.
- The Web App runs as you, so files land in your Drive and the student never signs in to Google.

---

## What you need

- A Google account. The Sheet and photos live in its Drive and count towards its storage.
- Somewhere to host static files. GitHub Pages is free for public repos, and any static host works.
- A browser. Nothing to install.

---

## Setup

### 1. Get the code
Fork this repo or download it as a ZIP.

### 2. Create the backend
1. Go to [script.google.com](https://script.google.com) and click **New project**. Name it something like `Daily Log Backend`.
2. Delete the starter code in `Code.gs` and paste in the whole of this repo's `Code.gs`.
3. At the top, under `SETTINGS`:
   - Set `PASSCODE` to the passcode the student will type. Make it long (three or four random words is good). **Only type the real passcode here in the Apps Script editor. Never commit it to your repo.**
   - Optionally rename `ROOT_FOLDER_NAME`, `FOLDERS` and `SPREADSHEET_NAME`. These are the names created in your Drive.
4. Click the **gear icon (Project Settings)** and set the **Time zone** to the student's time zone. Dates and code expiry use it.
5. Save (`Ctrl+S`).

### 3. Set the admin key (for day-off codes)
In **Project Settings > Script Properties**, add a property:
- **Property:** `ADMIN_KEY`
- **Value:** 12+ characters, different from the passcode

It lives only in your Apps Script project and is never in any file.

### 4. Run setup once
1. In the function dropdown, pick **setup**, then click **Run**.
2. Google asks for permission. You'll see **"Google hasn't verified this app"**. That's normal for a script you wrote yourself: click **Advanced > Go to (project name)**, then **Allow**. It needs Drive and Sheets access.
3. Open **Execution log**. It shows links to the new Drive folder and Sheet, and whether the admin key is set.

### 5. Deploy the backend as a web app
1. Click **Deploy > New deployment**, then click the gear next to "Select type" and choose **Web app**.
2. Set **Execute as: Me** and **Who has access: Anyone**. Anyone can reach the URL, but nothing works without the passcode or admin key.
3. Click **Deploy** and copy the **Web app URL** (it ends in `/exec`).
4. Optional check: open that URL in a browser. You should see `{"ok":true,...}`.

### 6. Connect the site
Open `config.js` and paste the URL into `SCRIPT_URL`. While you're there, set the subjects, study blocks and day types (see *Customising*).

### 7. Host the site
With GitHub Pages: in your repo, go to **Settings > Pages > Deploy from a branch**, pick `main` and `/ (root)`. The site appears at `https://<your-username>.github.io/<repo-name>/`, and the supervisor page at `.../admin.html`.

GitHub Pages on a private repo needs a paid plan. A public repo is fine because it contains no secrets.

### 8. Test it
- Log in on the site with the passcode and send a test log with a photo. Check the Sheet and the Drive folder.
- Open `admin.html`, enter the admin key, make a code, and use it on the site.
- Delete the test rows afterwards.
- Optional: in the Apps Script editor, run `selfTest` to check the backend without the site.

---

## Customising

**`config.js`** (site settings, public):

| Setting | What it controls |
|---|---|
| `SCRIPT_URL` | Your Web App URL |
| `PLANNER_URL` | Optional link to a study planner, shown in each block |
| `SUBJECTS` | Subject list. `hasWorkbook` shows or hides the workbook fields; `badDay` marks a "bad day" option that only needs notes. |
| `DAY_TYPES` | Study day types the student can pick. Days off are **not** listed here; they come from codes. |
| `BLOCKS` | Study blocks per day (`b1`, `b2`, ...) |
| `IMAGE_MAX_SIDE`, `IMAGE_QUALITY`, `MAX_FILE_MB`, `MAX_FILES_PER_FIELD` | Upload limits. Keep `MAX_FILE_MB` equal to the same setting in `Code.gs`. |

**`Code.gs`** (backend settings, top of the file):

| Setting | What it controls |
|---|---|
| `PASSCODE` | The student's passcode. Real value only in the Apps Script editor. |
| `ROOT_FOLDER_NAME`, `FOLDERS`, `SPREADSHEET_NAME` | Names in your Drive |
| `CODE_TYPES` | Kinds of day off (e.g. Sick, Family Day), with the question shown to the student and the confirmation message. Add a line to add a type; nothing else needs changing. |
| `CODE_GRACE_DAYS` | Days after its date that a code still works |
| `MAX_CODE_TRIES`, `MAX_ADMIN_TRIES` | Lockouts for wrong codes (per day) and wrong admin keys (per hour) |

**Wording:** the site's text addresses the student and names the supervisor as "Mj". Search for `Mj` in `index.html`, `app.js`, `admin.js` and `config.js` and replace it with your name.

**After any change to `Code.gs`:** save, then **Deploy > Manage deployments > pencil icon > Version: New version > Deploy**. The URL stays the same. Without this step, the live site keeps using the old code.

---

## Security and limits

- **Secrets:** the passcode (Apps Script editor only) and the admin key (Script Properties only). Neither belongs in the repo. The `Code.gs` here has a placeholder passcode.
- **The Web App URL is public** once it's in `config.js`, so the passcode is the only lock on the student side. Make it long. Wrong passcodes are slowed down, and wrong codes and admin keys are locked out after a few tries.
- **The login screen hides the form, but the HTML is public.** That's by design: the page contains no data. All data goes through the backend.
- **One shared passcode, not user accounts.** Anyone with the passcode can submit a log. That's fine for a family; it isn't meant for a school or for sensitive records.
- **Google limits:** Apps Script has daily quotas and Drive has storage limits on your account. One student's daily use is far below them.
- **Don't write private life details in the form.** The form warns the student about this too.

---

## Files

| File | Purpose |
|---|---|
| `index.html`, `app.js`, `style.css` | The student's site |
| `admin.html`, `admin.js` | Supervisor page for day-off codes |
| `config.js` | Site settings (the only site file you normally edit) |
| `Code.gs` | Backend: paste into Google Apps Script |
| `ADMIN_README.md` | Day-to-day guide for the supervisor: codes, cancelling, troubleshooting |
| `LICENSE` | MIT licence |

---

## Licence

MIT. Use it, change it and share it. See [`LICENSE`](LICENSE). No warranty: you're responsible for your own deployment and the data in your Google account.