/* ==========================================================================
   app.js — Tasks Frontend Controller (iOS Spring Physics, FLIP, Swipe, Haptics)
   Talks exclusively to window.TodoAPI so the backend can be wired in later.
   ========================================================================== */

(function () {
  "use strict";

  const THEME_STORAGE_KEY = "tasks_theme_pref_v1";
  const UNDO_DURATION_MS = 5000;
  const COMPLETE_DELAY_MS = 400;
  const SWIPE_COMPLETE_THRESHOLD = 92;
  const SWIPE_ACTIONS_WIDTH = 148;
  const SPRING_CURVE = "cubic-bezier(0.22, 1.0, 0.36, 1.0)";

  // ========================================================================
  // Native Haptic Feedback Helper (Safe no-op on unsupported desktop browsers)
  // On iOS native wrappers (Capacitor/WKWebView), bridge these methods directly.
  // ========================================================================

  function vibrate(pattern) {
    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate(pattern);
      }
    } catch (_) {
      // Ignore quietly when blocked or unsupported
    }
  }

  const haptics = {
    light: () => vibrate(10),
    medium: () => vibrate(22),
    success: () => vibrate([12, 40, 18]),
    warning: () => vibrate([24, 34, 24]),
  };
  window.TodoHaptics = haptics;

  const state = {
    user: null,
    authMode: "login", // 'login' | 'signup'
    intendedListId: null,
    lists: [],
    activeListId: null,
    activeListNotFound: false,
    items: [],
    filter: "all", // 'all' | 'open' | 'done'
    editingItemId: null,
    listModalMode: "create", // 'create' | 'rename'
    mobilePane: "lists", // 'lists' | 'detail'
    themePref: "system", // 'system' | 'light' | 'dark'
    draggedItemId: null,
    newlyAddedId: null,
    openSwipeId: null,
  };

  let undoTimer = null;
  let activeToastEl = null;

  const $ = (id) => document.getElementById(id);

  // Icons (SF-Symbols-inspired minimal inline SVGs)
  const ICONS = {
    sun: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path></svg>`,
    moon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>`,
    auto: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"></circle><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" stroke="none"></path></svg>`,
    checkDraw: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path class="check-path" d="M5.5 12.8l4.1 4.1 8.9-9.1"></path></svg>`,
    checkSimple: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`,
    chevronRight: `<svg class="list-nav-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>`,
    drag: `<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.5"></circle><circle cx="15" cy="6" r="1.5"></circle><circle cx="9" cy="12" r="1.5"></circle><circle cx="15" cy="12" r="1.5"></circle><circle cx="9" cy="18" r="1.5"></circle><circle cx="15" cy="18" r="1.5"></circle></svg>`,
    calendar: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2.5"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>`,
    edit: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>`,
    trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path></svg>`,
  };

  // ========================================================================
  // Sheet Background Scale-Down Sync (0.95)
  // ========================================================================

  function syncSheetOpenState() {
    const anyOpen =
      !$("list-modal").classList.contains("hidden") ||
      !$("task-sheet-modal").classList.contains("hidden") ||
      !$("confirm-modal").classList.contains("hidden") ||
      !$("themes-modal").classList.contains("hidden");
    document.body.classList.toggle("sheet-open", anyOpen);
  }

  // ========================================================================
  // Light mode only (Apple system-grouped aesthetic)
  function loadThemePref() {
    document.documentElement.setAttribute("data-theme", "light");
  }

  // Instant List Items Cache (in-memory + localStorage for 0ms list opens)
  const itemsCache = new Map();
  let activeOpenSeq = 0;

  function cacheKeyForUser(uid) {
    return `tasks_items_cache_v1_${uid}`;
  }

  function hydrateItemsCache(uid) {
    itemsCache.clear();
    if (!uid) return;
    try {
      const raw = localStorage.getItem(cacheKeyForUser(uid));
      if (!raw) return;
      const obj = JSON.parse(raw);
      Object.entries(obj).forEach(([listId, listItems]) => {
        if (Array.isArray(listItems)) itemsCache.set(listId, listItems);
      });
    } catch (_) {}
  }

  function persistItemsCache() {
    if (!state.user?.id) return;
    try {
      const obj = {};
      itemsCache.forEach((val, key) => {
        obj[key] = val;
      });
      localStorage.setItem(cacheKeyForUser(state.user.id), JSON.stringify(obj));
    } catch (_) {}
  }

  function updateCacheForList(listId, items) {
    if (!listId) return;
    itemsCache.set(listId, items.map((it) => ({ ...it })));
    persistItemsCache();
  }

  // ========================================================================
  // Segmented Control Sliding Thumb
  // ========================================================================

  function updateSegmentedThumb(container, thumbEl) {
    if (!container || !thumbEl) return;
    const activeBtn = container.querySelector(".segmented-btn.active");
    if (!activeBtn) return;
    const buttons = Array.from(container.querySelectorAll(".segmented-btn"));
    const index = buttons.indexOf(activeBtn);
    const widthPct = 100 / buttons.length;
    thumbEl.style.width = `calc(${widthPct}% - ${6 / buttons.length}px)`;
    thumbEl.style.transform = `translateX(${index * 100}%)`;
  }

  // ========================================================================
  // Date Helpers
  // ========================================================================

  function isoOffset(days) {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + days);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function todayISO() {
    return isoOffset(0);
  }

  function isOverdue(dueDate, isDone) {
    if (!dueDate || isDone) return false;
    return dueDate < todayISO();
  }

  function formatDueDate(dueDate, isDone) {
    if (!dueDate) return "";
    const today = todayISO();
    const [y, m, d] = dueDate.split("-").map(Number);
    const dateObj = new Date(y, m - 1, d);
    const short = dateObj.toLocaleDateString(undefined, { month: "short", day: "numeric" });

    if (dueDate === today) return "Today";
    if (!isDone && dueDate < today) return `Overdue · ${short}`;
    if (dueDate === isoOffset(1)) return "Tomorrow";
    return short;
  }

  // ========================================================================
  // Toast & Undo System
  // ========================================================================

  function clearToast() {
    if (undoTimer) {
      clearTimeout(undoTimer);
      undoTimer = null;
    }
    if (activeToastEl) {
      activeToastEl.remove();
      activeToastEl = null;
    }
  }

  function showToast(message, options = {}) {
    clearToast();
    const container = $("toast-container");
    const el = document.createElement("div");
    el.className = `toast${options.type === "error" ? " toast-error" : ""}`;
    el.setAttribute("role", options.type === "error" ? "alert" : "status");

    const textSpan = document.createElement("span");
    textSpan.textContent = message;
    el.appendChild(textSpan);

    if (typeof options.onUndo === "function") {
      const undoBtn = document.createElement("button");
      undoBtn.type = "button";
      undoBtn.className = "toast-undo-btn";
      undoBtn.textContent = "Undo";
      undoBtn.addEventListener("click", () => {
        haptics.light();
        const handler = options.onUndo;
        clearToast();
        handler();
      });
      el.appendChild(undoBtn);
    }

    container.appendChild(el);
    activeToastEl = el;

    undoTimer = setTimeout(() => {
      clearToast();
    }, options.duration || UNDO_DURATION_MS);
  }

  // ========================================================================
  // Error Handling (Flowchart Section 3)
  // ========================================================================

  function handleSessionExpired() {
    if (state.activeListId && !state.activeListNotFound) {
      state.intendedListId = state.activeListId;
    }
    state.user = null;
    state.lists = [];
    state.items = [];
    state.activeListId = null;
    state.editingItemId = null;
    closeAccountMenu();
    closeListModal();
    closeTaskSheet();
    closeConfirmModal();
    showAuthView({ sessionExpired: true });
  }

  // ========================================================================
  // Auth View Logic
  // ========================================================================

  function showAuthView({ sessionExpired = false } = {}) {
    $("workspace-view").classList.add("hidden");
    $("auth-view").classList.remove("hidden");

    const banner = $("auth-session-banner");
    banner.classList.toggle("hidden", !sessionExpired);

    clearAuthErrors();
    setAuthMode(state.authMode);
    requestAnimationFrame(() => {
      updateSegmentedThumb(document.querySelector(".auth-mode-toggle"), $("auth-segmented-thumb"));
      const emailEl = $("auth-email");
      if (emailEl && !emailEl.value) emailEl.focus();
    });
  }

  function setAuthMode(mode) {
    state.authMode = mode;
    document.querySelectorAll(".auth-mode-toggle .segmented-btn").forEach((btn) => {
      const isActive = btn.dataset.mode === mode;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", String(isActive));
    });
    updateSegmentedThumb(document.querySelector(".auth-mode-toggle"), $("auth-segmented-thumb"));

    const submitLabel = $("auth-submit-btn").querySelector(".btn-label");
    submitLabel.textContent = mode === "signup" ? "Sign Up" : "Log In";
    const subtitleEl = $("auth-subtitle");
    if (subtitleEl) {
      subtitleEl.textContent =
        mode === "signup"
          ? "Create your account to manage your tasks and lists."
          : "Join us or log in to manage your tasks and lists.";
    }
    const optionsRow = $("auth-options-row");
    if (optionsRow) {
      optionsRow.classList.toggle("hidden", mode === "signup");
    }
    $("auth-password").setAttribute(
      "autocomplete",
      mode === "signup" ? "new-password" : "current-password"
    );
    const confirmGroup = $("confirm-password-group");
    if (confirmGroup) {
      confirmGroup.classList.toggle("hidden", mode !== "signup");
      if (mode !== "signup") $("auth-confirm-password").value = "";
    }
    clearAuthErrors();
  }

  function clearAuthErrors() {
    $("auth-email").classList.remove("input-invalid");
    $("auth-password").classList.remove("input-invalid");
    $("auth-confirm-password").classList.remove("input-invalid");
    $("auth-email-error").classList.add("hidden");
    $("auth-password-error").classList.add("hidden");
    $("auth-confirm-password-error").classList.add("hidden");
    $("auth-form-error").classList.add("hidden");
    $("auth-switch-shortcut").classList.add("hidden");
  }

  function showAuthFieldError(field, message) {
    const input = $(`auth-${field}`);
    const errEl = $(`auth-${field}-error`);
    input.classList.add("input-invalid");
    errEl.textContent = message;
    errEl.classList.remove("hidden");
  }

  function setAuthLoading(loading) {
    const btn = $("auth-submit-btn");
    btn.disabled = loading;
    btn.querySelector(".btn-spinner").classList.toggle("hidden", !loading);
    btn.querySelector(".btn-label").classList.toggle("hidden", loading);
    const arrow = btn.querySelector(".btn-arrow");
    if (arrow) arrow.classList.toggle("hidden", loading);
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    clearAuthErrors();

    const email = $("auth-email").value.trim();
    try {
      const rememberCb = $("auth-remember");
      if (rememberCb && rememberCb.checked && email) {
        localStorage.setItem("tasks_remembered_email", email);
      } else if (rememberCb && !rememberCb.checked) {
        localStorage.removeItem("tasks_remembered_email");
      }
    } catch (_) {}
    const password = $("auth-password").value;
    let hasError = false;

    if (!email) {
      showAuthFieldError("email", "Email is required.");
      hasError = true;
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showAuthFieldError("email", "Enter a valid email address.");
      hasError = true;
    }

    if (!password) {
      showAuthFieldError("password", "Password is required.");
      hasError = true;
    } else if (state.authMode === "signup" && password.length < 6) {
      showAuthFieldError("password", "Password must be at least 6 characters.");
      hasError = true;
    }

    if (state.authMode === "signup") {
      const confirmPassword = $("auth-confirm-password").value;
      if (!confirmPassword) {
        showAuthFieldError("confirm-password", "Please confirm your password.");
        hasError = true;
      } else if (confirmPassword !== password) {
        showAuthFieldError("confirm-password", "Passwords do not match.");
        hasError = true;
      }
    }

    if (hasError) {
      haptics.warning();
      return;
    }

    setAuthLoading(true);
    try {
      const user =
        state.authMode === "signup"
          ? await window.TodoAPI.auth.signUp({ email, password })
          : await window.TodoAPI.auth.logIn({ email, password });

      haptics.success();
      state.user = user;
      $("auth-password").value = "";
      $("auth-confirm-password").value = "";
      $("auth-session-banner").classList.add("hidden");
      await enterWorkspace();
    } catch (err) {
      haptics.warning();
      const formErr = $("auth-form-error");
      const formErrText = $("auth-form-error-text");
      const shortcut = $("auth-switch-shortcut");

      formErrText.textContent = err.message || "Authentication failed.";
      formErr.classList.remove("hidden");

      if (err.code === "DUPLICATE_EMAIL") {
        shortcut.textContent = "Log in";
        shortcut.classList.remove("hidden");
      }
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleLogOut() {
    haptics.light();
    closeAccountMenu();
    clearToast();
    try {
      await window.TodoAPI.auth.logOut();
    } finally {
      if (state.user?.id) {
        try { localStorage.removeItem(cacheKeyForUser(state.user.id)); } catch (_) {}
      }
      itemsCache.clear();
      state.user = null;
      state.lists = [];
      state.items = [];
      state.activeListId = null;
      state.intendedListId = null;
      state.activeListNotFound = false;
      state.editingItemId = null;
      showAuthView();
    }
  }

  // ========================================================================
  // Workspace Loading & Navigation
  // ========================================================================

  async function enterWorkspace() {
    $("auth-view").classList.add("hidden");
    $("workspace-view").classList.remove("hidden");

    const email = state.user?.email || "";
    const initial = (email.charAt(0) || "U").toUpperCase();
    $("account-email").textContent = email;
    $("account-avatar").textContent = initial;
    if ($("mobile-account-btn")) $("mobile-account-btn").textContent = initial;
    if ($("mobile-account-email")) $("mobile-account-email").textContent = email;
    hydrateItemsCache(state.user?.id);

    await loadLists();

    const targetId = state.intendedListId;
    state.intendedListId = null;

    if (targetId) {
      await openList(targetId, { showDetailOnMobile: true });
    } else if (state.lists.length > 0) {
      if (window.innerWidth >= 768) {
        await openList(state.lists[0].id, { showDetailOnMobile: false });
      } else {
        state.activeListId = null;
        state.mobilePane = "lists";
        renderWorkspace();
      }
    } else {
      state.activeListId = null;
      state.activeListNotFound = false;
      renderWorkspace();
    }
  }

  async function loadLists() {
    try {
      state.lists = await window.TodoAPI.lists.getAll();
    } catch (err) {
      if (err.code === "UNAUTHORIZED") handleSessionExpired();
      else showToast(err.message || "Couldn't load lists.", { type: "error" });
    }
  }

  function renderLoadingSkeleton() {
    const ul = $("items-ul");
    const emptyEl = $("items-empty-state");
    emptyEl.classList.add("hidden");
    ul.innerHTML = `<li class="skeleton-card"></li><li class="skeleton-card"></li><li class="skeleton-card"></li>`;
  }

  async function openList(listId, { showDetailOnMobile = true } = {}) {
    const seq = ++activeOpenSeq;
    state.editingItemId = null;
    state.openSwipeId = null;
    state.activeListId = listId;
    state.activeListNotFound = false;
    state.filter = "all";

    if (showDetailOnMobile) {
      state.mobilePane = "detail";
    }

    const detailPane = $("detail-pane");
    if (detailPane) detailPane.scrollTop = 0;
    $("sticky-nav").classList.remove("is-scrolled");

    // 1. Render INSTANTLY (0ms): show cached items if available, else skeleton shimmer
    const cached = itemsCache.get(listId);
    if (cached) {
      state.items = cached.map((it) => ({ ...it }));
      renderWorkspace();
    } else {
      state.items = [];
      renderWorkspace();
      renderLoadingSkeleton();
    }

    requestAnimationFrame(() => {
      updateSegmentedThumb(document.querySelector(".filter-control"), $("filter-segmented-thumb"));
    });

    // 2. Revalidate from Firestore silently in the background
    try {
      const { list, items } = await window.TodoAPI.lists.getById(listId);
      if (seq !== activeOpenSeq) return; // User already tapped another list

      state.items = items;
      updateCacheForList(listId, items);
      const idx = state.lists.findIndex((l) => l.id === list.id);
      if (idx !== -1) state.lists[idx] = list;
      state.activeListNotFound = false;
      renderWorkspace();
    } catch (err) {
      if (seq !== activeOpenSeq) return;
      if (err.code === "UNAUTHORIZED") {
        state.intendedListId = listId;
        handleSessionExpired();
        return;
      }
      if (err.code === "NOT_FOUND") {
        itemsCache.delete(listId);
        persistItemsCache();
        state.items = [];
        state.activeListNotFound = true;
        renderWorkspace();
      } else if (!cached) {
        showToast(err.message || "Couldn't open list.", { type: "error" });
        renderWorkspace();
      }
    }
  }

  function sortItemsLocally(items) {
    return items.slice().sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      return (a.order ?? 0) - (b.order ?? 0);
    });
  }

  function syncActiveListOpenCount() {
    if (!state.activeListId || state.activeListNotFound) return;
    const openCount = state.items.filter((it) => !it.done).length;
    const listObj = state.lists.find((l) => l.id === state.activeListId);
    if (listObj) {
      listObj.openCount = openCount;
      listObj.totalCount = state.items.length;
    }
    updateCacheForList(state.activeListId, state.items);
  }

  // ========================================================================
  // FLIP Animation Helper (First, Last, Invert, Play)
  // ========================================================================

  function runWithFLIP(containerEl, mutateDOM) {
    const children = Array.from(containerEl.querySelectorAll(".item-swipe-shell"));
    const firstRects = new Map();
    children.forEach((el) => {
      firstRects.set(el.dataset.itemId, el.getBoundingClientRect());
    });

    mutateDOM();

    const nextChildren = Array.from(containerEl.querySelectorAll(".item-swipe-shell"));
    nextChildren.forEach((el) => {
      const id = el.dataset.itemId;
      const first = firstRects.get(id);
      if (!first) return;
      const last = el.getBoundingClientRect();
      const dy = first.top - last.top;
      if (Math.abs(dy) < 1) return;

      el.style.transition = "none";
      el.style.transform = `translateY(${dy}px)`;
      el.getBoundingClientRect(); // force layout
      el.style.transition = `transform 360ms ${SPRING_CURVE}`;
      el.style.transform = "translateY(0)";
    });
  }

  // ========================================================================
  // Rendering
  // ========================================================================

  function renderWorkspace() {
    $("workspace-view").setAttribute("data-mobile-pane", state.mobilePane);
    renderSidebar();
    renderDetailPane();
  }

  function renderSidebar() {
    const ul = $("lists-ul");
    const empty = $("sidebar-empty-state");
    ul.innerHTML = "";

    if (state.lists.length === 0) {
      empty.classList.remove("hidden");
      return;
    }
    empty.classList.add("hidden");

    for (const list of state.lists) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `list-nav-btn${list.id === state.activeListId && !state.activeListNotFound ? " active" : ""}`;
      btn.dataset.listId = list.id;

      const nameSpan = document.createElement("span");
      nameSpan.className = "list-nav-name";
      nameSpan.textContent = list.name;

      const rightSpan = document.createElement("span");
      rightSpan.className = "list-nav-right";

      const countSpan = document.createElement("span");
      countSpan.className = "list-nav-count";
      countSpan.textContent = String(list.openCount);
      countSpan.setAttribute("aria-label", `${list.openCount} open`);

      rightSpan.appendChild(countSpan);
      rightSpan.insertAdjacentHTML("beforeend", ICONS.chevronRight);

      btn.appendChild(nameSpan);
      btn.appendChild(rightSpan);
      btn.addEventListener("mouseenter", () => {
        if (!itemsCache.has(list.id) && window.TodoAPI) {
          window.TodoAPI.lists.getById(list.id)
            .then(({ items }) => updateCacheForList(list.id, items))
            .catch(() => {});
        }
      });
      btn.addEventListener("click", () => {
        haptics.light();
        openList(list.id, { showDetailOnMobile: true });
      });

      li.appendChild(btn);
      ul.appendChild(li);
    }
  }

  function renderDetailPane() {
    const noListsEl = $("no-lists-empty");
    const notFoundEl = $("list-not-found");
    const contentEl = $("list-content");
    const dockEl = $("quick-add-dock");
    const renameBtn = $("rename-list-btn");
    const deleteBtn = $("delete-list-btn");

    noListsEl.classList.add("hidden");
    notFoundEl.classList.add("hidden");
    contentEl.classList.add("hidden");
    dockEl.classList.add("hidden");

    if (state.activeListNotFound) {
      notFoundEl.classList.remove("hidden");
      $("sticky-nav-title").textContent = "Not Found";
      renameBtn.classList.add("hidden");
      deleteBtn.classList.add("hidden");
      return;
    }

    if (state.lists.length === 0) {
      noListsEl.classList.remove("hidden");
      $("sticky-nav-title").textContent = "Tasks";
      renameBtn.classList.add("hidden");
      deleteBtn.classList.add("hidden");
      return;
    }

    const activeList = state.lists.find((l) => l.id === state.activeListId);
    if (!activeList) {
      renameBtn.classList.add("hidden");
      deleteBtn.classList.add("hidden");
      return;
    }

    renameBtn.classList.remove("hidden");
    deleteBtn.classList.remove("hidden");
    contentEl.classList.remove("hidden");
    dockEl.classList.remove("hidden");

    $("active-list-title").textContent = activeList.name;
    $("sticky-nav-title").textContent = activeList.name;

    const openCount = state.items.filter((it) => !it.done).length;
    const doneCount = state.items.filter((it) => it.done).length;
    $("active-list-count").textContent = `${openCount} open`;

    document.querySelectorAll(".filter-control .segmented-btn").forEach((btn) => {
      const active = btn.dataset.filter === state.filter;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    requestAnimationFrame(() => {
      updateSegmentedThumb(document.querySelector(".filter-control"), $("filter-segmented-thumb"));
    });

    const clearBtn = $("clear-completed-btn");
    clearBtn.classList.toggle("hidden", doneCount === 0);
    if (doneCount > 0) {
      clearBtn.textContent = `Clear completed (${doneCount})`;
    }

    renderItems();
  }

  function getVisibleItems() {
    const sorted = sortItemsLocally(state.items);
    if (state.filter === "open") return sorted.filter((it) => !it.done);
    if (state.filter === "done") return sorted.filter((it) => it.done);
    return sorted;
  }

  function renderItems({ useFLIP = false } = {}) {
    const ul = $("items-ul");
    const emptyEl = $("items-empty-state");
    const emptyText = $("items-empty-text");

    const build = () => {
      ul.innerHTML = "";
      const visible = getVisibleItems();
      if (visible.length === 0) {
        emptyEl.classList.remove("hidden");
        if (state.filter === "open") emptyText.textContent = "All caught up. No open items.";
        else if (state.filter === "done") emptyText.textContent = "No completed items yet.";
        else emptyText.textContent = "No items yet. Add one below.";
        return;
      }
      emptyEl.classList.add("hidden");

      const canReorder = state.filter !== "done";

      visible.forEach((item) => {
        const shell = createItemSwipeShell(item, canReorder);
        ul.appendChild(shell);
      });
    };

    if (useFLIP) {
      runWithFLIP(ul, build);
    } else {
      build();
    }
    state.newlyAddedId = null;
  }

  function createItemSwipeShell(item, canReorder) {
    const shell = document.createElement("li");
    shell.className = `item-swipe-shell${state.newlyAddedId === item.id ? " is-entering" : ""}`;
    shell.dataset.itemId = item.id;

    // Left background: Swipe Right -> Complete (Green)
    const leftBg = document.createElement("div");
    leftBg.className = "swipe-actions-left";
    leftBg.setAttribute("aria-hidden", "true");
    leftBg.innerHTML = `${ICONS.checkSimple}<span>${item.done ? "Reopen" : "Done"}</span>`;

    // Right background: Swipe Left -> Schedule (Orange) + Delete (Red)
    const rightBg = document.createElement("div");
    rightBg.className = "swipe-actions-right";

    const scheduleBtn = document.createElement("button");
    scheduleBtn.type = "button";
    scheduleBtn.className = "swipe-btn swipe-btn-schedule";
    scheduleBtn.innerHTML = `${ICONS.calendar}<span>Schedule</span>`;
    scheduleBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      haptics.light();
      openTaskSheet(shell.dataset.itemId, { focusDate: true });
    });

    const delSwipeBtn = document.createElement("button");
    delSwipeBtn.type = "button";
    delSwipeBtn.className = "swipe-btn swipe-btn-delete";
    delSwipeBtn.innerHTML = `${ICONS.trash}<span>Delete</span>`;
    delSwipeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openConfirmDeleteItem(shell.dataset.itemId);
    });

    rightBg.appendChild(scheduleBtn);
    rightBg.appendChild(delSwipeBtn);

    // Foreground interactive card
    const row = document.createElement("div");
    const overdue = isOverdue(item.dueDate, item.done);
    row.className = `item-row${item.done ? " is-done" : ""}${overdue ? " is-overdue" : ""}`;
    row.dataset.itemId = item.id;

    const isDraggable = canReorder && !item.done;
    const handle = document.createElement("span");
    handle.className = `drag-handle${isDraggable ? "" : " is-disabled"}`;
    handle.innerHTML = ICONS.drag;
    handle.setAttribute("aria-hidden", "true");
    if (isDraggable) {
      shell.draggable = true;
      handle.title = "Drag to reorder";
      attachDragListeners(shell, item.id);
    }

    // Checkbox with radial fill + SVG path draw + bounce
    const checkbox = document.createElement("button");
    checkbox.type = "button";
    checkbox.className = `item-checkbox${item.done ? " checked" : ""}`;
    checkbox.setAttribute("role", "checkbox");
    checkbox.setAttribute("aria-checked", String(item.done));
    checkbox.setAttribute("aria-label", item.done ? `Mark "${item.text}" as open` : `Mark "${item.text}" as done`);
    checkbox.innerHTML = ICONS.checkDraw;
    checkbox.addEventListener("click", (e) => {
      e.stopPropagation();
      handleToggleItemWithAnimation(shell.dataset.itemId, shell, row, checkbox);
    });

    // Body (tap opens iOS Bottom Sheet details editor)
    const body = document.createElement("div");
    body.className = "item-body";
    body.addEventListener("click", () => {
      const liveId = shell.dataset.itemId;
      if (state.openSwipeId === liveId) {
        row.style.transform = "translateX(0)";
        state.openSwipeId = null;
        return;
      }
      openTaskSheet(liveId);
    });

    const textEl = document.createElement("div");
    textEl.className = "item-text";
    textEl.textContent = item.text;
    body.appendChild(textEl);

    if (item.dueDate) {
      const metaRow = document.createElement("div");
      metaRow.className = "item-meta-row";
      const badge = document.createElement("span");
      badge.className = `due-badge${overdue ? " overdue" : ""}`;
      badge.innerHTML = `${ICONS.calendar}<span>${formatDueDate(item.dueDate, item.done)}</span>`;
      metaRow.appendChild(badge);
      body.appendChild(metaRow);
    }

    // Desktop quick actions
    const actions = document.createElement("div");
    actions.className = "item-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "icon-btn";
    editBtn.innerHTML = ICONS.edit;
    editBtn.setAttribute("aria-label", `Edit "${item.text}"`);
    editBtn.title = "Details";
    editBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openTaskSheet(shell.dataset.itemId);
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "icon-btn icon-btn-danger";
    delBtn.innerHTML = ICONS.trash;
    delBtn.setAttribute("aria-label", `Delete "${item.text}"`);
    delBtn.title = "Delete";
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openConfirmDeleteItem(shell.dataset.itemId);
    });

    actions.appendChild(editBtn);
    actions.appendChild(delBtn);

    row.appendChild(handle);
    row.appendChild(checkbox);
    row.appendChild(body);
    row.appendChild(actions);

    // Attach iOS swipe gestures (right to complete, left to schedule/delete)
    attachSwipeGestures(shell, row, checkbox, item);

    shell.appendChild(leftBg);
    shell.appendChild(rightBg);
    shell.appendChild(row);
    return shell;
  }

  // ========================================================================
  // iOS Mail/Reminders-Style Swipe Gestures (with elastic resistance & haptics)
  // ========================================================================

  function attachSwipeGestures(shell, row, checkbox, item) {
    let startX = 0;
    let startY = 0;
    let currentDx = 0;
    let tracking = false;
    let lockedHorizontal = false;
    let crossedThreshold = false;

    const resetRow = () => {
      row.classList.remove("is-swiping");
      row.style.transform = "translateX(0)";
      shell.classList.remove("show-left-action", "show-right-actions");
      if (state.openSwipeId === shell.dataset.itemId) state.openSwipeId = null;
    };

    row.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".drag-handle") || e.target.closest(".item-checkbox") || e.target.closest(".item-actions")) {
        return;
      }
      startX = e.clientX;
      startY = e.clientY;
      currentDx = 0;
      tracking = true;
      lockedHorizontal = false;
      crossedThreshold = false;
    });

    row.addEventListener("pointermove", (e) => {
      if (!tracking) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      if (!lockedHorizontal) {
        if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) {
          tracking = false;
          return;
        }
        if (Math.abs(dx) > 10) {
          lockedHorizontal = true;
          row.classList.add("is-swiping");
          if (state.openSwipeId && state.openSwipeId !== shell.dataset.itemId) {
            const prevShell = document.querySelector(`.item-swipe-shell[data-item-id="${state.openSwipeId}"]`);
            const prevRow = document.querySelector(`.item-row[data-item-id="${state.openSwipeId}"]`);
            if (prevRow) prevRow.style.transform = "translateX(0)";
            if (prevShell) prevShell.classList.remove("show-left-action", "show-right-actions");
            state.openSwipeId = null;
          }
        } else {
          return;
        }
      }

      // Apply elastic resistance past action bounds
      let eased = dx;
      if (dx > SWIPE_COMPLETE_THRESHOLD) {
        eased = SWIPE_COMPLETE_THRESHOLD + (dx - SWIPE_COMPLETE_THRESHOLD) * 0.28;
      } else if (dx < -SWIPE_ACTIONS_WIDTH) {
        eased = -SWIPE_ACTIONS_WIDTH + (dx + SWIPE_ACTIONS_WIDTH) * 0.28;
      }
      currentDx = eased;
      shell.classList.toggle("show-left-action", eased > 4);
      shell.classList.toggle("show-right-actions", eased < -4);
      row.style.transform = `translateX(${eased}px)`;

      const nowCrossed = dx >= SWIPE_COMPLETE_THRESHOLD;
      if (nowCrossed && !crossedThreshold) {
        crossedThreshold = true;
        haptics.medium();
      } else if (!nowCrossed && crossedThreshold) {
        crossedThreshold = false;
      }
    });

    const endSwipe = () => {
      if (!tracking) return;
      tracking = false;
      row.classList.remove("is-swiping");

      if (!lockedHorizontal) return;

      if (currentDx >= SWIPE_COMPLETE_THRESHOLD - 4) {
        // Trigger complete/reopen
        resetRow();
        handleToggleItemWithAnimation(shell.dataset.itemId, shell, row, checkbox);
      } else if (currentDx <= -SWIPE_ACTIONS_WIDTH * 0.52) {
        // Snap open left actions (Schedule / Delete)
        haptics.light();
        shell.classList.remove("show-left-action");
        shell.classList.add("show-right-actions");
        row.style.transform = `translateX(-${SWIPE_ACTIONS_WIDTH}px)`;
        state.openSwipeId = shell.dataset.itemId;
      } else {
        resetRow();
      }
    };

    row.addEventListener("pointerup", endSwipe);
    row.addEventListener("pointercancel", endSwipe);
  }

  // ========================================================================
  // Drag and Drop Reordering with FLIP Animation (scale 1.03 lifted card)
  // ========================================================================

  function attachDragListeners(shell) {
    shell.addEventListener("dragstart", (e) => {
      const liveId = shell.dataset.itemId;
      haptics.medium();
      state.draggedItemId = liveId;
      shell.classList.add("is-dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", liveId);
    });

    shell.addEventListener("dragend", () => {
      state.draggedItemId = null;
      shell.classList.remove("is-dragging");
    });

    shell.addEventListener("dragover", (e) => {
      if (!state.draggedItemId || state.draggedItemId === shell.dataset.itemId) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";

      const ul = $("items-ul");
      const draggedEl = ul.querySelector(`.item-swipe-shell[data-item-id="${state.draggedItemId}"]`);
      if (!draggedEl || draggedEl === shell) return;

      const rect = shell.getBoundingClientRect();
      const after = e.clientY > rect.top + rect.height / 2;

      runWithFLIP(ul, () => {
        if (after) {
          ul.insertBefore(draggedEl, shell.nextSibling);
        } else {
          ul.insertBefore(draggedEl, shell);
        }
      });
    });

    shell.addEventListener("drop", async (e) => {
      e.preventDefault();
      await persistCurrentDOMOrder();
    });
  }

  async function persistCurrentDOMOrder() {
    const ul = $("items-ul");
    const prevSnapshot = state.items.map((it) => ({ ...it }));
    const openIds = Array.from(ul.querySelectorAll(".item-swipe-shell"))
      .map((el) => el.dataset.itemId)
      .filter((id) => {
        const found = state.items.find((it) => it.id === id);
        return found && !found.done;
      });

    openIds.forEach((id, idx) => {
      const ref = state.items.find((it) => it.id === id);
      if (ref) ref.order = idx;
    });

    try {
      await window.TodoAPI.items.reorder(state.activeListId, openIds);
    } catch (err) {
      if (err.code === "UNAUTHORIZED") {
        handleSessionExpired();
        return;
      }
      state.items = prevSnapshot;
      renderItems({ useFLIP: true });
      showToast(err.message || "Couldn't save order.", { type: "error" });
    }
  }

  // ========================================================================
  // Animated Task Completion (radial fill -> checkmark draw -> bounce -> 400ms slide)
  // ========================================================================

  async function handleToggleItemWithAnimation(itemId, shellEl, rowEl, checkboxEl) {
    const item = state.items.find((it) => it.id === itemId);
    if (!item) return;

    const prevDone = item.done;
    const nextDone = !prevDone;

    if (nextDone) {
      haptics.light();
      checkboxEl.classList.add("is-completing");
      rowEl.classList.add("is-completing");
      setTimeout(() => {
        shellEl.classList.add("is-completing-slide");
      }, 220);

      // Save immediately in parallel while the 400ms visual sequence plays
      const apiPromise = window.TodoAPI.items.toggle(state.activeListId, itemId, true);
      await new Promise((r) => setTimeout(r, COMPLETE_DELAY_MS));

      try {
        await apiPromise;
        haptics.success();
        item.done = true;
        syncActiveListOpenCount();
        renderSidebar();
        $("active-list-count").textContent = `${state.items.filter((it) => !it.done).length} open`;
        renderItems({ useFLIP: true });
        renderClearCompletedButton();
      } catch (err) {
        if (err.code === "UNAUTHORIZED") {
          handleSessionExpired();
          return;
        }
        haptics.warning();
        checkboxEl.classList.remove("is-completing");
        rowEl.classList.remove("is-completing");
        shellEl.classList.remove("is-completing-slide");
        showToast(err.message || "Couldn't save change. Reverted.", { type: "error" });
      }
    } else {
      haptics.light();
      item.done = false;
      syncActiveListOpenCount();
      renderSidebar();
      $("active-list-count").textContent = `${state.items.filter((it) => !it.done).length} open`;
      renderItems({ useFLIP: true });
      renderClearCompletedButton();

      try {
        await window.TodoAPI.items.toggle(state.activeListId, itemId, false);
      } catch (err) {
        if (err.code === "UNAUTHORIZED") {
          handleSessionExpired();
          return;
        }
        haptics.warning();
        item.done = prevDone;
        syncActiveListOpenCount();
        renderSidebar();
        $("active-list-count").textContent = `${state.items.filter((it) => !it.done).length} open`;
        renderItems({ useFLIP: true });
        renderClearCompletedButton();
        showToast(err.message || "Couldn't save change. Reverted.", { type: "error" });
      }
    }
  }

  function renderClearCompletedButton() {
    const doneCount = state.items.filter((it) => it.done).length;
    const clearBtn = $("clear-completed-btn");
    clearBtn.classList.toggle("hidden", doneCount === 0);
    if (doneCount > 0) clearBtn.textContent = `Clear completed (${doneCount})`;
  }

  // ========================================================================
  // Lists Bottom Sheet CRUD (Flowchart Section 4)
  // ========================================================================

  function openListModal(mode) {
    haptics.light();
    state.listModalMode = mode;
    const modal = $("list-modal");
    const title = $("list-modal-title");
    const input = $("list-name-input");
    const errEl = $("list-name-error");
    const saveBtn = $("list-modal-save");

    errEl.classList.add("hidden");
    input.classList.remove("input-invalid");

    if (mode === "rename") {
      const activeList = state.lists.find((l) => l.id === state.activeListId);
      if (!activeList) return;
      title.textContent = "Rename List";
      saveBtn.textContent = "Save";
      input.value = activeList.name;
    } else {
      title.textContent = "New List";
      saveBtn.textContent = "Create";
      input.value = "";
    }

    modal.classList.remove("hidden");
    syncSheetOpenState();
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  }

  function closeListModal() {
    $("list-modal").classList.add("hidden");
    syncSheetOpenState();
  }

  async function handleListModalSubmit(e) {
    e.preventDefault();
    const input = $("list-name-input");
    const errEl = $("list-name-error");
    const name = input.value.trim();

    if (!name) {
      haptics.warning();
      input.classList.add("input-invalid");
      errEl.textContent = "Name can't be empty";
      errEl.classList.remove("hidden");
      input.focus();
      return;
    }

    const saveBtn = $("list-modal-save");
    saveBtn.disabled = true;

    if (state.listModalMode === "rename") {
      const listId = state.activeListId;
      const listObj = state.lists.find((l) => l.id === listId);
      const prevName = listObj ? listObj.name : "";
      if (listObj) listObj.name = name;
      haptics.success();
      closeListModal();
      renderWorkspace();
      saveBtn.disabled = false;

      window.TodoAPI.lists.rename(listId, { name }).catch((err) => {
        if (err.code === "UNAUTHORIZED") { handleSessionExpired(); return; }
        if (listObj) listObj.name = prevName;
        renderWorkspace();
        showToast(err.message || "Couldn't rename list.", { type: "error" });
      });
    } else {
      const tempId = `temp_list_${Date.now()}`;
      const order = state.lists.length;
      const tempList = { id: tempId, name, openCount: 0, totalCount: 0 };
      state.lists.push(tempList);
      itemsCache.set(tempId, []);
      haptics.success();
      closeListModal();
      state.activeListId = tempId;
      state.items = [];
      state.mobilePane = "detail";
      renderWorkspace();
      saveBtn.disabled = false;

      try {
        const created = await window.TodoAPI.lists.create({ name, order });
        const idx = state.lists.findIndex((l) => l.id === tempId);
        if (idx !== -1) state.lists[idx] = created;
        itemsCache.delete(tempId);
        itemsCache.set(created.id, []);
        persistItemsCache();
        if (state.activeListId === tempId) state.activeListId = created.id;
        renderSidebar();
      } catch (err) {
        if (err.code === "UNAUTHORIZED") { handleSessionExpired(); return; }
        state.lists = state.lists.filter((l) => l.id !== tempId);
        itemsCache.delete(tempId);
        if (state.activeListId === tempId) state.activeListId = state.lists[0]?.id || null;
        renderWorkspace();
        showToast(err.message || "Couldn't create list.", { type: "error" });
      }
    }
  }

  // ========================================================================
  // Edit Task Details iOS Bottom Sheet
  // ========================================================================

  function openTaskSheet(itemId, { focusDate = false } = {}) {
    const item = state.items.find((it) => it.id === itemId);
    if (!item) return;

    haptics.light();
    state.editingItemId = itemId;
    $("task-sheet-input").value = item.text;
    $("task-sheet-date").value = item.dueDate || "";
    $("task-sheet-input").classList.remove("input-invalid");
    $("task-sheet-error").classList.add("hidden");

    $("task-sheet-modal").classList.remove("hidden");
    syncSheetOpenState();

    requestAnimationFrame(() => {
      if (focusDate) $("task-sheet-date").focus();
      else $("task-sheet-input").focus();
    });
  }

  function closeTaskSheet() {
    $("task-sheet-modal").classList.add("hidden");
    state.editingItemId = null;
    syncSheetOpenState();
  }

  async function handleTaskSheetSubmit(e) {
    e.preventDefault();
    const itemId = state.editingItemId;
    if (!itemId) return;

    const input = $("task-sheet-input");
    const errEl = $("task-sheet-error");
    const nextText = input.value.trim();
    const nextDueDate = $("task-sheet-date").value || null;

    if (!nextText) {
      haptics.warning();
      input.classList.add("input-invalid");
      errEl.classList.remove("hidden");
      input.focus();
      return;
    }

    const listId = state.activeListId;
    const item = state.items.find((it) => it.id === itemId);
    if (!item) return;
    const prevText = item.text;
    const prevDue = item.dueDate;

    item.text = nextText;
    item.dueDate = nextDueDate;
    updateCacheForList(listId, state.items);
    haptics.success();
    closeTaskSheet();
    renderWorkspace();

    resolveItemId(itemId)
      .then((realId) =>
        window.TodoAPI.items.update(listId, realId, {
          text: nextText,
          dueDate: nextDueDate,
        })
      )
      .catch((err) => {
      if (err.code === "UNAUTHORIZED") { handleSessionExpired(); return; }
      item.text = prevText;
      item.dueDate = prevDue;
      updateCacheForList(listId, state.items);
      renderWorkspace();
      showToast(err.message || "Couldn't save item.", { type: "error" });
    });
  }

  // ========================================================================
  // Delete List Confirm Sheet
  // ========================================================================

  function openConfirmDeleteList() {
    const activeList = state.lists.find((l) => l.id === state.activeListId);
    if (!activeList) return;
    haptics.light();
    state.pendingConfirm = { type: "list" };
    $("confirm-modal-title").textContent = `Delete "${activeList.name}"?`;
    $("confirm-modal-desc").textContent = "This also deletes all of its items. You can't undo this action.";
    $("confirm-modal").classList.remove("hidden");
    syncSheetOpenState();
  }

  function openConfirmDeleteItem(itemId) {
    const item = state.items.find((it) => it.id === itemId);
    if (!item) return;
    haptics.light();
    const label = item.text.length > 36 ? `${item.text.slice(0, 35)}...` : item.text;
    state.pendingConfirm = { type: "item", itemId };
    $("confirm-modal-title").textContent = `Delete "${label}"?`;
    $("confirm-modal-desc").textContent = "This item will be removed from the list.";
    $("confirm-modal").classList.remove("hidden");
    syncSheetOpenState();
  }

  function closeConfirmModal() {
    $("confirm-modal").classList.add("hidden");
    state.pendingConfirm = null;
    syncSheetOpenState();
  }

  async function handleConfirmAction() {
    const pending = state.pendingConfirm;
    if (!pending) return;
    if (pending.type === "item") {
      const targetId = pending.itemId;
      closeConfirmModal();
      await handleDeleteItem(targetId);
      return;
    }
    await handleConfirmDeleteList();
  }

  async function handleConfirmDeleteList() {
    const listId = state.activeListId;
    if (!listId) return;
    const btn = $("confirm-modal-confirm");
    btn.disabled = true;

    const prevLists = state.lists.slice();
    const deletedIdx = state.lists.findIndex((l) => l.id === listId);
    const targetList = deletedIdx !== -1 ? { ...state.lists[deletedIdx] } : null;
    const deletedName = targetList ? targetList.name : "List";
    const deletedItems = (itemsCache.get(listId) || state.items).map((it) => ({ ...it }));
    const knownIds = deletedItems.map((it) => it.id);
    haptics.warning();
    state.lists = state.lists.filter((l) => l.id !== listId);
    itemsCache.delete(listId);
    persistItemsCache();
    closeConfirmModal();
    btn.disabled = false;

    if (state.lists.length > 0 && window.innerWidth >= 768) {
      openList(state.lists[0].id, { showDetailOnMobile: false });
    } else {
      state.activeListId = null;
      state.items = [];
      state.mobilePane = "lists";
      renderWorkspace();
    }

    let undone = false;
    const deletePromise = window.TodoAPI.lists.remove(listId, knownIds);

    showToast(`Deleted "${deletedName}"`, {
      onUndo: async () => {
        undone = true;
        if (targetList && !state.lists.some((l) => l.id === targetList.id)) {
          state.lists.splice(Math.min(Math.max(deletedIdx, 0), state.lists.length), 0, targetList);
        }
        itemsCache.set(listId, deletedItems);
        persistItemsCache();
        if (targetList) {
          state.activeListId = targetList.id;
          state.items = deletedItems.slice();
          if (window.innerWidth < 768) state.mobilePane = "detail";
        }
        renderWorkspace();
        try {
          await deletePromise.catch(() => {});
          if (targetList) {
            await window.TodoAPI.lists.restore(targetList, deletedItems);
          }
        } catch (err) {
          if (err.code === "UNAUTHORIZED") handleSessionExpired();
        }
      },
    });

    deletePromise.catch((err) => {
      if (undone) return;
      if (err.code === "UNAUTHORIZED") { handleSessionExpired(); return; }
      state.lists = prevLists;
      itemsCache.set(listId, deletedItems);
      persistItemsCache();
      renderWorkspace();
      showToast(err.message || "Couldn't delete list.", { type: "error" });
    });
  }

  // ========================================================================
  // Items Add / Delete / Clear Completed
  // ========================================================================

  const pendingItemCreates = new Map();

  async function resolveItemId(itemId) {
    const pending = pendingItemCreates.get(itemId);
    if (pending) {
      return await pending;
    }
    return itemId;
  }

  async function handleAddItem(e) {
    e.preventDefault();
    const input = $("new-item-input");
    const dateInput = $("new-item-date");
    const card = $("add-item-form");
    const errEl = $("add-item-error");

    const text = input.value.trim();
    const dueDate = dateInput.value || null;

    if (!text) {
      haptics.warning();
      card.classList.add("composer-invalid");
      errEl.textContent = "Item can't be empty";
      errEl.classList.remove("hidden");
      input.focus();
      return;
    }

    card.classList.remove("composer-invalid");
    errEl.classList.add("hidden");
    const addBtn = $("add-item-btn");
    addBtn.disabled = true;

    const listId = state.activeListId;
    const tempId = `temp_item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const order = state.items.filter((it) => !it.done).length;
    const optimisticItem = {
      id: tempId,
      listId,
      userId: state.user?.id || "",
      text,
      done: false,
      dueDate,
      order,
    };

    haptics.light();
    state.items.push(optimisticItem);
    state.newlyAddedId = tempId;
    input.value = "";
    dateInput.value = "";
    updateComposerDateChip();
    syncActiveListOpenCount();
    renderSidebar();
    $("active-list-count").textContent = `${state.items.filter((it) => !it.done).length} open`;
    renderItems({ useFLIP: true });
    input.focus();
    addBtn.disabled = false;

    const createPromise = window.TodoAPI.items
      .add(listId, { text, dueDate, order })
      .then((created) => {
        const idx = state.items.findIndex((it) => it.id === tempId);
        if (idx !== -1) {
          state.items[idx] = { ...state.items[idx], id: created.id };
          const el = document.querySelector(`.item-swipe-shell[data-item-id="${tempId}"]`);
          if (el) el.dataset.itemId = created.id;
          const row = document.querySelector(`.item-row[data-item-id="${tempId}"]`);
          if (row) row.dataset.itemId = created.id;
          if (state.editingItemId === tempId) state.editingItemId = created.id;
          if (state.openSwipeId === tempId) state.openSwipeId = created.id;
          if (state.draggedItemId === tempId) state.draggedItemId = created.id;
        }
        updateCacheForList(listId, state.items);
        return created.id;
      });
    pendingItemCreates.set(tempId, createPromise);

    try {
      await createPromise;
    } catch (err) {
      if (err.code === "UNAUTHORIZED") { handleSessionExpired(); return; }
      haptics.warning();
      state.items = state.items.filter((it) => it.id !== tempId);
      syncActiveListOpenCount();
      renderWorkspace();
      input.value = text;
      dateInput.value = dueDate || "";
      updateComposerDateChip();
      card.classList.add("composer-invalid");
      errEl.textContent = err.message || "Couldn't add item. Please try again.";
      errEl.classList.remove("hidden");
    } finally {
      pendingItemCreates.delete(tempId);
    }
  }

  async function handleDeleteItem(itemId) {
    const initialIdx = state.items.findIndex((it) => it.id === itemId);
    if (initialIdx === -1) return;
    const shellEl = document.querySelector(`.item-swipe-shell[data-item-id="${itemId}"]`);
    if (shellEl && shellEl.dataset.deleting === "1") return;
    if (shellEl) shellEl.dataset.deleting = "1";

    haptics.warning();
    const listId = state.activeListId;
    const liveId = shellEl?.dataset.itemId || itemId;
    const idx = state.items.findIndex((it) => it.id === liveId || it.id === itemId);
    if (idx === -1) return;

    const [removed] = state.items.splice(idx, 1);
    updateCacheForList(listId, state.items);
    syncActiveListOpenCount();
    renderSidebar();
    $("active-list-count").textContent = `${state.items.filter((it) => !it.done).length} open`;
    renderItems({ useFLIP: true });
    renderClearCompletedButton();

    let undone = false;
    const deletePromise = resolveItemId(removed.id).then((realId) => {
      removed.id = realId;
      return window.TodoAPI.items.remove(listId, realId, Boolean(removed.done));
    });

    showToast("Item deleted", {
      onUndo: async () => {
        undone = true;
        if (state.activeListId === listId) {
          state.items.splice(Math.min(idx, state.items.length), 0, removed);
          state.newlyAddedId = removed.id;
          updateCacheForList(listId, state.items);
          syncActiveListOpenCount();
          renderWorkspace();
        }
        try {
          await deletePromise.catch(() => {});
          await window.TodoAPI.items.restoreMany(listId, [removed]);
        } catch (err) {
          if (err.code === "UNAUTHORIZED") handleSessionExpired();
        }
      },
    });

    deletePromise.catch((err) => {
      if (undone) return;
      if (err.code === "UNAUTHORIZED") {
        handleSessionExpired();
        return;
      }
      state.items.splice(Math.min(idx, state.items.length), 0, removed);
      updateCacheForList(listId, state.items);
      syncActiveListOpenCount();
      renderWorkspace();
      showToast(err.message || "Couldn't delete item.", { type: "error" });
    });
  }

  async function handleClearCompleted() {
    const listId = state.activeListId;
    const completedSnapshot = state.items.filter((it) => it.done).map((it) => ({ ...it }));
    if (completedSnapshot.length === 0) return;

    haptics.success();
    const prevItems = state.items.slice();
    state.items = state.items.filter((it) => !it.done);
    updateCacheForList(listId, state.items);
    syncActiveListOpenCount();
    renderWorkspace();

    let undone = false;
    const clearPromise = Promise.all(completedSnapshot.map((it) => resolveItemId(it.id))).then((realIds) => {
      realIds.forEach((rid, i) => { completedSnapshot[i].id = rid; });
      return window.TodoAPI.items.clearCompleted(listId, realIds);
    });

    const count = completedSnapshot.length;
    showToast(`Cleared ${count} completed ${count === 1 ? "item" : "items"}`, {
      onUndo: async () => {
        undone = true;
        if (state.activeListId === listId) {
          state.items = state.items.concat(completedSnapshot);
          updateCacheForList(listId, state.items);
          syncActiveListOpenCount();
          renderWorkspace();
        }
        try {
          await clearPromise.catch(() => {});
          await window.TodoAPI.items.restoreMany(listId, completedSnapshot);
        } catch (err) {
          if (err.code === "UNAUTHORIZED") handleSessionExpired();
        }
      },
    });

    clearPromise.catch((err) => {
      if (undone) return;
      if (err.code === "UNAUTHORIZED") {
        handleSessionExpired();
        return;
      }
      state.items = prevItems;
      updateCacheForList(listId, state.items);
      syncActiveListOpenCount();
      renderWorkspace();
      showToast(err.message || "Couldn't clear completed items.", { type: "error" });
    });
  }

  // ========================================================================
  // Popover & UI Helpers
  // ========================================================================

  function closeAccountMenu() {
    const mobileMenu = $("mobile-account-menu");
    const mobileBtn = $("mobile-account-btn");
    if (mobileMenu) mobileMenu.classList.add("hidden");
    if (mobileBtn) mobileBtn.setAttribute("aria-expanded", "false");
  }

  function updateComposerDateChip() {
    const val = $("new-item-date").value;
    const trigger = $("new-item-date").closest(".date-chip-trigger");
    const label = $("new-item-date-label");
    if (val) {
      trigger.classList.add("has-date");
      label.textContent = formatDueDate(val, false).replace("Overdue · ", "");
      label.classList.remove("hidden");
    } else {
      trigger.classList.remove("has-date");
      label.textContent = "";
      label.classList.add("hidden");
    }
  }

  // ========================================================================
  // Event Wiring
  // ========================================================================

  const COLOR_THEME_KEY = "tasks_color_theme";
  const TYPO_THEME_KEY = "tasks_typo_theme";

  function applyThemes(colorTheme, typoTheme) {
    const color = colorTheme === "dark" ? "dark" : "light";
    const allowedTypos = ["standard", "tactile", "monolith", "chrome", "flight", "neon", "broadsheet"];
    const typo = allowedTypos.includes(typoTheme) ? typoTheme : "standard";
    document.documentElement.setAttribute("data-color-theme", color);
    document.documentElement.setAttribute("data-typo-theme", typo);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute("content", color === "dark" ? "#0D0D10" : "#F2F2F7");
    document.querySelectorAll(".color-theme-pill").forEach((btn) => {
      const active = btn.dataset.colorChoice === color;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-checked", String(active));
    });
    document.querySelectorAll(".typo-theme-card").forEach((btn) => {
      const active = btn.dataset.typoChoice === typo;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-checked", String(active));
    });
  }

  function loadSavedThemes() {
    let color = "light";
    let typo = "standard";
    try {
      color = localStorage.getItem(COLOR_THEME_KEY) || "light";
      typo = localStorage.getItem(TYPO_THEME_KEY) || "standard";
    } catch (_) {}
    applyThemes(color, typo);
  }

  function openThemesModal() {
    haptics.light();
    const menu = $("mobile-account-menu");
    if (menu) menu.classList.add("hidden");
    const mobileBtn = $("mobile-account-btn");
    if (mobileBtn) mobileBtn.setAttribute("aria-expanded", "false");
    $("themes-modal").classList.remove("hidden");
    syncSheetOpenState();
  }

  function closeThemesModal() {
    $("themes-modal").classList.add("hidden");
    syncSheetOpenState();
  }

  function bindEvents() {
    // Collapsible 34pt header -> Sticky Frosted Glass Top Bar
    $("detail-pane").addEventListener("scroll", () => {
      const scrolled = $("detail-pane").scrollTop > 44;
      $("sticky-nav").classList.toggle("is-scrolled", scrolled);
    });

    // Auth mode segmented control
    document.querySelectorAll(".auth-mode-toggle .segmented-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptics.light();
        setAuthMode(btn.dataset.mode);
      });
    });

    $("auth-switch-shortcut").addEventListener("click", () => {
      haptics.light();
      setAuthMode("login");
      $("auth-password").focus();
    });

    const rememberCb = $("auth-remember");
    if (rememberCb) {
      try {
        const savedEmail = localStorage.getItem("tasks_remembered_email");
        if (savedEmail) {
          $("auth-email").value = savedEmail;
          rememberCb.checked = true;
        }
      } catch (_) {}
      rememberCb.addEventListener("change", () => {
        try {
          if (!rememberCb.checked) localStorage.removeItem("tasks_remembered_email");
        } catch (_) {}
      });
    }

    const forgotBtn = $("auth-forgot-btn");
    if (forgotBtn) {
      forgotBtn.addEventListener("click", async () => {
        const emailVal = $("auth-email").value.trim();
        if (!emailVal) {
          $("auth-email").focus();
          showToast("Enter your email address first.");
          return;
        }
        forgotBtn.disabled = true;
        try {
          await window.TodoAPI.auth.resetPassword(emailVal);
          showToast("Password reset link sent. Check your inbox.");
        } catch (err) {
          showToast(err.message || "Couldn't send reset email.", { type: "error" });
        } finally {
          forgotBtn.disabled = false;
        }
      });
    }

    $("auth-form").addEventListener("submit", handleAuthSubmit);

    $("auth-email").addEventListener("input", () => {
      $("auth-email").classList.remove("input-invalid");
      $("auth-email-error").classList.add("hidden");
    });
    $("auth-password").addEventListener("input", () => {
      $("auth-password").classList.remove("input-invalid");
      $("auth-password-error").classList.add("hidden");
    });
    $("auth-confirm-password").addEventListener("input", () => {
      $("auth-confirm-password").classList.remove("input-invalid");
      $("auth-confirm-password-error").classList.add("hidden");
    });

    $("toggle-password-btn").addEventListener("click", () => {
      haptics.light();
      const input = $("auth-password");
      const isHidden = input.type === "password";
      input.type = isHidden ? "text" : "password";
      $("toggle-password-btn").setAttribute("aria-label", isHidden ? "Hide password" : "Show password");
      $("toggle-password-btn").querySelector(".eye-open").classList.toggle("hidden", isHidden);
      $("toggle-password-btn").querySelector(".eye-closed").classList.toggle("hidden", !isHidden);
    });

    $("toggle-confirm-password-btn").addEventListener("click", () => {
      haptics.light();
      const input = $("auth-confirm-password");
      const isHidden = input.type === "password";
      input.type = isHidden ? "text" : "password";
      $("toggle-confirm-password-btn").setAttribute("aria-label", isHidden ? "Hide confirm password" : "Show confirm password");
      $("toggle-confirm-password-btn").querySelector(".eye-open").classList.toggle("hidden", isHidden);
      $("toggle-confirm-password-btn").querySelector(".eye-closed").classList.toggle("hidden", !isHidden);
    });

    // Lists actions
    $("new-list-btn").addEventListener("click", () => openListModal("create"));
    $("sidebar-create-first-btn").addEventListener("click", () => openListModal("create"));
    $("empty-create-list-btn").addEventListener("click", () => openListModal("create"));
    $("rename-list-btn").addEventListener("click", () => openListModal("rename"));
    $("delete-list-btn").addEventListener("click", openConfirmDeleteList);

    $("not-found-back-btn").addEventListener("click", () => {
      haptics.light();
      state.activeListNotFound = false;
      if (state.lists.length > 0 && window.innerWidth >= 768) {
        openList(state.lists[0].id, { showDetailOnMobile: false });
      } else {
        state.mobilePane = "lists";
        renderWorkspace();
      }
    });

    $("mobile-back-btn").addEventListener("click", () => {
      haptics.light();
      state.mobilePane = "lists";
      state.activeListNotFound = false;
      renderWorkspace();
    });

    // List bottom sheet
    $("list-modal-form").addEventListener("submit", handleListModalSubmit);
    $("list-modal-cancel").addEventListener("click", closeListModal);
    $("list-modal").addEventListener("click", (e) => {
      if (e.target === $("list-modal")) closeListModal();
    });
    $("list-name-input").addEventListener("input", () => {
      $("list-name-input").classList.remove("input-invalid");
      $("list-name-error").classList.add("hidden");
    });

    // Task details bottom sheet
    $("task-sheet-form").addEventListener("submit", handleTaskSheetSubmit);
    $("task-sheet-cancel").addEventListener("click", closeTaskSheet);
    $("task-sheet-modal").addEventListener("click", (e) => {
      if (e.target === $("task-sheet-modal")) closeTaskSheet();
    });
    $("task-sheet-input").addEventListener("input", () => {
      $("task-sheet-input").classList.remove("input-invalid");
      $("task-sheet-error").classList.add("hidden");
    });
    $("task-sheet-delete").addEventListener("click", () => {
      const id = state.editingItemId;
      closeTaskSheet();
      if (id) openConfirmDeleteItem(id);
    });
    document.querySelectorAll(".quick-date-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        haptics.light();
        const choice = chip.dataset.quickDate;
        if (choice === "today") $("task-sheet-date").value = isoOffset(0);
        else if (choice === "tomorrow") $("task-sheet-date").value = isoOffset(1);
        else if (choice === "week") $("task-sheet-date").value = isoOffset(7);
        else $("task-sheet-date").value = "";
      });
    });

    // Confirm delete sheet
    $("confirm-modal-cancel").addEventListener("click", closeConfirmModal);
    $("confirm-modal-confirm").addEventListener("click", handleConfirmAction);
    $("confirm-modal").addEventListener("click", (e) => {
      if (e.target === $("confirm-modal")) closeConfirmModal();
    });

    // Themes modal
    const mobileThemesBtn = $("mobile-themes-btn");
    if (mobileThemesBtn) mobileThemesBtn.addEventListener("click", openThemesModal);
    const desktopThemesBtn = $("desktop-themes-btn");
    if (desktopThemesBtn) desktopThemesBtn.addEventListener("click", openThemesModal);
    $("themes-modal-done").addEventListener("click", closeThemesModal);
    $("themes-modal").addEventListener("click", (e) => {
      if (e.target === $("themes-modal")) closeThemesModal();
    });
    document.querySelectorAll(".color-theme-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptics.light();
        const choice = btn.dataset.colorChoice;
        try { localStorage.setItem(COLOR_THEME_KEY, choice); } catch (_) {}
        applyThemes(choice, document.documentElement.getAttribute("data-typo-theme"));
      });
    });
    document.querySelectorAll(".typo-theme-card").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptics.light();
        const choice = btn.dataset.typoChoice;
        try { localStorage.setItem(TYPO_THEME_KEY, choice); } catch (_) {}
        applyThemes(document.documentElement.getAttribute("data-color-theme"), choice);
      });
    });

    // Filter tabs
    document.querySelectorAll(".filter-control .segmented-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptics.light();
        state.filter = btn.dataset.filter;
        renderDetailPane();
      });
    });

    $("clear-completed-btn").addEventListener("click", handleClearCompleted);

    // Quick-add composer
    $("add-item-form").addEventListener("submit", handleAddItem);
    $("new-item-input").addEventListener("input", () => {
      $("add-item-form").classList.remove("composer-invalid");
      $("add-item-error").classList.add("hidden");
    });
    $("new-item-date").addEventListener("change", () => {
      haptics.light();
      updateComposerDateChip();
    });

    // Mobile top-right avatar account menu
    const mobileAcctBtn = $("mobile-account-btn");
    const mobileAcctMenu = $("mobile-account-menu");
    if (mobileAcctBtn && mobileAcctMenu) {
      mobileAcctBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        haptics.light();
        const isOpen = mobileAcctMenu.classList.toggle("hidden") === false;
        mobileAcctBtn.setAttribute("aria-expanded", String(isOpen));
      });
    }

    document.addEventListener("click", (e) => {
      if (!e.target.closest(".mobile-avatar-wrap")) {
        closeAccountMenu();
      }
    });

    if ($("mobile-logout-btn")) {
      $("mobile-logout-btn").addEventListener("click", handleLogOut);
    }
    $("logout-btn").addEventListener("click", handleLogOut);

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeListModal();
        closeTaskSheet();
        closeConfirmModal();
        closeAccountMenu();
      }
    });

    window.addEventListener("resize", () => {
      updateSegmentedThumb(document.querySelector(".auth-mode-toggle"), $("auth-segmented-thumb"));
      updateSegmentedThumb(document.querySelector(".filter-control"), $("filter-segmented-thumb"));
    });
  }

  function waitForAPI() {
    if (window.TodoAPI) return Promise.resolve(window.TodoAPI);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error("Could not connect to Firebase. Check Console for details."));
      }, 6000);
      window.addEventListener(
        "todoapi:ready",
        () => {
          clearTimeout(timer);
          resolve(window.TodoAPI);
        },
        { once: true }
      );
    });
  }

  async function init() {
    loadThemePref();
    loadSavedThemes();
    bindEvents();

    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch(() => {});
      });
    }

    try {
      await waitForAPI();
    } catch (err) {
      showAuthView();
      const formErr = $("auth-form-error");
      const formErrText = $("auth-form-error-text");
      if (formErr && formErrText) {
        formErrText.textContent = err.message;
        formErr.classList.remove("hidden");
      }
      return;
    }
    const sessionUser = await window.TodoAPI.auth.getSession();
    if (sessionUser) {
      state.user = sessionUser;
      await enterWorkspace();
    } else {
      showAuthView();
    }
  }

  init();
})();
