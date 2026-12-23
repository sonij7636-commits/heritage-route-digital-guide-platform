const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const { createDatabase } = require("./src/database");
const { SQLiteSessionStore } = require("./src/session-store");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(ROOT, "data", "uploads");
const isProduction = process.env.NODE_ENV === "production";

function createApp(options = {}) {
  const db = options.db || createDatabase(options.databasePath);
  const app = express();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  });

  if (isProduction && !process.env.SESSION_SECRET) {
    throw new Error("SESSION_SECRET must be set in production.");
  }
  if (isProduction) app.set("trust proxy", 1);

  app.disable("x-powered-by");
  app.use((req, res, next) => {
    const origin = req.get("Origin");
    const localPreview = !isProduction && origin && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
    if (localPreview) {
      res.set("Access-Control-Allow-Origin", origin);
      res.set("Access-Control-Allow-Credentials", "true");
      res.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      res.set("Access-Control-Allow-Headers", "Content-Type, X-CSRF-Token");
      res.vary("Origin");
      if (req.method === "OPTIONS") return res.sendStatus(204);
    }
    next();
  });
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:", "https://images.unsplash.com"],
        mediaSrc: ["'self'", "blob:"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: isProduction ? [] : null,
      },
    },
  }));
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use(express.json({ limit: "64kb" }));
  app.use(session({
    name: "yatra.sid",
    secret: process.env.SESSION_SECRET || crypto.randomBytes(48).toString("hex"),
    store: new SQLiteSessionStore(db),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: isProduction,
      maxAge: 1000 * 60 * 60 * 24 * 14,
    },
  }));

  function readCsrfToken(req) {
    if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString("hex");
    return req.session.csrfToken;
  }

  function csrfProtection(req, res, next) {
    const expected = req.session.csrfToken;
    const supplied = req.get("x-csrf-token");
    if (!expected || !supplied || !/^[a-f\d]{64}$/i.test(supplied) || supplied.length !== expected.length ||
        !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
      return res.status(403).json({ error: "Your session token expired. Refresh and try again." });
    }
    next();
  }

  function requireAuth(req, res, next) {
    if (!req.session.userId) return res.status(401).json({ error: "Sign in to continue." });
    const user = db.prepare("SELECT id, name, email, role, language FROM users WHERE id = ?").get(req.session.userId);
    if (!user) {
      req.session.destroy(() => {});
      return res.status(401).json({ error: "Your account session has expired. Sign in again." });
    }
    req.user = user;
    next();
  }

  function requireAdmin(req, res, next) {
    if (!req.user || req.user.role !== "admin") return res.status(403).json({ error: "Administrator access is required." });
    next();
  }

  function validateLandmark(body, partial = false) {
    const fields = ["name", "summary", "year", "period", "address", "type", "image", "en", "hi", "source", "sourceLabel"];
    const result = {};
    for (const field of fields) {
      if (partial && body[field] === undefined) continue;
      const value = typeof body[field] === "string" ? body[field].trim() : "";
      const max = field === "summary" || field === "en" || field === "hi" ? 6000 : field === "source" || field === "image" ? 2048 : 180;
      if (!partial && ["name", "summary"].includes(field) && !value) {
        return { error: `${field} is required.` };
      }
      if (value.length > max) return { error: `${field} must be ${max} characters or fewer.` };
      result[field] = value || null;
    }
    if (result.image && !result.image.startsWith("/uploads/") && !/^https:\/\/images\.unsplash\.com\//i.test(result.image)) {
      return { error: "Use an uploaded image or a trusted Unsplash image URL." };
    }
    if (result.source && !/^https:\/\//i.test(result.source)) return { error: "Source links must use HTTPS." };
    return { value: result };
  }

  function validateTimeline(value) {
    if (value === undefined) return { value: undefined };
    if (!Array.isArray(value) || value.length > 12) return { error: "Timeline must contain no more than 12 entries." };
    const entries = [];
    for (const entry of value) {
      if (!Array.isArray(entry) || entry.length !== 2 ||
          typeof entry[0] !== "string" || typeof entry[1] !== "string" ||
          !entry[0].trim() || !entry[1].trim() || entry[0].length > 80 || entry[1].length > 500) {
        return { error: "Each timeline entry needs a label (up to 80 characters) and description (up to 500 characters)." };
      }
      entries.push([entry[0].trim(), entry[1].trim()]);
    }
    return { value: JSON.stringify(entries) };
  }

  function landmarkById(id) {
    return db.prepare("SELECT * FROM landmarks WHERE id = ?").get(id);
  }

  function recordInteraction(req, landmarkId, type, durationMs = 0) {
    db.prepare(`INSERT INTO interactions (user_id, session_id, landmark_id, type, duration_ms)
      VALUES (?, ?, ?, ?, ?)`).run(
      req.session.userId || null,
      req.sessionID,
      landmarkId,
      type,
      Math.min(Math.max(Number(durationMs) || 0, 0), 3600000)
    );
  }

  app.get("/api/csrf", (req, res) => {
    res.json({ token: readCsrfToken(req) });
  });

  app.get("/api/me", (req, res) => {
    const user = req.session.userId
      ? db.prepare("SELECT id, name, email, role, language FROM users WHERE id = ?").get(req.session.userId)
      : null;
    res.json({ user: user || null });
  });

  app.patch("/api/me", csrfProtection, requireAuth, (req, res) => {
    if (req.body?.language !== "en" && req.body?.language !== "hi") {
      return res.status(400).json({ error: "Choose English or Hindi." });
    }
    db.prepare("UPDATE users SET language = ? WHERE id = ?").run(req.body.language, req.user.id);
    res.json({ user: db.prepare("SELECT id, name, email, role, language FROM users WHERE id = ?").get(req.user.id) });
  });

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many sign-in attempts. Please wait a little and try again." },
  });

  app.post("/api/auth/register", authLimiter, csrfProtection, async (req, res, next) => {
    try {
      const { name, email, password, language } = req.body || {};
      if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 80) {
        return res.status(400).json({ error: "Name must be between 2 and 80 characters." });
      }
      if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
        return res.status(400).json({ error: "Enter a valid email address." });
      }
      if (typeof password !== "string" || password.length < 10 || Buffer.byteLength(password, "utf8") > 72) {
        return res.status(400).json({ error: "Password must be at least 10 characters and no more than 72 UTF-8 bytes." });
      }
      const normalizedEmail = email.trim().toLowerCase();
      if (db.prepare("SELECT id FROM users WHERE email = ?").get(normalizedEmail)) {
        return res.status(409).json({ error: "An account with that email already exists." });
      }
      const passwordHash = await bcrypt.hash(password, 12);
      const id = crypto.randomUUID();
      db.prepare("INSERT INTO users (id, name, email, password_hash, role, language) VALUES (?, ?, ?, ?, 'visitor', ?)")
        .run(id, name.trim(), normalizedEmail, passwordHash, language === "hi" ? "hi" : "en");
      req.session.regenerate((error) => {
        if (error) return next(error);
        req.session.userId = id;
        readCsrfToken(req);
        req.session.save((saveError) => {
          if (saveError) return next(saveError);
          res.status(201).json({ user: db.prepare("SELECT id, name, email, role, language FROM users WHERE id = ?").get(id) });
        });
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/auth/login", authLimiter, csrfProtection, async (req, res, next) => {
    try {
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      const password = typeof req.body?.password === "string" ? req.body.password : "";
      const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
      const validPassword = user && Buffer.byteLength(password, "utf8") <= 72 && await bcrypt.compare(password, user.password_hash);
      if (!validPassword) return res.status(401).json({ error: "Email or password is incorrect." });
      req.session.regenerate((error) => {
        if (error) return next(error);
        req.session.userId = user.id;
        readCsrfToken(req);
        req.session.save((saveError) => {
          if (saveError) return next(saveError);
          res.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role, language: user.language } });
        });
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/auth/logout", csrfProtection, (req, res, next) => {
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie("yatra.sid", { httpOnly: true, sameSite: "lax", secure: isProduction });
      res.json({ ok: true });
    });
  });

  app.get("/api/routes", (_req, res) => {
    res.json({ routes: db.prepare("SELECT id, name, city, description, distance, duration FROM routes ORDER BY name").all() });
  });

  app.get("/api/landmarks", (_req, res) => {
    res.json({ landmarks: db.prepare("SELECT * FROM landmarks ORDER BY route_id, sort_order, name").all() });
  });

  app.get("/api/landmarks/:id", (req, res) => {
    const landmark = landmarkById(req.params.id);
    if (!landmark) return res.status(404).json({ error: "That landmark could not be found." });
    res.json({ landmark });
  });

  app.post("/api/interactions", csrfProtection, (req, res) => {
    const { landmarkId, type, durationMs } = req.body || {};
    if (!landmarkById(landmarkId)) return res.status(404).json({ error: "That landmark could not be found." });
    if (!["view", "ar", "audio", "duration"].includes(type)) return res.status(400).json({ error: "Choose a valid interaction type." });
    recordInteraction(req, landmarkId, type, durationMs);
    res.status(201).json({ ok: true });
  });

  app.get("/api/me/favorites", requireAuth, (req, res) => {
    res.json({ favorites: db.prepare(`SELECT l.* FROM favorites f JOIN landmarks l ON l.id = f.landmark_id
      WHERE f.user_id = ? ORDER BY f.created_at DESC`).all(req.user.id) });
  });

  app.put("/api/me/favorites/:landmarkId", csrfProtection, requireAuth, (req, res) => {
    if (!landmarkById(req.params.landmarkId)) return res.status(404).json({ error: "That landmark could not be found." });
    db.prepare("INSERT OR IGNORE INTO favorites (user_id, landmark_id) VALUES (?, ?)").run(req.user.id, req.params.landmarkId);
    res.status(201).json({ ok: true });
  });

  app.delete("/api/me/favorites/:landmarkId", csrfProtection, requireAuth, (req, res) => {
    db.prepare("DELETE FROM favorites WHERE user_id = ? AND landmark_id = ?").run(req.user.id, req.params.landmarkId);
    res.json({ ok: true });
  });

  app.get("/api/admin/overview", requireAuth, requireAdmin, (_req, res) => {
    const counts = db.prepare(`SELECT
      (SELECT COUNT(*) FROM users WHERE role = 'visitor') AS visitors,
      (SELECT COUNT(DISTINCT session_id) FROM interactions) AS sessions,
      (SELECT COUNT(*) FROM interactions WHERE type = 'view') AS views,
      (SELECT COUNT(*) FROM interactions WHERE type = 'ar') AS ar_interactions,
      (SELECT COALESCE(ROUND(AVG(duration_ms) / 1000.0, 1), 0) FROM interactions WHERE type = 'duration' AND duration_ms > 0) AS average_seconds`).get();
    const popularLandmarks = db.prepare(`SELECT l.id, l.name, COUNT(i.id) AS views
      FROM landmarks l LEFT JOIN interactions i ON i.landmark_id = l.id AND i.type = 'view'
      GROUP BY l.id ORDER BY views DESC, l.sort_order, l.name`).all();
    const routes = db.prepare(`SELECT r.id, r.name, r.city, r.description, r.distance, r.duration,
      COUNT(DISTINCT CASE WHEN i.type = 'view' THEN i.session_id END) AS visitors,
      SUM(CASE WHEN i.type = 'view' THEN 1 ELSE 0 END) AS views
      FROM routes r LEFT JOIN landmarks l ON l.route_id = r.id
      LEFT JOIN interactions i ON i.landmark_id = l.id
      GROUP BY r.id ORDER BY r.name`).all();
    res.json({ counts, popularLandmarks, routes });
  });

  app.post("/api/admin/routes", csrfProtection, requireAuth, requireAdmin, (req, res) => {
    const { name, city, description, distance, duration } = req.body || {};
    if (![name, city, description].every((value) => typeof value === "string" && value.trim())) {
      return res.status(400).json({ error: "Route name, city, and description are required." });
    }
    if ([name, city, description].some((value) => value.length > 500)) return res.status(400).json({ error: "Route fields must be 500 characters or fewer." });
    const id = crypto.randomUUID();
    db.prepare("INSERT INTO routes (id, name, city, description, distance, duration) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, name.trim(), city.trim(), description.trim(), String(distance || "").slice(0, 80), String(duration || "").slice(0, 80));
    res.status(201).json({ route: db.prepare("SELECT * FROM routes WHERE id = ?").get(id) });
  });

  app.post("/api/admin/landmarks", csrfProtection, requireAuth, requireAdmin, (req, res) => {
    const validated = validateLandmark(req.body || {});
    if (validated.error) return res.status(400).json({ error: validated.error });
    const timeline = validateTimeline(req.body.timeline);
    if (timeline.error) return res.status(400).json({ error: timeline.error });
    const routeId = req.body.routeId;
    if (!db.prepare("SELECT id FROM routes WHERE id = ?").get(routeId)) return res.status(400).json({ error: "Choose an existing route." });
    const id = crypto.randomUUID();
    const item = validated.value;
    db.prepare(`INSERT INTO landmarks
      (id, route_id, name, year, period, address, type, image, summary, en, hi, source, source_label, timeline_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, routeId, item.name, item.year, item.period, item.address, item.type, item.image, item.summary, item.en, item.hi, item.source, item.sourceLabel, timeline.value || "[]");
    res.status(201).json({ landmark: landmarkById(id) });
  });

  app.patch("/api/admin/landmarks/:id", csrfProtection, requireAuth, requireAdmin, (req, res) => {
    const current = landmarkById(req.params.id);
    if (!current) return res.status(404).json({ error: "That landmark could not be found." });
    const validated = validateLandmark(req.body || {}, true);
    if (validated.error) return res.status(400).json({ error: validated.error });
    const timeline = validateTimeline(req.body.timeline);
    if (timeline.error) return res.status(400).json({ error: timeline.error });
    if (req.body.routeId !== undefined && !db.prepare("SELECT id FROM routes WHERE id = ?").get(req.body.routeId)) {
      return res.status(400).json({ error: "Choose an existing route." });
    }
    const values = { ...validated.value };
    if (req.body.routeId !== undefined) values.routeId = req.body.routeId;
    if (timeline.value !== undefined) values.timelineJson = timeline.value;
    const fields = Object.keys(values);
    if (fields.length) {
      const columns = { sourceLabel: "source_label", routeId: "route_id", timelineJson: "timeline_json" };
      const updates = fields.map((field) => `${columns[field] || field} = @${field}`).join(", ");
      db.prepare(`UPDATE landmarks SET ${updates} WHERE id = @id`)
        .run({ ...values, id: req.params.id });
    }
    res.json({ landmark: landmarkById(req.params.id) });
  });

  app.delete("/api/admin/landmarks/:id", csrfProtection, requireAuth, requireAdmin, (req, res) => {
    const landmark = landmarkById(req.params.id);
    if (!landmark) return res.status(404).json({ error: "That landmark could not be found." });
    db.prepare("DELETE FROM landmarks WHERE id = ?").run(req.params.id);
    res.json({ ok: true });
  });

  app.post("/api/admin/uploads", csrfProtection, requireAuth, requireAdmin, upload.single("image"), async (req, res, next) => {
    try {
      if (!req.file) return res.status(400).json({ error: "Choose an image to upload." });
      const buffer = req.file.buffer;
      let extension;
      if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) extension = ".jpg";
      else if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) extension = ".png";
      else if (buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP") extension = ".webp";
      else return res.status(400).json({ error: "Upload a valid JPEG, PNG, or WebP image." });
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
      const filename = `${crypto.randomUUID()}${extension}`;
      await fs.promises.writeFile(path.join(UPLOAD_DIR, filename), buffer, { flag: "wx" });
      res.status(201).json({ url: `/uploads/${filename}` });
    } catch (error) {
      next(error);
    }
  });

  app.use("/uploads", express.static(UPLOAD_DIR, { index: false, maxAge: isProduction ? "1d" : 0 }));
  app.use("/public", express.static(PUBLIC_DIR, { index: false, maxAge: isProduction ? "1h" : 0 }));
  app.get("/", (_req, res) => res.sendFile(path.join(ROOT, "index.html")));
  app.get("/health", (_req, res) => res.json({ status: "ok" }));

  app.use((error, _req, res, _next) => {
    if (error instanceof multer.MulterError) {
      const message = error.code === "LIMIT_FILE_SIZE" ? "Images must be 8 MB or smaller." : "The image upload could not be processed.";
      return res.status(400).json({ error: message });
    }
    console.error(error);
    res.status(500).json({ error: "An unexpected server error occurred." });
  });

  return { app, db };
}

async function seedAdmin(db) {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email && !password) return;
  if (!email || typeof password !== "string" || password.length < 12 || Buffer.byteLength(password, "utf8") > 72) {
    throw new Error("Set both ADMIN_EMAIL and ADMIN_PASSWORD (12 or more characters, at most 72 UTF-8 bytes) to provision an administrator.");
  }
  const existing = db.prepare("SELECT role FROM users WHERE email = ?").get(email);
  if (existing) {
    if (existing.role !== "admin") throw new Error("ADMIN_EMAIL belongs to a visitor account. Choose a separate administrator email.");
    return;
  }
  const id = crypto.randomUUID();
  const hash = await bcrypt.hash(password, 12);
  db.prepare("INSERT INTO users (id, name, email, password_hash, role) VALUES (?, ?, ?, ?, 'admin')")
    .run(id, process.env.ADMIN_NAME?.trim().slice(0, 80) || "Guide administrator", email, hash);
  console.log(`Created the initial administrator account for ${email}.`);
}

if (require.main === module) {
  const { app, db } = createApp();
  seedAdmin(db).then(() => {
    const port = Number(process.env.PORT) || 3000;
    const server = app.listen(port, () => console.log(`Yatra is listening on port ${port}.`));
    const shutdown = () => server.close(() => {
      db.close();
      process.exit(0);
    });
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { createApp, seedAdmin };
