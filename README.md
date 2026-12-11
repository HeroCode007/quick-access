# Quick Access

Reach your laptop files from your phone, even when the laptop is off.

```
 Laptop  ──(Drive for desktop syncs)──▶  Google Drive  ◀──(Drive API)──  Quick Access (phone)
```

The laptop keeps a folder in sync with Google Drive. Quick Access is a small web app (installable PWA) that talks to your Drive directly from the browser: **browse, search, preview, download, upload, and pin favourites**. Files you upload from the phone land in Drive and sync down to the laptop the next time it is on.

There is no server and no database. The page contains no secrets, and your Google token stays on the phone.

## Try it first (no setup)

```powershell
cd path\to\quick-access
python -m http.server 8080
```

Open <http://localhost:8080>, tap **Try demo data**.

## Real setup (about 10 minutes, one time)

### 1. Put your laptop files into Drive
Install **Google Drive for desktop** on the laptop. Easiest layout: create a folder in *My Drive* (for example `Laptop`) and keep the files you want on your phone inside it. Choose **Mirror files** if you want a full local copy that also syncs up.

> Folders you *back up* from Desktop/Documents appear under "Computers" in Drive. They may not show in the Files tab, but Search can usually find them. Moving what you need into a My Drive folder is the reliable route.

### 2. Create a Google OAuth client ID (free)
1. Go to <https://console.cloud.google.com>, create a project (e.g. `quick-access`).
2. **APIs & Services → Library →** enable **Google Drive API**.
3. **OAuth consent screen →** User type **External**, fill the app name and your email, then under **Test users** add your own Google account. Leave it in *Testing*; it is only for you.
4. **Credentials → Create credentials → OAuth client ID →** type **Web application**.
   Under **Authorized JavaScript origins** add the URL where you will host the app (step 3) and `http://localhost:8080`.
5. Copy the **Client ID**.

Google may ask you to re-approve roughly weekly while the app is in *Testing* mode. That is expected for a personal app.

### 3. Host the folder over HTTPS
Any static host works, because Google sign-in and "install to home screen" need HTTPS. Free options: **GitHub Pages**, **Netlify**, **Cloudflare Pages**. Upload this folder as is (no build step).

Anyone who finds the URL still cannot see your files: they would need to sign in to *your* Google account.

### 4. Connect on your phone
Shortcut: open `https://YOU.github.io/quick-access/#cid=YOUR_CLIENT_ID` once and the ID is filled in for you. Or: open the hosted URL → **Settings** → paste the Client ID → **Save** → **Connect Google Drive**. Optionally paste a **Start folder ID** (the last part of the Drive folder URL) so Files opens straight into your `Laptop` folder. Then use the browser menu → **Add to Home screen**.

## Features

| | |
|---|---|
| Home | Pinned files and folders, plus recently changed files |
| Files | Folder browsing, breadcrumbs, sort A–Z / newest, new folder |
| Search | File-name search across all of Drive |
| Preview | Images, PDF, video, audio, text, Google Docs (as PDF); everything else downloads |
| Upload | Multiple files or photos from the phone into the current folder |
| Pins | Star anything; stored on the device |

## Good to know

- **Scope:** the app asks for full Drive access (`drive`), the only scope that lets it see files it did not create. Use a dedicated Start folder if you want to keep it focused.
- **Large files:** previews are skipped above 80 MB, and downloads are held in memory first, so very large files may struggle on phones.
- **Offline:** the app shell loads offline, but file contents need a connection.
- **Pins** live in the browser's local storage, so they are per device.

## Files

`index.html` · `style.css` · `app.js` (UI, Drive client, demo backend) · `sw.js` (offline shell) · `manifest.webmanifest` + `icon.svg` (installable)
