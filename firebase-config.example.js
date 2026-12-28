// Copy this file to firebase-config.js for local development.
// Do NOT commit firebase-config.js to Git (it is ignored in .gitignore).
// On Netlify, scripts/generate-config.mjs generates this file from environment variables.

export const firebaseConfig = {
  apiKey: "YOUR_FIREBASE_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.firebasestorage.app",
  messagingSenderId: "YOUR_MESSAGING_SENDER_ID",
  appId: "YOUR_APP_ID",
};
