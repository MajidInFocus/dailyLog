# Daily Study Log: setup guide

A small website Minah fills in each day. She never signs in to Google. Her answers go to a Google Sheet in your Drive, and her photos/PDFs go into dated Drive folders. Everything runs under **your** Google account.

```
Her tablet ──> website (GitHub Pages, public) ──> Apps Script web app (your account) ──> your Drive + Sheet
```

Total setup time: about 30 minutes.

## What's in this folder

| Path | What it is | Where it goes |
|---|---|---|
| `site/index.html` | The form | GitHub |
| `site/css/style.css` | Styling | GitHub |
| `site/js/config.js` | Settings (web app URL, subjects, blocks) | GitHub |
| `site/js/app.js` | Form logic, photo shrinking, uploads | GitHub |
| `apps-script/Code.gs` | Backend: saves files + answers | Google Apps Script. **Never upload to GitHub** (it holds the passcode). |

---

## Part 1: Google side (Drive storage + Sheet)

Do this on a computer, signed in to **your** Google account (not hers).

1. Go to **script.google.com** → **New project**.
2. Rename it (top left): `Daily Log Backend`.
3. Delete everything in `Code.gs`. Paste the whole of `apps-script/Code.gs` from this folder.
4. At the top, change the passcode:
   ```js
   const PASSCODE = 'CHANGE-ME-1234';
   ```
   Use 8+ characters. This is what she types on the site. Optionally change `ROOT_FOLDER_NAME`.
5. Click **Save** (disk icon).
6. In the function dropdown next to **Run**, pick **`setup`** → **Run**.
7. Google asks for permission:
   - **Review permissions** → choose your account.
   - You'll see **"Google hasn't verified this app"**. That's normal: it's your own script. Click **Advanced** → **Go to Daily Log Backend (unsafe)** → **Allow**.
8. Open **Execution log** (bottom). It prints two links:
   - `Drive folder:` → this is where all her files go (`Minah Daily Log/2026-12/2026-12-02/...`).
   - `Sheet:` → the responses spreadsheet (inside that folder).

   That's the Drive link done. The script remembers both IDs; you don't copy them anywhere.

### Deploy it as a web app

