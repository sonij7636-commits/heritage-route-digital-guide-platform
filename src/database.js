const path = require("node:path");
const fs = require("node:fs");
const Database = require("better-sqlite3");

const seeds = [
  {
    id: "hawa-mahal", name: "Hawa Mahal", year: "1799", period: "Late 18th century",
    address: "Hawa Mahal Road, Jaipur", type: "Palace",
    image: "https://images.unsplash.com/photo-1599661046827-dacff0c0f09a?auto=format&fit=crop&w=1000&q=82",
    summary: "A palace of many windows, built into Jaipur's extraordinary street life.",
    en: "Commissioned in 1799 by Maharaja Sawai Pratap Singh, Hawa Mahal is best known for its striking five-storey facade and rows of small windows. Its design is traditionally associated with architect Lal Chand Ustad. The latticework allowed members of the royal household to observe street life while maintaining privacy. Explore its architecture gently and remember it is a historic monument, not merely a backdrop.",
    hi: "हवामहल का निर्माण 1799 में महाराजा सवाई प्रताप सिंह ने करवाया था। इसकी पाँच मंज़िला अलंकृत अग्रभाग और छोटी खिड़कियाँ इसे विशिष्ट बनाती हैं। इस डिज़ाइन का श्रेय परंपरागत रूप से वास्तुकार लालचंद उस्ताद को दिया जाता है। जालीदार खिड़कियों से शाही परिवार के सदस्य गोपनीयता बनाए रखते हुए सड़क जीवन देख सकते थे।",
    source: "https://www.tourism.rajasthan.gov.in/hawa-mahal.html", source_label: "Rajasthan Tourism",
    timeline: [["1799", "Maharaja Sawai Pratap Singh commissions Hawa Mahal."], ["18th century", "Jaipur's walled city takes shape under the Kachwaha rulers."], ["Today", "Part of the UNESCO-listed Jaipur City, a living historic city."]],
  },
  {
    id: "city-palace", name: "City Palace", year: "1727 onwards", period: "18th century onwards",
    address: "Jaleb Chowk, Jaipur", type: "Royal residence",
    image: "https://images.unsplash.com/photo-1603262110263-fb0112e7cc33?auto=format&fit=crop&w=1000&q=82",
    summary: "A royal complex at the heart of a city planned around it.",
    en: "Jaipur's City Palace began under Maharaja Sawai Jai Singh II, the ruler who founded the city in 1727. The complex brings together courtyards, audience halls, and buildings shaped by successive generations of the royal household. It remains a place of living heritage. Opening arrangements and access can change, so check the official palace information before visiting.",
    hi: "जयपुर के सिटी पैलेस का निर्माण महाराजा सवाई जयसिंह द्वितीय के समय शुरू हुआ, जिन्होंने 1727 में शहर की स्थापना की। इसके आँगन, दीवान-ए-आम और भवन कई पीढ़ियों के शाही इतिहास को दर्शाते हैं। यह आज भी जीवित विरासत का हिस्सा है।",
    source: "https://citypalace.org/", source_label: "City Palace, Jaipur",
    timeline: [["1727", "Sawai Jai Singh II establishes Jaipur and begins the palace complex."], ["18th century", "Successive rulers expand and shape the palace buildings."], ["Today", "A historic complex at the centre of Jaipur's walled city."]],
  },
  {
    id: "jantar-mantar", name: "Jantar Mantar", year: "1734", period: "18th century",
    address: "Gangori Bazaar, Jaipur", type: "UNESCO World Heritage Site",
    image: "https://images.unsplash.com/photo-1599661046827-dacff0c0f09a?auto=format&fit=crop&w=1000&q=82",
    summary: "An open-air observatory where monumental instruments meet the sky.",
    en: "Built in the early 18th century by Maharaja Sawai Jai Singh II, Jaipur's Jantar Mantar is an ensemble of monumental astronomical instruments. Its Samrat Yantra is a giant sundial; the observatory reflects a sophisticated effort to observe celestial movements with the naked eye. UNESCO inscribed the site as a World Heritage property in 2010. Instruments are historic scientific objects—please follow on-site guidance.",
    hi: "महाराजा सवाई जयसिंह द्वितीय द्वारा 18वीं शताब्दी में निर्मित जयपुर का जंतर मंतर विशाल खगोलीय उपकरणों का समूह है। यहाँ का सम्राट यंत्र एक विशाल धूपघड़ी है। यह वेधशाला नग्न आँखों से आकाशीय गतियों का अध्ययन करने की उन्नत परंपरा को दर्शाती है। UNESCO ने 2010 में इसे विश्व धरोहर स्थल के रूप में अंकित किया।",
    source: "https://whc.unesco.org/en/list/1338/", source_label: "UNESCO",
    timeline: [["Early 18th c.", "Sawai Jai Singh II commissions the observatory."], ["1734", "The Jaipur observatory is completed."], ["2010", "Inscribed on the UNESCO World Heritage List."]],
  },
];

function createDatabase(filename = process.env.DATABASE_PATH || path.join(__dirname, "..", "data", "heritage.sqlite")) {
  if (filename !== ":memory:") fs.mkdirSync(path.dirname(filename), { recursive: true });
  const db = new Database(filename);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'visitor' CHECK (role IN ('visitor', 'admin')),
      language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'hi')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      sess TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
    CREATE TABLE IF NOT EXISTS routes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      description TEXT NOT NULL,
      distance TEXT NOT NULL DEFAULT '',
      duration TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS landmarks (
      id TEXT PRIMARY KEY,
      route_id TEXT NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      year TEXT,
      period TEXT,
      address TEXT,
      type TEXT,
      image TEXT,
      summary TEXT NOT NULL,
      en TEXT,
      hi TEXT,
      source TEXT,
      source_label TEXT,
      timeline_json TEXT NOT NULL DEFAULT '[]',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS favorites (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      landmark_id TEXT NOT NULL REFERENCES landmarks(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, landmark_id)
    );
    CREATE TABLE IF NOT EXISTS interactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      session_id TEXT NOT NULL,
      landmark_id TEXT NOT NULL REFERENCES landmarks(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK (type IN ('view', 'ar', 'audio', 'duration')),
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS interactions_type_created ON interactions(type, created_at);
    CREATE INDEX IF NOT EXISTS interactions_landmark_type ON interactions(landmark_id, type);
  `);

  const routeId = "pink-city";
  db.prepare(`INSERT OR IGNORE INTO routes (id, name, city, description, distance, duration)
    VALUES (?, ?, ?, ?, ?, ?)`).run(
    routeId,
    "The Pink City walk",
    "Jaipur, Rajasthan",
    "A gentle introduction to Jaipur's royal architecture, city planning, and astronomical heritage.",
    "2.4 km",
    "About 2 hours"
  );
  const insert = db.prepare(`INSERT OR IGNORE INTO landmarks
    (id, route_id, name, year, period, address, type, image, summary, en, hi, source, source_label, timeline_json, sort_order)
    VALUES (@id, @route_id, @name, @year, @period, @address, @type, @image, @summary, @en, @hi, @source, @source_label, @timeline_json, @sort_order)`);
  const seed = db.transaction(() => {
    seeds.forEach((item, index) => insert.run({
      ...item,
      route_id: routeId,
      timeline_json: JSON.stringify(item.timeline),
      sort_order: index,
    }));
  });
  seed();
  return db;
}

module.exports = { createDatabase };
