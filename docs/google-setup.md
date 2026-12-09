# Google integrations setup (Sheets, Drive, Gmail, Calendar)

OminiFlow connects to Google in two ways:

| Method | Best for | How |
|---|---|---|
| **Sign in with Google** (OAuth) | Each user connects their own Google account | One OAuth client for the whole platform (this guide) |
| **Service account** | Server-to-server automations, Google Workspace domains | Paste a service-account JSON key into a credential; share sheets/folders with the service account's email |

## 1. Create the OAuth client (once, for the platform)

1. Open **Google Cloud Console** → create or select a project.
2. **APIs & Services → Library** → enable: **Google Sheets API**, **Google Drive API**, **Gmail API**, **Google Calendar API**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform):
   - User type **External** (or **Internal** for a Google Workspace-only app).
   - App name "OminiFlow AI", support email, your domain.
   - Scopes: add `.../auth/spreadsheets`, `.../auth/drive`, `.../auth/gmail.send`, `.../auth/gmail.readonly`, `.../auth/calendar`, plus `openid` and `email`.
   - While the app is in **Testing**, add the Google accounts that may connect under **Test users**.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**.
   - Authorized redirect URI: `https://<your-domain>/api/oauth/google/callback`
     (exactly your `APP_URL` + `/api/oauth/google/callback`; for local dev also add `http://localhost:3000/api/oauth/google/callback`).
5. Copy the **Client ID** and **Client secret**.

## 2. Configure OminiFlow

Set on **both** the `web` and `worker` services (the worker refreshes access tokens while running workflows):

```env
GOOGLE_CLIENT_ID=xxxxxxxx.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-xxxxxxxx
```

Redeploy. Users can now go to **Integrations → Google Sheets → Connect → Sign in with Google**, or click **+** next to a node's "Google account" field.

Workspaces can also use their **own** OAuth client: in the connect dialog open *Advanced: use my own Google OAuth client*.

## 3. Things to know

- **Testing mode tokens expire after 7 days.** Google expires refresh tokens issued to apps in *Testing* status after 7 days, so connections must be reconnected weekly. Publish the app (OAuth consent screen → *Publish app*) to remove the limit.
- **Verification.** `drive` and `gmail.readonly` are *restricted* scopes. A public production app that requests them must pass Google's OAuth verification (and a security assessment for restricted scopes). Until then only test users (max 100) can connect. Internal Workspace apps and service accounts don't need this.
- **Permissions are per service.** If a user unticks a service on Google's consent screen, OminiFlow saves the connection but marks that service "Not connected"; nodes for it fail with *"reconnect the Google credential with … enabled"*.
- **Access.** The connected account (or service account) must be able to open the file — share the sheet/folder with it.
- **Revoked access** (user removed the app at myaccount.google.com/permissions) shows as *"reconnect the credential"* — open the credential and click **Reconnect with Google**.

## Nodes

| Node | Operations |
|---|---|
| Google Sheets | Read rows, look up rows, append rows (auto-maps item fields to headers, writes headers to an empty sheet), update row (by match or row number), delete rows, clear range, create spreadsheet |
| Google Sheets: New Row (trigger) | Polls a sheet and emits rows added after activation |
| Google Drive | Search/list, upload (text or base64; optional conversion to Google Docs/Sheets), download (Google Docs exported to text/CSV/PDF/DOCX), create folder, copy, move, share (person or anyone with link), trash/delete |
| Google Drive: New File (trigger) | Polls a folder for new files |
| Gmail | Send (text/HTML, cc/bcc, reply-to, reply in thread, UTF-8 subjects incl. Tamil), search with Gmail syntax, get message (parsed from/to/subject/text/html/attachments) |
| Gmail: New Email (trigger) | Polls for new messages matching a Gmail search |
| Google Calendar | Create event (attendees, Google Meet link, timezone, all-day), list events, update, delete |
