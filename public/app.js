const state = {
  csrf: "",
  user: null,
  routes: [],
  landmarks: [],
  favorites: new Set(),
  currentLandmark: null,
  currentRoute: null,
  language: localStorage.getItem("yatra-language") || "en",
  cameraStream: null,
  storyStartedAt: 0,
  authMode: "login",
  toastTimer: null,
};

const API_BASE = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.port !== "3000" && location.port !== "5500"
  ? `${location.protocol}//${location.hostname}:3000`
  : "";
const API_CREDENTIALS = API_BASE ? "include" : "same-origin";
const byId = (id) => document.getElementById(id);
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));

function toast(message) {
  const box = byId("toast");
  box.textContent = message;
  box.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => box.classList.remove("show"), 2800);
}

async function getCsrfToken() {
  const response = await fetch(`${API_BASE}/api/csrf`, { credentials: API_CREDENTIALS, cache: "no-store" });
  if (!response.ok) throw new Error("Could not establish a secure session. Refresh the page to try again.");
  const data = await response.json();
  state.csrf = data.token;
}

async function api(url, options = {}) {
  const headers = new Headers(options.headers || {});
  const method = (options.method || "GET").toUpperCase();
  const isForm = options.body instanceof FormData;
  if (options.body && !isForm && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    if (!state.csrf) await getCsrfToken();
    headers.set("X-CSRF-Token", state.csrf);
  }
  const response = await fetch(`${API_BASE}${url}`, { ...options, headers, credentials: API_CREDENTIALS });
  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json") ? await response.json() : null;
  if (!response.ok) {
    if (response.status === 401 && state.user) {
      state.user = null;
      state.favorites.clear();
      updateAccountUI();
    }
    throw new Error(payload?.error || `The request failed (${response.status}).`);
  }
  return payload;
}

function normalizeLandmark(item) {
  let timeline = [];
  try {
    timeline = Array.isArray(item.timeline) ? item.timeline : JSON.parse(item.timeline_json || "[]");
  } catch {
    timeline = [];
  }
  return {
    ...item,
    image: item.image?.startsWith("/uploads/") ? `${API_BASE}${item.image}` : item.image,
    routeId: item.routeId || item.route_id,
    sourceLabel: item.sourceLabel || item.source_label || "",
    timeline,
  };
}

function allLandmarks() {
  return state.landmarks;
}

function selectedRoute() {
  return state.currentRoute || state.routes[0] || null;
}

function routeCard(route) {
  const places = state.landmarks.filter((item) => item.routeId === route.id);
  const image = places[0]?.image || "https://images.unsplash.com/photo-1599661046827-dacff0c0f09a?auto=format&fit=crop&w=1000&q=82";
  return `<article class="route-card" data-route="${escapeHtml(route.id)}" tabindex="0" aria-label="Explore ${escapeHtml(route.name)}"><div class="card-image" style="background-image:url('${escapeHtml(image)}')"><span class="pill">✦ &nbsp;CURATED WALK</span></div><div class="card-body"><div class="card-title-row"><h3>${escapeHtml(route.name)}</h3><span style="color:var(--green)">↗</span></div><p>${escapeHtml(route.description)}</p><div class="card-meta"><span>◷ ${escapeHtml(route.duration || "Self-paced")}</span><span>⌁ ${escapeHtml(route.distance || "Explore at your pace")}</span><span>◎ ${places.length} places</span></div></div></article>`;
}

function landmarkCard(item) {
  return `<article class="landmark-card" data-open="${escapeHtml(item.id)}" tabindex="0"><div class="card-image" style="background-image:url('${escapeHtml(item.image || "")}')"><span class="pill">${escapeHtml(item.type || "Heritage place")}</span></div><div class="card-body"><div class="card-title-row"><h3>${escapeHtml(item.name)}</h3><button class="icon-btn save-toggle" data-save="${escapeHtml(item.id)}" aria-label="${state.favorites.has(item.id) ? "Remove saved place" : "Save place"}">${state.favorites.has(item.id) ? "♥" : "♡"}</button></div><p>${escapeHtml(item.summary || "A new story, waiting to be explored.")}</p><div class="card-meta"><span>◷ ${escapeHtml(item.period || item.year || "Heritage site")}</span><span>↗ Read story</span></div></div></article>`;
}

