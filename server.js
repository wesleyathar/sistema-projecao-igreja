const WebSocket = require('ws');
// --- POLYFILLS FOR PKG/UNDICI ---
try {
    const { ReadableStream } = require('stream/web');
    if (!global.ReadableStream) {
        global.ReadableStream = ReadableStream;
    }
} catch (e) {
    console.warn('Failed to polyfill ReadableStream:', e.message);
}

try {
    const { Blob } = require('buffer');
    if (!global.Blob) {
        global.Blob = Blob;
    }
} catch (e) {
    console.warn('Failed to polyfill Blob:', e.message);
}

if (!global.File && global.Blob) {
    global.File = class File extends global.Blob {
        constructor(sources, name, options) {
            super(sources, options);
            this.name = name;
            this.lastModified = options?.lastModified || Date.now();
        }
    };
}

if (!global.DOMException) {
    try {
        const { DOMException } = require('node:domain'); // unlikely
        global.DOMException = DOMException || Error;
    } catch (e) {
        global.DOMException = Error;
    }
}
// --------------------------------
const http = require('http');
// const https = require('https'); // Not needing native https anymore
const fs = require('fs');
const path = require('path');
const ip = require('ip');
const axios = require('axios');
const cheerio = require('cheerio');
const Vagalume = require('@eugabrielsilva/vagalume');
const multer = require('multer');

// Helper to fetch and scrape
const SCRAPER_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7'
};

// Determine paths for persistence (Support Electron AppData, PKG, or Development)
const isPkg = typeof process.pkg !== 'undefined';
const isElectron = typeof process.versions.electron !== 'undefined';
let dataRoot = __dirname;

if (process.env.ELECTRON_USER_DATA) {
    dataRoot = process.env.ELECTRON_USER_DATA;
} else if (isPkg) {
    dataRoot = path.dirname(process.execPath);
}

const lyricsFilePath = path.join(dataRoot, 'lyrics.json');
const setlistFilePath = path.join(dataRoot, 'setlist.json');
const recordingsDir = path.join(dataRoot, 'recordings');
const recordingsMetaPath = path.join(dataRoot, 'recordings_meta.json');

console.log(`[SYSTEM] Running in ${process.env.ELECTRON_USER_DATA ? 'DESKTOP (AppData)' : (isPkg ? 'PACKAGED' : 'DEVELOPMENT')} mode`);
console.log(`[SYSTEM] Data directory: ${dataRoot}`);
console.log(`[SYSTEM] Lyrics file path: ${lyricsFilePath}`);

// Ensure data directory exists
if (!fs.existsSync(dataRoot)) {
    fs.mkdirSync(dataRoot, { recursive: true });
}

// Copy initial songs library if running first time in external directory
if (!fs.existsSync(lyricsFilePath)) {
    const bundledLyrics = path.join(__dirname, 'lyrics.json');
    if (fs.existsSync(bundledLyrics) && path.resolve(bundledLyrics) !== path.resolve(lyricsFilePath)) {
        try {
            fs.copyFileSync(bundledLyrics, lyricsFilePath);
            console.log('[SYSTEM] Cloned initial song library to user data directory.');
        } catch (e) {
            fs.writeFileSync(lyricsFilePath, '[]', 'utf8');
        }
    } else {
        fs.writeFileSync(lyricsFilePath, '[]', 'utf8');
    }
}

// Ensure setlist file exists
if (!fs.existsSync(setlistFilePath)) {
    fs.writeFileSync(setlistFilePath, '[]', 'utf8');
}

// Ensure recordings directory and metadata exist
if (!fs.existsSync(recordingsDir)) {
    fs.mkdirSync(recordingsDir, { recursive: true });
    console.log('[SYSTEM] Created recordings directory:', recordingsDir);
}
if (!fs.existsSync(recordingsMetaPath)) {
    fs.writeFileSync(recordingsMetaPath, '[]', 'utf8');
}

// Configure multer for audio uploads
const upload = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => cb(null, recordingsDir),
        filename: (req, file, cb) => {
            const id = Date.now().toString(36) + Math.random().toString(36).substr(2, 5);
            const ext = path.extname(file.originalname) || '.webm';
            cb(null, id + ext);
        }
    }),
    limits: { fileSize: 200 * 1024 * 1024 }, // 200MB max
    fileFilter: (req, file, cb) => {
        if (file.mimetype.startsWith('audio/') || file.mimetype === 'video/webm') {
            cb(null, true);
        } else {
            cb(new Error('Tipo de arquivo não suportado. Apenas áudio.'));
        }
    }
});

