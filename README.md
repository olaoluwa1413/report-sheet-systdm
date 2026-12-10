# Report Sheet System (your own copy)

## What it is built with

| Part | Language / tool | File |
|---|---|---|
| The website you see and click | HTML, CSS and JavaScript (no framework) | `public/index.html` |
| Link between the website and the server | JavaScript | `public/api-shim.js` |
| The backend (login, saving, backup) | JavaScript running on Node.js, with Express | `server.js` |
| The database | SQLite, one file | `data/school.db` (created on first start) |

So everything is JavaScript. Learn JavaScript and you can change every part.

## Run it on your computer

1. Install Node.js (version 18 or newer) from https://nodejs.org
2. Open a terminal in this folder and run `npm install` once.
3. Start it with a password of your choice:
   - Mac / Linux: `ADMIN_PASSWORD="choose-a-password" npm start`
   - Windows (PowerShell): `$env:ADMIN_PASSWORD="choose-a-password"; npm start`
4. Open http://localhost:3000 and log in.

Other computers on the school network can open `http://<this-computer's-address>:3000`.

## Put it on the internet

Any host that runs Node.js and keeps a disk between restarts works (a small VPS, Railway, Render with a disk, Fly.io with a volume). Set these environment variables:

- `ADMIN_PASSWORD` (required): the password for everyone who uses the system.
- `COOKIE_SECURE=1`: set this when the site is served over https. Use https for any public site.
- `PORT`: only if your host tells you to.
- `DB_FILE`: path of the database file, if you keep it on a mounted disk.
- `SESSION_SECRET`: optional long random text. Changing it logs everyone out.

Keep `data/` on a disk that survives restarts, or you will lose your data.

## Backups

The **Backup** button (top right of the page) downloads every class, student and score as one JSON file. **Restore** loads such a file and replaces everything. Backup before each term ends. You can also copy `data/school.db` while the server is stopped.

## Where to change things

- **Grades, comments, subjects for each level:** the `LEVELS`, `BASIC`, `WAEC`, `COMMENTS` and `TRAITS` lists near the top of the script in `public/index.html`.
- **CA and Exam maximum marks:** `CA_MAX` and `EX_MAX` in the same script (default 40 and 60).
- **How cumulative is worked out:** the `cumul` function in `public/index.html`.
- **Look of the report sheet:** the CSS under `/* report sheet */` in `public/index.html`.
- **New information on a student (for example, parent phone):** add an input in `studentsView` with `data-sf="phone"`, and add `phone` to the `studentField` function if it is per term. The database needs no change, it saves any field.
- **Login, API rules, backup:** `server.js`. The API is `/api/<school|classes|students>/<id>` with GET, PUT (replace), PATCH (merge) and DELETE.

## Good to know

- One password for the whole school. Everyone who has it can change everything. Separate teacher accounts need new code in `server.js`.
- The page checks the server for changes from other people every 8 seconds.
- Ratings, comments and attendance are saved for each term. Names and admission numbers are shared by all three terms.