function renderRoutes() {
  const cards = state.routes.map(routeCard).join("");
  byId("featuredRoutes").innerHTML = cards || "<p class=\"muted\">No heritage routes are available yet.</p>";
  byId("allRoutes").innerHTML = cards || "<p class=\"muted\">No heritage routes are available yet.</p>";
  const route = selectedRoute();
  byId("homeLandmarkCount").textContent = String(state.landmarks.filter((item) => !route || item.routeId === route.id).length).padStart(2, "0");
  if (route) {
    byId("homeRouteDistance").textContent = route.distance || "Self-paced";
    byId("homeRouteDuration").textContent = route.duration || "Take your time";
    byId("mapRouteName").textContent = route.name.toUpperCase();
    byId("mapRouteTitle").textContent = route.name;
    byId("mapRouteDescription").textContent = route.description;
    byId("mapRouteMeta").innerHTML = `<span>◷ ${escapeHtml(route.duration || "Self-paced")}</span><span>⌁ ${escapeHtml(route.distance || "Explore at your pace")}</span>`;
  }
}

function renderMap() {
  const route = selectedRoute();
  const items = state.landmarks.filter((item) => !route || item.routeId === route.id);
  byId("mapLandmarks").innerHTML = items.length
    ? items.map((item, index) => `<button class="landmark-row" data-open="${escapeHtml(item.id)}"><span class="number">${index + 1}</span><span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.period || item.year || "Heritage place")}</small></span></button>`).join("")
    : "<p class=\"muted\">This route has no published landmarks yet.</p>";
  const knownIds = new Set(items.map((item) => item.id));
  document.querySelectorAll(".map-point").forEach((point) => {
    point.style.display = knownIds.has(point.dataset.landmark) ? "" : "none";
  });
}

function updateAccountUI() {
  const profileName = state.user?.name || "Guest explorer";
  byId("profileName").textContent = profileName;
  byId("avatar").textContent = profileName.charAt(0).toUpperCase();
  byId("profileRole").textContent = state.user ? (state.user.role === "admin" ? "Guide administrator" : "Signed in") : "Exploring as a guest";
  byId("loginButton").setAttribute("aria-label", state.user ? "Manage account" : "Sign in");
  document.querySelector('[data-page="admin"]').hidden = state.user?.role !== "admin";
}

function setAuthMode(mode) {
  state.authMode = mode;
  const registering = mode === "register";
  byId("authTitle").textContent = registering ? "Make this journey yours." : "Welcome back.";
  byId("authDescription").textContent = registering
    ? "Create an account to save places and keep your heritage guide in sync."
    : "Sign in to save places and keep your heritage guide in sync.";
  byId("authNameField").hidden = !registering;
  byId("authName").required = registering;
  byId("authPassword").autocomplete = registering ? "new-password" : "current-password";
  byId("authSubmit").textContent = registering ? "Create account" : "Sign in";
  document.querySelectorAll("[data-auth-mode]").forEach((button) => button.classList.toggle("active", button.dataset.authMode === mode));
}

function openAuth(mode = "login") {
  if (state.user) {
    byId("authTitle").textContent = `Hello, ${state.user.name}.`;
    byId("authDescription").textContent = `${state.user.email} · ${state.user.role === "admin" ? "Guide administrator" : "Visitor account"}`;
    byId("authSwitch").hidden = true;
    byId("authForm").hidden = true;
    byId("logoutButton").hidden = false;
  } else {
    byId("authSwitch").hidden = false;
    byId("authForm").hidden = false;
    byId("logoutButton").hidden = true;
    setAuthMode(mode);
  }
  byId("authBackdrop").hidden = false;
  byId("authEmail").focus();
}

function closeAuth() {
  byId("authBackdrop").hidden = true;
}

async function loadFavorites() {
  state.favorites.clear();
  if (!state.user) return;
  const { favorites } = await api("/api/me/favorites");
  favorites.forEach((item) => state.favorites.add(item.id));
}

