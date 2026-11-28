const express = require("express");   // imports express
const session = require("express-session"); // remembers who is logged in
const MySQLStore = require("express-mysql-session")(session); // keeps sessions in MySQL
const rateLimit = require("express-rate-limit"); // slows down password guessing
const bcrypt = require("bcrypt");     // stores passwords encrypted
const mysql = require("mysql2");      // same package used in class
const path = require("path");
const config = require("./config");

const app = express();
app.set("trust proxy", 1);            // the hosting service sits in front of the app

// A pool works like the connection from class (conn.query) but keeps several
// connections open and reconnects by itself, which a public site needs.
const conn = mysql.createPool(config.database);
conn.getConnection(function(err, connection)
{
  if(err)
    console.log("Couldnt connect to MySQL", err);
  else
  {
    console.log("Database connection established");
    connection.release();
  }
});

app.use(express.urlencoded({extended: true})); // reads data sent by HTML forms
app.use(express.json());
app.use(session({
  secret: config.sessionSecret,
  store: new MySQLStore({}, conn),    // sessions survive restarts
  resave: false,
  saveUninitialized: false,
  cookie: {maxAge: 1000 * 60 * 60 * 24 * 7, sameSite: "lax", secure: "auto"}
}));
app.use(express.static("public"));    // pages live in the public folder

// Pug templates build the pages that show data from the database
app.set("view engine", "pug");
app.set("views", path.join(__dirname, "views"));

// At most 30 login/register attempts per 15 minutes from the same address
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: function(req, res)
  {
    if(req.path === "/login")
      loginError(res, "slow");
    else
      registerError(res, "slow");
  }
});

// Makes text safe to place inside HTML
function esc(text)
{
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}


// Builds a small page that shows a message and links (used for every response of /register and /login)
function messagePage(title, message, links)
{
  return "<!DOCTYPE html><html lang='en'><head><meta charset='UTF-8' />" +
    "<meta name='viewport' content='width=device-width, initial-scale=1' />" +
    "<title>" + esc(title) + " &middot; MoodMove</title>" +
    "<link rel='stylesheet' href='/css/styles.css' /></head><body>" +
    "<h1 class='logo'>MoodMove</h1>" +
    "<p class='theme-toggle-wrap'><button id='theme_toggler' type='button'>Dark mode</button></p>" +
    "<h2>" + esc(title) + "</h2>" +
    "<div class='card'><p>" + esc(message) + "</p></div>" +
    "<p class='menu'>" + links + "</p>" +
    "<script src='/js/theme.js'></script></body></html>";
}

const loginLink = "<a href='/login.html'>Back to the login page</a>";
const registerLink = "<a href='/register.html'>Back to the registration form</a>";

const registerMessages = {
  username: "Username must be 3 to 30 characters: letters, numbers and _ only.",
  email: "Please enter a valid email address.",
  short: "Password must be at least 8 characters.",
  match: "The two passwords do not match.",
  taken: "That username or email is already registered.",
  slow: "Too many attempts. Please wait a few minutes and try again.",
  server: "Something went wrong on our side. Please try again."
};

function registerError(res, code)
{
  const status = (code === "server") ? 500 : (code === "slow" ? 429 : 400);
  res.status(status).send(messagePage("Registration failed", registerMessages[code], registerLink));
}

function loginError(res, code)
{
  if(code === "slow")
    return res.status(429).send(messagePage("Login failed",
      "Too many attempts. Please wait a few minutes and try again.", loginLink));
  if(code === "server")
    return res.status(500).send(messagePage("Login failed",
      "Something went wrong on our side. Please try again.", loginLink));
  res.status(401).send(messagePage("Login failed", "The login credentials were incorrect.", loginLink));
}