9. Top right: **Deploy** → **New deployment**.
10. Click the gear next to "Select type" → **Web app**.
11. Set:
    - Description: `v1`
    - **Execute as: Me**
    - **Who has access: Anyone** (not "Anyone with Google account". That would make her sign in, which is the whole problem we're avoiding.)
12. **Deploy** → copy the **Web app URL** (ends in `/exec`).
13. Test it: paste the URL into a browser. You should see `{"ok":true,"service":"daily-log",...}`.

> **Changing Code.gs later:** Deploy → **Manage deployments** → pencil icon → Version: **New version** → Deploy. This keeps the same URL. Don't use "New deployment" again: that creates a new URL and the site will still be talking to the old code.

---

## Part 2: Website (GitHub Pages)

1. Open `site/js/config.js` in any text editor. Replace `PASTE_YOUR_WEB_APP_URL_HERE` with your `/exec` URL. Keep the quotes. Save.
   Optional: set `PLANNER_URL` to her study planner link.
2. On github.com → **New repository**.
   - Name: something neutral, e.g. `study-log` (it appears in the web address, so don't use her full name).
   - **Public** (free GitHub Pages requires a public repository; the passcode is not in these files, so that's fine).
   - Create.
3. On the new repo page: **uploading an existing file** (or **Add file → Upload files**).
   Drag in the **contents** of the `site` folder: `index.html`, the `css` folder and the `js` folder. `index.html` must sit at the top level, not inside `site/`.
   **Do not** upload `Code.gs` or this README.
4. **Commit changes**.
5. Repo **Settings** → **Pages** → Source: **Deploy from a branch** → Branch: **main**, folder **/ (root)** → **Save**.
6. Wait 1–2 minutes. Refresh the Pages settings. It shows the address:
   `https://majidinfocus.github.io/study-log/`

To change the site later: edit the file on GitHub (pencil icon) → Commit. Live in about a minute. Her tablet may cache the old version; a reload fixes it.

---

## Part 3: Test it yourself first

1. Open the site on your phone or laptop.
2. Fill it in with junk, attach a photo and a PDF, and type the passcode.
3. Submit. It should end on **Done ✓**.
4. Check:
   - Drive → `Minah Daily Log/<month>/<date>/` contains files like `2026-12-02_B1_Bio_notes_01.jpg`.
   - Sheet → `Logs` has one row; `Blocks` has one row per block; `Files` has one row per file.
5. Delete the test rows and files so they don't pollute her stats later.

Also try a wrong passcode once. It should say "Wrong passcode" and keep all her answers.

---

## Part 4: Her tablet

1. Open the site in Chrome on her tablet. Type the passcode once; it's remembered after the first successful submit.
2. Menu (⋮) → **Add to Home screen**. Now it's an app icon.
3. **If Family Link has Chrome set to "Only allow approved sites"**, add these in the Family Link app (her profile → **Controls** → **Content restrictions** → **Google Chrome** → **Manage sites** → **Approved sites**):
   - `majidinfocus.github.io`
   - `script.google.com`
   - `script.googleusercontent.com`

   (Exact menu names shift between Family Link versions. Look for Chrome site approvals.) If Chrome is on "Try to block explicit sites", you don't need this.
4. Do one real test submit from her tablet while you're on a call with her. If it fails there but worked on your device, it's a Family Link block: recheck step 3.

---

## How it behaves (tell her this)

- Fill it in at the end of the day. Answers **and** attached files are saved on the tablet as she goes. If she closes the page, they're still there when she reopens it.
- Photos are shrunk automatically (a 7 MB photo becomes about 0.6 MB). She can just take photos; no scanner app needed. PDFs are sent as they are (max 20 MB each).
- Maths and Sociology hide the Workbook questions automatically.
- **Sick / Family Day**: the study blocks become optional.
- **Other (Bad Day)** as a subject: only Notes upload is required (something showing why it was a bad day).
- If the upload fails partway, **Try again** only re-sends what didn't go through.
- Submitting twice for the same date is allowed; the Sheet marks the second one `Resubmission = Yes`.

## Where the data lands (for your weekly review)

| Sheet tab | One row per | Use it for |
|---|---|---|
| `Logs` | day | Weekly review: minutes, difficulty, stuck items, file links, day type |
| `Blocks` | study block | Per-subject stats later (sections covered, finished plan Yes/No/Partly) |
| `Files` | uploaded file | Evidence trail; counts per subject/category |

`Logs` also keeps a `Raw JSON` column with every answer, so when you add new questions later, old rows don't break.

Red-flag check you can do in the Sheet right now: a gap of 2+ dates in `Logs` = missed logs.

## Changing things later

- **Add a subject / rename one**: `site/js/config.js` → `SUBJECTS`.
- **Add a third study block**: add `{ key: 'b3', label: 'Extra block' }` to `BLOCKS` in `config.js`. It's saved in `Blocks` and `Raw JSON` automatically. (`Logs` only has columns for B1 and B2; add B3 columns in `Code.gs` if you want them there too.)
- **Change the passcode**: edit `PASSCODE` in Code.gs → Manage deployments → New version. She'll be asked for the new one on her next submit.
- **New question**: add the field to `index.html`, add it in `collect()` in `app.js`, then add a column in `LOG_HEADERS` and `row` in `Code.gs`. Bump `SCHEMA_VERSION` in both so your stats can tell old rows from new.

## Troubleshooting

| Message on the site | Cause | Fix |
|---|---|---|
| "The site is not connected yet" | URL not set | Put the `/exec` URL in `config.js` |
| "Wrong passcode" | Typo, or you changed it | Re-type it. If you changed it, make sure you deployed a **New version** |
| "Server is not set up yet" | `setup()` never ran | Run `setup()` in Apps Script |
| "Unexpected reply (HTTP 401/403)" or a Google sign-in page | Access isn't "Anyone" | Manage deployments → edit → Who has access: **Anyone** → New version |
| "Could not reach the server" | Offline, or Family Link blocking Google script domains | Check Wi-Fi; add the 3 sites in Part 4 |
| Works on your phone, fails on hers | Family Link | Part 4, step 3 |

Errors on the Google side: script.google.com → your project → **Executions** (left menu) shows each request and any error.

## Limits worth knowing

- Apps Script free quota is far above what one student uses (well under 100 requests a day).
- Each file upload is one request, so a day with 15 photos takes about 30–60 seconds on decent Wi-Fi. She must keep the page open until **Done ✓**.
- The passcode stops random visitors, not a determined attacker. Nothing sensitive is readable from the site: it can only **send** data, never read it back.