function showPage(name, updateHash = true) {
  if (name === "admin" && state.user?.role !== "admin") {
    toast(state.user ? "Administrator access is required." : "Sign in with an administrator account to open the guide dashboard.");
    if (!state.user) openAuth();
    return;
  }
  if (name !== "ar") stopCamera();
  if (name !== "detail") recordStoryDuration();
  document.querySelectorAll(".page").forEach((page) => page.classList.toggle("active", page.id === `page-${name}`));
  document.querySelectorAll(".nav button").forEach((button) => button.classList.toggle("active", button.dataset.page === name));
  const active = document.querySelector(`.nav button[data-page="${name}"]`);
  byId("crumbName").textContent = active ? active.textContent.trim() : name === "detail" ? "Landmark story" : name;
  byId("sidebar").classList.remove("open");
  if (name === "saved") renderSaved();
  if (name === "admin") renderAdmin().catch((error) => toast(error.message));
  if (updateHash) history.replaceState(null, "", name === "detail" && state.currentLandmark ? `#landmark/${encodeURIComponent(state.currentLandmark.id)}` : `#${name}`);
  window.scrollTo(0, 0);
}

async function openLandmark(id) {
  try {
    recordStoryDuration();
    const { landmark } = await api(`/api/landmarks/${encodeURIComponent(id)}`);
    state.currentLandmark = normalizeLandmark(landmark);
    state.storyStartedAt = Date.now();
    renderDetail(state.currentLandmark);
    showPage("detail");
    api("/api/interactions", {
      method: "POST",
      body: JSON.stringify({ landmarkId: id, type: "view" }),
    }).catch((error) => toast(error.message));
  } catch (error) {
    toast(error.message);
  }
}

function recordStoryDuration() {
  if (!state.storyStartedAt || !state.currentLandmark) return;
  const durationMs = Date.now() - state.storyStartedAt;
  state.storyStartedAt = 0;
  api("/api/interactions", {
    method: "POST",
    body: JSON.stringify({ landmarkId: state.currentLandmark.id, type: "duration", durationMs }),
  }).catch((error) => toast(error.message));
}

function renderDetail(item) {
  const copy = state.language === "hi" && item.hi ? item.hi : item.en || item.summary || "This story is ready for an editor to add a verified introduction.";
  const timeline = item.timeline.length ? item.timeline : [[item.year || "Today", "A new story is being prepared for this place."]];
  const sourceUrl = item.source || "https://whc.unesco.org/en/list/1605/";
  byId("landmarkDetail").innerHTML = `<div class="detail-hero" style="background-image:url('${escapeHtml(item.image || "")}')"><div><span class="pill">${escapeHtml(item.type || "Heritage place")}</span><h1>${escapeHtml(item.name)}</h1><p>${escapeHtml(item.address || "Jaipur, Rajasthan")} · ${escapeHtml(item.period || item.year || "Historic site")}</p></div></div><div class="detail-grid"><article><span class="eyebrow">A story worth knowing</span><h2 class="serif" style="margin-top:9px">More than a monument.</h2><p class="story-copy">${escapeHtml(copy)}</p><div class="section-heading" style="margin-top:24px"><div><h2 style="font-size:22px">A little timeline</h2><p>Moments that give this place context.</p></div></div><div class="timeline">${timeline.map((entry) => `<div class="timeline-item"><strong>${escapeHtml(entry[0])}</strong><span>${escapeHtml(entry[1])}</span></div>`).join("")}</div><span class="source-note">Read more: <a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(item.sourceLabel || "Reference source")} ↗</a></span><div class="detail-actions"><button class="btn" data-goto="ar" data-ar-target="${escapeHtml(item.id)}">Open camera story</button><button class="btn secondary save-toggle" data-save="${escapeHtml(item.id)}">${state.favorites.has(item.id) ? "♥ Saved" : "♡ Save this place"}</button><button class="btn secondary" id="detailListen">▶ Listen</button></div></article><aside class="detail-side"><span class="pill">PLAN YOUR VISIT</span><h3>A few useful details</h3><div class="facts"><div class="fact"><small>WHEN IT WAS BUILT</small><strong>${escapeHtml(item.year || "Historic era")}</strong></div><div class="fact"><small>WHERE TO FIND IT</small><strong>${escapeHtml(item.address || "Jaipur, Rajasthan")}</strong></div><div class="fact"><small>ROUTE</small><strong>${escapeHtml(state.routes.find((route) => route.id === item.routeId)?.name || "Heritage route")}</strong></div><div class="fact"><small>GOOD TO KNOW</small><strong>Respect local guidance and monument rules.</strong></div></div></aside></div>`;
  byId("detailListen").addEventListener("click", () => speak(copy, item.id));
}