// ---------- REGISTER ----------
app.post("/register", authLimiter, function(req, res)
{
  const username = (req.body.username || "").trim();
  const email = (req.body.email || "").trim().toLowerCase();
  const password = req.body.password || "";
  const confirm = req.body.confirm || "";

  if(!/^[A-Za-z0-9_]{3,30}$/.test(username))
    return registerError(res, "username");
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 100)
    return registerError(res, "email");
  if(password.length < 8)
    return registerError(res, "short");
  if(password !== confirm)
    return registerError(res, "match");

  // help prevent sql injection
  conn.query("SELECT id FROM users WHERE username = ? OR email = ?",
    [username, email], function(err, rows)
  {
    if(err)
    {
      console.log("there was an error in your query", err);
      return registerError(res, "server");
    }
    if(rows.length > 0)
      return registerError(res, "taken");

    bcrypt.hash(password, 10, function(err, hash)
    {
      if(err)
        return registerError(res, "server");

      // a javascript object holds the column names and values
      const user = {username: username, email: email, password_hash: hash};
      conn.query("INSERT INTO users SET ?", user, function(err, result)
      {
        if(err)
        {
          if(err.code === "ER_DUP_ENTRY")
            return registerError(res, "taken");
          console.log("there was an error in your insert", err);
          return registerError(res, "server");
        }
        res.send(messagePage("Registration", "You have successfully registered", "<a href='/login.html'>Go to the login page</a>"));
      });
    });
  });
});

// ---------- LOGIN ----------
app.post("/login", authLimiter, function(req, res)
{
  const who = (req.body.who || req.body.username || "").trim();   // the username (an email also works)
  const password = req.body.password || "";

  conn.query("SELECT id, username, password_hash FROM users WHERE username = ? OR email = ?",
    [who, who.toLowerCase()], function(err, rows)
  {
    if(err)
    {
      console.log("there was an error in your query", err);
      return loginError(res, "server");
    }
    if(rows.length === 0)
      return loginError(res, "invalid");

    bcrypt.compare(password, rows[0].password_hash, function(err, same)
    {
      if(err || !same)
        return loginError(res, "invalid");

      req.session.userId = rows[0].id;
      req.session.username = rows[0].username;
      res.send(messagePage("Login", "You have logged in successfully",
        "<a href='/dashboard'>Go to your dashboard</a> | <a href='/swipe.html'>Swipe workouts</a>"));
    });
  });
});

// ---------- LOGOUT ----------
app.get("/logout", function(req, res)
{
  req.session.destroy(function()
  {
    res.redirect("/login.html?loggedout=1");
  });
});

// Lets the pages ask "who is logged in?"
app.get("/api/me", function(req, res)
{
  if(req.session.userId)
    res.json({loggedIn: true, username: req.session.username});
  else
    res.json({loggedIn: false});
});

// ---------- SWIPE ----------
// Used by the API routes: answers 401 if nobody is logged in
function requireLogin(req, res, next)
{
  if(!req.session.userId)
    return res.status(401).json({error: "login"});
  next();
}

// Next workout this user has not swiped on today
app.get("/api/next-workout", requireLogin, function(req, res)
{
  const sql = "SELECT w.id, w.title, w.description, w.duration_min, w.intensity, t.name AS type " +
    "FROM workouts w INNER JOIN workout_types t ON w.type_id = t.id " +
    "WHERE (w.created_by IS NULL OR w.created_by = ?) " +
    "AND w.id NOT IN (SELECT workout_id FROM swipes WHERE user_id = ? AND swiped_on = CURDATE()) " +
    "ORDER BY RAND() LIMIT 1";

  conn.query(sql, [req.session.userId, req.session.userId], function(err, rows)
  {
    if(err)
    {
      console.log("there was an error in your query", err);
      return res.status(500).json({error: "server"});
    }
    res.json({workout: rows.length > 0 ? rows[0] : null});
  });
});

// Save a like or a skip
app.post("/api/swipe", requireLogin, function(req, res)
{
  const workoutId = parseInt(req.body.workout_id, 10);
  const action = req.body.action;

  if(!workoutId || (action !== "like" && action !== "skip"))
    return res.status(400).json({error: "bad request"});

  conn.query("INSERT INTO swipes (user_id, workout_id, action, swiped_on) VALUES (?, ?, ?, CURDATE())",
    [req.session.userId, workoutId, action], function(err, result)
  {
    if(err)
    {
      if(err.code === "ER_DUP_ENTRY")        // already swiped today: not a problem
        return res.json({ok: true});
      if(err.code === "ER_NO_REFERENCED_ROW_2")  // that workout does not exist
        return res.status(400).json({error: "bad request"});
      console.log("there was an error in your insert", err);
      return res.status(500).json({error: "server"});
    }
    res.json({ok: true});
  });
});