// Ensure lyrics file exists in the external path if running packaged
if (isPkg && !fs.existsSync(lyricsFilePath)) {
    console.log('[SYSTEM] Creating initial lyrics.json...');
    fs.writeFileSync(lyricsFilePath, '[]', 'utf8');
}

// Configuration
const HTTP_PORT = process.env.PORT || 3000;
const WS_PORT = process.env.WS_PORT || 8080;

// Create HTTP Server to serve static files
const server = http.createServer((req, res) => {
    // 1. Clean URL
    const urlParts = new URL(req.url, `http://${req.headers.host}`);
    const cleanUrl = urlParts.pathname;

    // --- HEALTH / PING ENDPOINT (Keep-Alive para Render) ---
    if (cleanUrl === '/health' || cleanUrl === '/ping') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            status: 'ok',
            uptime: Math.floor(process.uptime()),
            timestamp: new Date().toISOString()
        }));
        return;
    }

    // --- SPECIAL ROUTE FOR LYRICS.JSON ---
    // This ensures we always serve the EXTERNAL lyrics file, not the one inside the package (if any)
    if (cleanUrl === '/lyrics.json') {
        fs.readFile(lyricsFilePath, (error, content) => {
            if (error) {
                console.error(`[ERROR] Could not read lyrics.json: ${error.message}`);
                res.writeHead(500);
                res.end('[]'); // Return empty array on error
            } else {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(content, 'utf-8');
            }
        });
        return;
    }

    // --- API ENDPOINTS (SCRAPING VIA DUCKDUCKGO -> VAGALUME) ---
    if (cleanUrl === '/api/search') {
        const query = urlParts.searchParams.get('q');
        if (!query) {
            res.writeHead(400);
            res.end(JSON.stringify({ error: 'Missing query' }));
            return;
        }

        console.log(`[LRCLIB] Searching: ${query}`);
        // Docs: https://lrclib.net/api/search?q={query}
        axios.get(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`, {
            headers: { 'User-Agent': 'SystemControl/1.0' }
        })
            .then(response => {
                const data = response.data; // Array of objects directly
                const results = [];

                if (Array.isArray(data)) {
                    data.forEach(item => {
                        // Filter for items with lyrics
                        if (item.plainLyrics || item.syncedLyrics) {
                            results.push({
                                id: item.id, // Keep ID for fetching
                                title: item.name || item.trackName,
                                artist: { name: item.artistName },
                                // We could send lyrics right away, but to keep flow consistent:
                                hasLyrics: true
                            });
                        }
                    });
                }

                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ data: results }));
            })
            .catch(err => {
                console.error('[LRCLIB Error]', err.message);
                res.writeHead(500);
                res.end(JSON.stringify({ error: 'Search failed' }));
            });
        return;
    }

    if (cleanUrl === '/api/lyrics') {
        // We now expect 'id' parameter mostly, but keep artist/title for legacy fallback if needed (not implementing complex fallback now)
        const id = urlParts.searchParams.get('id');

        if (!id) {
            res.writeHead(400);
            res.end(JSON.stringify({ error: 'Missing ID' }));
            return;
        }

        console.log(`[LRCLIB] Fetching details for ID: ${id}`);
        // Docs: https://lrclib.net/api/get/{id}
        axios.get(`https://lrclib.net/api/get/${id}`, {
            headers: { 'User-Agent': 'SystemControl/1.0' }
        })
            .then(response => {
                const data = response.data;
                const lyrics = data.plainLyrics || "Letra não disponível em texto plano.";

                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ lyrics: lyrics }));
            })
            .catch(err => {
                console.error('[LRCLIB Error]', err.message);
                res.writeHead(500);
                res.end(JSON.stringify({ error: 'Lyrics fetch failed' }));
            });
        return;
    }

    // --- SETLIST ENDPOINTS ---
    if (cleanUrl === '/api/setlist') {
        if (req.method === 'GET') {
            fs.readFile(setlistFilePath, (err, content) => {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(err ? '[]' : content);
            });
            return;
        }
        if (req.method === 'POST') {
            let body = '';
            req.on('data', chunk => body += chunk);
            req.on('end', () => {
                try {
                    const parsed = JSON.parse(body);
                    fs.writeFile(setlistFilePath, JSON.stringify(parsed, null, 2), (err) => {
                        if (err) { res.writeHead(500); res.end('{"error":"save failed"}'); }
                        else { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); }
                    });
                } catch(e) { res.writeHead(400); res.end('{"error":"invalid json"}'); }
            });
            return;
        }
    }

    // --- RECORDINGS API ---
    if (cleanUrl === '/api/recordings' && req.method === 'GET') {
        fs.readFile(recordingsMetaPath, (err, content) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(err ? '[]' : content);
        });
        return;
    }

    if (cleanUrl === '/api/recordings' && req.method === 'POST') {
        // Use multer to handle multipart upload
        upload.single('audio')(req, res, (err) => {
            if (err) {
                console.error('[RECORDING] Upload error:', err.message);
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message }));
                return;
            }
            if (!req.file) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Nenhum arquivo recebido' }));
                return;
            }

            const title = (req.body && req.body.title) || 'Gravação sem título';
            const recType = (req.body && req.body.type) || 'outro';
            const duration = (req.body && req.body.duration) || '00:00:00';

            const meta = {
                id: path.basename(req.file.filename, path.extname(req.file.filename)),
                filename: req.file.filename,
                title: title,
                type: recType,
                duration: duration,
                size: req.file.size,
                date: new Date().toISOString()
            };

            // Read existing metadata, append, and save
            let recordings = [];
            try {
                recordings = JSON.parse(fs.readFileSync(recordingsMetaPath, 'utf8'));
            } catch(e) {}
            recordings.unshift(meta);
            fs.writeFileSync(recordingsMetaPath, JSON.stringify(recordings, null, 2), 'utf8');

            console.log(`[RECORDING] Saved: ${meta.title} (${meta.filename}, ${(meta.size / 1024 / 1024).toFixed(1)}MB)`);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, recording: meta }));
        });
        return;
    }

    // Serve individual recording file or delete
    const recMatch = cleanUrl.match(/^\/api\/recordings\/([a-z0-9]+)$/);
    if (recMatch) {
        const recId = recMatch[1];

        if (req.method === 'DELETE') {
            let recordings = [];
            try {
                recordings = JSON.parse(fs.readFileSync(recordingsMetaPath, 'utf8'));
            } catch(e) {}
            const rec = recordings.find(r => r.id === recId);
            if (!rec) {
                res.writeHead(404, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Gravação não encontrada' }));
                return;
            }
            // Delete file
            const filePath = path.join(recordingsDir, rec.filename);
            try { fs.unlinkSync(filePath); } catch(e) {}
            // Remove from metadata
            recordings = recordings.filter(r => r.id !== recId);
            fs.writeFileSync(recordingsMetaPath, JSON.stringify(recordings, null, 2), 'utf8');
            console.log(`[RECORDING] Deleted: ${rec.title} (${rec.filename})`);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
            return;
        }

        // GET — serve audio file (with Range Request support for seeking/scrubbing)
        if (req.method === 'GET') {
            let recordings = [];
            try {
                recordings = JSON.parse(fs.readFileSync(recordingsMetaPath, 'utf8'));
            } catch(e) {}
            const rec = recordings.find(r => r.id === recId);
            if (!rec) {
                res.writeHead(404);
                res.end('Not found');
                return;
            }
            const audioPath = path.join(recordingsDir, rec.filename);
            if (!fs.existsSync(audioPath)) {
                res.writeHead(404);
                res.end('File not found');
                return;
            }
            const stat = fs.statSync(audioPath);
            const fileSize = stat.size;
            const ext = path.extname(rec.filename);
            let ctype = 'audio/webm';
            if (ext === '.ogg') ctype = 'audio/ogg';
            if (ext === '.mp4' || ext === '.m4a') ctype = 'audio/mp4';
            if (ext === '.wav') ctype = 'audio/wav';

            const range = req.headers.range;

            if (range) {
                const parts = range.replace(/bytes=/, "").split("-");
                const start = parseInt(parts[0], 10);
                const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;

                if (start >= fileSize || end >= fileSize) {
                    res.writeHead(416, {
                        'Content-Range': `bytes */${fileSize}`
                    });
                    return res.end();
                }

                const chunksize = (end - start) + 1;
                const file = fs.createReadStream(audioPath, { start, end });
                res.writeHead(206, {
                    'Content-Range': `bytes ${start}-${end}/${fileSize}`,
                    'Accept-Ranges': 'bytes',
                    'Content-Length': chunksize,
                    'Content-Type': ctype,
                    'Content-Disposition': `inline; filename="${encodeURIComponent(rec.title)}${ext}"`
                });
                file.pipe(res);
            } else {
                res.writeHead(200, {
                    'Content-Length': fileSize,
                    'Content-Type': ctype,
                    'Accept-Ranges': 'bytes',
                    'Content-Disposition': `inline; filename="${encodeURIComponent(rec.title)}${ext}"`
                });
                fs.createReadStream(audioPath).pipe(res);
            }
            return;
        }
    }

    // --- VAGALUME SEARCH (API oficial search.excerpt com fallback) ---
    if (cleanUrl === '/api/search/vagalume') {
        const query = urlParts.searchParams.get('q');
        if (!query) {
            res.writeHead(400);
            res.end(JSON.stringify({ error: 'Missing query' }));
            return;
        }
        const apiKey = process.env.VAGALUME_API_KEY;
        console.log(`[VAGALUME Search] "${query}" | apiKey: ${apiKey ? 'SIM' : 'NAO'}`);

        // A melhor forma de pesquisar e retornar uma lista no Vagalume é com o endpoint search.excerpt
        const params = { q: query, limit: 10 };
        if (apiKey) params.apikey = apiKey;

        axios.get('https://api.vagalume.com.br/search.excerpt', {
            params: params,
            headers: { 'User-Agent': 'SistemaIgreja/4.0' },
            timeout: 10000
        })
        .then(response => {
            const data = response.data;
            const docs = data?.response?.docs || [];
            
            const results = docs.map(doc => ({
                id: doc.id,
                title: doc.title || doc.txt || doc.name || 'Sem título',
                artist: { name: doc.band || doc.art || 'Artista Desconhecido' },
                url: doc.url,
                hasLyrics: true
            }));
            
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ data: results }));
        })
        .catch(err => {
            console.error('[VAGALUME Search Error]', err.message);
            
            // Se falhar e tivermos a API Key, tentamos buscar usando a biblioteca Vagalume
            if (apiKey) {
                console.log('[VAGALUME Search Fallback] Tentando buscar com a biblioteca Vagalume...');
                const vagalume = new Vagalume(apiKey);
                vagalume.search(query)
                .then(data => {
                    if (data && data.lyrics) {
                        // A biblioteca só retorna 1 resultado direto. Embrulhamos em uma lista.
                        const results = [{
                            id: 'lib-match',
                            title: data.name,
                            artist: { name: data.artist },
                            url: data.url,
                            hasLyrics: true
                        }];
                        res.writeHead(200, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ data: results }));
                    } else {
                        res.writeHead(200, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ data: [] }));
                    }
                })
                .catch(libErr => {
                    console.error('[VAGALUME Search Lib Fallback Error]', libErr.message || libErr);
                    res.writeHead(500);
                    res.end(JSON.stringify({ error: 'Vagalume search failed' }));
                });
            } else {
                res.writeHead(500);
                res.end(JSON.stringify({ error: 'Vagalume search failed: ' + err.message }));
            }
        });
        return;
    }

    // --- VAGALUME LYRICS FETCH ---
    if (cleanUrl === '/api/lyrics/vagalume') {
        const artist = urlParts.searchParams.get('art');
        const song = urlParts.searchParams.get('mus');
        const apiKey = process.env.VAGALUME_API_KEY;

        if (!artist || !song) {
            res.writeHead(400);
            res.end(JSON.stringify({ error: 'Parametros art e mus sao obrigatorios' }));
            return;
        }

        console.log(`[VAGALUME Lyrics] Art: ${artist}, Mus: ${song} | apiKey: ${apiKey ? 'SIM' : 'NAO'}`);

        const fetchDirectly = () => {
            const params = { art: artist, mus: song };
            if (apiKey) params.apikey = apiKey;

            axios.get('https://api.vagalume.com.br/search.php', {
                params: params,
                headers: { 'User-Agent': 'SistemaIgreja/4.0' },
                timeout: 10000
            })
            .then(response => {
                const data = response.data;
                if (!data || data.type === 'notfound' || !data.mus || data.mus.length === 0) {
                    res.writeHead(404);
                    res.end(JSON.stringify({ error: 'Letra nao encontrada no Vagalume' }));
                    return;
                }
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ lyrics: data.mus[0].text }));
            })
            .catch(err => {
                console.error('[VAGALUME Lyrics Error]', err.message);
                res.writeHead(500);
                res.end(JSON.stringify({ error: 'Falha ao buscar letra: ' + err.message }));
            });
        };

        if (apiKey) {
            // Com API key: usa a biblioteca oficial, e caso falhe tenta direto
            const vagalume = new Vagalume(apiKey);
            vagalume.search(`${artist} ${song}`)
            .then(data => {
                if (data && data.lyrics) {
                    res.writeHead(200, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ lyrics: data.lyrics }));
                } else {
                    fetchDirectly();
                }
            })
            .catch(err => {
                console.error('[VAGALUME Library Error, falling back to direct]', err.message || err);
                fetchDirectly();
            });
        } else {
            fetchDirectly();
        }
        return;
    }

    // --- STATIC FILES ---

    // 2. Resolve safe path
    let fileName = cleanUrl === '/' ? 'index.html' : cleanUrl;

    // Remove leading slash if present to avoid absolute path issues with path.join
    if (fileName.startsWith('/')) fileName = fileName.slice(1);

    const filePath = path.join(__dirname, fileName);

    // console.log(`[REQUEST] ${req.url} -> Served as: ${filePath}`);

    const extname = path.extname(filePath);
    let contentType = 'text/html';
    switch (extname) {
        case '.js': contentType = 'text/javascript'; break;
        case '.css': contentType = 'text/css'; break;
        case '.json': contentType = 'application/json'; break;
        case '.png': contentType = 'image/png'; break;
        case '.jpg': contentType = 'image/jpg'; break;
        case '.jpeg': contentType = 'image/jpeg'; break;
        case '.webm': contentType = 'audio/webm'; break;
        case '.ogg': contentType = 'audio/ogg'; break;
        case '.wav': contentType = 'audio/wav'; break;
    }

    fs.readFile(filePath, (error, content) => {
        if (error) {
            // console.error(`[ERROR] Not found: ${filePath}`);
            if (error.code == 'ENOENT') {
                res.writeHead(404);
                res.end('File not found');
            } else {
                res.writeHead(500);
                res.end('Server Error: ' + error.code);
            }
        } else {
            const headers = { 'Content-Type': contentType };
            // Prevent aggressive caching of HTML, JS, CSS to ensure updates land
            if (contentType === 'text/html' || contentType === 'text/javascript' || contentType === 'text/css') {
                headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
                headers['Pragma'] = 'no-cache';
                headers['Expires'] = '0';
            }
            res.writeHead(200, headers);
            res.end(content, 'utf-8');
        }
    });
});