async function toggleFavorite(id) {
  if (!state.user) {
    toast("Sign in to save places to your account.");
    openAuth();
    return;
  }
  const exists = state.favorites.has(id);
  try {
    await api(`/api/me/favorites/${encodeURIComponent(id)}`, { method: exists ? "DELETE" : "PUT" });
    if (exists) {
      state.favorites.delete(id);
      toast("Removed from your saved places.");
    } else {
      state.favorites.add(id);
      toast("Saved to your account.");
    }
    updateSaveButtons();
    if (byId("page-saved").classList.contains("active")) renderSaved();
  } catch (error) {
    toast(error.message);
  }
}

function updateSaveButtons() {
  document.querySelectorAll("[data-save]").forEach((button) => {
    const isSaved = state.favorites.has(button.dataset.save);
    button.textContent = button.classList.contains("save-toggle") && button.closest("#landmarkDetail")
      ? (isSaved ? "♥ Saved" : "♡ Save this place")
      : (isSaved ? "♥" : "♡");
    button.setAttribute("aria-label", isSaved ? "Remove saved place" : "Save place");
  });
}

function renderSaved() {
  const container = byId("savedLandmarks");
  if (!state.user) {
    container.innerHTML = '<div class="saved-empty" style="grid-column:1/-1"><span style="font-size:28px">♡</span><strong>Sign in to save places</strong>Your saved landmarks are securely linked to your account.<br><button class="btn" id="savedSignIn" style="margin-top:15px">Sign in</button></div>';
    byId("savedSignIn").addEventListener("click", () => openAuth());
    return;
  }
  const items = state.landmarks.filter((item) => state.favorites.has(item.id));
  container.innerHTML = items.length
    ? items.map(landmarkCard).join("")
    : '<div class="saved-empty" style="grid-column:1/-1"><span style="font-size:28px">♡</span><strong>No saved places just yet</strong>Save a landmark and it will be waiting here when you return.</div>';
}

function speak(text, landmarkId) {
  if (!("speechSynthesis" in window)) {
    toast("Audio narration is not available in this browser.");
    return;
  }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = state.language === "hi" ? "hi-IN" : "en-IN";
  utterance.onstart = () => api("/api/interactions", {
    method: "POST",
    body: JSON.stringify({ landmarkId, type: "audio" }),
  }).catch((error) => toast(error.message));
  window.speechSynthesis.speak(utterance);
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    toast("Camera access requires HTTPS or a supported browser.");
    return;
  }
  try {
    state.cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    const video = byId("cameraVideo");
    video.srcObject = state.cameraStream;
    video.hidden = false;
    byId("cameraButton").hidden = true;
    byId("stopCamera").hidden = false;
    if (state.currentLandmark) {
      api("/api/interactions", {
        method: "POST",
        body: JSON.stringify({ landmarkId: state.currentLandmark.id, type: "ar" }),
      }).catch((error) => toast(error.message));
    }
  } catch (error) {
    if (error.name === "NotAllowedError" || error.name === "PermissionDeniedError") toast("Camera permission was declined. You can still read or listen to the story.");
    else if (error.name === "NotFoundError") toast("No camera was found. You can still read or listen to the story.");
    else toast("Camera could not start. Try HTTPS or localhost and check browser permissions.");
  }
}

function stopCamera() {
  if (state.cameraStream) state.cameraStream.getTracks().forEach((track) => track.stop());
  state.cameraStream = null;
  const video = byId("cameraVideo");
  if (video) {
    video.srcObject = null;
    video.hidden = true;
  }
  if (byId("cameraButton")) byId("cameraButton").hidden = false;
  if (byId("stopCamera")) byId("stopCamera").hidden = true;
}