// Workouts this user liked today
app.get("/api/matches", requireLogin, function(req, res)
{
  const sql = "SELECT w.id, w.title, w.duration_min, w.intensity, t.name AS type " +
    "FROM swipes s INNER JOIN workouts w ON s.workout_id = w.id " +
    "INNER JOIN workout_types t ON w.type_id = t.id " +
    "WHERE s.user_id = ? AND s.action = 'like' AND s.swiped_on = CURDATE() " +
    "ORDER BY s.id DESC";

  conn.query(sql, [req.session.userId], function(err, rows)
  {
    if(err)
    {
      console.log("there was an error in your query", err);
      return res.status(500).json({error: "server"});
    }
    res.json({matches: rows});
  });
});

// PAGES BUILT WITH PUG: dashboard, training screen, history and calendar
// conn.promise() lets us write "await db.query(...)" instead of nesting callbacks, which keeps pages that need several queries easy to read.
const db = conn.promise();

// Pages send visitors who are not logged in to the login page
function requirePage(req, res, next)
{
  if(!req.session.userId)
    return res.redirect("/login.html?error=needlogin");
  next();
}

// Values every template can use
const feelingLabels = {1: "Drained", 2: "Tired", 3: "Okay", 4: "Good", 5: "Great"};
app.use(function(req, res, next)
{
  res.locals.username = req.session.username;
  res.locals.today = today();
  res.locals.feelingLabels = feelingLabels;
  res.locals.dots = function(level) { return "●".repeat(level) + "○".repeat(5 - level); };
  res.locals.niceDate = function(text)       // "2026-11-25" -> "Wed, Nov 25, 2026"
  {
    const p = String(text).split("-");
    return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString("en-US",
      {weekday: "short", month: "short", day: "numeric", year: "numeric"});
  };
  next();
});

// Turns "3" into 3 if it is a whole number between min and max, otherwise null
function whole(value, min, max)
{
  const n = Number(value);
  if(value === undefined || value === "" || !Number.isInteger(n) || n < min || n > max)
    return null;
  return n;
}

// Turns "135.5" into 135.5, a blank into null, and anything invalid into undefined
function weightOrNull(value)
{
  const text = String(value === undefined ? "" : value).trim();
  if(text === "")
    return null;
  const n = Number(text);
  if(!isFinite(n) || n < 0 || n > 2000)
    return undefined;
  return Math.round(n * 10) / 10;
}

// Turns "3.1" into 3.1, a blank into null, and anything invalid into undefined (miles)
function distanceOrNull(value)
{
  const text = String(value === undefined ? "" : value).trim();
  if(text === "")
    return null;
  const n = Number(text);
  if(!isFinite(n) || n <= 0 || n > 500)
    return undefined;
  return Math.round(n * 100) / 100;
}

// The date of the workout: a blank means today, a real date that is not in the future is kept,
// anything else gives null
function validDate(value)
{
  const text = String(value === undefined ? "" : value).trim();
  if(text === "")
    return today();
  if(!/^\d{4}-\d{2}-\d{2}$/.test(text))
    return null;
  const d = new Date(text.slice(0, 4), text.slice(5, 7) - 1, text.slice(8, 10));
  const back = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" +
    String(d.getDate()).padStart(2, "0");
  if(back !== text || text > today() || text < "2000-01-01")
    return null;
  return text;
}

function today()                              // "YYYY-MM-DD" in the computer's time zone
{
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" +
    String(d.getDate()).padStart(2, "0");
}

// ---------- DASHBOARD (only for logged in users) ----------
app.get("/dashboard", requirePage, async function(req, res)
{
  const uid = req.session.userId;

  const [suggestion] = await db.query(
    "SELECT w.id, w.title, w.description, w.duration_min, w.intensity, t.name AS type " +
    "FROM workouts w INNER JOIN workout_types t ON w.type_id = t.id " +
    "WHERE w.created_by IS NULL ORDER BY RAND() LIMIT 1");

  const [matches] = await db.query(
    "SELECT w.id, w.title, w.duration_min, t.name AS type " +
    "FROM swipes s INNER JOIN workouts w ON s.workout_id = w.id " +
    "INNER JOIN workout_types t ON w.type_id = t.id " +
    "WHERE s.user_id = ? AND s.action = 'like' AND s.swiped_on = CURDATE() ORDER BY s.id DESC", [uid]);

  const [recent] = await db.query(
    "SELECT l.id, l.title, l.log_date, l.feeling, l.intensity, t.name AS type " +
    "FROM workout_logs l INNER JOIN workout_types t ON l.type_id = t.id " +
    "WHERE l.user_id = ? ORDER BY l.log_date DESC, l.id DESC LIMIT 3", [uid]);

  const [[stats]] = await db.query(
    "SELECT COUNT(*) AS total, " +
    "COALESCE(SUM(log_date >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)), 0) AS week, " +
    "COALESCE(SUM(DATE_FORMAT(log_date, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')), 0) AS month " +
    "FROM workout_logs WHERE user_id = ?", [uid]);

  res.render("dashboard", {
    title: "Dashboard",
    suggestion: suggestion[0],
    matches: matches,
    recent: recent,
    stats: {total: Number(stats.total), week: Number(stats.week), month: Number(stats.month)}
  });
});

