# Personal Apps Script test deployment

Share source code only. Each user forks or independently copies the repository into their own GitHub account, creates their own Apps Script project and authorizes clasp with their own Google account. A branch in a shared repository is not a secret boundary. Forks do not inherit upstream Actions secrets. Never use another user's project, deployment, credentials or data spreadsheet. Anyone who can change authorized workflow code may be able to extract its secrets; grant write access only to trusted people.

## One-time configuration in your own repository

1. Prefer a dedicated Google test account with synthetic messages. A second script project under the same account still accesses the same Gmail mailbox.
2. Enable the Apps Script API, sign in with clasp locally, create a standalone test project and push reviewed code. Run setup, create an owner-only web app (Execute as me / Only myself), and save your own Private list before indexing.
3. Create the environment **apps-script-test** in your repository Settings > Environments. Restrict it to the branches **main** and **review/\*** and add yourself as required reviewer. If restrictions are unavailable, use a repository under your exclusive control or deploy locally.
4. Add these environment secrets: CLASPRC_JSON (a .clasprc.json holding exactly one login, named `default`, for the account that owns the project; never a file with several accounts' logins) and SCRIPT_ID (the project ID). Never send these in chat, issue text, code or logs.
5. Under Settings > Secrets and variables > Actions > Variables add CLASP_DEPLOY_ENABLED=true and CLASP_DEPLOY_REPOSITORY=YOUR_OWNER/YOUR_REPOSITORY. Without matching explicit opt-in settings, the deployment job is skipped. These are not substitutes for access control.
6. Merge the workflow into your default branch to enable workflow_dispatch. Then Actions > Apps Script push to test link > Run workflow, pick main or a review/ branch, and approve the run. The workflow runs synthetic tests, installs pinned clasp, writes temporary credential/config files, runs `clasp push` and deletes the files. It only updates the project's code (the /dev test link); it never creates or updates a published deployment. Publishing stays a separate, local step. No push happens on git push or pull requests.
7. Test the URL and test mailbox. CI success alone does not prove deployment works.

To disable: set CLASP_DEPLOY_ENABLED=false, remove your secrets and revoke authorization if no longer needed. If a credential leaks, revoke it immediately; removing the commit alone is insufficient. OAuth tokens can expire or be revoked. Never enable shell tracing or print credentials. Local deployment remains an option, with no GitHub secrets.

## Private runtime data

Mail indexes, protection lists, contact data, personal rules, samples and history remain in the user's private Google Drive/Apps Script installation. Do not export them to GitHub, CI, logs, artifacts, public PRs or coding-agent instructions. GitHub deployment transports code and a manifest, not runtime configuration. See [personalization workflow](personalization.md).