server.listen(HTTP_PORT, () => {
    console.log(`HTTP Server running at http://${ip.address()}:${HTTP_PORT}/`);
    console.log(`Display URL: http://${ip.address()}:${HTTP_PORT}/#display`);
    console.log(`Controller URL: http://${ip.address()}:${HTTP_PORT}/#panel`);

    // =====================================================
    // KEEP-ALIVE: Evita que o Render durma por inatividade
    // Pinga a si mesmo a cada 10 minutos
    // =====================================================
    const RENDER_URL = process.env.RENDER_EXTERNAL_URL ||
                       (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : null);

    if (RENDER_URL) {
        const https = require('https');
        const PING_INTERVAL_MS = 10 * 60 * 1000; // 10 minutos

        console.log(`[KEEP-ALIVE] Self-ping ativo → ${RENDER_URL}/health a cada 10 min`);

        setInterval(() => {
            https.get(`${RENDER_URL}/health`, (res) => {
                console.log(`[KEEP-ALIVE] Ping OK — status: ${res.statusCode} — ${new Date().toLocaleTimeString('pt-BR')}`);
            }).on('error', (err) => {
                console.warn(`[KEEP-ALIVE] Ping falhou: ${err.message}`);
            });
        }, PING_INTERVAL_MS);

    } else {
        console.log('[KEEP-ALIVE] Sem URL de produção detectada (RENDER_EXTERNAL_URL / RAILWAY_PUBLIC_DOMAIN) — keep-alive desativado.');
    }

}).on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
        console.error(`\n❌ ERRO FATAL: A porta ${HTTP_PORT} está em uso!`);
        console.error(`Provavelmente o servidor já está rodando em outra janela.`);
        console.error(`Feche as outras janelas do 'node' ou 'cmd' e tente novamente.\n`);
        process.exit(1);
    } else {
        console.error(e);
    }
});