function setArLandmark(id) {
  const item = allLandmarks().find((landmark) => landmark.id === id) || allLandmarks()[0];
  if (!item) return;
  state.currentLandmark = item;
  byId("arLandmarkName").textContent = item.name;
  byId("arStoryText").textContent = state.language === "hi" && item.hi ? item.hi : item.summary;
  byId("arMarkerText").textContent = item.name === "Hawa Mahal" ? "A window to the past" : "A story in the stone";
  byId("arLandmarkSelect").value = item.id;
}

function initArOptions() {
  byId("arLandmarkSelect").innerHTML = allLandmarks().map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join("");
  setArLandmark(state.currentLandmark?.id || allLandmarks()[0]?.id);
}

async function renderAdmin() {
  if (state.user?.role !== "admin") return;
  const [{ counts, popularLandmarks, routes }] = await Promise.all([api("/api/admin/overview")]);
  byId("adminStats").innerHTML = `<div class="stat"><strong>${counts.visitors}</strong><span>Registered visitors</span></div><div class="stat"><strong>${counts.sessions}</strong><span>Visitor sessions</span></div><div class="stat"><strong>${counts.views}</strong><span>Landmark story views</span></div><div class="stat"><strong>${counts.ar_interactions}</strong><span>Camera story interactions</span></div><div class="stat"><strong>${counts.average_seconds}s</strong><span>Average story time</span></div>`;
  byId("adminTable").innerHTML = popularLandmarks.map((item) => `<tr><td>${escapeHtml(item.name)}</td><td>${item.views}</td><td class="admin-actions"><button type="button" data-edit-landmark="${escapeHtml(item.id)}">Edit</button><button type="button" data-delete-landmark="${escapeHtml(item.id)}">Delete</button></td></tr>`).join("");
  byId("routeTable").innerHTML = routes.map((route) => `<tr><td>${escapeHtml(route.name)}</td><td>${route.visitors}</td><td>${route.views}</td></tr>`).join("");
  byId("newRoute").innerHTML = routes.map((route) => `<option value="${escapeHtml(route.id)}">${escapeHtml(route.name)} · ${escapeHtml(route.city)}</option>`).join("");
}

async function submitLandmark(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submitButton = form.querySelector('[type="submit"]');
  submitButton.disabled = true;
  try {
    let image = byId("newImage").value.trim();
    const file = byId("newImageFile").files[0];
    if (file) {
      const body = new FormData();
      body.append("image", file);
      const uploaded = await api("/api/admin/uploads", { method: "POST", body });
      image = uploaded.url;
    }
    const payload = {
      routeId: byId("newRoute").value,
      name: byId("newName").value.trim(),
      year: byId("newYear").value.trim(),
      period: byId("newYear").value.trim(),
      address: byId("newAddress").value.trim(),
      type: byId("newType").value.trim(),
      summary: byId("newSummary").value.trim(),
      en: byId("newEnglish").value.trim(),
      hi: byId("newHindi").value.trim(),
      source: byId("newSource").value.trim(),
      sourceLabel: byId("newSourceLabel").value.trim(),
      timeline: byId("newTimeline").value.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
        const separator = line.indexOf("|");
        if (separator < 1 || !line.slice(separator + 1).trim()) throw new Error("Write timeline entries as “year | event”.");
        return [line.slice(0, separator).trim(), line.slice(separator + 1).trim()];
      }),
      image,
    };
    const editId = form.dataset.editId;
    const { landmark } = await api(editId ? `/api/admin/landmarks/${encodeURIComponent(editId)}` : "/api/admin/landmarks", {
      method: editId ? "PATCH" : "POST",
      body: JSON.stringify(payload),
    });
    const item = normalizeLandmark(landmark);
    if (editId) {
      const index = state.landmarks.findIndex((entry) => entry.id === editId);
      state.landmarks[index] = item;
      delete form.dataset.editId;
    } else {
      state.landmarks.push(item);
    }
    form.reset();
    submitButton.textContent = "Add landmark";
    renderRoutes();
    renderMap();
    initArOptions();
    await renderAdmin();
    toast(editId ? "Landmark story updated." : "Landmark story published.");
  } catch (error) {
    toast(error.message);
  } finally {
    submitButton.disabled = false;
  }
}