// ---------- TRAINING SCREEN ----------
// What the user lifted the last time, for each exercise name (shown as a hint)
async function lastWeights(userId, names)
{
  const last = {};
  if(names.length === 0)
    return last;
  const [rows] = await db.query(
    "SELECT e.name, e.weight, l.log_date FROM log_entries e " +
    "INNER JOIN workout_logs l ON e.log_id = l.id " +
    "WHERE l.user_id = ? AND e.weight IS NOT NULL AND e.name IN (?) " +
    "ORDER BY l.log_date DESC, l.id DESC", [userId, names]);
  rows.forEach(function(r)
  {
    if(!(r.name in last))
      last[r.name] = r;
  });
  return last;
}

async function findWorkout(req)
{
  const id = whole(req.params.id, 1, 2147483647);
  if(!id)
    return null;
  const [rows] = await db.query(
    "SELECT w.id, w.title, w.description, w.duration_min, w.intensity, w.type_id, t.name AS type " +
    "FROM workouts w INNER JOIN workout_types t ON w.type_id = t.id " +
    "WHERE w.id = ? AND (w.created_by IS NULL OR w.created_by = ?)", [id, req.session.userId]);
  return rows[0] || null;
}

// Log your own workout (any type, any exercises). Registered before /workout/:id.
app.get("/workout/new", requirePage, async function(req, res)
{
  const [types] = await db.query("SELECT id, name FROM workout_types ORDER BY id");
  // /workout/new?date=2026-11-25 (from the calendar) starts the form on that day
  const form = req.query.date && validDate(req.query.date) ? {log_date: validDate(req.query.date)} : {};
  res.render("custom", {title: "Log your own workout", types: types, form: form, error: null});
});

app.post("/workout/new", requirePage, async function(req, res)
{
  const uid = req.session.userId;
  const b = req.body;
  const [types] = await db.query("SELECT id, name FROM workout_types ORDER BY id");

  const title = (b.title || "").trim();
  const typeId = whole(b.type_id, 1, 2147483647);
  const duration = b.duration_min === "" ? null : whole(b.duration_min, 1, 1000);
  const intensity = whole(b.intensity, 1, 5);
  const feeling = whole(b.feeling, 1, 5);
  const logDate = validDate(b.log_date);
  const typeRow = types.find(function(t) { return t.id === typeId; });
  const distance = (typeRow && typeRow.name === "Running") ? distanceOrNull(b.distance_mi) : null;

  let error = null;
  if(title.length < 1 || title.length > 100)
    error = "Please give the workout a name (up to 100 characters).";
  else if(!typeId || !types.some(function(t) { return t.id === typeId; }))
    error = "Please choose a type of workout.";
  else if(b.duration_min !== "" && duration === null)
    error = "Duration must be a whole number of minutes.";
  else if(logDate === null)
    error = "Please choose a real date that is not in the future.";
  else if(distance === undefined)
    error = "Distance must be a number of miles greater than 0.";
  else if(!intensity || !feeling)
    error = "Please choose how intense it was and how you felt.";

  const entries = [];
  for(let i = 1; i <= 6 && !error; i++)
  {
    const name = (b["ex_name_" + i] || "").trim().slice(0, 100);
    const weight = weightOrNull(b["ex_weight_" + i]);
    const note = (b["ex_note_" + i] || "").trim().slice(0, 255);
    if(weight === undefined)
      error = "Weights must be numbers between 0 and 2000.";
    else if(name !== "")
      entries.push([entries.length + 1, name, null, weight, note || null]);
  }

  if(error)
    return res.status(400).render("custom", {title: "Log your own workout", types: types, form: b, error: error});

  const log = {
    user_id: uid, workout_id: null, title: title, type_id: typeId, log_date: logDate,
    duration_min: duration, distance_mi: distance, intensity: intensity, feeling: feeling,
    notes: (b.notes || "").trim().slice(0, 2000) || null,
    next_time: (b.next_time || "").trim().slice(0, 1000) || null
  };
  const [result] = await db.query("INSERT INTO workout_logs SET ?", log);
  if(entries.length > 0)
    await db.query("INSERT INTO log_entries (log_id, position, name, target, weight, note) VALUES ?",
      [entries.map(function(e) { return [result.insertId].concat(e); })]);
  res.redirect("/history?saved=1");
});

