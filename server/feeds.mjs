import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import webpush from "web-push";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const calendarCategories = ["Обуки", "Настани", "Работилници", "Рокови", "Други активности"];
const noticeMonths = ["ЈАНУАРИ", "ФЕВРУАРИ", "МАРТ", "АПРИЛ", "МАЈ", "ЈУНИ", "ЈУЛИ", "АВГУСТ", "СЕПТЕМВРИ", "ОКТОМВРИ", "НОЕМВРИ", "ДЕКЕМВРИ"];
const kinds = new Set(["notice", "calendar", "forum", "mail"]);

function envValue(name) {
  if (process.env[name]) return process.env[name];
  const envPath = path.join(root, ".env");
  if (!existsSync(envPath)) return "";
  const line = readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .find((entry) => entry.startsWith(`${name}=`));
  if (!line) return "";
  return line.slice(name.length + 1).trim().replace(/^["']|["']$/g, "");
}

function noticeMonth(value) {
  const month = String(value || "").trim().toUpperCase();
  if (month === "ЈУН") return "ЈУНИ";
  if (month === "ЈУЛ") return "ЈУЛИ";
  return month || "ЈУНИ";
}

function vapid() {
  const publicKey = envValue("VAPID_PUBLIC_KEY");
  const privateKey = envValue("VAPID_PRIVATE_KEY");
  const subject = envValue("VAPID_SUBJECT") || "mailto:klub@klub.mk";
  if (!publicKey || !privateKey) return null;
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return { publicKey };
}

export function pushPublicKey() {
  return vapid()?.publicKey || "";
}

export async function ensureFeeds(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS board_notices (
      id text PRIMARY KEY,
      title text NOT NULL,
      category text NOT NULL,
      day text NOT NULL,
      month text NOT NULL,
      status text NOT NULL,
      priority boolean NOT NULL DEFAULT false,
      body text NOT NULL,
      created_at timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS calendar_entries (
      id text PRIMARY KEY,
      day integer NOT NULL,
      title text NOT NULL,
      category text NOT NULL,
      time text NOT NULL,
      location text NOT NULL,
      body text NOT NULL,
      created_at timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint text PRIMARY KEY,
      p256dh text NOT NULL,
      auth text NOT NULL,
      user_id uuid,
      notices boolean NOT NULL DEFAULT true,
      calendar boolean NOT NULL DEFAULT true,
      forum boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL
    );
    ALTER TABLE calendar_entries ADD COLUMN IF NOT EXISTS entry_year integer NOT NULL DEFAULT 2026;
    ALTER TABLE calendar_entries ADD COLUMN IF NOT EXISTS entry_month integer NOT NULL DEFAULT 6;
    ALTER TABLE board_notices ADD COLUMN IF NOT EXISTS cover_url text NOT NULL DEFAULT '';
    ALTER TABLE board_notices ADD COLUMN IF NOT EXISTS event_date text NOT NULL DEFAULT '';
    ALTER TABLE board_notices ADD COLUMN IF NOT EXISTS event_time text NOT NULL DEFAULT '';
    ALTER TABLE board_notices ADD COLUMN IF NOT EXISTS deadline_date text NOT NULL DEFAULT '';
    UPDATE board_notices SET month = 'ЈУНИ' WHERE upper(month) = 'ЈУН';
    UPDATE board_notices SET month = 'ЈУЛИ' WHERE upper(month) = 'ЈУЛ';
    CREATE TABLE IF NOT EXISTS feed_seen (
      actor text NOT NULL,
      kind text NOT NULL,
      seen_at timestamptz NOT NULL,
      PRIMARY KEY (actor, kind)
    );
  `);
  await pool.query("CREATE TABLE IF NOT EXISTS app_meta (key text PRIMARY KEY, value text NOT NULL)");
}

function noticeCalendarParts(day, monthName) {
  const month = noticeMonths.indexOf(noticeMonth(monthName)) + 1 || 6;
  const dayNum = Math.min(31, Math.max(1, Number.parseInt(String(day), 10) || 1));
  const now = new Date();
  let year = now.getFullYear();
  if (year < 2026) year = 2026;
  if (year > 2027) year = 2027;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (new Date(year, month - 1, dayNum) < today && year === 2026) year = 2027;
  return { year, month, day: dayNum };
}

async function placeNoticeOnCalendar(pool, notice) {
  const { year, month, day } = noticeCalendarParts(notice.day, notice.month);
  const id = `oglas-${notice.id}`;
  await pool.query(
    `INSERT INTO calendar_entries (id, day, entry_year, entry_month, title, category, time, location, body, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, NOW())
     ON CONFLICT (id) DO UPDATE SET day = $2, entry_year = $3, entry_month = $4, title = $5, category = $6, time = $7, location = $8, body = $9`,
    [id, day, year, month, notice.title, "Рокови", "23:59", "Огласна табла", notice.text || notice.body || notice.title],
  );
}

async function dropNoticeFromCalendar(pool, noticeId) {
  await pool.query("DELETE FROM calendar_entries WHERE id = $1", [`oglas-${noticeId}`]);
}

function mapNotice(row) {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    day: row.day,
    month: noticeMonth(row.month),
    eventDate: row.event_date || "",
    eventTime: row.event_time || "",
    deadlineDate: row.deadline_date || "",
    status: row.status,
    priority: row.priority,
    text: row.body,
    cover: row.cover_url || "",
    createdAt: row.created_at,
  };
}

function deadlineParts(item) {
  const iso = String(item.deadlineDate || "").slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const month = Number(iso.slice(5, 7));
    return {
      day: String(Number(iso.slice(8, 10))).padStart(2, "0"),
      month: noticeMonths[month - 1] || noticeMonth(item.month),
      deadlineDate: iso,
    };
  }
  return {
    day: item.day || "01",
    month: noticeMonth(item.month),
    deadlineDate: item.deadlineDate || "",
  };
}

function mapCalendar(row) {
  return {
    id: row.id,
    day: row.day,
    year: row.entry_year,
    month: row.entry_month,
    title: row.title,
    category: row.category,
    time: row.time,
    location: row.location,
    text: row.body,
    createdAt: row.created_at,
  };
}

export async function listNotices(pool) {
  const { rows } = await pool.query("SELECT * FROM board_notices ORDER BY created_at DESC");
  const notices = rows.map(mapNotice);
  for (const notice of notices) await placeNoticeOnCalendar(pool, notice);
  return notices;
}

export async function listCalendar(pool) {
  const notices = await pool.query("SELECT * FROM board_notices");
  for (const row of notices.rows) await placeNoticeOnCalendar(pool, mapNotice(row));
  const { rows } = await pool.query("SELECT * FROM calendar_entries ORDER BY entry_year, entry_month, day, time");
  return rows.map(mapCalendar);
}

async function sendPush(pool, rows, payload) {
  if (!vapid() || !rows.length) return;
  const body = JSON.stringify(payload);
  await Promise.all(rows.map(async (row) => {
    try {
      await webpush.sendNotification(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        body,
        { TTL: 12 * 60 * 60, urgency: "high" },
      );
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        await pool.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [row.endpoint]);
      }
    }
  }));
}

async function notify(pool, { column, userId, title, body, url }) {
  const flag = column === "notices" || column === "calendar" || column === "forum" ? column : "";
  if (!flag) return;
  const query = userId
    ? `SELECT * FROM push_subscriptions WHERE ${flag} = true AND user_id = $1`
    : `SELECT * FROM push_subscriptions WHERE ${flag} = true`;
  const { rows } = await pool.query(query, userId ? [userId] : []);
  await sendPush(pool, rows, { title, body, url });
}

export async function addNotice(pool, id, item) {
  if (!item.category) return { error: "Изберете категорија." };
  if (!item.title || !item.body) return { error: "Насловот и текстот се задолжителни." };
  const stamp = deadlineParts(item);
  const createdAt = new Date().toISOString();
  await pool.query(
    `INSERT INTO board_notices (id, title, category, day, month, status, priority, body, created_at, cover_url, event_date, event_time, deadline_date)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [id, item.title, item.category, stamp.day, stamp.month, item.status || "НОВО", Boolean(item.priority), item.body, createdAt, item.cover || "", item.eventDate || "", item.eventTime || "", stamp.deadlineDate],
  );
  try {
    await notify(pool, { column: "notices", title: "Нов оглас", body: item.title, url: "/oglasi" });
  } catch {
    /* Push must not block the notice. */
  }
  const notice = {
    id,
    ...item,
    day: stamp.day,
    month: stamp.month,
    deadlineDate: stamp.deadlineDate,
    eventDate: item.eventDate || "",
    eventTime: item.eventTime || "",
    text: item.body,
    cover: item.cover || "",
    createdAt,
  };
  await placeNoticeOnCalendar(pool, notice);
  return { notice };
}

export async function updateNotice(pool, id, item) {
  if (!item.category) return { error: "Изберете категорија." };
  if (!item.title || !item.body) return { error: "Насловот и текстот се задолжителни." };
  const stamp = deadlineParts(item);
  const { rows } = await pool.query(
    `UPDATE board_notices
     SET title = $2, category = $3, day = $4, month = $5, status = $6, priority = $7, body = $8,
         cover_url = CASE WHEN $9 = '' THEN cover_url ELSE $9 END,
         event_date = $10, event_time = $11, deadline_date = $12
     WHERE id = $1
     RETURNING *`,
    [id, item.title, item.category, stamp.day, stamp.month, item.status || "НОВО", Boolean(item.priority), item.body, item.cover || "", item.eventDate || "", item.eventTime || "", stamp.deadlineDate],
  );
  if (!rows[0]) return { error: "Огласот не е пронајден." };
  const notice = mapNotice(rows[0]);
  await placeNoticeOnCalendar(pool, notice);
  return { notice };
}

export async function removeNotice(pool, id) {
  const { rowCount } = await pool.query("DELETE FROM board_notices WHERE id = $1", [id]);
  if (!rowCount) return { error: "Огласот не е пронајден." };
  await dropNoticeFromCalendar(pool, id);
  return { ok: true };
}

export async function addCalendarEntry(pool, id, item) {
  const year = Number(item.year);
  const month = Number(item.month);
  const day = Number(item.day);
  const last = new Date(year, month, 0).getDate();
  if (!item.category) return { error: "Изберете категорија." };
  if (![2026, 2027].includes(year) || month < 1 || month > 12 || !Number.isInteger(day) || day < 1 || day > last) {
    return { error: "Датумот мора да биде во 2026 или 2027." };
  }
  if (!item.title || !item.body) return { error: "Потребни се наслов и опис." };
  const createdAt = new Date().toISOString();
  await pool.query(
    `INSERT INTO calendar_entries (id, day, entry_year, entry_month, title, category, time, location, body, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [id, day, year, month, item.title, item.category, item.time || "12:00", item.location || "Онлајн", item.body, createdAt],
  );
  await notify(pool, { column: "calendar", title: "Ново во календарот", body: item.title, url: "/kalendar" });
  return { entry: { id, day, year, month, title: item.title, category: item.category, time: item.time || "12:00", location: item.location || "Онлајн", text: item.body, createdAt } };
}

export async function saveSubscription(pool, body, user) {
  const sub = body.subscription || body;
  const endpoint = String(sub.endpoint || "");
  const p256dh = String(sub.keys?.p256dh || "");
  const auth = String(sub.keys?.auth || "");
  if (!endpoint.startsWith("https://") || !p256dh || !auth) return { error: "Претплатата не е целосна." };
  await pool.query(
    `INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_id, notices, calendar, forum, created_at)
     VALUES ($1,$2,$3,$4,true,true,true, NOW())
     ON CONFLICT (endpoint) DO UPDATE SET p256dh = $2, auth = $3, user_id = COALESCE($4, push_subscriptions.user_id), notices = true, calendar = true, forum = true`,
    [endpoint, p256dh, auth, user?.id || null],
  );
  if (body.welcome && vapid()) {
    try {
      await webpush.sendNotification(
        { endpoint, keys: { p256dh, auth } },
        JSON.stringify({
          title: "Клуб на наставници",
          body: "Известувањата се вклучени. Новите огласи, термини и одговори ќе стигнуваат и кога страницата е затворена.",
          url: "/oglasi",
        }),
        { TTL: 12 * 60 * 60, urgency: "high" },
      );
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        await pool.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [endpoint]);
        return { error: "Претплатата не можеше да се зачува." };
      }
    }
  }
  return { ok: true };
}

export async function pushForumReply(pool, userId, title, url) {
  if (!userId) return;
  await notify(pool, { column: "forum", userId, title: "Нов одговор на форумот", body: title, url });
}

const baseline = "2026-01-01T00:00:00.000Z";

async function unseenRows(pool, actor, kind) {
  const table = kind === "notice" ? "board_notices" : "calendar_entries";
  const { rows } = await pool.query(
    `SELECT id, title, created_at FROM ${table}
     WHERE created_at > COALESCE((SELECT seen_at FROM feed_seen WHERE actor = $1 AND kind = $2), $3::timestamptz)
     ORDER BY created_at DESC
     LIMIT 8`,
    [actor || "", kind, baseline],
  );
  return rows;
}

async function unseenMail(pool, actor) {
  if (!actor?.startsWith("user:")) return [];
  const userId = actor.slice(5);
  const found = await pool.query("SELECT email FROM users WHERE id = $1", [userId]);
  const email = found.rows[0]?.email;
  if (!email) return [];
  const { rows } = await pool.query(
    `SELECT id, subject, sent_at
     FROM mail
     WHERE sent_at > COALESCE((SELECT seen_at FROM feed_seen WHERE actor = $1 AND kind = 'mail'), $3::timestamptz)
       AND EXISTS (
         SELECT 1 FROM jsonb_array_elements(COALESCE(recipients::jsonb, '[]'::jsonb)) r
         WHERE lower(r->>'email') = lower($2) OR r->>'id' = $4
       )
     ORDER BY sent_at DESC
     LIMIT 8`,
    [actor, email, baseline, userId],
  );
  return rows;
}

export async function notificationBundle(pool, actor, forumCount) {
  const noticesUnseen = actor ? await unseenRows(pool, actor, "notice") : [];
  const calendarUnseen = actor ? await unseenRows(pool, actor, "calendar") : [];
  const mailUnseen = actor ? await unseenMail(pool, actor) : [];
  const items = [
    ...noticesUnseen.map((row) => ({ kind: "Оглас", title: row.title, to: "/oglasi", createdAt: row.created_at })),
    ...calendarUnseen.map((row) => ({ kind: "Календар", title: row.title, to: "/kalendar", createdAt: row.created_at })),
    ...mailUnseen.map((row) => ({ kind: "Порака", title: row.subject, to: "/poraki", createdAt: row.sent_at })),
  ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  if (forumCount > 0) items.unshift({ kind: "Форум", title: forumCount === 1 ? "1 нов одговор" : `${forumCount} нови одговори`, to: "/forum", createdAt: new Date().toISOString() });
  return {
    count: noticesUnseen.length + calendarUnseen.length + forumCount + mailUnseen.length,
    notices: noticesUnseen.length,
    calendar: calendarUnseen.length,
    forum: forumCount,
    mail: mailUnseen.length,
    items,
  };
}

export async function markFeedSeen(pool, actor, kind) {
  if (!actor || !kinds.has(kind)) return;
  await pool.query(
    `INSERT INTO feed_seen (actor, kind, seen_at) VALUES ($1,$2, NOW())
     ON CONFLICT (actor, kind) DO UPDATE SET seen_at = NOW()`,
    [actor, kind],
  );
}
