# Gmail Manager

A personal Gmail clean-up tool that runs as a Google Apps Script web app in your own Google account.

- **Index:** copies the metadata of your emails (sender, recipients, subject, date, labels and the first ~200 characters) into a Google Sheet in your Drive. Never full bodies.
- **Clean up:** find emails by sender, age, category, newsletters or events, then archive, mark as read, label, trash or unsubscribe.
- **Triage:** suggests what can be archived, with reasons, and keeps what may still matter (open invoices, deadlines, account access).
- **Organize, Insights, History:** sort senders into labels, see statistics, and undo any action except unsubscribing.
- **Private list:** senders, domains or labels the app never reads or changes. They are left out of the Gmail search itself.

Works with English, German and Spanish mail. The user interface is in English.

## Safety

- Every action shows a preview and asks for confirmation, and can be undone from History.
- Nothing is ever deleted permanently: Trash only. Gmail empties Trash after 30 days.
- Starred mail is protected unless you choose to include it.
- Actions pause when the index may be out of date, until it has been compared with Gmail.
- The app runs only as you, and only you can open it.

## Setup

You need Node.js and [clasp](https://github.com/google/clasp).

1. Turn on the Google Apps Script API at <https://script.google.com/home/usersettings>.
2. Sign in and create a project from this folder:

   ```bash
   clasp login
   clasp create-script --type standalone --title "Gmail Manager"
   clasp push
   ```

3. In the Apps Script editor, run `setup` once and approve the permissions. Google will warn that the app is unverified, because it is your own.
4. Open the web app: **Deploy → Test deployments**, or create a deployment.
5. Save your Private list, which may be empty. Indexing starts then and runs in the background, about 250 emails a minute.

Use a browser window where only that Google account is signed in. Apps Script web apps often fail when several accounts are signed in.

## Tests

```bash
node tests/server.test.js
python3 tests/build_ui.py <folder>
```

The first runs the server code against a fake mailbox. The second builds the page with made-up emails, to open in a browser.

## Notes

- Script time zone: `appsscript.json` sets Europe/Berlin. Change it to yours.
- Gmail allows about 6,000 quota units per minute per user. Indexing is tuned to stay within that.
- Personal project, provided as is.


## Your data stays in your installation

The public repository contains reusable source code, generic defaults and synthetic examples only. Each user configures their own Google account, private sheet and rules; no personal mailbox data or policies are bundled. See [personalization workflow](docs/personalization.md) and [secure personal deployment](docs/test-deployment.md). Optional cloud deployment requires a separate owned repository/fork, explicit opt-in and that user's own credentials.