app.get("/workout/:id", requirePage, async function(req, res)
{
  const workout = await findWorkout(req);
  if(!workout)
    return res.status(404).render("message", {title: "Not found", message: "That workout does not exist."});

  const [exercises] = await db.query(
    "SELECT id, position, name, target, uses_weight FROM workout_exercises WHERE workout_id = ? ORDER BY position",
    [workout.id]);
  const last = await lastWeights(req.session.userId, exercises.map(function(e) { return e.name; }));

  res.render("workout", {
    title: workout.title, workout: workout, exercises: exercises, last: last, form: {}, error: null
  });
});

// Saves a finished session: one row in workout_logs and one row per exercise in log_entries
app.post("/workout/:id/finish", requirePage, async function(req, res)
{
  const workout = await findWorkout(req);
  if(!workout)
    return res.status(404).render("message", {title: "Not found", message: "That workout does not exist."});

  const b = req.body;
  const [exercises] = await db.query(
    "SELECT id, position, name, target, uses_weight FROM workout_exercises WHERE workout_id = ? ORDER BY position",
    [workout.id]);

  const duration = b.duration_min === "" || b.duration_min === undefined ? workout.duration_min : whole(b.duration_min, 1, 1000);
  const intensity = whole(b.intensity, 1, 5);
  const feeling = whole(b.feeling, 1, 5);
  const logDate = validDate(b.log_date);
  const distance = workout.type === "Running" ? distanceOrNull(b.distance_mi) : null;

  let error = null;
  if(duration === null)
    error = "Duration must be a whole number of minutes.";
  else if(logDate === null)
    error = "Please choose a real date that is not in the future.";
  else if(distance === undefined)
    error = "Distance must be a number of miles greater than 0.";
  else if(!intensity || !feeling)
    error = "Please choose how intense it was and how you felt.";

  const entries = [];
  exercises.forEach(function(ex)
  {
    const weight = ex.uses_weight ? weightOrNull(b["weight_" + ex.id]) : null;
    if(weight === undefined)
      error = "Weights must be numbers between 0 and 2000.";
    const note = (b["note_" + ex.id] || "").trim().slice(0, 255);
    const done = (b["done_" + ex.id] || "").trim().slice(0, 50);     // sets x reps (or time) really done
    entries.push([ex.position, ex.name, ex.target, done || null, weight === undefined ? null : weight, note || null]);
  });

  if(error)
  {
    const last = await lastWeights(req.session.userId, exercises.map(function(e) { return e.name; }));
    return res.status(400).render("workout", {
      title: workout.title, workout: workout, exercises: exercises, last: last, form: b, error: error
    });
  }

  const log = {
    user_id: req.session.userId, workout_id: workout.id, title: workout.title,
    type_id: workout.type_id, log_date: logDate, duration_min: duration,
    distance_mi: distance,
    intensity: intensity, feeling: feeling,
    notes: (b.notes || "").trim().slice(0, 2000) || null,
    next_time: (b.next_time || "").trim().slice(0, 1000) || null
  };
  const [result] = await db.query("INSERT INTO workout_logs SET ?", log);
  if(entries.length > 0)
    await db.query("INSERT INTO log_entries (log_id, position, name, target, done, weight, note) VALUES ?",
      [entries.map(function(e) { return [result.insertId].concat(e); })]);
  res.redirect("/history?saved=1");
});

