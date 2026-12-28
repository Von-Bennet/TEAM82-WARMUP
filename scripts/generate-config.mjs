import { writeFileSync } from "node:fs";

const required = [
  "FIREBASE_API_KEY",
  "FIREBASE_AUTH_DOMAIN",
  "FIREBASE_PROJECT_ID",
  "FIREBASE_STORAGE_BUCKET",
  "FIREBASE_MESSAGING_SENDER_ID",
  "FIREBASE_APP_ID",
];

const missing = required.filter((key) => !process.env[key]);
if (missing.length > 0) {
  console.error(
    `Missing required Netlify environment variables: ${missing.join(", ")}`
  );
  process.exit(1);
}

const content = `// Generated at build time from environment variables. Do not commit.
export const firebaseConfig = {
  apiKey: ${JSON.stringify(process.env.FIREBASE_API_KEY)},
  authDomain: ${JSON.stringify(process.env.FIREBASE_AUTH_DOMAIN)},
  projectId: ${JSON.stringify(process.env.FIREBASE_PROJECT_ID)},
  storageBucket: ${JSON.stringify(process.env.FIREBASE_STORAGE_BUCKET)},
  messagingSenderId: ${JSON.stringify(process.env.FIREBASE_MESSAGING_SENDER_ID)},
  appId: ${JSON.stringify(process.env.FIREBASE_APP_ID)},
};
`;

writeFileSync("firebase-config.js", content, "utf8");
console.log("Generated firebase-config.js successfully.");
