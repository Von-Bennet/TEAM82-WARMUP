/* ==========================================================================
   api.js — Real Firebase Backend Adapter (Auth + Cloud Firestore)
   Uses official Firebase JS SDK v11 via HTTPS ESM CDN (zero npm build needed).
   Exposes the exact same window.TodoAPI contract expected by app.js.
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
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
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

// Keep user signed in across refreshes until logout or expiration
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
  if (!user) {
    throw createError("UNAUTHORIZED", "Session expired. Log in to continue.");
  }
  return user;
}

function listsCol(uid) {
  return collection(db, "users", uid, "lists");
}

function listRef(uid, listId) {
  return doc(db, "users", uid, "lists", listId);
}

function itemsCol(uid, listId) {
  return collection(db, "users", uid, "lists", listId, "items");
}

function itemRef(uid, listId, itemId) {
  return doc(db, "users", uid, "lists", listId, "items", itemId);
}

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
        const [lSnap, iSnap] = await Promise.all([
          getDoc(listRef(user.uid, listId)),
          getDocs(itemsCol(user.uid, listId)),
        ]);
        if (!lSnap.exists()) {
          throw createError("NOT_FOUND", "List not found.");
        }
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

        // Keep denormalized counts accurate if they ever drift
        const lData = lSnap.data();
        if (lData.openCount !== openCount || lData.totalCount !== totalCount) {
          updateDoc(listRef(user.uid, listId), { openCount, totalCount }).catch(() => {});
        }

        return {
          list: {
            id: lSnap.id,
            name: lData.name || "Untitled",
            openCount,
            totalCount,
          },
          items,
        };
      } catch (err) {
        if (err.code) throw err;
        throw mapFirestoreError(err);
      }
    },

    async create({ name }) {
      const user = requireUser();
      const cleanName = String(name || "").trim();
      if (!cleanName) throw createError("VALIDATION", "Name can't be empty");

      try {
        const existing = await getDocs(listsCol(user.uid));
        const ref = await addDoc(listsCol(user.uid), {
          name: cleanName,
          order: existing.size,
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
        const ref = listRef(user.uid, listId);
        const snap = await getDoc(ref);
        if (!snap.exists()) throw createError("NOT_FOUND", "List not found.");
        await updateDoc(ref, { name: cleanName });
        const data = snap.data();
        return {
          id: listId,
          name: cleanName,
          openCount: Number(data.openCount || 0),
          totalCount: Number(data.totalCount || 0),
        };
      } catch (err) {
        if (err.code) throw err;
        throw mapFirestoreError(err);
      }
    },

    async remove(listId) {
      const user = requireUser();
      try {
        const lRef = listRef(user.uid, listId);
        const lSnap = await getDoc(lRef);
        if (!lSnap.exists()) throw createError("NOT_FOUND", "List not found.");

        const iSnap = await getDocs(itemsCol(user.uid, listId));
        const batch = writeBatch(db);
        iSnap.docs.forEach((d) => batch.delete(d.ref));
        batch.delete(lRef);
        await batch.commit();
        return true;
      } catch (err) {
        if (err.code) throw err;
        throw mapFirestoreError(err);
      }
    },
  },

  items: {
    async add(listId, { text, dueDate = null }) {
      const user = requireUser();
      const cleanText = String(text || "").trim();
      if (!cleanText) throw createError("VALIDATION", "Item can't be empty");

      try {
        const lSnap = await getDoc(listRef(user.uid, listId));
        if (!lSnap.exists()) throw createError("NOT_FOUND", "List not found.");

        const existingItems = await getDocs(itemsCol(user.uid, listId));
        const openCount = existingItems.docs.filter((d) => !d.data().done).length;

        const newDocRef = doc(itemsCol(user.uid, listId));
        const payload = {
          text: cleanText,
          done: false,
          dueDate: dueDate || null,
          order: openCount,
          createdAt: serverTimestamp(),
        };

        const batch = writeBatch(db);
        batch.set(newDocRef, payload);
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
          order: openCount,
        };
      } catch (err) {
        if (err.code) throw err;
        throw mapFirestoreError(err);
      }
    },

    async update(listId, itemId, { text, dueDate }) {
      const user = requireUser();
      const cleanText = String(text || "").trim();
      if (!cleanText) throw createError("VALIDATION", "Item can't be empty");

      try {
        const ref = itemRef(user.uid, listId, itemId);
        const snap = await getDoc(ref);
        if (!snap.exists()) throw createError("NOT_FOUND", "Item not found.");

        const updates = { text: cleanText };
        if (dueDate !== undefined) updates.dueDate = dueDate || null;
        await updateDoc(ref, updates);

        const data = snap.data();
        return {
          id: itemId,
          listId,
          userId: user.uid,
          text: cleanText,
          done: Boolean(data.done),
          dueDate: dueDate !== undefined ? dueDate || null : data.dueDate || null,
          order: Number(data.order ?? 0),
        };
      } catch (err) {
        if (err.code) throw err;
        throw mapFirestoreError(err);
      }
    },

    async toggle(listId, itemId, done) {
      const user = requireUser();
      try {
        const ref = itemRef(user.uid, listId, itemId);
        const snap = await getDoc(ref);
        if (!snap.exists()) throw createError("NOT_FOUND", "Item not found.");

        const prevDone = Boolean(snap.data().done);
        const nextDone = Boolean(done);
        if (prevDone === nextDone) {
          const data = snap.data();
          return {
            id: itemId,
            listId,
            userId: user.uid,
            text: data.text || "",
            done: nextDone,
            dueDate: data.dueDate || null,
            order: Number(data.order ?? 0),
          };
        }

        const batch = writeBatch(db);
        batch.update(ref, { done: nextDone });
        batch.update(listRef(user.uid, listId), {
          openCount: increment(nextDone ? -1 : 1),
        });
        await batch.commit();

        const data = snap.data();
        return {
          id: itemId,
          listId,
          userId: user.uid,
          text: data.text || "",
          done: nextDone,
          dueDate: data.dueDate || null,
          order: Number(data.order ?? 0),
        };
      } catch (err) {
        if (err.code) throw err;
        throw mapFirestoreError(err);
      }
    },

    async remove(listId, itemId) {
      const user = requireUser();
      try {
        const ref = itemRef(user.uid, listId, itemId);
        const snap = await getDoc(ref);
        if (!snap.exists()) throw createError("NOT_FOUND", "Item not found.");

        const data = snap.data();
        const batch = writeBatch(db);
        batch.delete(ref);
        batch.update(listRef(user.uid, listId), {
          openCount: increment(data.done ? 0 : -1),
          totalCount: increment(-1),
        });
        await batch.commit();

        return {
          id: itemId,
          listId,
          userId: user.uid,
          text: data.text || "",
          done: Boolean(data.done),
          dueDate: data.dueDate || null,
          order: Number(data.order ?? 0),
        };
      } catch (err) {
        if (err.code) throw err;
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
          const ref = itemRef(user.uid, listId, it.id);
          batch.set(ref, {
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

        const snap = await getDocs(itemsCol(user.uid, listId));
        return sortItems(
          snap.docs.map((d) => {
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

    async clearCompleted(listId) {
      const user = requireUser();
      try {
        const snap = await getDocs(itemsCol(user.uid, listId));
        const completedDocs = snap.docs.filter((d) => Boolean(d.data().done));
        if (completedDocs.length === 0) return [];

        const batch = writeBatch(db);
        const removed = completedDocs.map((d) => {
          batch.delete(d.ref);
          const data = d.data();
          return {
            id: d.id,
            listId,
            userId: user.uid,
            text: data.text || "",
            done: true,
            dueDate: data.dueDate || null,
            order: Number(data.order ?? 0),
          };
        });
        batch.update(listRef(user.uid, listId), {
          totalCount: increment(-completedDocs.length),
        });
        await batch.commit();
        return removed;
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },
  },
};

// Notify app.js that Firebase API module finished initializing
window.dispatchEvent(new Event("todoapi:ready"));
