import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import {
  applySecurityHeaders,
  clearSessionCookie,
  guardUpload,
  loginLimited,
  noteLogin,
  readSessionCookie,
  sessionCookie,
  uploadHeaders,
} from "./shield.mjs";
import { existsSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const uploadDir = path.join(root, "public", "uploads");

async function takeCover(body, required) {
  const { coverFromBody } = await import("./mediaStore.mjs");
  const saved = await coverFromBody(body, { root, uploadDir });
  if (saved.error) return saved;
  if (required && !saved.url) return { error: "Ставете насловна слика." };
  return saved;
}

const categories = [
  "Методика и пракса",
  "Идеи од училишта",
  "Прашања",
  "Добра практика",
  "Технологија",
  "Професионален развој",
];

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = path.join(root, ".env");
  if (!existsSync(envPath)) return "";
  const line = readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .find((entry) => entry.startsWith("DATABASE_URL="));
  if (!line) return "";
  return line.slice("DATABASE_URL=".length).trim().replace(/^["']|["']$/g, "").replace(/([?&])channel_binding=[^&]*/g, "$1").replace(/[?&]$/, "");
}

let poolInstance;
function livePool() {
  if (poolInstance) return poolInstance;
  const connectionString = databaseUrl().replace(/([?&])channel_binding=[^&]*/g, "$1").replace(/[?&]$/, "");
  if (!connectionString) {
    throw new Error("DATABASE_URL is missing. Add it to .env.");
  }
  poolInstance = new Pool({
    connectionString,
    max: 5,
    ssl: { rejectUnauthorized: false },
  });
  return poolInstance;
}

const pool = new Proxy({}, {
  get(_target, prop) {
    const real = livePool();
    const value = real[prop];
    return typeof value === "function" ? value.bind(real) : value;
  },
});

function hashPassword(salt, password) {
  return createHash("sha256").update(`${salt}:${password}`).digest("hex");
}

function storePassword(password) {
  const salt = randomBytes(16).toString("hex");
  return `sha256:${salt}:${hashPassword(salt, password)}`;
}

function digestMatches(stored, digest) {
  const [algo, , expected] = String(stored || "").split(":");
  if (algo !== "sha256" || !/^[a-f0-9]{64}$/i.test(digest) || !/^[a-f0-9]+$/i.test(expected)) return false;
  const actual = Buffer.from(digest, "hex");
  const target = Buffer.from(expected, "hex");
  return actual.length === target.length && timingSafeEqual(actual, target);
}

function loginSalt(email, stored) {
  const salt = String(stored || "").split(":")[1];
  if (salt) return salt;
  return createHash("sha256").update(`club-login:${email}`).digest("hex").slice(0, 32);
}

function id(prefix) {
  return `${prefix}-${randomBytes(6).toString("hex")}`;
}

function text(value, max) {
  return String(value || "").trim().slice(0, max);
}

function iso(value) {
  if (!value) return "";
  return value instanceof Date ? value.toISOString() : String(value);
}

function directoryCard(user, admin) {
  return {
    id: user.id,
    name: user.name,
    title: user.title,
    school: user.school,
    location: user.location || "",
    areas: user.areas || "",
    bio: user.bio || "",
    photo: user.photo || "",
    interests: user.interests || [],
    skills: user.skills || [],
    ...(admin ? { email: user.email, role: user.role, membership: user.membership } : {}),
  };
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    title: user.title,
    school: user.school,
    location: user.location || "",
    areas: user.areas || "",
    bio: user.bio || "",
    photo: user.photo || "",
    membership: user.membership === "polno" ? "polno" : "osnovno",
    interests: user.interests || [],
    skills: user.skills || [],
  };
}

function mapUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.access || "teacher",
    title: row.role || "",
    school: row.school || "",
    location: row.location || "",
    areas: row.areas || "",
    bio: row.bio || "",
    photo: row.photo_url || "",
    membership: row.membership === "polno" ? "polno" : "osnovno",
    interests: Array.isArray(row.interests) ? row.interests : [],
    skills: Array.isArray(row.skills) ? row.skills : [],
    passwordHash: row.password_hash,
  };
}

function mapPost(row) {
  const messages = Array.isArray(row.messages) ? row.messages : [];
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    author: row.author,
    authorId: row.author_id,
    replies: row.replies,
    views: row.views,
    time: row.time_label,
    createdAt: iso(row.created_at),
    cover: row.cover_url || "",
    body: row.body,
    messages: messages.map((item) => ({
      author: item.author,
      text: item.text,
      createdAt: iso(item.createdAt || item.created_at),
    })),
  };
}

function mapVideo(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    url: row.url,
    createdAt: iso(row.created_at),
  };
}

function mapAttachment(row) {
  return {
    id: row.id,
    name: row.name,
    mime: row.mime,
    size: row.size,
    stored: row.stored,
    url: row.url,
    createdAt: iso(row.created_at),
  };
}

function mapMail(row) {
  return {
    id: row.id,
    subject: row.subject,
    message: row.message,
    from: row.from_email,
    to: row.recipients,
    attachments: row.attachments,
    sentAt: iso(row.sent_at),
  };
}

