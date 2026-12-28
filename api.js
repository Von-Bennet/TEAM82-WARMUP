/* ==========================================================================
   api.js — Zero-Lag Firebase Backend Adapter (Auth + Cloud Firestore)
   Eliminates redundant getDoc()/getDocs() round-trips before every write.
   Uses single atomic writeBatch/updateDoc calls for instant responsiveness.
   ========================================================================== */

import { initializeApp } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js";
import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  updateDoc,
  writeBatch,
  query,
  orderBy,
  serverTimestamp,
  increment,
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js";

import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

setPersistence(auth, browserLocalPersistence).catch(() => {});

function createError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function mapAuthError(err) {
  const code = err?.code || "";
  if (code === "auth/email-already-in-use") {
    return createError("DUPLICATE_EMAIL", "Account exists. Log in instead.");
  }
  if (
    code === "auth/invalid-credential" ||
    code === "auth/wrong-password" ||
    code === "auth/user-not-found"
  ) {
    return createError("INVALID_CREDS", "Wrong email or password.");
  }
  if (code === "auth/invalid-email") {
    return createError("VALIDATION", "Enter a valid email address.");
  }
  if (code === "auth/weak-password") {
    return createError("VALIDATION", "Password must be at least 6 characters.");
  }
  if (code === "auth/too-many-requests") {
    return createError("NETWORK", "Too many attempts. Please wait a moment and try again.");
  }
  return createError("NETWORK", err?.message || "Authentication failed. Please try again.");
}

function mapFirestoreError(err) {
  const code = err?.code || "";
  if (code === "unauthenticated") {
    return createError("UNAUTHORIZED", "Session expired. Log in to continue.");
  }
  if (code === "permission-denied" || code === "not-found") {
    return createError("NOT_FOUND", "List not found.");
  }
  return createError("NETWORK", "Couldn't save your change. Please try again.");
}

function requireUser() {
  const user = auth.currentUser;
  if (!user) throw createError("UNAUTHORIZED", "Session expired. Log in to continue.");
  return user;
}

const listsCol = (uid) => collection(db, "users", uid, "lists");
const listRef = (uid, listId) => doc(db, "users", uid, "lists", listId);
const itemsCol = (uid, listId) => collection(db, "users", uid, "lists", listId, "items");
const itemRef = (uid, listId, itemId) => doc(db, "users", uid, "lists", listId, "items", itemId);

function sortItems(items) {
  return items.slice().sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    return (a.order ?? 0) - (b.order ?? 0);
  });
}

function waitForInitialAuth() {
  return new Promise((resolve) => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      unsubscribe();
      resolve(user ? { id: user.uid, email: user.email } : null);
    });
  });
}