async function submitRoute(event) {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    const { route } = await api("/api/admin/routes", {
      method: "POST",
      body: JSON.stringify({
        name: byId("routeName").value.trim(),
        city: byId("routeCity").value.trim(),
        description: byId("routeDescription").value.trim(),
        distance: byId("routeDistance").value.trim(),
        duration: byId("routeDuration").value.trim(),
      }),
    });
    state.routes.push(route);
    state.currentRoute = route;
    form.reset();
    renderRoutes();
    renderMap();
    await renderAdmin();
    toast("Heritage route added.");
  } catch (error) {
    toast(error.message);
  }
}

async function loadApp() {
  await getCsrfToken();
  const [{ user }, { routes }, { landmarks }] = await Promise.all([
    api("/api/me"),
    api("/api/routes"),
    api("/api/landmarks"),
  ]);
  state.user = user;
  state.routes = routes;
  state.landmarks = landmarks.map(normalizeLandmark);
  state.currentRoute = routes[0] || null;
  await loadFavorites();
  updateAccountUI();
  renderRoutes();
  renderMap();
  initArOptions();
  byId("languageSelect").value = state.language;

  const hash = location.hash.slice(1);
  if (hash.startsWith("landmark/")) {
    await openLandmark(decodeURIComponent(hash.slice("landmark/".length)));
  } else if (["home", "routes", "map", "ar", "saved", "admin"].includes(hash)) {
    showPage(hash, false);
  }
}

document.addEventListener("click", (event) => {
  const target = event.target.closest("[data-page],[data-goto],[data-open],[data-save],[data-route],[data-edit-landmark],[data-delete-landmark]");
  if (!target) return;
  if (target.dataset.page) {
    showPage(target.dataset.page);
  } else if (target.dataset.save) {
    event.stopPropagation();
    toggleFavorite(target.dataset.save);
  } else if (target.dataset.open) {
    openLandmark(target.dataset.open);
  } else if (target.dataset.editLandmark) {
    const item = state.landmarks.find((landmark) => landmark.id === target.dataset.editLandmark);
    if (!item) return;
    const form = byId("landmarkForm");
    form.dataset.editId = item.id;
    byId("newName").value = item.name;
    byId("newRoute").value = item.routeId;
    byId("newYear").value = item.year || "";
    byId("newAddress").value = item.address || "";
    byId("newType").value = item.type || "";
    byId("newSummary").value = item.summary || "";
    byId("newEnglish").value = item.en || "";
    byId("newHindi").value = item.hi || "";
    byId("newSource").value = item.source || "";
    byId("newSourceLabel").value = item.sourceLabel || "";
    byId("newTimeline").value = item.timeline.map((entry) => `${entry[0]} | ${entry[1]}`).join("\n");
    byId("newImage").value = item.image || "";
    form.querySelector('[type="submit"]').textContent = "Save changes";
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  } else if (target.dataset.deleteLandmark) {
    const item = state.landmarks.find((landmark) => landmark.id === target.dataset.deleteLandmark);
    if (!item || !confirm(`Delete ${item.name} and its saved-place references?`)) return;
    api(`/api/admin/landmarks/${encodeURIComponent(item.id)}`, { method: "DELETE" }).then(() => {
      state.landmarks = state.landmarks.filter((entry) => entry.id !== item.id);
      state.favorites.delete(item.id);
      renderRoutes();
      renderMap();
      initArOptions();
      renderAdmin();
      toast("Landmark removed.");
    }).catch((error) => toast(error.message));
  } else if (target.dataset.route) {
    const route = state.routes.find((item) => item.id === target.dataset.route);
    if (route) state.currentRoute = route;
    renderMap();
    showPage("map");
  } else if (target.dataset.arTarget) {
    setArLandmark(target.dataset.arTarget);
    initArOptions();
    showPage("ar");
  } else if (target.dataset.goto) {
    if (target.dataset.arTarget) setArLandmark(target.dataset.arTarget);
    showPage(target.dataset.goto);
    if (target.dataset.goto === "ar") initArOptions();
  }
});