function mailRecipients(row) {
  const raw = row.recipients;
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function mailAddressedTo(row, user) {
  const email = String(user.email || "").toLowerCase();
  return mailRecipients(row).some((person) => {
    if (person?.id && person.id === user.id) return true;
    return String(person?.email || "").toLowerCase() === email;
  });
}

function mapInbox(row) {
  return {
    id: row.id,
    subject: row.subject,
    message: row.message,
    from: row.from_email,
    sentAt: iso(row.sent_at),
    attachments: Array.isArray(row.attachments)
      ? row.attachments.map((item) => ({ name: item.name || "Прилог", url: item.url || "" }))
      : [],
  };
}

const postSelect = `
  SELECT p.id, p.title, p.category, p.author, p.author_id,
    (SELECT COUNT(*)::int FROM post_messages pm WHERE pm.post_id = p.id) AS replies,
    (SELECT COUNT(*)::int FROM engagement e WHERE e.kind = 'post-view' AND e.item_id = p.id) AS views,
    p.time_label, p.created_at, p.body,
    COALESCE(
      json_agg(
        json_build_object('author', m.author, 'text', m.body, 'createdAt', m.created_at)
        ORDER BY m.created_at
      ) FILTER (WHERE m.id IS NOT NULL),
      '[]'
    ) AS messages
  FROM posts p
  LEFT JOIN post_messages m ON m.post_id = p.id
`;

const SCHEMA_VERSION = "2026-12-02-training-audience";

async function setup() {
  try {
    if (!existsSync(uploadDir)) mkdirSync(uploadDir, { recursive: true });
  } catch {
    /* Vercel keeps the project folder read-only. */
  }
  try {
    const found = await pool.query("SELECT value FROM app_meta WHERE key = 'schema'");
    if (found.rows[0]?.value === SCHEMA_VERSION) return;
  } catch {
    /* The marker table is created at the end of the first full setup. */
  }
  const { ensureFeeds } = await import("./feeds.mjs");
  const { ensureEvents } = await import("./events.mjs");
  await ensureFeeds(pool);
  await ensureEvents(pool);
  await pool.query("ALTER TABLE posts ADD COLUMN IF NOT EXISTS cover_url text NOT NULL DEFAULT ''");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS engagement (
      kind text NOT NULL,
      item_id text NOT NULL,
      actor text NOT NULL,
      first_at timestamptz NOT NULL DEFAULT NOW(),
      last_at timestamptz NOT NULL DEFAULT NOW(),
      PRIMARY KEY (kind, item_id, actor)
    )
  `);
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS access text");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS photo_url text NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS membership text NOT NULL DEFAULT 'osnovno'");
  await pool.query("UPDATE users SET access = 'teacher' WHERE access IS NULL OR access = ''");
  await pool.query("UPDATE users SET membership = 'osnovno' WHERE membership IS NULL OR membership = ''");

  await pool.query(
    `UPDATE users SET
       bio = replace(bio, ', книговодство', ''),
       skills = (
         SELECT COALESCE(jsonb_agg(item), '[]'::jsonb)
         FROM jsonb_array_elements(skills) AS item
         WHERE item <> '"Книговодство"'::jsonb
       )
     WHERE skills @> '["Книговодство"]'::jsonb OR bio LIKE '%книговодство%'`,
  );
  const { ensureLearning } = await import("./learning.mjs");
  await ensureLearning(pool);
  await pool.query(
    `UPDATE download_counts SET downloads = (
       SELECT COUNT(*)::int FROM engagement e
       WHERE e.kind = download_counts.kind || '-download' AND e.item_id = download_counts.item_id
     )`,
  );
  await pool.query(
    `UPDATE library_items SET downloads = (
       SELECT COUNT(*)::int FROM engagement e
       WHERE e.kind = library_items.kind || '-download' AND e.item_id = library_items.id
     )`,
  );
  await pool.query(
    `UPDATE posts SET views = (
       SELECT COUNT(*)::int FROM engagement e
       WHERE e.kind = 'post-view' AND e.item_id = posts.id
     ), replies = (
       SELECT COUNT(*)::int FROM post_messages m WHERE m.post_id = posts.id
     )`,
  );
  await pool.query("DELETE FROM post_messages WHERE id IN ('m-1','m-2','m-3') OR post_id IN ('motivacija','digitalni-alatki','dobra-praktika')");
  await pool.query("DELETE FROM posts WHERE id IN ('motivacija','digitalni-alatki','dobra-praktika')");
  await pool.query("DELETE FROM board_notices WHERE id IN ('oglas-1','oglas-2','oglas-3','oglas-4','oglas-5','oglas-6','oglas-7','oglas-8','oglas-9','oglas-10','oglas-11','oglas-12')");
  await pool.query("DELETE FROM calendar_entries WHERE id IN ('c1','c2','c3','c4','c5','c6','c7','c8','c9','c10','c11','c12')");
  await pool.query("DELETE FROM club_events WHERE id IN ('vebinar','ikt','inkluzija','mentor')");
  await pool.query("DELETE FROM trainings WHERE id IN ('inkluzivna-ucilnica','proektno-ucenje','formativno-ocenuvanje')");
  await pool.query("DELETE FROM library_items WHERE id IN ('dok-club-1','dok-club-2','dok-club-3') OR (kind = 'document' AND file_url = '' AND title IN ('Водич за клубот','Правила за користење на платформата','Правилник на Клубот'))");
  await pool.query("CREATE TABLE IF NOT EXISTS app_meta (key text PRIMARY KEY, value text NOT NULL)");
  await pool.query(
    "INSERT INTO app_meta (key, value) VALUES ('schema', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [SCHEMA_VERSION],
  );
}

let ready;
function ensureReady() {
  if (!ready) {
    ready = setup().catch((error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}

const visitorPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function actorFrom(req, body) {
  const visitor = String(body?.visitor || "");
  const guest = visitorPattern.test(visitor) ? `guest:${visitor}` : "";
  const user = await userFrom(req);
  if (user) return { actor: `user:${user.id}`, user, guest };
  return { actor: guest, user: null, guest: "" };
}

async function recordHit(kind, itemId, actor, foldGuest = "") {
  if (!actor) {
    const current = await pool.query("SELECT COUNT(*)::int AS count FROM engagement WHERE kind = $1 AND item_id = $2", [kind, itemId]);
    return current.rows[0].count;
  }
  await pool.query(
    `INSERT INTO engagement (kind, item_id, actor) VALUES ($1,$2,$3)
     ON CONFLICT (kind, item_id, actor) DO UPDATE SET last_at = NOW()`,
    [kind, itemId, actor],
  );
  if (foldGuest && foldGuest !== actor) {
    await pool.query("DELETE FROM engagement WHERE kind = $1 AND item_id = $2 AND actor = $3", [kind, itemId, foldGuest]);
  }
  const { rows } = await pool.query("SELECT COUNT(*)::int AS count FROM engagement WHERE kind = $1 AND item_id = $2", [kind, itemId]);
  return rows[0].count;
}

async function unreadReplies(user) {
  if (!user) return 0;
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS count
     FROM post_messages m
     JOIN posts p ON p.id = m.post_id
     LEFT JOIN engagement e ON e.kind = 'post-view' AND e.item_id = p.id AND e.actor = $2
     WHERE p.author_id = $1
       AND m.author <> p.author
       AND m.author <> $3
       AND m.created_at > COALESCE(e.last_at, 'epoch')`,
    [user.id, `user:${user.id}`, user.name],
  );
  return rows[0].count;
}

async function userFrom(req) {
  const header = req.headers.authorization || "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const token = bearer || readSessionCookie(req);
  if (!token || !/^[a-f0-9]{32,128}$/i.test(token)) return null;
  const { rows } = await pool.query(
    "SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = $1 AND s.expires_at > NOW()",
    [token],
  );
  return rows[0] ? mapUser(rows[0]) : null;
}

async function requireUser(req) {
  const user = await userFrom(req);
  if (!user) return { error: { status: 401, body: { error: "Најавете се за да продолжите." } } };
  return { user };
}

async function requireAdmin(req) {
  const result = await requireUser(req);
  if (result.error) return result;
  if (result.user.role !== "admin") {
    return { error: { status: 403, body: { error: "Оваа акција е достапна само за раководител." } } };
  }
  return result;
}

async function loadPost(postId) {
  const { rows } = await pool.query(`${postSelect} WHERE p.id = $1 GROUP BY p.id`, [postId]);
  return rows[0] ? mapPost(rows[0]) : null;
}

function readBody(req, limit = 6_000_000) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return Promise.resolve(req.body);
  if (typeof req.body === "string" && req.body) {
    try {
      return Promise.resolve(JSON.parse(req.body));
    } catch {
      return Promise.reject(Object.assign(new Error("json"), { status: 400 }));
    }
  }
  if (req.readableEnded) return Promise.resolve({});
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error("large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("json"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function imageContentType(name) {
  const ext = String(name || "").split(".").pop().toLowerCase();
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "gif") return "image/gif";
  if (ext === "webp") return "image/webp";
  return "";
}