window.TodoAPI = {
  auth: {
    async getSession() {
      return waitForInitialAuth();
    },

    async signUp({ email, password }) {
      const cleanEmail = String(email || "").trim().toLowerCase();
      const rawPassword = String(password || "");
      if (!cleanEmail) throw createError("VALIDATION", "Email is required.");
      if (!rawPassword) throw createError("VALIDATION", "Password is required.");
      if (rawPassword.length < 6) {
        throw createError("VALIDATION", "Password must be at least 6 characters.");
      }
      try {
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, rawPassword);
        return { id: cred.user.uid, email: cred.user.email };
      } catch (err) {
        throw mapAuthError(err);
      }
    },

    async logIn({ email, password }) {
      const cleanEmail = String(email || "").trim().toLowerCase();
      const rawPassword = String(password || "");
      if (!cleanEmail) throw createError("VALIDATION", "Email is required.");
      if (!rawPassword) throw createError("VALIDATION", "Password is required.");
      try {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, rawPassword);
        return { id: cred.user.uid, email: cred.user.email };
      } catch (err) {
        throw mapAuthError(err);
      }
    },

    async logOut() {
      try {
        await signOut(auth);
        return true;
      } catch (err) {
        throw mapAuthError(err);
      }
    },

    async resetPassword(email) {
      const cleanEmail = String(email || "").trim().toLowerCase();
      if (!cleanEmail) throw createError("VALIDATION", "Enter your email address first.");
      try {
        await sendPasswordResetEmail(auth, cleanEmail);
        return true;
      } catch (err) {
        if (err?.code === "auth/invalid-email") {
          throw createError("VALIDATION", "Enter a valid email address.");
        }
        throw createError("NETWORK", "Couldn't send reset email. Please try again.");
      }
    },
  },

  lists: {
    async getAll() {
      const user = requireUser();
      try {
        const q = query(listsCol(user.uid), orderBy("order", "asc"));
        const snap = await getDocs(q);
        return snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            name: data.name || "Untitled",
            openCount: Number(data.openCount || 0),
            totalCount: Number(data.totalCount || 0),
          };
        });
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },

    async getById(listId) {
      const user = requireUser();
      try {
        // Parallel fetch: list doc + items collection in one round-trip
        const [lSnap, iSnap] = await Promise.all([
          getDoc(listRef(user.uid, listId)),
          getDocs(itemsCol(user.uid, listId)),
        ]);
        if (!lSnap.exists()) throw createError("NOT_FOUND", "List not found.");

        const items = sortItems(
          iSnap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              listId,
              userId: user.uid,
              text: data.text || "",
              done: Boolean(data.done),
              dueDate: data.dueDate || null,
              order: Number(data.order ?? 0),
            };
          })
        );
        const openCount = items.filter((it) => !it.done).length;
        const totalCount = items.length;
        const lData = lSnap.data();

        // Fire-and-forget count reconciliation if drifted
        if (lData.openCount !== openCount || lData.totalCount !== totalCount) {
          updateDoc(listRef(user.uid, listId), { openCount, totalCount }).catch(() => {});
        }

        return {
          list: { id: lSnap.id, name: lData.name || "Untitled", openCount, totalCount },
          items,
        };
      } catch (err) {
        if (err.code) throw err;
        throw mapFirestoreError(err);
      }
    },

    async create({ name, order = 0 }) {
      const user = requireUser();
      const cleanName = String(name || "").trim();
      if (!cleanName) throw createError("VALIDATION", "Name can't be empty");
      try {
        const ref = await addDoc(listsCol(user.uid), {
          name: cleanName,
          order: Number(order),
          openCount: 0,
          totalCount: 0,
          createdAt: serverTimestamp(),
        });
        return { id: ref.id, name: cleanName, openCount: 0, totalCount: 0 };
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },

    async rename(listId, { name }) {
      const user = requireUser();
      const cleanName = String(name || "").trim();
      if (!cleanName) throw createError("VALIDATION", "Name can't be empty");
      try {
        // Direct write — no extra getDoc() round-trip
        await updateDoc(listRef(user.uid, listId), { name: cleanName });
        return { id: listId, name: cleanName };
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },

    async remove(listId, knownItemIds = null) {
      const user = requireUser();
      try {
        const batch = writeBatch(db);
        if (Array.isArray(knownItemIds)) {
          knownItemIds.forEach((id) => batch.delete(itemRef(user.uid, listId, id)));
        } else {
          const iSnap = await getDocs(itemsCol(user.uid, listId));
          iSnap.docs.forEach((d) => batch.delete(d.ref));
        }
        batch.delete(listRef(user.uid, listId));
        await batch.commit();
        return true;
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },

    async restore(listData, itemsToRestore = []) {
      const user = requireUser();
      try {
        const batch = writeBatch(db);
        const openCount = itemsToRestore.filter((it) => !it.done).length;
        batch.set(listRef(user.uid, listData.id), {
          name: String(listData.name || "Untitled").trim() || "Untitled",
          order: Number(listData.order ?? 0),
          openCount,
          totalCount: itemsToRestore.length,
          createdAt: serverTimestamp(),
        });
        for (const it of itemsToRestore) {
          batch.set(itemRef(user.uid, listData.id, it.id), {
            text: String(it.text || "").trim() || "Untitled",
            done: Boolean(it.done),
            dueDate: it.dueDate || null,
            order: Number(it.order ?? 0),
            createdAt: serverTimestamp(),
          });
        }
        await batch.commit();
        return true;
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },
  },

  items: {
    async add(listId, { text, dueDate = null, order = 0 }) {
      const user = requireUser();
      const cleanText = String(text || "").trim();
      if (!cleanText) throw createError("VALIDATION", "Item can't be empty");
      try {
        // Single atomic batch — zero pre-reads
        const newDocRef = doc(itemsCol(user.uid, listId));
        const batch = writeBatch(db);
        batch.set(newDocRef, {
          text: cleanText,
          done: false,
          dueDate: dueDate || null,
          order: Number(order),
          createdAt: serverTimestamp(),
        });
        batch.update(listRef(user.uid, listId), {
          openCount: increment(1),
          totalCount: increment(1),
        });
        await batch.commit();

        return {
          id: newDocRef.id,
          listId,
          userId: user.uid,
          text: cleanText,
          done: false,
          dueDate: dueDate || null,
          order: Number(order),
        };
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },

    async update(listId, itemId, { text, dueDate }) {
      const user = requireUser();
      const cleanText = String(text || "").trim();
      if (!cleanText) throw createError("VALIDATION", "Item can't be empty");
      try {
        // Single updateDoc — zero pre-reads
        const updates = { text: cleanText };
        if (dueDate !== undefined) updates.dueDate = dueDate || null;
        await updateDoc(itemRef(user.uid, listId, itemId), updates);
        return { id: itemId, listId, text: cleanText, dueDate: dueDate || null };
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },

    async toggle(listId, itemId, done) {
      const user = requireUser();
      const nextDone = Boolean(done);
      try {
        // Single atomic batch — zero pre-reads
        const batch = writeBatch(db);
        batch.update(itemRef(user.uid, listId, itemId), { done: nextDone });
        batch.update(listRef(user.uid, listId), {
          openCount: increment(nextDone ? -1 : 1),
        });
        await batch.commit();
        return { id: itemId, listId, done: nextDone };
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },

    async remove(listId, itemId, wasDone = false) {
      const user = requireUser();
      try {
        // Single atomic batch — zero pre-reads
        const batch = writeBatch(db);
        batch.delete(itemRef(user.uid, listId, itemId));
        batch.update(listRef(user.uid, listId), {
          openCount: increment(wasDone ? 0 : -1),
          totalCount: increment(-1),
        });
        await batch.commit();
        return true;
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },

    async restoreMany(listId, itemsToRestore) {
      const user = requireUser();
      try {
        const batch = writeBatch(db);
        let openDelta = 0;
        let totalDelta = 0;
        for (const it of itemsToRestore) {
          batch.set(itemRef(user.uid, listId, it.id), {
            text: it.text || "",
            done: Boolean(it.done),
            dueDate: it.dueDate || null,
            order: Number(it.order ?? 0),
            createdAt: serverTimestamp(),
          });
          totalDelta += 1;
          if (!it.done) openDelta += 1;
        }
        if (totalDelta > 0) {
          batch.update(listRef(user.uid, listId), {
            openCount: increment(openDelta),
            totalCount: increment(totalDelta),
          });
        }
        await batch.commit();
        return true;
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },

    async reorder(listId, orderedOpenIds) {
      const user = requireUser();
      try {
        const batch = writeBatch(db);
        orderedOpenIds.forEach((id, index) => {
          batch.update(itemRef(user.uid, listId, id), { order: index });
        });
        await batch.commit();
        return true;
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },

    async clearCompleted(listId, completedIds = null) {
      const user = requireUser();
      try {
        const batch = writeBatch(db);
        let count = 0;
        if (Array.isArray(completedIds) && completedIds.length > 0) {
          completedIds.forEach((id) => batch.delete(itemRef(user.uid, listId, id)));
          count = completedIds.length;
        } else {
          const snap = await getDocs(itemsCol(user.uid, listId));
          snap.docs.forEach((d) => {
            if (d.data().done) {
              batch.delete(d.ref);
              count += 1;
            }
          });
        }
        if (count > 0) {
          batch.update(listRef(user.uid, listId), { totalCount: increment(-count) });
          await batch.commit();
        }
        return true;
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },
  },
};

window.dispatchEvent(new Event("todoapi:ready"));
