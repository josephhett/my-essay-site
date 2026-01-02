const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');

const app = express();
const db = new Database('site.db');

// Set up database tables
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE,
    password TEXT,
    verified INTEGER DEFAULT 0
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS essays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT,
    content TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    essay_id INTEGER,
    user_id INTEGER,
    content TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(session({
  secret: 'your-secret-key',
  resave: false,
  saveUninitialized: true
}));

// Home page - list all essays
app.get('/', (req, res) => {
  const essays = db.prepare('SELECT * FROM essays ORDER BY created_at DESC').all();
  let html = `
    <html>
    <head><title>My Essay Site</title></head>
    <body style="font-family: Arial; max-width: 800px; margin: 0 auto; padding: 20px;">
      <h1>My Essay Site</h1>
      <nav>
        ${req.session.user 
          ? `<p>Logged in as ${req.session.user.username} ${req.session.user.verified ? '✓' : '(unverified)'} | <a href="/logout">Logout</a></p>`
          : `<p><a href="/login">Login</a> | <a href="/register">Register</a></p>`
        }
        <p><a href="/new-essay">Write New Essay</a></p>
      </nav>
      <hr>
      <h2>Essays</h2>
  `;
  
  if (essays.length === 0) {
    html += '<p>No essays yet.</p>';
  } else {
    essays.forEach(essay => {
      html += `<div style="margin-bottom: 20px; padding: 10px; border: 1px solid #ccc;">
        <h3><a href="/essay/${essay.id}">${essay.title}</a></h3>
        <p>${essay.content.substring(0, 200)}...</p>
      </div>`;
    });
  }
  
  html += '</body></html>';
  res.send(html);
});

// View single essay with comments
app.get('/essay/:id', (req, res) => {
  const essay = db.prepare('SELECT * FROM essays WHERE id = ?').get(req.params.id);
  if (!essay) return res.send('Essay not found');
  
  const comments = db.prepare(`
    SELECT comments.*, users.username 
    FROM comments 
    JOIN users ON comments.user_id = users.id 
    WHERE essay_id = ?
    ORDER BY created_at DESC
  `).all(req.params.id);
  
  let html = `
    <html>
    <head><title>${essay.title}</title></head>
    <body style="font-family: Arial; max-width: 800px; margin: 0 auto; padding: 20px;">
      <a href="/">← Back to all essays</a>
      <h1>${essay.title}</h1>
      <div style="white-space: pre-wrap;">${essay.content}</div>
      <hr>
      <h3>Comments</h3>
  `;
  
  if (req.session.user && req.session.user.verified) {
    html += `
      <form method="POST" action="/essay/${essay.id}/comment">
        <textarea name="content" rows="3" style="width: 100%;" placeholder="Write a comment..."></textarea><br>
        <button type="submit">Post Comment</button>
      </form>
    `;
  } else if (req.session.user) {
    html += '<p><em>Your account must be verified to comment.</em></p>';
  } else {
    html += '<p><em>Please <a href="/login">login</a> to comment.</em></p>';
  }
  
  comments.forEach(comment => {
    html += `<div style="margin: 10px 0; padding: 10px; background: #f5f5f5;">
      <strong>${comment.username}</strong>: ${comment.content}
    </div>`;
  });
  
  html += '</body></html>';
  res.send(html);
});

// Post a comment
app.post('/essay/:id/comment', (req, res) => {
  if (!req.session.user || !req.session.user.verified) {
    return res.redirect('/login');
  }
  db.prepare('INSERT INTO comments (essay_id, user_id, content) VALUES (?, ?, ?)')
    .run(req.params.id, req.session.user.id, req.body.content);
  res.redirect('/essay/' + req.params.id);
});

// New essay form
app.get('/new-essay', (req, res) => {
  res.send(`
    <html>
    <head><title>New Essay</title></head>
    <body style="font-family: Arial; max-width: 800px; margin: 0 auto; padding: 20px;">
      <a href="/">← Back</a>
      <h1>Write New Essay</h1>
      <form method="POST" action="/new-essay">
        <input type="text" name="title" placeholder="Essay title" style="width: 100%; padding: 10px; margin-bottom: 10px;"><br>
        <textarea name="content" rows="15" style="width: 100%;" placeholder="Write your essay..."></textarea><br><br>
        <button type="submit">Publish Essay</button>
      </form>
    </body></html>
  `);
});

// Save new essay
app.post('/new-essay', (req, res) => {
  db.prepare('INSERT INTO essays (title, content) VALUES (?, ?)').run(req.body.title, req.body.content);
  res.redirect('/');
});

// Register page with human verification challenge
app.get('/register', (req, res) => {
  const num1 = Math.floor(Math.random() * 10) + 1;
  const num2 = Math.floor(Math.random() * 10) + 1;
  req.session.challenge = { num1, num2, answer: num1 + num2 };
  res.send(`
    <html>
    <head><title>Register</title></head>
    <body style="font-family: Arial; max-width: 400px; margin: 0 auto; padding: 20px;">
      <a href="/">← Back</a>
      <h1>Register</h1>
      <form method="POST" action="/register">
        <input type="text" name="username" placeholder="Username" style="width: 100%; padding: 10px; margin-bottom: 10px;"><br>
        <input type="password" name="password" placeholder="Password" style="width: 100%; padding: 10px; margin-bottom: 10px;"><br>
        <p><strong>Human verification:</strong> What is ${num1} + ${num2}?</p>
        <input type="number" name="challenge" placeholder="Your answer" style="width: 100%; padding: 10px; margin-bottom: 10px;"><br>
        <button type="submit">Register</button>
      </form>
    </body></html>
  `);
});

// Handle registration with challenge check
app.post('/register', (req, res) => {
  const userAnswer = parseInt(req.body.challenge);
  const correctAnswer = req.session.challenge ? req.session.challenge.answer : null;
  
  if (!correctAnswer || userAnswer !== correctAnswer) {
    return res.send('Incorrect answer to verification question. <a href="/register">Try again</a>');
  }
  
  const hash = bcrypt.hashSync(req.body.password, 10);
  try {
    db.prepare('INSERT INTO users (username, password, verified) VALUES (?, ?, 1)').run(req.body.username, hash);
    res.redirect('/login');
  } catch (e) {
    res.send('Username already exists. <a href="/register">Try again</a>');
  }
});

// Login page
app.get('/login', (req, res) => {
  res.send(`
    <html>
    <head><title>Login</title></head>
    <body style="font-family: Arial; max-width: 400px; margin: 0 auto; padding: 20px;">
      <a href="/">← Back</a>
      <h1>Login</h1>
      <form method="POST" action="/login">
        <input type="text" name="username" placeholder="Username" style="width: 100%; padding: 10px; margin-bottom: 10px;"><br>
        <input type="password" name="password" placeholder="Password" style="width: 100%; padding: 10px; margin-bottom: 10px;"><br>
        <button type="submit">Login</button>
      </form>
    </body></html>
  `);
});

// Handle login
app.post('/login', (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(req.body.username);
  if (user && bcrypt.compareSync(req.body.password, user.password)) {
    req.session.user = { id: user.id, username: user.username, verified: user.verified };
    res.redirect('/');
  } else {
    res.send('Invalid login. <a href="/login">Try again</a>');
  }
});

// Logout
app.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/');
});

app.listen(3000, () => {
  console.log('Server running at http://localhost:3000');
});