async function handle(method, url, req) {
  await ensureReady();

  if (method === "GET" && url === "/api/boot") {
    const user = await userFrom(req);
    if (!user) return { status: 200, body: { user: null } };
    const { notificationBundle, listNotices, listCalendar } = await import("./feeds.mjs");
    const { listResources, listDocuments, listTrainings, listMasterclasses } = await import("./learning.mjs");
    const { listEvents } = await import("./events.mjs");
    const [posts, notices, calendar, resources, documents, trainings, events, masters, forum, members] = await Promise.all([
      pool.query(`${postSelect} GROUP BY p.id ORDER BY p.created_at DESC`),
      listNotices(pool),
      listCalendar(pool),
      listResources(pool),
      listDocuments(pool),
      listTrainings(pool, user),
      listEvents(pool),
      listMasterclasses(pool, user),
      unreadReplies(user),
      pool.query("SELECT name FROM users ORDER BY name"),
    ]);
    const notifications = await notificationBundle(pool, `user:${user.id}`, forum);
    return {
      status: 200,
      body: {
        user: publicUser(user),
        posts: posts.rows.map(mapPost),
        notifications,
        notices,
        calendar,
        resources,
        documents,
        trainings,
        events,
        masterclasses: masters.masterclasses,
        unlocked: masters.unlocked,
        members: members.rows.map((row) => row.name).filter(Boolean),
      },
    };
  }

  const mediaFile = url.match(/^\/api\/media\/file\/((?:videos|files)\/[^/]+|[^/]+)$/);
  if ((method === "GET" || method === "HEAD") && mediaFile) {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const { fileKey, mediaConfig, watchUrl } = await import("./mediaStore.mjs");
    const key = fileKey(mediaFile[1]);
    const config = mediaConfig(root);
    if (!key || !config.remote) return { status: 404, body: { error: "Видеото не е пронајдено." } };
    const filename = key.split("/").pop() || "resurs";
    const imageType = imageContentType(filename);
    if ((req.url || "").includes("download=1")) {
      return { attachment: { href: watchUrl(config, key, false), filename } };
    }
    if (imageType) return { file: { href: watchUrl(config, key, false), type: imageType } };
    return { status: 302, redirect: watchUrl(config, key) };
  }

  const driveWatch = url.match(/^\/api\/media\/drive\/([\w-]{8,})$/);
  if ((method === "GET" || method === "HEAD") && driveWatch) {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    return { driveId: driveWatch[1] };
  }

  if (method === "GET" && url === "/api/media/storage") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const { mediaConfig } = await import("./mediaStore.mjs");
    return { status: 200, body: { mode: mediaConfig(root).remote ? "remote" : "local" } };
  }

  if (method === "POST" && url === "/api/media/video") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const { compressVideo, mediaConfig, publishVideo, saveVideoStream, scratchDir } = await import("./mediaStore.mjs");
    let leftover = "";
    try {
      const saved = await saveVideoStream(req, scratchDir(uploadDir), req.headers["x-file-name"]);
      leftover = saved.path;
      let packed;
      try {
        packed = await compressVideo(saved.path);
      } catch (error) {
        if (error.status !== 503) throw error;
        packed = { path: saved.path, size: saved.size };
      }
      leftover = packed.path;
      const config = mediaConfig(root);
      if (config.remote) {
        const remoteUrl = await publishVideo(config, packed.path);
        if (existsSync(packed.path)) unlinkSync(packed.path);
        leftover = "";
        return { status: 201, body: { url: remoteUrl, bytes: packed.size } };
      }
      leftover = "";
      return { status: 201, body: { url: `/uploads/${path.basename(packed.path)}`, bytes: packed.size } };
    } catch (error) {
      if (leftover && existsSync(leftover)) unlinkSync(leftover);
      const status = error.status || 500;
      if (status === 400) return { status: 400, body: { error: "Дозволени се само видео датотеки." } };
      if (status === 413) return { status: 413, body: { error: "Видеото е преголемо." } };
      if (status === 503) return { status: 503, body: { error: "Компресијата не е достапна на серверот." } };
      if (status === 502) return { status: 502, body: { error: "Компресираното видео не стигна до надворешниот склад." } };
      throw error;
    }
  }

  if (method === "GET" && url === "/api/posts") {
    const { rows } = await pool.query(`${postSelect} GROUP BY p.id ORDER BY p.created_at DESC`);
    return { status: 200, body: { posts: rows.map(mapPost) } };
  }

  if (method === "GET" && url === "/api/me") {
    const user = await userFrom(req);
    return { status: 200, body: { user: user ? publicUser(user) : null } };
  }

  if (method === "GET" && url === "/api/videos") {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const { rows } = await pool.query("SELECT * FROM videos ORDER BY created_at DESC");
    return { status: 200, body: { videos: rows.map(mapVideo) } };
  }

  if (method === "GET" && url === "/api/attachments") {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const { rows } = await pool.query("SELECT id, name, mime, size, url, created_at FROM attachments ORDER BY created_at DESC");
    return { status: 200, body: { attachments: rows.map((row) => ({ id: row.id, name: row.name, mime: row.mime, size: row.size, url: row.url, createdAt: iso(row.created_at) })) } };
  }

  if (method === "GET" && url === "/api/members") {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const { rows } = await pool.query("SELECT name FROM users ORDER BY name");
    return { status: 200, body: { members: rows.map((row) => row.name).filter(Boolean) } };
  }

  if (method === "GET" && url === "/api/directory") {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const admin = auth.user.role === "admin";
    const { rows } = await pool.query("SELECT * FROM users ORDER BY name");
    return {
      status: 200,
      body: {
        members: rows.map((row) => {
          const card = directoryCard(mapUser(row), admin);
          const photo = card.photo.startsWith("data:") ? "" : card.photo;
          return { id: card.id, name: card.name, title: card.title, school: card.school, photo };
        }),
      },
    };
  }

  const directoryMatch = url.match(/^\/api\/directory\/([^/]+)$/);
  if (method === "GET" && directoryMatch) {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const found = await pool.query("SELECT * FROM users WHERE id = $1", [directoryMatch[1]]);
    if (!found.rows[0]) return { status: 404, body: { error: "Членот не е пронајден." } };
    const admin = auth.user.role === "admin";
    const member = directoryCard(mapUser(found.rows[0]), admin);
    const certs = await pool.query(
      `SELECT t.id, t.title, c.issued_at
       FROM certificates c
       JOIN trainings t ON t.id = c.training_id
       WHERE c.user_id = $1
       ORDER BY c.issued_at DESC`,
      [directoryMatch[1]],
    );
    return {
      status: 200,
      body: {
        member: {
          ...member,
          certificates: certs.rows.map((row) => ({
            id: row.id,
            title: row.title,
            issuedAt: iso(row.issued_at),
          })),
        },
      },
    };
  }

  if (method === "GET" && url === "/api/accounts") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const { rows } = await pool.query("SELECT * FROM users ORDER BY name");
    return { status: 200, body: { accounts: rows.map((row) => publicUser(mapUser(row))) } };
  }

  if (method === "GET" && url === "/api/mail") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const { rows } = await pool.query("SELECT * FROM mail ORDER BY sent_at DESC");
    return { status: 200, body: { messages: rows.map(mapMail) } };
  }

  if (method === "GET" && url === "/api/inbox") {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const { rows } = await pool.query("SELECT * FROM mail ORDER BY sent_at DESC");
    return { status: 200, body: { messages: rows.filter((row) => mailAddressedTo(row, auth.user)).map(mapInbox) } };
  }

  if (method === "GET" && url === "/api/events") {
    const { listEvents } = await import("./events.mjs");
    return { status: 200, body: { events: await listEvents(pool) } };
  }

  if (method === "GET" && url === "/api/events/signups") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const { listSignups } = await import("./events.mjs");
    return { status: 200, body: { signups: await listSignups(pool) } };
  }

  if (method === "GET" && url === "/api/events/mine") {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const { mySignups } = await import("./events.mjs");
    return { status: 200, body: { ids: await mySignups(pool, auth.user.id) } };
  }

  if (method === "GET" && url === "/api/password-resets") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    await pool.query(`CREATE TABLE IF NOT EXISTS password_resets (
      id text PRIMARY KEY,
      email text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      done boolean NOT NULL DEFAULT false
    )`);
    const { rows } = await pool.query(
      `SELECT r.id, r.email, r.created_at, u.name
       FROM password_resets r LEFT JOIN users u ON lower(u.email) = lower(r.email)
       WHERE r.done = false ORDER BY r.created_at DESC`,
    );
    return { status: 200, body: { requests: rows.map((row) => ({ id: row.id, email: row.email, name: row.name || "", createdAt: row.created_at })) } };
  }

  if (method === "GET" && (url === "/api/notices" || url === "/api/calendar" || url === "/api/push/key")) {
    const feeds = await import("./feeds.mjs");
    if (url === "/api/push/key") return { status: 200, body: { publicKey: feeds.pushPublicKey() } };
    if (url === "/api/notices") return { status: 200, body: { notices: await feeds.listNotices(pool) } };
    return { status: 200, body: { items: await feeds.listCalendar(pool) } };
  }

  let body = {};
  if (method === "POST" || method === "PATCH" || method === "PUT") {
    const heavy = ["/api/documents", "/api/resources", "/api/attachments", "/api/accounts/import"].includes(url) || url.startsWith("/api/trainings");
    const limit = url === "/api/media/upload/finish" ? 1_000_000 : url === "/api/me" ? 300_000 : heavy ? 8_000_000 : 100_000;
    try {
      body = await readBody(req, limit);
    } catch (error) {
      const status = error.status || 400;
      return { status, body: { error: status === 413 ? "Датотеката е преголема." : "Неисправно барање." } };
    }
  }

  if (method === "POST" && url === "/api/media/ticket") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const { ensureBucket, mediaConfig, videoTicket } = await import("./mediaStore.mjs");
    const config = mediaConfig(root);
    if (!config.remote) return { status: 400, body: { error: "Бесплатниот надворешен склад не е поврзан." } };
    await ensureBucket(config);
    return { status: 200, body: videoTicket(config, body.name) };
  }

  if (method === "POST" && url === "/api/media/file-ticket") {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const { ensureBucket, fileTicket, mediaConfig } = await import("./mediaStore.mjs");
    const config = mediaConfig(root);
    if (!config.remote) return { status: 400, body: { error: "Бесплатниот надворешен склад не е поврзан." } };
    await ensureBucket(config);
    return { status: 200, body: fileTicket(config, body.name) };
  }

  if (method === "POST" && url === "/api/media/upload/start") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const { mediaConfig, openLargeUpload } = await import("./mediaStore.mjs");
    const config = mediaConfig(root);
    if (!config.remote) return { status: 400, body: { error: "Бесплатниот надворешен склад не е поврзан." } };
    if (Number(body.size) > 500 * 1024 * 1024) return { status: 400, body: { error: "Снимката може да биде до 500 MB." } };
    try {
      return { status: 200, body: await openLargeUpload(config, body.name, body.size) };
    } catch (error) {
      if (error.status === 400) return { status: 400, body: { error: "Видеото е премало за качување на делови." } };
      return { status: 502, body: { error: "Качувањето не почна." } };
    }
  }

  if (method === "POST" && url === "/api/media/upload/finish") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const parts = Array.isArray(body.parts) ? body.parts.slice(0, 10000).map((part) => ({
      partNumber: Number(part.partNumber),
      etag: String(part.etag || "").slice(0, 128),
    })).filter((part) => part.partNumber > 0 && part.etag) : [];
    if (!parts.length) return { status: 400, body: { error: "Качувањето не е целосно." } };
    const { finishLargeUpload, mediaConfig } = await import("./mediaStore.mjs");
    const config = mediaConfig(root);
    if (!config.remote) return { status: 400, body: { error: "Бесплатниот надворешен склад не е поврзан." } };
    try {
      const url = await finishLargeUpload(config, String(body.key || ""), String(body.uploadId || ""), parts);
      return { status: 200, body: { url } };
    } catch {
      return { status: 502, body: { error: "Големото видео не се состави." } };
    }
  }

  if (method === "POST" && url === "/api/media/upload/abort") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const { abortLargeUpload, mediaConfig } = await import("./mediaStore.mjs");
    await abortLargeUpload(mediaConfig(root), String(body.key || ""), String(body.uploadId || ""));
    return { status: 200, body: { ok: true } };
  }

  if (method === "PATCH" && url === "/api/me") {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    if (body.passwordHash && /^sha256:[a-f0-9]{32}:[a-f0-9]{64}$/i.test(body.passwordHash) && body.name == null) {
      await pool.query("UPDATE users SET password_hash = $1 WHERE id = $2", [body.passwordHash, auth.user.id]);
      return { status: 200, body: { ok: true } };
    }
    const name = text(body.name, 80);
    const title = text(body.title, 120);
    const school = text(body.school, 120);
    const location = text(body.location, 120);
    const areas = text(body.areas, 200);
    const bio = text(body.bio, 2000);
    const interests = Array.isArray(body.interests) ? body.interests.map((item) => text(item, 40)).filter(Boolean) : [];
    const skills = Array.isArray(body.skills) ? body.skills.map((item) => text(item, 40)).filter(Boolean) : [];
    if (!name || !title) return { status: 400, body: { error: "Името и позицијата се задолжителни." } };
    let photo = null;
    if (typeof body.photo === "string") {
      if (!body.photo) photo = "";
      else if (body.photo.startsWith("data:image/jpeg;base64,") && body.photo.length < 200000) photo = body.photo;
      else return { status: 400, body: { error: "Сликата мора да биде мала JPEG-датотека." } };
    }
    await pool.query(
      "UPDATE users SET name = $1, role = $2, school = $3, location = $4, areas = $5, bio = $6, interests = $7::jsonb, skills = $8::jsonb, photo_url = COALESCE($10, photo_url) WHERE id = $9",
      [name, title, school, location, areas, bio, JSON.stringify(interests), JSON.stringify(skills), auth.user.id, photo],
    );
    const updated = await pool.query("SELECT * FROM users WHERE id = $1", [auth.user.id]);
    return { status: 200, body: { user: publicUser(mapUser(updated.rows[0])) } };
  }

  if (method === "POST" && (url === "/api/login/salt" || url === "/api/login") && loginLimited(req)) {
    return { status: 429, body: { error: "Премногу обиди. Почекајте и обидете се повторно." } };
  }

  if (method === "POST" && url === "/api/login/salt") {
    const email = text(body.email, 120).toLowerCase();
    const { rows } = await pool.query("SELECT password_hash FROM users WHERE email = $1", [email]);
    return { status: 200, body: { salt: loginSalt(email, rows[0]?.password_hash) } };
  }

  if (method === "POST" && url === "/api/login") {
    const email = text(body.email, 120).toLowerCase();
    const digest = String(body.digest || "");
    const { rows } = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
    const user = rows[0] ? mapUser(rows[0]) : null;
    if (!user || !digestMatches(user.passwordHash, digest)) {
      noteLogin(req, false);
      return { status: 401, body: { error: "Е-поштата или лозинката не се точни." } };
    }
    noteLogin(req, true);
    const token = randomBytes(32).toString("hex");
    await pool.query("INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '14 days')", [token, user.id]);
    return { status: 200, body: { user: publicUser(user) }, cookie: sessionCookie(token, req) };
  }

  if (method === "POST" && url === "/api/logout") {
    const header = req.headers.authorization || "";
    const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const token = bearer || readSessionCookie(req);
    if (token) await pool.query("DELETE FROM sessions WHERE token = $1", [token]);
    return { status: 200, body: { ok: true }, cookie: clearSessionCookie(req) };
  }

  if (method === "POST" && url === "/api/posts") {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const title = text(body.title, 140);
    const category = text(body.category, 80) || "Разговор";
    const message = text(body.body, 4000);
    if (!title || !message) return { status: 400, body: { error: "Насловот и текстот се задолжителни." } };
    const cover = await takeCover(body, true);
    if (cover.error) return { status: 400, body: { error: cover.error } };
    const postId = id("tema");
    const createdAt = new Date().toISOString();
    await pool.query(
      "INSERT INTO posts (id, title, category, author, author_id, replies, views, time_label, created_at, body, cover_url) VALUES ($1,$2,$3,$4,$5,0,0,'штотуку',$6,$7,$8)",
      [postId, title, category, auth.user.name, auth.user.id, createdAt, message, cover.url],
    );
    return { status: 201, body: { post: await loadPost(postId) } };
  }

  if (method === "POST" && url === "/api/notifications") {
    const { user, actor } = await actorFrom(req, body);
    const forum = await unreadReplies(user);
    const { notificationBundle } = await import("./feeds.mjs");
    return { status: 200, body: await notificationBundle(pool, actor, forum) };
  }

  const viewMatch = url.match(/^\/api\/posts\/([^/]+)\/view$/);
  if (method === "POST" && viewMatch) {
    const found = await pool.query("SELECT id FROM posts WHERE id = $1", [viewMatch[1]]);
    if (!found.rows[0]) return { status: 404, body: { error: "Темата не е пронајдена." } };
    const { actor, user, guest } = await actorFrom(req, body);
    const views = await recordHit("post-view", viewMatch[1], actor, user ? guest : "");
    await pool.query("UPDATE posts SET views = $2 WHERE id = $1", [viewMatch[1], views]);
    const forum = await unreadReplies(user);
    const { notificationBundle } = await import("./feeds.mjs");
    const bundle = await notificationBundle(pool, actor, forum);
    return { status: 200, body: { views, unread: bundle.count, notices: bundle.notices, count: bundle.count, items: bundle.items } };
  }

  const replyMatch = url.match(/^\/api\/posts\/([^/]+)\/replies$/);
  if (method === "POST" && replyMatch) {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const existing = await pool.query("SELECT id, title, author_id FROM posts WHERE id = $1", [replyMatch[1]]);
    if (!existing.rows[0]) return { status: 404, body: { error: "Темата не е пронајдена." } };
    const message = text(body.text, 2000);
    if (!message) return { status: 400, body: { error: "Напишете одговор." } };
    const createdAt = new Date().toISOString();
    await pool.query("INSERT INTO post_messages (id, post_id, author, body, created_at) VALUES ($1,$2,$3,$4,$5)", [
      id("msg"),
      replyMatch[1],
      auth.user.name,
      message,
      createdAt,
    ]);
    await pool.query(
      "UPDATE posts SET replies = (SELECT COUNT(*)::int FROM post_messages WHERE post_id = $1), time_label = 'штотуку' WHERE id = $1",
      [replyMatch[1]],
    );
    if (existing.rows[0].author_id && existing.rows[0].author_id !== auth.user.id) {
      const { pushForumReply } = await import("./feeds.mjs");
      await pushForumReply(pool, existing.rows[0].author_id, existing.rows[0].title, `/forum/${replyMatch[1]}`);
    }
    return { status: 201, body: { post: await loadPost(replyMatch[1]) } };
  }

  const postMatch = url.match(/^\/api\/posts\/([^/]+)$/);
  if (method === "DELETE" && postMatch) {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const result = await pool.query("DELETE FROM posts WHERE id = $1", [postMatch[1]]);
    if (!result.rowCount) return { status: 404, body: { error: "Темата не е пронајдена." } };
    return { status: 200, body: { ok: true } };
  }

  if (method === "POST" && url === "/api/accounts") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const name = text(body.name, 80);
    const email = text(body.email, 120).toLowerCase();
    const passwordHash = String(body.passwordHash || "");
    const role = body.role === "admin" ? "admin" : "teacher";
    const school = text(body.school, 120) || "Клуб на наставници";
    const title = text(body.title, 120) || (role === "admin" ? "Раководител" : "Наставник");
    if (!name || !email.includes("@") || !/^sha256:[a-f0-9]{32}:[a-f0-9]{64}$/i.test(passwordHash)) {
      return { status: 400, body: { error: "Потребни се име, валидна е-пошта и лозинка од најмалку 8 знаци." } };
    }
    const userId = randomUUID();
    try {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, name, role, school, location, areas, bio, interests, skills, access)
         VALUES ($1,$2,$3,$4,$5,$6,'','','',$7::jsonb,$8::jsonb,$9)`,
        [userId, email, passwordHash, name, title, school, "[]", "[]", role],
      );
    } catch (error) {
      if (error.code === "23505") return { status: 409, body: { error: "Веќе постои сметка со оваа е-пошта." } };
      throw error;
    }
    return { status: 201, body: { account: { id: userId, name, email, role, school, title, location: "", areas: "", bio: "", interests: [], skills: [] } } };
  }

  if (method === "POST" && url === "/api/accounts/import") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const { parseMemberFile } = await import("./members.mjs");
    const members = parseMemberFile(body);
    if (!members.length) return { status: 400, body: { error: "Во датотеката нема е-пошти." } };
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const created = [];
    const skipped = [];
    for (const member of members) {
      const password = Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]).join("");
      try {
        await pool.query(
          `INSERT INTO users (id, email, password_hash, name, role, school, location, areas, bio, interests, skills, access)
           VALUES ($1,$2,$3,$4,'Наставник','Клуб на наставници','','','',$5::jsonb,$6::jsonb,'teacher')`,
          [randomUUID(), member.email, storePassword(password), member.name, "[]", "[]"],
        );
        created.push({ name: member.name, email: member.email, password });
      } catch (error) {
        if (error.code === "23505") skipped.push({ email: member.email, reason: "Веќе постои." });
        else throw error;
      }
    }
    return { status: 201, body: { created, skipped } };
  }

  const accountMatch = url.match(/^\/api\/accounts\/([^/]+)$/);
  if (method === "PATCH" && accountMatch) {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const found = await pool.query("SELECT * FROM users WHERE id = $1", [accountMatch[1]]);
    if (!found.rows[0]) return { status: 404, body: { error: "Сметката не е пронајдена." } };
    const user = mapUser(found.rows[0]);
    if (body.passwordHash && /^sha256:[a-f0-9]{32}:[a-f0-9]{64}$/i.test(body.passwordHash)) {
      await pool.query("UPDATE users SET password_hash = $1 WHERE id = $2", [body.passwordHash, user.id]);
      await pool.query(`CREATE TABLE IF NOT EXISTS password_resets (
        id text PRIMARY KEY, email text NOT NULL, created_at timestamptz NOT NULL DEFAULT NOW(), done boolean NOT NULL DEFAULT false
      )`);
      await pool.query("UPDATE password_resets SET done = true WHERE lower(email) = lower($1)", [user.email]);
      if (!body.role && !body.profile && !body.membership) {
        const fresh = await pool.query("SELECT * FROM users WHERE id = $1", [user.id]);
        return { status: 200, body: { account: publicUser(mapUser(fresh.rows[0])) } };
      }
    }
    const profileTitle = text(body.profile, 80);
    if (profileTitle) {
      const nextAccess = profileTitle === "Раководител" ? "admin" : "teacher";
      if (user.role === "admin" && nextAccess !== "admin") {
        const admins = await pool.query("SELECT COUNT(*)::int AS count FROM users WHERE access = 'admin'");
        if (admins.rows[0].count < 2) return { status: 400, body: { error: "Мора да остане барем еден раководител." } };
      }
      await pool.query("UPDATE users SET access = $1, role = $2 WHERE id = $3", [nextAccess, profileTitle, user.id]);
      const fresh = await pool.query("SELECT * FROM users WHERE id = $1", [user.id]);
      return { status: 200, body: { account: publicUser(mapUser(fresh.rows[0])) } };
    }
    if (body.membership === "osnovno" || body.membership === "polno") {
      await pool.query("UPDATE users SET membership = $1 WHERE id = $2", [body.membership, user.id]);
      if (!body.role) {
        const fresh = await pool.query("SELECT * FROM users WHERE id = $1", [user.id]);
        return { status: 200, body: { account: publicUser(mapUser(fresh.rows[0])) } };
      }
    }
    const role = body.role === "admin" ? "admin" : "teacher";
    if (user.role === "admin" && role !== "admin") {
      const admins = await pool.query("SELECT COUNT(*)::int AS count FROM users WHERE access = 'admin'");
      if (admins.rows[0].count < 2) return { status: 400, body: { error: "Мора да остане барем еден раководител." } };
    }
    await pool.query("UPDATE users SET access = $1 WHERE id = $2", [role, user.id]);
    const fresh = await pool.query("SELECT * FROM users WHERE id = $1", [user.id]);
    return { status: 200, body: { account: publicUser(mapUser(fresh.rows[0])) } };
  }

  if (method === "DELETE" && accountMatch) {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const id = decodeURIComponent(accountMatch[1]);
    if (auth.user.id === id) return { status: 400, body: { error: "Не можете да ја избришете сопствената сметка." } };
    const found = await pool.query("SELECT * FROM users WHERE id = $1", [id]);
    if (!found.rows[0]) return { status: 404, body: { error: "Сметката не е пронајдена." } };
    const user = mapUser(found.rows[0]);
    if (user.role === "admin") {
      const admins = await pool.query("SELECT COUNT(*)::int AS count FROM users WHERE access = 'admin'");
      if (admins.rows[0].count < 2) return { status: 400, body: { error: "Мора да остане барем еден раководител." } };
    }
    await pool.query("DELETE FROM sessions WHERE user_id = $1", [id]);
    await pool.query("DELETE FROM event_signups WHERE user_id = $1", [id]).catch(() => {});
    await pool.query("DELETE FROM module_passes WHERE user_id = $1", [id]).catch(() => {});
    await pool.query("DELETE FROM users WHERE id = $1", [id]);
    return { status: 200, body: { ok: true } };
  }

  if (method === "POST" && url === "/api/videos") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const title = text(body.title, 140);
    const description = text(body.description, 1000);
    const videoUrl = text(body.url, 2000);
    if (!title) return { status: 400, body: { error: "Насловот е задолжителен." } };
    if (videoUrl && !videoUrl.startsWith("/api/media/file/") && !/^https:\/\//.test(videoUrl)) {
      return { status: 400, body: { error: "Линкот мора да почнува со https://." } };
    }
    const video = { id: id("v"), title, description, url: videoUrl, createdAt: new Date().toISOString() };
    await pool.query("INSERT INTO videos (id, title, description, url, created_at) VALUES ($1,$2,$3,$4,$5)", [
      video.id,
      video.title,
      video.description,
      video.url,
      video.createdAt,
    ]);
    return { status: 201, body: { video } };
  }

  const videoMatch = url.match(/^\/api\/videos\/([^/]+)$/);
  if (method === "DELETE" && videoMatch) {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const existing = await pool.query("SELECT url FROM videos WHERE id = $1", [videoMatch[1]]);
    const { dropStored } = await import("./mediaStore.mjs");
    await dropStored(root, uploadDir, existing.rows[0]?.url);
    await pool.query("DELETE FROM videos WHERE id = $1", [videoMatch[1]]);
    return { status: 200, body: { ok: true } };
  }

  if (method === "POST" && url === "/api/attachments") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const name = text(body.name, 120).replace(/[^\w.\- ()\u0400-\u04FF]+/g, "") || "prilog";
    const resourceKinds = ["Прирачник", "Презентација", "Работен лист", "Видео", "Линк", "Алатка", "Друго"];
    const pickedKind = resourceKinds.includes(text(body.kind, 40)) ? text(body.kind, 40) : "Прилози";
    const resourceTitle = text(body.title, 140) || name;
    const resourceAuthor = text(body.source, 20) === "Наставници" ? auth.user.name : "LEAD тим";
    if (/\.(html?|svg|js|mjs|xml|xhtml)$/i.test(name)) {
      return { status: 400, body: { error: "Овој вид датотека не е дозволен." } };
    }
    const mime = text(body.mime, 80) || "application/octet-stream";
    const cover = await takeCover(body, false);
    if (cover.error) return { status: 400, body: { error: cover.error } };
    let linked = "";
    try {
      const match = String(body.url || "").match(/^\/api\/media\/file\/([^/?]+)$/);
      const key = match ? decodeURIComponent(match[1]) : "";
      if (/^files\/[\w.\-]+$/.test(key)) linked = `/api/media/file/${encodeURIComponent(key)}`;
    } catch {
      linked = "";
    }
    if (linked) {
      const size = Math.max(0, Number(body.size) || 0);
      const fileId = id("f");
      const createdAt = new Date().toISOString();
      await pool.query(
        "INSERT INTO attachments (id, name, mime, size, stored, url, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [fileId, name, mime, size, decodeURIComponent(linked.split("/").pop()), linked, createdAt],
      );
      await pool.query(
        `INSERT INTO library_items (id, kind, title, category, type, author, detail, file_url, cover_url, size_label, created_at)
         VALUES ($1,'resource',$2,$3,$4,$5,$2,$6,$7,'', NOW())`,
        [`res-${fileId}`, resourceTitle, pickedKind, (name.split(".").pop() || "PDF").toUpperCase().slice(0, 8), resourceAuthor, linked, cover.url || ""],
      );
      return { status: 201, body: { attachment: { id: fileId, name, mime, size, url: linked, createdAt } } };
    }
    const raw = String(body.data || "");
    const base64 = raw.includes(",") ? raw.split(",").pop() : raw;
    const buffer = Buffer.from(base64, "base64");
    if (!buffer.length || buffer.length > 4 * 1024 * 1024) {
      return { status: 400, body: { error: "Прилогот мора да биде до 4 MB." } };
    }
    const { persistBytes } = await import("./mediaStore.mjs");
    const kept = await persistBytes({ root, uploadDir, name, buffer, contentType: mime });
    if (kept.error) return { status: 400, body: { error: kept.error } };
    const fileId = id("f");
    const createdAt = new Date().toISOString();
    await pool.query(
      "INSERT INTO attachments (id, name, mime, size, stored, url, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [fileId, name, mime, buffer.length, kept.key || path.basename(kept.url), kept.url, createdAt],
    );
    await pool.query(
      `INSERT INTO library_items (id, kind, title, category, type, author, detail, file_url, cover_url, size_label, created_at)
       VALUES ($1,'resource',$2,$3,$4,$5,$2,$6,$7,'', NOW())`,
      [`res-${fileId}`, resourceTitle, pickedKind, (name.split(".").pop() || "PDF").toUpperCase().slice(0, 8), resourceAuthor, kept.url, cover.url || ""],
    );
    return { status: 201, body: { attachment: { id: fileId, name, mime, size: buffer.length, url: kept.url, createdAt } } };
  }

  const fileMatch = url.match(/^\/api\/attachments\/([^/]+)$/);
  if (method === "DELETE" && fileMatch) {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const found = await pool.query("SELECT url, stored FROM attachments WHERE id = $1", [fileMatch[1]]);
    const { dropStored } = await import("./mediaStore.mjs");
    await dropStored(root, uploadDir, found.rows[0]?.url || (found.rows[0]?.stored ? `/uploads/${path.basename(found.rows[0].stored)}` : ""));
    await pool.query("DELETE FROM library_items WHERE id = $1 AND kind = 'resource'", [`res-${fileMatch[1]}`]);
    await pool.query("DELETE FROM attachments WHERE id = $1", [fileMatch[1]]);
    return { status: 200, body: { ok: true } };
  }

  if (method === "POST" && url === "/api/mail") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const subject = text(body.subject, 160);
    const message = text(body.message, 4000);
    const attachmentIds = Array.isArray(body.attachmentIds) ? body.attachmentIds.map(String) : [];
    if (!subject || !message) return { status: 400, body: { error: "Насловот и пораката се задолжителни." } };
    let recipients = [];
    if (body.audience === "osnovno" || body.audience === "polno") {
      const { rows } = await pool.query("SELECT id, name, email FROM users WHERE access = 'teacher' AND membership = $1", [body.audience]);
      recipients = rows;
    } else if (body.allTeachers || body.audience === "all") {
      const { rows } = await pool.query("SELECT id, name, email FROM users WHERE access = 'teacher'");
      recipients = rows;
    } else {
      const ids = Array.isArray(body.recipientIds) ? body.recipientIds.map(String).filter((item) => /^[0-9a-f-]{36}$/i.test(item)) : [];
      if (ids.length) {
        const { rows } = await pool.query("SELECT id, name, email FROM users WHERE id = ANY($1::uuid[])", [ids]);
        recipients = rows;
      }
    }
    if (!recipients.length) return { status: 400, body: { error: "Изберете барем еден примач." } };
    let files = [];
    if (attachmentIds.length) {
      const { rows } = await pool.query("SELECT id, name, url FROM attachments WHERE id = ANY($1::text[])", [attachmentIds]);
      files = rows;
    }
    const entry = {
      id: id("m"),
      subject,
      message,
      from: auth.user.email,
      to: recipients.map((item) => ({ id: item.id, name: item.name, email: item.email })),
      attachments: files.map((item) => ({ id: item.id, name: item.name, url: item.url })),
      sentAt: new Date().toISOString(),
    };
    await pool.query(
      "INSERT INTO mail (id, subject, message, from_email, recipients, attachments, sent_at) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)",
      [entry.id, entry.subject, entry.message, entry.from, JSON.stringify(entry.to), JSON.stringify(entry.attachments), entry.sentAt],
    );
    return { status: 201, body: { message: entry } };
  }

  if (method === "POST" && url === "/api/events") {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const { addEvent } = await import("./events.mjs");
    const cover = await takeCover(body, true);
    if (cover.error) return { status: 400, body: { error: cover.error } };
    const result = await addEvent(pool, id("nastan"), {
      title: text(body.title, 140),
      kind: text(body.kind, 80),
      date: text(body.date, 10),
      time: text(body.time, 8),
      location: text(body.location, 80),
      status: text(body.status, 20),
      detail: text(body.detail, 1000),
      deadlineDate: text(body.deadlineDate, 10),
      cover: cover.url,
    });
    if (result.error) return { status: 400, body: { error: result.error } };
    return { status: 201, body: result };
  }

  if (method === "POST" && url === "/api/password-reset") {
    const email = text(body.email, 120).toLowerCase();
    await pool.query(`CREATE TABLE IF NOT EXISTS password_resets (
      id text PRIMARY KEY, email text NOT NULL, created_at timestamptz NOT NULL DEFAULT NOW(), done boolean NOT NULL DEFAULT false
    )`);
    if (email.includes("@")) {
      const found = await pool.query("SELECT id FROM users WHERE lower(email) = $1", [email]);
      if (found.rows[0]) await pool.query("INSERT INTO password_resets (id, email) VALUES ($1,$2)", [id("reset"), email]);
    }
    return { status: 200, body: { ok: true, message: "Барањето е примено. Раководителот ќе постави нова лозинка и ќе ви ја каже." } };
  }

  const eventJoin = url.match(/^\/api\/events\/([^/]+)\/join$/);
  if (method === "POST" && eventJoin) {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const { toggleSignup } = await import("./events.mjs");
    const result = await toggleSignup(pool, decodeURIComponent(eventJoin[1]), auth.user);
    if (result.error) return { status: 404, body: { error: result.error } };
    return { status: 200, body: result };
  }

  const eventMatch = url.match(/^\/api\/events\/([^/]+)$/);
  if (method === "DELETE" && eventMatch) {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const { removeEvent } = await import("./events.mjs");
    const result = await removeEvent(pool, decodeURIComponent(eventMatch[1]));
    if (result.error) return { status: 404, body: { error: result.error } };
    return { status: 200, body: result };
  }

  if (method === "POST" && (url === "/api/notices" || url === "/api/calendar")) {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const feeds = await import("./feeds.mjs");
    const noticeCover = url === "/api/notices" ? await takeCover(body, true) : null;
    if (noticeCover?.error) return { status: 400, body: { error: noticeCover.error } };
    const result = url === "/api/notices"
      ? await feeds.addNotice(pool, id("oglas"), {
        title: text(body.title, 140),
        category: text(body.category, 80),
        day: text(body.day, 2),
        month: text(body.month, 16).toUpperCase(),
        eventDate: text(body.eventDate, 10),
        eventTime: text(body.eventTime, 8),
        deadlineDate: text(body.deadlineDate, 10),
        status: text(body.status, 40) || "НОВО",
        priority: Boolean(body.priority),
        body: text(body.text, 4000),
        cover: noticeCover.url,
      })
      : await feeds.addCalendarEntry(pool, id("cal"), {
        title: text(body.title, 140),
        category: text(body.category, 80),
        year: body.year,
        month: body.month,
        day: body.day,
        time: text(body.time, 8),
        location: text(body.location, 80),
        body: text(body.text, 1000),
      });
    if (result.error) return { status: 400, body: { error: result.error } };
    return { status: 201, body: result };
  }

  const noticeMatch = url.match(/^\/api\/notices\/([^/]+)$/);
  if (noticeMatch && (method === "PATCH" || method === "DELETE")) {
    const auth = await requireAdmin(req);
    if (auth.error) return auth.error;
    const noticeId = decodeURIComponent(noticeMatch[1]);
    if (!/^[\w-]+$/.test(noticeId)) return { status: 400, body: { error: "Огласот не е пронајден." } };
    const feeds = await import("./feeds.mjs");
    const noticeCover = method === "PATCH" ? await takeCover(body, false) : { url: "" };
    if (noticeCover.error) return { status: 400, body: { error: noticeCover.error } };
    const result = method === "DELETE"
      ? await feeds.removeNotice(pool, noticeId)
      : await feeds.updateNotice(pool, noticeId, {
        title: text(body.title, 140),
        category: text(body.category, 80),
        day: text(body.day, 2),
        month: text(body.month, 16).toUpperCase(),
        eventDate: text(body.eventDate, 10),
        eventTime: text(body.eventTime, 8),
        deadlineDate: text(body.deadlineDate, 10),
        status: text(body.status, 40) || "НОВО",
        priority: Boolean(body.priority),
        body: text(body.text, 4000),
        cover: noticeCover.url,
      });
    if (result.error) return { status: result.error === "Огласот не е пронајден." ? 404 : 400, body: { error: result.error } };
    return { status: 200, body: result };
  }

  if (method === "POST" && url === "/api/push/subscribe") {
    const user = await userFrom(req);
    const { saveSubscription } = await import("./feeds.mjs");
    const result = await saveSubscription(pool, body, user);
    if (result.error) return { status: 400, body: { error: result.error } };
    return { status: 200, body: result };
  }

  if (method === "POST" && url === "/api/feeds/seen") {
    const { actor } = await actorFrom(req, body);
    const { markFeedSeen, notificationBundle } = await import("./feeds.mjs");
    await markFeedSeen(pool, actor, text(body.kind, 20));
    const user = await userFrom(req);
    return { status: 200, body: await notificationBundle(pool, actor, await unreadReplies(user)) };
  }

  const { handleLearning } = await import("./learning.mjs");
  const extra = await handleLearning({
    pool,
    method,
    url,
    req,
    body,
    requireUser,
    requireAdmin,
    text,
    id,
    uploadDir,
    root,
    actorFrom,
    recordHit,
  });
  if (extra) return extra;

  return { status: 404, body: { error: "Непозната патека." } };
}

const DRIVE_CHUNK = 2 * 1024 * 1024;

function driveByteRange(header) {
  const match = /^bytes=(\d+)-(\d*)$/.exec(String(header || ""));
  const start = match ? Number(match[1]) : 0;
  const asked = match && match[2] !== "" ? Number(match[2]) : start + DRIVE_CHUNK - 1;
  const end = Math.min(asked, start + DRIVE_CHUNK - 1);
  return { start, end: Number.isFinite(end) && end >= start ? end : start };
}

async function pipeDriveVideo(req, res, fileId) {
  const { start, end } = driveByteRange(req.headers.range);
  const target = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
  const upstream = await fetch(target, { headers: { Range: `bytes=${start}-${end}` }, redirect: "follow" });
  const type = upstream.headers.get("content-type") || "";
  const length = Number(upstream.headers.get("content-length") || 0);
  if (!type.startsWith("video/") || (upstream.status === 200 && length > DRIVE_CHUNK)) {
    res.statusCode = 502;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Снимката од Drive не може да се пушти. Фајлот мора да биде видео споделено со секој што го има линкот." }));
    return;
  }
  res.statusCode = 206;
  res.setHeader("Content-Type", type);
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "private, no-store");
  const range = upstream.headers.get("content-range");
  if (range) res.setHeader("Content-Range", range);
  if (length) res.setHeader("Content-Length", String(length));
  if ((req.method || "GET") === "HEAD" || !upstream.body) {
    res.end();
    return;
  }
  const { Readable } = await import("node:stream");
  const stream = Readable.fromWeb(upstream.body);
  const stop = () => stream.destroy();
  req.on("close", stop);
  res.on("close", stop);
  stream.pipe(res);
}

export function clubApiMiddleware() {
  return async function clubApi(req, res, next) {
    applySecurityHeaders(req, res);
    const url = (req.url || "").split("?")[0];
    if (url.startsWith("/uploads/")) {
      const blocked = guardUpload(url);
      if (blocked) {
        res.statusCode = blocked;
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(blocked === 403 ? "Недозволен вид датотека." : "Неисправна патека.");
        return;
      }
      for (const [key, value] of Object.entries(uploadHeaders(url))) res.setHeader(key, value);
      return next();
    }
    if (!url.startsWith("/api/")) return next();
    try {
      const result = await handle(req.method || "GET", url, req);
      if (result.driveId) {
        await pipeDriveVideo(req, res, result.driveId);
        return;
      }
      if (result.attachment || result.file) {
        const item = result.file || result.attachment;
        const upstream = await fetch(item.href);
        if (!upstream.ok || !upstream.body) {
          res.statusCode = 502;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ error: "Ресурсот не можеше да се преземе." }));
          return;
        }
        const name = String(item.filename || "resurs").replace(/[^\w.\- ()\u0400-\u04FF]+/g, "") || "resurs";
        res.statusCode = 200;
        res.setHeader("Content-Type", item.type || upstream.headers.get("content-type") || "application/octet-stream");
        if (result.attachment) {
          res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
        }
        res.setHeader("Cache-Control", "private, no-store");
        const length = upstream.headers.get("content-length");
        if (length) res.setHeader("Content-Length", length);
        if ((req.method || "GET") === "HEAD") {
          res.end();
          return;
        }
        const { Readable } = await import("node:stream");
        Readable.fromWeb(upstream.body).pipe(res);
        return;
      }
      if (result.redirect) {
        res.statusCode = result.status;
        res.setHeader("Location", result.redirect);
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
        res.end();
        return;
      }
      res.statusCode = result.status;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      if (result.cookie) res.setHeader("Set-Cookie", result.cookie);
      res.end(JSON.stringify(result.body));
    } catch (error) {
      const status = error.status || 500;
      const detail = String(error?.message || "unknown").replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://***");
      if (status === 500) console.error("Database request failed:", detail);
      const safe = detail.replace(/postgres(?:ql)?:\/\/\S+/gi, "").replace(/\s+/g, " ").trim().slice(0, 180);
      const message = status === 413
        ? "Видеото е преголемо."
        : safe.includes("DATABASE_URL is missing")
          ? "DATABASE_URL не е поставен на Vercel."
          : "Базата не можеше да го заврши барањето.";
      res.statusCode = status;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: message }));
    }
  };
}
