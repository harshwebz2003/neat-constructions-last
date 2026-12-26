const express = require('express');
const crypto = require('crypto');
const bodyParser = require('body-parser');
const fs = require('fs');
const path = require('path');
const multer = require('multer');

const app = express();
const PORT = process.env.PORT || 3000;
const isVercel = process.env.VERCEL || process.env.NOW_REGION || process.env.AWS_LAMBDA_FUNCTION_NAME || __dirname.includes('/var/task') || __dirname.includes('\\var\\task');
const CONFIG_FILE = isVercel ? path.join('/tmp', 'config.json') : path.join(__dirname, 'config.json');
const UPLOADS_DIR = isVercel ? path.join('/tmp', 'uploads') : path.join(__dirname, 'Assets', 'uploads');

// Ensure uploads directory exists
if (!fs.existsSync(UPLOADS_DIR)) {
  try {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  } catch (err) {
    console.error('Failed to create uploads directory:', err);
  }
}

app.disable('x-powered-by');

// ── Admin authentication ──
// The password comes only from the ADMIN_PASSWORD environment variable.
// Without a strong one set, admin login stays closed.
const MIN_PASSWORD = 10;
const SESSION_MS = 8 * 60 * 60 * 1000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const adminReady = ADMIN_PASSWORD.length >= MIN_PASSWORD;
const sessionKey = adminReady ? crypto.scryptSync(ADMIN_PASSWORD, 'neat-admin-session-v1', 32) : null;
const sha = v => crypto.createHash('sha256').update(String(v)).digest();
const sign = v => crypto.createHmac('sha256', sessionKey).update(v).digest('hex');