// ---------- HISTORY + CALENDAR ----------
app.get("/history", requirePage, async function(req, res)
{
  const uid = req.session.userId;
  const now = today();

  // Which month the calendar shows (?month=2026-11) and which day is selected (?day=2026-11-25)
  let month = /^\d{4}-(0[1-9]|1[0-2])$/.test(req.query.month || "") ? req.query.month : now.slice(0, 7);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(req.query.day || "") ? req.query.day : null;
  if(day && !req.query.month)
    month = day.slice(0, 7);

  const year = Number(month.slice(0, 4));
  const mon = Number(month.slice(5, 7));
  const daysInMonth = new Date(year, mon, 0).getDate();
  const firstWeekday = new Date(year, mon - 1, 1).getDay();      // 0 = Sunday

  const [counts] = await db.query(
    "SELECT log_date, COUNT(*) AS c FROM workout_logs " +
    "WHERE user_id = ? AND DATE_FORMAT(log_date, '%Y-%m') = ? GROUP BY log_date", [uid, month]);
  const sessionsOn = {};
  counts.forEach(function(r) { sessionsOn[r.log_date] = Number(r.c); });

  // Calendar cells, a row of 7 per week; null = empty cell
  const cells = [];
  for(let i = 0; i < firstWeekday; i++)
    cells.push(null);
  for(let d = 1; d <= daysInMonth; d++)
  {
    const date = month + "-" + String(d).padStart(2, "0");
    cells.push({day: d, date: date, count: sessionsOn[date] || 0, isToday: date === now, isSelected: date === day});
  }
  while(cells.length % 7 !== 0)
    cells.push(null);
  const weeks = [];
  for(let i = 0; i < cells.length; i += 7)
    weeks.push(cells.slice(i, i + 7));

  const prev = new Date(year, mon - 2, 1);
  const next = new Date(year, mon, 1);
  const monthKey = function(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); };

  // The sessions listed under the calendar: one day, or all of them (newest first)
  let sql = "SELECT l.id, l.title, l.log_date, l.duration_min, l.distance_mi, l.intensity, l.feeling, l.notes, l.next_time, t.name AS type " +
    "FROM workout_logs l INNER JOIN workout_types t ON l.type_id = t.id WHERE l.user_id = ?";
  const params = [uid];
  if(day)
  {
    sql += " AND l.log_date = ?";
    params.push(day);
  }
  sql += " ORDER BY l.log_date DESC, l.id DESC LIMIT 60";
  const [logs] = await db.query(sql, params);

  const entriesOf = {};
  if(logs.length > 0)
  {
    const [entries] = await db.query(
      "SELECT log_id, name, target, done, weight, note FROM log_entries WHERE log_id IN (?) ORDER BY log_id, position",
      [logs.map(function(l) { return l.id; })]);
    entries.forEach(function(e)
    {
      (entriesOf[e.log_id] = entriesOf[e.log_id] || []).push(e);
    });
  }

  res.render("history", {
    title: "History",
    monthLabel: new Date(year, mon - 1, 1).toLocaleDateString("en-US", {month: "long", year: "numeric"}),
    weeks: weeks, prevMonth: monthKey(prev), nextMonth: monthKey(next),
    day: day, logs: logs, entriesOf: entriesOf,
    saved: req.query.saved === "1"
  });
});

// ---------- EDIT A FINISHED SESSION ----------
// Finds a session of the logged in user (a user can only open their own)
async function findLog(req)
{
  const id = whole(req.params.id, 1, 2147483647);
  if(!id)
    return null;
  const [rows] = await db.query(
    "SELECT l.id, l.workout_id, l.title, l.log_date, l.duration_min, l.distance_mi, l.intensity, " +
    "l.feeling, l.notes, l.next_time, t.name AS type " +
    "FROM workout_logs l INNER JOIN workout_types t ON l.type_id = t.id " +
    "WHERE l.id = ? AND l.user_id = ?", [id, req.session.userId]);
  return rows[0] || null;
}

// The exercises of a session. canWeigh tells if the weight box is shown for that exercise.
async function editEntries(log)
{
  const [entries] = await db.query(
    "SELECT id, position, name, target, done, weight, note FROM log_entries WHERE log_id = ? ORDER BY position", [log.id]);
  let weighted = null;                  // null = your own workout: every exercise can have a weight
  if(log.workout_id)
  {
    const [ex] = await db.query(
      "SELECT name FROM workout_exercises WHERE workout_id = ? AND uses_weight = 1", [log.workout_id]);
    weighted = ex.map(function(e) { return e.name; });
  }
  entries.forEach(function(e)
  {
    e.canWeigh = weighted === null || weighted.includes(e.name) || e.weight !== null;
  });
  return entries;
}

