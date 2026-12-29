# status.herrhebeler.de

Shows whether herrhebeler.de works. It is hosted here at GitHub Pages, so it still works when the website doesn't.

- A watcher on the server (`code/status` in the website's repo) checks every service four times a second and keeps the list of outages.
- The page asks that watcher directly. No answer means the server is down.
- Every few minutes `check.js` runs here as a GitHub Action, looks at the website from outside, and copies the list to the branch `data`. The page uses that copy when the server is gone.