function hasSession(req) {
  if (!adminReady) return false;
  const m = /(?:^|;\s*)neat_admin=(\d+)\.([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
  if (!m || Number(m[1]) < Date.now()) return false;
  return crypto.timingSafeEqual(Buffer.from(m[2], 'hex'), Buffer.from(sign(m[1]), 'hex'));
}
function requireAdmin(req, res, next) {
  if (hasSession(req)) return next();
  res.status(401).json({ error: 'Please sign in.' });
}
function sessionCookie(value, maxAge) {
  return `neat_admin=${value}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${isVercel ? '; Secure' : ''}`;
}

// Simple limiter: 8 wrong passwords per address every 15 minutes
const failures = new Map();
function tooMany(ip) {
  const f = failures.get(ip);
  if (f && f.until < Date.now()) failures.delete(ip);
  return (failures.get(ip)?.count || 0) >= 8;
}

// 301 Redirect from neatqatar.com to www.neat-construction.com (excluding crawler, sitemap, and branding assets)
app.use((req, res, next) => {
  const host = req.get('host') || '';
  if (host.includes('neatqatar.com')) {
    const bypassPaths = [
      '/robots.txt',
      '/sitemap.xml',
      '/sitemap-neatqatar.xml',
      '/site.webmanifest',
      '/favicon.ico',
      '/favicon.png',
      '/favicon-16.png',
      '/favicon-32.png',
      '/favicon-192.png',
      '/apple-touch-icon.png'
    ];
    if (bypassPaths.includes(req.path)) {
      return next();
    }
    return res.redirect(301, `https://www.neat-construction.com${req.originalUrl}`);
  }
  next();
});

app.use(bodyParser.json({ limit: '2mb' }));
app.use(bodyParser.urlencoded({ limit: '2mb', extended: true }));

// Serve site.webmanifest with correct MIME type for Google favicon crawler
app.get('/site.webmanifest', (req, res) => {
  res.header('Content-Type', 'application/manifest+json');
  res.sendFile(path.join(__dirname, 'site.webmanifest'));
});

// Dynamic sitemap.xml for multiple domains (neatqatar.com and neatconstruction.com)
app.get('/sitemap.xml', (req, res) => {
  const host = req.get('host') || 'www.neat-construction.com';
  let domain = 'www.neat-construction.com';
  if (host.includes('neatqatar.com')) {
    domain = 'www.neatqatar.com';
  }
  
  res.header('Content-Type', 'application/xml');
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
  <url>
    <loc>https://${domain}/</loc>
    <lastmod>2026-07-09</lastmod>
    <changefreq>monthly</changefreq>
    <priority>1.0</priority>
    <image:image>
      <image:loc>https://${domain}/favicon.png</image:loc>
      <image:title>NEAT Construction &amp; Hospitality Services Logo</image:title>
    </image:image>
    <image:image>
      <image:loc>https://${domain}/favicon.ico</image:loc>
      <image:title>NEAT Construction &amp; Hospitality Services Favicon</image:title>
    </image:image>
  </url>
  <url>
    <loc>https://${domain}/about.html</loc>
    <lastmod>2026-06-30</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>https://${domain}/services.html</loc>
    <lastmod>2026-06-30</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>https://${domain}/why-us.html</loc>
    <lastmod>2026-06-30</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>https://${domain}/projects.html</loc>
    <lastmod>2026-06-30</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>https://${domain}/contact.html</loc>
    <lastmod>2026-06-30</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.9</priority>
  </url>
</urlset>`);
});

// Dynamic robots.txt
app.get('/robots.txt', (req, res) => {
  const host = req.get('host') || 'www.neat-construction.com';
  let domain = 'www.neat-construction.com';
  if (host.includes('neatqatar.com')) {
    domain = 'www.neatqatar.com';
  }
  
  res.header('Content-Type', 'text/plain');
  res.send(`User-agent: *
Allow: /
Sitemap: https://${domain}/sitemap.xml`);
});

// Server-side files are never public
app.use((req, res, next) => {
  let p = '';
  try { p = path.posix.normalize(decodeURIComponent(req.path)).toLowerCase(); } catch (e) { return res.status(400).end(); }
  if (/\/\./.test(p) || /^\/(server\.js|config\.json|quotations\.json|package(-lock)?\.json|vercel\.json|node_modules(\/|$)|api\/index\.js)/.test(p)) {
    return res.status(404).send('Not found');
  }
  next();
});

app.post('/api/login', (req, res) => {
  if (!adminReady) return res.status(503).json({ error: 'Admin login is not set up yet (ADMIN_PASSWORD is missing or shorter than 10 characters).' });
  const ip = String(req.headers['x-real-ip'] || req.ip);
  if (tooMany(ip)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  const given = req.body && req.body.password;
  if (typeof given !== 'string' || !crypto.timingSafeEqual(sha(given), sha(ADMIN_PASSWORD))) {
    const f = failures.get(ip) || { count: 0, until: Date.now() + 15 * 60 * 1000 };
    f.count++;
    if (failures.size > 5000) failures.clear();
    failures.set(ip, f);
    return res.status(401).json({ error: 'Incorrect password. Please try again.' });
  }
  failures.delete(ip);
  const exp = String(Date.now() + SESSION_MS);
  res.setHeader('Set-Cookie', sessionCookie(`${exp}.${sign(exp)}`, SESSION_MS / 1000));
  res.json({ success: true });
});
app.post('/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', sessionCookie('', 0));
  res.json({ success: true });
});
app.get('/api/session', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(hasSession(req) ? 200 : 401).json({ signedIn: hasSession(req) });
});

// Serve static files from the root directory with html extension fallback
app.use(express.static(__dirname, {
  extensions: ['html', 'htm']
}));

// Also serve uploaded files from the dynamic uploads directory
app.use('/Assets/uploads', express.static(UPLOADS_DIR));

// Multer Storage Configuration for Local Uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, 'file_' + uniqueSuffix + ext);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(png|jpe?g|webp|gif)$/.test(file.mimetype) && /\.(png|jpe?g|webp|gif)$/i.test(file.originalname))
});