document.addEventListener("keydown", (event) => {
  if ((event.key === "Enter" || event.key === " ") && event.target.matches(".route-card,.landmark-card")) {
    event.preventDefault();
    if (event.target.dataset.open) openLandmark(event.target.dataset.open);
    else {
      const route = state.routes.find((item) => item.id === event.target.dataset.route);
      if (route) state.currentRoute = route;
      renderMap();
      showPage("map");
    }
  }
});

document.querySelectorAll(".map-point").forEach((point) => {
  point.addEventListener("click", () => openLandmark(point.dataset.landmark));
  point.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") openLandmark(point.dataset.landmark);
  });
});

byId("menuToggle").addEventListener("click", () => byId("sidebar").classList.toggle("open"));
byId("loginButton").addEventListener("click", () => openAuth());
byId("authClose").addEventListener("click", closeAuth);
byId("authBackdrop").addEventListener("click", (event) => {
  if (event.target === byId("authBackdrop")) closeAuth();
});
document.querySelectorAll("[data-auth-mode]").forEach((button) => button.addEventListener("click", () => setAuthMode(button.dataset.authMode)));
byId("authForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = byId("authSubmit");
  submit.disabled = true;
  try {
    const registering = state.authMode === "register";
    const payload = {
      email: byId("authEmail").value.trim(),
      password: byId("authPassword").value,
    };
    if (registering) {
      payload.name = byId("authName").value.trim();
      payload.language = state.language;
    }
    const { user } = await api(registering ? "/api/auth/register" : "/api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    state.user = user;
    await getCsrfToken();
    await loadFavorites();
    updateAccountUI();
    closeAuth();
    if (byId("page-saved").classList.contains("active")) renderSaved();
    toast(registering ? "Your account is ready." : `Welcome back, ${user.name}.`);
  } catch (error) {
    toast(error.message);
  } finally {
    submit.disabled = false;
  }
});

byId("logoutButton").addEventListener("click", async () => {
  try {
    await api("/api/auth/logout", { method: "POST", body: JSON.stringify({}) });
    state.user = null;
    state.favorites.clear();
    await getCsrfToken();
    updateAccountUI();
    closeAuth();
    if (byId("page-admin").classList.contains("active")) showPage("home");
    toast("You are signed out.");
  } catch (error) {
    toast(error.message);
  }
});

byId("installHint").addEventListener("click", () => toast("Bookmark this page to keep your guide close."));
byId("cameraButton").addEventListener("click", startCamera);
byId("stopCamera").addEventListener("click", stopCamera);
byId("arLandmarkSelect").addEventListener("change", (event) => setArLandmark(event.target.value));
byId("listenButton").addEventListener("click", () => {
  if (state.currentLandmark) {
    const text = state.language === "hi" && state.currentLandmark.hi
      ? state.currentLandmark.hi
      : state.currentLandmark.en || state.currentLandmark.summary;
    speak(text, state.currentLandmark.id);
  }
});
byId("languageSelect").addEventListener("change", (event) => {
  state.language = event.target.value;
  localStorage.setItem("yatra-language", state.language);
  if (state.user) {
    api("/api/me", { method: "PATCH", body: JSON.stringify({ language: state.language }) })
      .then(({ user }) => { state.user = user; })
      .catch((error) => toast(error.message));
  }
  if (state.currentLandmark && byId("page-detail").classList.contains("active")) renderDetail(state.currentLandmark);
  if (state.currentLandmark) setArLandmark(state.currentLandmark.id);
});
byId("landmarkForm").addEventListener("submit", submitLandmark);
byId("routeForm").addEventListener("submit", submitRoute);
window.addEventListener("hashchange", () => {
  const hash = location.hash.slice(1);
  if (hash.startsWith("landmark/")) openLandmark(decodeURIComponent(hash.slice("landmark/".length)));
  else if (["home", "routes", "map", "ar", "saved", "admin"].includes(hash)) showPage(hash, false);
});
window.addEventListener("pagehide", recordStoryDuration);

loadApp().catch((error) => {
  console.error(error);
  toast(error.message);
});
