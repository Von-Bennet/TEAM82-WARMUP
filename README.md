# Tasks — To-Do List Web App (Firebase + Netlify)

A responsive, Apple HIG-styled To-Do list web app with user accounts, real-time cloud persistence via **Firebase Authentication** and **Cloud Firestore**, and zero-build hosting on **Netlify**.

## Stack

- **Frontend:** Vanilla HTML5, CSS3 (iOS system-grouped palette, light/dark mode, frosted glass blur, damped spring transitions, FLIP drag-to-reorder, swipe actions), and modular JavaScript.
- **Auth:** Firebase Authentication (Email/Password with persistent browser sessions).
- **Database:** Cloud Firestore (`users/{uid}/lists/{listId}/items/{itemId}` with strict per-user security rules).
- **Hosting:** Netlify (HTTPS, automatic SPA fallback, build-time config injection from environment variables).

## 1. Set Up Firebase

1. Go to [Firebase Console](https://console.firebase.google.com/) and create a new project.
2. Under **Build > Authentication > Sign-in method**, enable **Email/Password**.
3. Under **Build > Firestore Database**, click **Create database** (start in production mode).
4. Open the **Rules** tab in Firestore, paste the contents of `firestore.rules`, and click **Publish**.
5. Click the gear icon > **Project settings > General > Your apps > Web (`</>`)**, register a web app, and copy the `firebaseConfig` values.
6. (Optional for submission) Create a test account (`demo@example.com` / `password123`) under **Authentication > Users** or by signing up in the live app, and add one sample list with open and completed items.

## 2. Run Locally

1. Copy `firebase-config.example.js` to `firebase-config.js` and paste your Firebase web app values.
2. Serve the folder over HTTP (ES modules cannot load from `file://`):
   ```bash
   npx serve .
   # or with Python:
   python3 -m http.server 8000
   ```
3. Open `http://localhost:8000` (or the port printed by `serve`).

## 3. Deploy to Netlify

1. Push this folder to a GitHub/GitLab/Bitbucket repository (`firebase-config.js` is ignored by `.gitignore`).
2. In [Netlify](https://app.netlify.com/), click **Add new site > Import an existing project** and select your repo.
3. Netlify automatically detects `netlify.toml`:
   - **Build command:** `node scripts/generate-config.mjs`
   - **Publish directory:** `.`
4. Before clicking **Deploy**, go to **Site configuration > Environment variables** and add:
   - `FIREBASE_API_KEY`
   - `FIREBASE_AUTH_DOMAIN`
   - `FIREBASE_PROJECT_ID`
   - `FIREBASE_STORAGE_BUCKET`
   - `FIREBASE_MESSAGING_SENDER_ID`
   - `FIREBASE_APP_ID`
5. Click **Deploy site**.
6. **Important:** Copy your live Netlify domain (e.g. `your-app.netlify.app`) and add it in Firebase Console under **Authentication > Settings > Authorized domains**.

## Known Notes

- Native haptic feedback uses `navigator.vibrate`, which works on supported mobile browsers (Android Chrome). On iOS Safari/WKWebView wrappers, bridge `window.TodoHaptics` to native `Haptics` APIs.
- Firestore enforces `users/{uid}` ownership on every read/write, so editing IDs or requests cannot access another user's data.