// WebSocket Server - runs on the same server as HTTP
const wss = new WebSocket.Server({ server });

console.log(`WebSocket Server running on the same port as HTTP (${HTTP_PORT})`);

let currentSong = null;
let currentVerseIndex = -1;
let currentShow = false;
let currentRestScreen = false;
let currentMedia = { type: 'NONE', payload: {} }; // Types: NONE, VIDEO, IMAGE, ANNOUNCEMENT

wss.on('connection', (ws) => {
    console.log('New client connected');

    // Send current state to new client
    ws.send(JSON.stringify({
        type: 'STATE_UPDATE',
        payload: {
            song: currentSong,
            verseIndex: currentVerseIndex,
            show: currentShow,
            restScreen: currentRestScreen,
            media: currentMedia
        }
    }));

    ws.on('message', (message) => {
        try {
            const data = JSON.parse(message);
            // console.log('Received:', data);

            switch (data.type) {
                case 'SET_SONG':
                    currentSong = data.payload;
                    currentVerseIndex = 0; // Reset to start
                    currentShow = true;
                    // Reset media when song starts
                    currentMedia = { type: 'NONE', payload: {} };
                    currentShow = true;
                    // Auto-disable rest screen when a new song is set, if desired?
                    // Let's keep it manual for now or auto-hide.
                    // User probably wants to show lyrics immediately.
                    currentRestScreen = false;
                    broadcastState();
                    break;
                case 'CLEAR_SONG':
                    currentSong = null;
                    currentVerseIndex = -1;
                    currentShow = false;
                    broadcastState();
                    break;
                case 'SET_VERSE':
                    currentVerseIndex = data.payload;
                    currentRestScreen = false; // ensure lyrics are verified
                    broadcastState();
                    break;
                case 'TOGGLE_SHOW':
                    currentShow = data.payload;
                    broadcastState();
                    break;
                case 'TOGGLE_REST_SCREEN':
                    currentRestScreen = !currentRestScreen;
                    broadcastState();
                    break;
                case 'NEXT_VERSE':
                    if (currentSong && currentVerseIndex < currentSong.estrofes.length - 1) {
                        currentVerseIndex++;
                        currentRestScreen = false;
                        broadcastState();
                    }
                    break;
                case 'PREV_VERSE':
                    if (currentSong && currentVerseIndex > 0) {
                        currentVerseIndex--;
                        currentRestScreen = false;
                        broadcastState();
                    }
                    break;
                case 'SAVE_SONGS':
                    const songsData = JSON.stringify(data.payload, null, 4);
                    // SAVE TO THE CORRECT EXTERNAL PATH
                    fs.writeFile(lyricsFilePath, songsData, (err) => {
                        if (err) {
                            console.error('Error saving songs:', err);
                            ws.send(JSON.stringify({ type: 'ERROR', payload: 'Erro ao salvar no servidor' }));
                        } else {
                            console.log('Songs library updated on disk at:', lyricsFilePath);
                            // Notify everyone that they should reload their song list
                            broadcast({ type: 'LIBRARY_UPDATED' });
                        }
                    });
                    break;
                case 'BLACKOUT': // Hide lyrics but keep state
                    currentShow = !currentShow;
                    broadcastState();
                    currentShow = !currentShow;
                    broadcastState();
                    break;
                case 'SET_MEDIA': // Generic Media Handler
                    currentMedia = data.payload; // { type: '...', payload: ... }
                    currentShow = false; // Hide lyrics
                    broadcastState();
                    break;
                case 'STOP_MEDIA': // Stop any media
                    currentMedia = { type: 'NONE', payload: {} };
                    currentShow = true; // Restore lyrics
                    broadcastState();
                    break;
                // KEEPING LEGACY VIDEO COMMANDS FOR SAFETY (Mapped to new state)
                case 'SET_VIDEO':
                    currentMedia = { type: 'VIDEO', payload: { id: data.payload.id } };
                    currentShow = false;
                    broadcastState();
                    break;
                case 'STOP_VIDEO':
                    currentMedia = { type: 'NONE', payload: {} };
                    currentShow = true;
                    broadcastState();
                    break;
            }
        } catch (e) {
            console.error('Error processing message:', e);
        }
    });
});

function broadcast(data) {
    const msg = JSON.stringify(data);
    wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
            client.send(msg);
        }
    });
}

function broadcastState() {
    broadcast({
        type: 'STATE_UPDATE',
        payload: {
            song: currentSong,
            verseIndex: currentVerseIndex,
            show: currentShow,
            verseIndex: currentVerseIndex,
            show: currentShow,
            restScreen: currentRestScreen,
            media: currentMedia
        }
    });
}
