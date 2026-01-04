// Secure local download server with file listing, Range support and optional basic auth
const express = require('express');
const fs = require('fs');
const path = require('path');
const mime = require('mime');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const basicAuth = require('basic-auth');

const app = express();
const PORT = process.env.PORT || 3000;
const DOWNLOADS_DIR = path.join(__dirname, 'downloads'); // place your files here
const MAX_FILE_SIZE = 30 * 1024 * 1024 * 1024; // 30GB guard

app.use(helmet());

// serve static site files (index.html, css, thumbnails, etc.)
app.use(express.static(path.join(__dirname)));

// simple rate limiter
app.use(rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 120, // requests per minute per IP
  standardHeaders: true,
  legacyHeaders: false
}));

// optional basic auth: set ADMIN_USER and ADMIN_PASS env vars
function checkAuth(req, res, next) {
  const user = basicAuth(req);
  const ADMIN_USER = process.env.ADMIN_USER;
  const ADMIN_PASS = process.env.ADMIN_PASS;

  // if no admin configured, allow
  if (!ADMIN_USER || !ADMIN_PASS) return next();

  if (!user || user.name !== ADMIN_USER || user.pass !== ADMIN_PASS) {
    res.set('WWW-Authenticate', 'Basic realm="Downloads"');
    return res.status(401).send('Authentication required.');
  }
  return next();
}

// helper to sanitize filenames
function safeJoin(base, name) {
  if (!name || name.includes('..') || path.isAbsolute(name)) return null;
  const fp = path.join(base, name);
  if (!fp.startsWith(base)) return null;
  return fp;
}

// list files (returns JSON array)
// protected by basic auth if ADMIN_* set
app.get('/files', checkAuth, (req, res) => {
  fs.readdir(DOWNLOADS_DIR, (err, files) => {
    if (err) return res.status(500).json({ error: 'Cannot read downloads directory' });
    const out = files
      .map(f => {
        try {
          const stat = fs.statSync(path.join(DOWNLOADS_DIR, f));
          if (!stat.isFile()) return null;
          return { name: f, size: stat.size, modified: stat.mtime };
        } catch (e) {
          return null;
        }
      })
      .filter(Boolean);
    res.json(out);
  });
});

// download route with Range support
app.get('/download/:name', checkAuth, (req, res) => {
  const rawName = req.params.name;
  const filePath = safeJoin(DOWNLOADS_DIR, rawName);
  if (!filePath) return res.status(400).send('Invalid filename.');

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) return res.status(404).send('File not found.');
    if (stat.size > MAX_FILE_SIZE) return res.status(413).send('File too large.');

    const range = req.headers.range;
    const contentType = mime.getType(filePath) || 'application/octet-stream';
    const baseName = path.basename(filePath);

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}"`);
    res.setHeader('Accept-Ranges', 'bytes');

    if (!range) {
      res.setHeader('Content-Length', stat.size);
      const stream = fs.createReadStream(filePath);
      return stream.pipe(res);
    }

    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;

    if (isNaN(start) || isNaN(end) || start > end || end >= stat.size) {
      res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
      return;
    }

    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    res.setHeader('Content-Length', end - start + 1);

    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', () => res.sendStatus(500));
    stream.pipe(res);
  });
});

app.listen(PORT, () => {
  console.log(`Download server running: http://localhost:${PORT}`);
  console.log(`Downloads folder: ${DOWNLOADS_DIR}`);
  if (!process.env.ADMIN_USER) console.log('ADMIN_USER not set — /files and /download are public on this host.');
});

// --- Simple search API for games listed in index.html ---
// returns JSON array of { title, snippet, img, trailer, download }
let cachedGames = null;
function stripTags(s){ return s.replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim(); }
function parseGamesFromIndex(){
  try{
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    const articles = html.match(/<article[\s\S]*?<\/article>/g) || [];
    const games = articles.map(a => {
      const imgMatch = a.match(/<img[^>]*src=["']([^"']+)["']/i);
      const titleMatch = a.match(/<h3>([^<]+)<\/h3>/i);
      const trailerMatch = a.match(/<a[^>]*href=["']([^"']+)["'][^>]*>\s*Watch Trailer\s*<\/a>/i);
      const downloadMatch = a.match(/<a[^>]*class=["'][^"']*btn-download[^"']*["'][^>]*href=["']([^"']+)["']/i) || a.match(/<a[^>]*href=["']([^"']+)["'][^>]*>\s*Download\s*<\/a>/i);
      const pMatch = a.match(/<p>([\s\S]*?)<\/p>/i);
      return {
        title: titleMatch ? stripTags(titleMatch[1]) : undefined,
        snippet: pMatch ? stripTags(pMatch[1]).slice(0,300) : '',
        img: imgMatch ? imgMatch[1] : '',
        trailer: trailerMatch ? trailerMatch[1] : '',
        download: downloadMatch ? downloadMatch[1] : ''
      };
    }).filter(g => g.title);
    cachedGames = games;
    return games;
  }catch(e){
    console.error('Failed to parse index.html for games', e);
    return [];
  }
}

app.get('/api/search', (req, res) => {
  const q = (req.query.q || '').toLowerCase().trim();
  if (!cachedGames) parseGamesFromIndex();
  const list = cachedGames || [];
  if (!q) return res.json(list);
  const out = list.filter(g => (g.title && g.title.toLowerCase().includes(q)) || (g.snippet && g.snippet.toLowerCase().includes(q)) );
  res.json(out);
});