// Initial Default Configuration
const DEFAULT_CFG = require('./config.json');

// Never send credentials to the browser
const publicConfig = cfg => { const { auth, ...rest } = cfg || {}; return rest; };

// Get Config
app.get('/api/config', (req, res) => {
  if (fs.existsSync(CONFIG_FILE)) {
    fs.readFile(CONFIG_FILE, 'utf8', (err, data) => {
      if (err) return res.status(500).json({ error: 'Failed to read config file.' });
      try { res.json(publicConfig(JSON.parse(data))); } catch (e) { res.json(publicConfig(DEFAULT_CFG)); }
    });
  } else {
    // Try reading local config.json first as a template
    const localConfigPath = path.join(__dirname, 'config.json');
    let initialCfg = DEFAULT_CFG;
    if (fs.existsSync(localConfigPath)) {
      try {
        initialCfg = JSON.parse(fs.readFileSync(localConfigPath, 'utf8'));
      } catch (e) {
        initialCfg = DEFAULT_CFG;
      }
    }
    
    // Write default/local config template to CONFIG_FILE (writable temp dir)
    fs.writeFile(CONFIG_FILE, JSON.stringify(initialCfg, null, 2), 'utf8', (err) => {
      if (err) {
        console.warn('Warning: Failed to initialize config file in temp dir.', err);
        return res.json(publicConfig(initialCfg)); // Fallback to memory
      }
      res.json(publicConfig(initialCfg));
    });
  }
});

// Save Config
app.post('/api/config', requireAdmin, (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return res.status(400).json({ error: 'Invalid configuration.' });
  const newConfig = publicConfig(req.body);
  fs.writeFile(CONFIG_FILE, JSON.stringify(newConfig, null, 2), 'utf8', (err) => {
    if (err) {
      console.warn('Warning: Failed to write to local config file (normal on read-only environments like Vercel).', err);
      return res.json({ success: true, message: 'Configuration saved in memory / Firebase.' });
    }
    res.json({ success: true, message: 'Configuration saved successfully.' });
  });
});

// Upload File
app.post('/api/upload', requireAdmin, upload.single('image'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded.' });
  }
  const relativePath = 'Assets/uploads/' + req.file.filename;
  res.json({ success: true, url: relativePath });
});

// Handle contact submissions (save to local JSON database)
app.post('/api/quotations', (req, res) => {
  const formData = {};
  for (const k of ['name', 'email', 'phone', 'service', 'message', 'timestamp']) {
    formData[k] = String((req.body && req.body[k]) || '').slice(0, k === 'message' ? 3000 : 200);
  }
  if (!formData.name || !formData.message) return res.status(400).json({ error: 'Name and message are required.' });
  const QUOTATIONS_FILE = isVercel ? path.join('/tmp', 'quotations.json') : path.join(__dirname, 'quotations.json');
  
  fs.readFile(QUOTATIONS_FILE, 'utf8', (err, data) => {
    let quotations = [];
    if (!err && data) {
      try {
        quotations = JSON.parse(data);
      } catch (e) {
        quotations = [];
      }
    }
    if (!Array.isArray(quotations)) quotations = [];
    quotations.push(formData);
    quotations = quotations.slice(-500);
    
    fs.writeFile(QUOTATIONS_FILE, JSON.stringify(quotations, null, 2), 'utf8', (writeErr) => {
      if (writeErr) {
        console.warn('Warning: Failed to write quotation to local JSON file (normal on Vercel).', writeErr);
        return res.json({ success: true, message: 'Quotation submitted successfully.' });
      }
      res.json({ success: true, message: 'Quotation submitted successfully.' });
    });
  });
});
// Catch-all route to serve index.html for frontend routing fallback
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) {
    return next();
  }
  res.sendFile(path.join(__dirname, 'index.html'));
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`NEAT Construction server running on http://localhost:${PORT}`);
  });
}

module.exports = app;
