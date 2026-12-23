const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const test = require("node:test");
const bcrypt = require("bcryptjs");
const request = require("supertest");
const { createApp } = require("../server");

const { app, db } = createApp({ databasePath: ":memory:" });
const visitor = request.agent(app);
const administrator = request.agent(app);
const visitorPassword = "visitor-password-123";
const adminPassword = "administrator-password-123";
let visitorCsrf;
let adminCsrf;

test("public routes and landmark stories are available", async () => {
  const homepage = await request(app).get("/").expect(200);
  assert.match(homepage.text, /Heritage Route Digital Guide|Yatra/);
  assert.match(homepage.text, /\/public\/app\.js/);
  await request(app).options("/api/csrf")
    .set("Origin", "http://127.0.0.1:5500")
    .set("Access-Control-Request-Method", "GET")
    .expect("Access-Control-Allow-Credentials", "true")
    .expect(204);
  await request(app).get("/health").expect(200, { status: "ok" });
  const routes = await request(app).get("/api/routes").expect(200);
  assert.equal(routes.body.routes[0].id, "pink-city");
  const landmarks = await request(app).get("/api/landmarks").expect(200);
  assert.deepEqual(landmarks.body.landmarks.map((item) => item.id), ["hawa-mahal", "city-palace", "jantar-mantar"]);
  await request(app).get("/api/landmarks/not-a-landmark").expect(404);
});

test("registration validates input, creates a visitor account, and protects writes", async () => {
  const csrf = await visitor.get("/api/csrf").expect(200);
  visitorCsrf = csrf.body.token;
  assert.equal((await visitor.get("/api/csrf").expect(200)).headers["cache-control"], "no-store");
  await visitor.post("/api/auth/register").set("X-CSRF-Token", "g".repeat(64))
    .send({ name: "Guide Visitor", email: "VISITOR@example.com", password: visitorPassword })
    .expect(403);
  await visitor.post("/api/auth/register")
    .set("X-CSRF-Token", visitorCsrf)
    .send({ name: "Guide Visitor", email: "VISITOR@example.com", password: "short" })
    .expect(400);
  await visitor.post("/api/auth/register")
    .set("X-CSRF-Token", visitorCsrf)
    .send({ name: "Guide Visitor", email: "VISITOR@example.com", password: `${"a".repeat(73)}` })
    .expect(400);

  await visitor.post("/api/auth/register")
    .set("X-CSRF-Token", visitorCsrf)
    .send({ name: "Guide Visitor", email: "VISITOR@example.com", password: visitorPassword })
    .expect(201);
  const currentUser = await visitor.get("/api/me").expect(200);
  assert.equal(currentUser.body.user.role, "visitor");
  visitorCsrf = (await visitor.get("/api/csrf").expect(200)).body.token;
  const language = await visitor.patch("/api/me")
    .set("X-CSRF-Token", visitorCsrf)
    .send({ language: "hi" })
    .expect(200);
  assert.equal(language.body.user.language, "hi");

  await visitor.post("/api/auth/register")
    .set("X-CSRF-Token", visitorCsrf)
    .send({ name: "Another Visitor", email: "visitor@example.com", password: visitorPassword })
    .expect(409);
});

test("visitors can persist favorites and interactions but cannot access administration", async () => {
  await visitor.get("/api/admin/overview").expect(403);
  visitorCsrf = (await visitor.get("/api/csrf").expect(200)).body.token;
  await visitor.put("/api/me/favorites/hawa-mahal")
    .set("X-CSRF-Token", visitorCsrf)
    .expect(201);
  const favorites = await visitor.get("/api/me/favorites").expect(200);
  assert.equal(favorites.body.favorites[0].name, "Hawa Mahal");

  await visitor.post("/api/interactions")
    .set("X-CSRF-Token", visitorCsrf)
    .send({ landmarkId: "hawa-mahal", type: "view", durationMs: 1200 })
    .expect(201);
  await visitor.post("/api/interactions")
    .set("X-CSRF-Token", visitorCsrf)
    .send({ landmarkId: "hawa-mahal", type: "duration", durationMs: 1200 })
    .expect(201);
  await visitor.post("/api/interactions")
    .set("X-CSRF-Token", visitorCsrf)
    .send({ landmarkId: "hawa-mahal", type: "invalid" })
    .expect(400);

  await visitor.delete("/api/me/favorites/hawa-mahal")
    .set("X-CSRF-Token", visitorCsrf)
    .expect(200);
  assert.equal((await visitor.get("/api/me/favorites").expect(200)).body.favorites.length, 0);
});

test("only administrators can add persistent routes and landmark content", async () => {
  const adminId = crypto.randomUUID();
  const hash = await bcrypt.hash(adminPassword, 4);
  db.prepare("INSERT INTO users (id, name, email, password_hash, role) VALUES (?, ?, ?, ?, 'admin')")
    .run(adminId, "Site Administrator", "admin@example.com", hash);
  adminCsrf = (await administrator.get("/api/csrf").expect(200)).body.token;
  await administrator.post("/api/auth/login")
    .set("X-CSRF-Token", adminCsrf)
    .send({ email: "admin@example.com", password: adminPassword })
    .expect(200);

  adminCsrf = (await administrator.get("/api/csrf").expect(200)).body.token;
  const overview = await administrator.get("/api/admin/overview").expect(200);
  assert.equal(overview.body.counts.visitors, 1);
  assert.equal(overview.body.counts.average_seconds, 1.2);
  assert.equal(overview.body.popularLandmarks.find((item) => item.id === "hawa-mahal").views, 1);
  assert.equal(overview.body.routes[0].views, 1);

  await administrator.post("/api/admin/landmarks")
    .set("X-CSRF-Token", adminCsrf)
    .send({ routeId: "pink-city", name: "New landmark", summary: "A verified short story.", image: "javascript:alert(1)" })
    .expect(400);

  const created = await administrator.post("/api/admin/landmarks")
    .set("X-CSRF-Token", adminCsrf)
    .send({
      routeId: "pink-city",
      name: "New landmark",
      year: "1887",
      summary: "A verified short story.",
      en: "A detailed English story.",
      hi: "एक हिंदी कहानी।",
      sourceLabel: "Archive",
      timeline: [["1887", "The site opens to visitors."]],
      source: "https://example.org/history",
    })
    .expect(201);
  assert.equal(created.body.landmark.name, "New landmark");
  assert.deepEqual(JSON.parse(created.body.landmark.timeline_json), [["1887", "The site opens to visitors."]]);

  const updated = await administrator.patch(`/api/admin/landmarks/${created.body.landmark.id}`)
    .set("X-CSRF-Token", adminCsrf)
    .send({ summary: "An updated verified story.", sourceLabel: "Museum archive", timeline: [["1887", "Updated event."]] })
    .expect(200);
  assert.equal(updated.body.landmark.summary, "An updated verified story.");
  assert.equal(updated.body.landmark.source_label, "Museum archive");
  assert.deepEqual(JSON.parse(updated.body.landmark.timeline_json), [["1887", "Updated event."]]);

  await administrator.delete(`/api/admin/landmarks/${created.body.landmark.id}`)
    .set("X-CSRF-Token", adminCsrf)
    .expect(200);
});

test("logout invalidates the signed-in session", async () => {
  adminCsrf = (await administrator.get("/api/csrf").expect(200)).body.token;
  await administrator.post("/api/auth/logout")
    .set("X-CSRF-Token", adminCsrf)
    .send({})
    .expect(200);
  await administrator.get("/api/me/favorites").expect(401);
});