// The values shown in the form: what is saved, or what the user just typed if there was an error
function editValues(log, entries, body)
{
  const v = body || {
    title: log.title, log_date: log.log_date, duration_min: log.duration_min === null ? "" : log.duration_min,
    distance_mi: log.distance_mi === null ? "" : Number(log.distance_mi),
    intensity: log.intensity, feeling: log.feeling, notes: log.notes || "", next_time: log.next_time || ""
  };
  if(!body)
    entries.forEach(function(e)
    {
      v["done_" + e.id] = e.done !== null ? e.done : (e.target || "");
      v["weight_" + e.id] = e.weight === null ? "" : Number(e.weight);
      v["note_" + e.id] = e.note || "";
    });
  return v;
}

app.get("/history/:id/edit", requirePage, async function(req, res)
{
  const log = await findLog(req);
  if(!log)
    return res.status(404).render("message", {title: "Not found", message: "That session does not exist."});
  const entries = await editEntries(log);
  res.render("edit", {title: "Edit session", log: log, entries: entries, v: editValues(log, entries), error: null});
});

app.post("/history/:id/edit", requirePage, async function(req, res)
{
  const log = await findLog(req);
  if(!log)
    return res.status(404).render("message", {title: "Not found", message: "That session does not exist."});
  const entries = await editEntries(log);
  const b = req.body;

  const title = log.workout_id ? log.title : (b.title || "").trim();     // only your own workouts can be renamed
  const logDate = validDate(b.log_date);
  const duration = b.duration_min === "" ? null : whole(b.duration_min, 1, 1000);
  const distance = log.type === "Running" ? distanceOrNull(b.distance_mi) : null;
  const intensity = whole(b.intensity, 1, 5);
  const feeling = whole(b.feeling, 1, 5);

  let error = null;
  if(title.length < 1 || title.length > 100)
    error = "Please give the workout a name (up to 100 characters).";
  else if(logDate === null)
    error = "Please choose a real date that is not in the future.";
  else if(b.duration_min !== "" && duration === null)
    error = "Duration must be a whole number of minutes.";
  else if(distance === undefined)
    error = "Distance must be a number of miles greater than 0.";
  else if(!intensity || !feeling)
    error = "Please choose how intense it was and how you felt.";

  const newWeights = {};
  entries.forEach(function(e)
  {
    const weight = e.canWeigh ? weightOrNull(b["weight_" + e.id]) : null;
    if(weight === undefined)
      error = "Weights must be numbers between 0 and 2000.";
    newWeights[e.id] = weight;
  });

  if(error)
    return res.status(400).render("edit", {title: "Edit session", log: log, entries: entries, v: editValues(log, entries, b), error: error});

  await db.query(
    "UPDATE workout_logs SET title = ?, log_date = ?, duration_min = ?, distance_mi = ?, intensity = ?, " +
    "feeling = ?, notes = ?, next_time = ? WHERE id = ? AND user_id = ?",
    [title, logDate, duration, distance, intensity, feeling,
     (b.notes || "").trim().slice(0, 2000) || null, (b.next_time || "").trim().slice(0, 1000) || null,
     log.id, req.session.userId]);

  for(const e of entries)
  {
    // "What you did" only exists for exercises that came with a target
    const done = e.target ? ((b["done_" + e.id] || "").trim().slice(0, 50) || null) : e.done;
    await db.query("UPDATE log_entries SET done = ?, weight = ?, note = ? WHERE id = ? AND log_id = ?",
      [done, newWeights[e.id], (b["note_" + e.id] || "").trim().slice(0, 255) || null, e.id, log.id]);
  }

  res.redirect("/history?day=" + logDate + "&saved=1");
});

app.post("/history/:id/delete", requirePage, async function(req, res)
{
  const id = whole(req.params.id, 1, 2147483647);
  if(id)
    await db.query("DELETE FROM workout_logs WHERE id = ? AND user_id = ?", [id, req.session.userId]);
  res.redirect("/history");
});

// Anything that goes wrong inside a route ends here (instead of crashing the server)
app.use(function(err, req, res, next)
{
  console.log("there was an error", err);
  if(res.headersSent)
    return next(err);
  res.status(500).render("message", {title: "Something went wrong", message: "Please go back and try again."});
});

// Start the web server
app.listen(config.port, function()
{
  console.log("Listening on port " + config.port + "...");
});
