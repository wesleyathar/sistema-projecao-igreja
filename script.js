// ==========================================
// FORCE UPDATE: UNREGISTER SERVICE WORKER
// ==========================================
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then(function (registrations) {
        for (let registration of registrations) {
            registration.unregister();
            console.log('Service Worker Unregistered');
        }
    });
}

// WebSocket Connection
let ws;
let reconnectInterval = 2000;
let clockInterval = null;

// Use the same host and port as the current page
const hostname = window.location.hostname || 'localhost';
const port = window.location.port || (window.location.protocol === 'https:' ? '443' : '80');
const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
const WS_URL = `${protocol}//${hostname}:${port}`;

// App State
let songs = [];
let setlist = [];
let currentSong = null;
let currentVerseIndex = -1;
let isBlackout = false;
let role = null; // 'display', 'control', or 'bible'
let editingSongIndex = null; // Track which song is being edited

// --- Initialization ---

// Check URL Hash for role
function checkHash() {
    const hash = window.location.hash;
    if (hash === '#display') {
        selectRole('display');
    } else if (hash === '#panel') {
        selectRole('panel', 'tab-louvor');
    } else if (hash === '#control') {
        selectRole('panel', 'tab-louvor');
    } else if (hash === '#bible') {
        selectRole('panel', 'tab-biblia');
    } else if (hash === '#video') {
        selectRole('panel', 'tab-midia');
    }
}

window.onload = () => {
    checkHash();
    loadLibrary();
    loadSetlist();

    // Generate bubbles
    createBubbles();
};

function selectRole(selectedRole, startTab = 'tab-louvor') {
    role = selectedRole;
    document.getElementById('start-screen').style.display = 'none';

    if (role === 'display') {
        document.getElementById('display-view').style.display = 'flex';
        if(document.getElementById('unified-panel')) document.getElementById('unified-panel').style.display = 'none';
        connectWS();
        goFullScreen();
    } else if (role === 'panel') {
        document.getElementById('display-view').style.display = 'none';
        if(document.getElementById('unified-panel')) document.getElementById('unified-panel').style.display = 'flex';
        
        switchPanelTab(startTab);
        renderControl();
        renderBibleControl();
        renderRecentBiblePassages();
        connectWS();

        // Generate QR Code & initialize QR/Terminals panel
        initQrTerminalsPanel();
    }
}

function switchPanelTab(tabId) {
    // Hide all tabs
    document.querySelectorAll('.panel-tab').forEach(el => el.style.display = 'none');
    
    // Show active tab
    const activeTab = document.getElementById(tabId);
    if (activeTab) activeTab.style.display = 'block';

    // Update sidebar buttons
    document.querySelectorAll('.sidebar .nav-item').forEach(btn => btn.classList.remove('active'));
    
    // Find button associated with this tab (based on id or onclick)
    let activeBtn;
    if(tabId === 'tab-louvor') activeBtn = document.getElementById('btn-tab-louvor');
    if(tabId === 'tab-biblia') activeBtn = document.getElementById('btn-tab-biblia');
    if(tabId === 'tab-midia') activeBtn = document.getElementById('btn-tab-midia');
    if(tabId === 'tab-gravador') {
        activeBtn = document.getElementById('btn-tab-gravador');
        loadAudioInputDevices();
    }
    if(tabId === 'tab-qr') {
        activeBtn = document.getElementById('btn-tab-qr');
        initQrTerminalsPanel();
    }
    
    if (activeBtn) activeBtn.classList.add('active');
}

function showStartScreen() {
    role = null;
    document.getElementById('start-screen').style.display = 'flex';
    document.getElementById('display-view').style.display = 'none';
    if(document.getElementById('unified-panel')) document.getElementById('unified-panel').style.display = 'none';

    // Clear hash without reloading
    history.pushState("", document.title, window.location.pathname + window.location.search);
}

function connectWS() {
    ws = new WebSocket(WS_URL);

    ws.onopen = () => {
        console.log('Connected to WS');
        if (role === 'panel') {
            updateConnectionStatus(true);
        }
    };

    ws.onclose = () => {
        console.log('Disconnected. Reconnecting...');
        if (role === 'panel') {
            updateConnectionStatus(false);
        }
        setTimeout(connectWS, reconnectInterval);
    };

    ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        if (data.type === 'STATE_UPDATE') {
            handleStateUpdate(data.payload);
        } else if (data.type === 'LIBRARY_UPDATED') {
            console.log('Library updated on server, reloading...');
            loadLibrary();
        }
    };
}

// --- Display Logic ---

function handleStateUpdate(state) {
    currentSong = state.song;
    currentVerseIndex = state.verseIndex;
    isBlackout = !state.show;
    const isRestScreen = state.restScreen || false;

    if (role === 'display') {
        renderDisplay(isRestScreen);
    } else if (role === 'panel') {
        renderControl();
        renderBibleControl();
        renderVideoControl(state.media);
        renderSetlist();
        
        // Toggle Blackout Button Class
        const btnsBlackout = document.querySelectorAll('.blackout-btn');
        btnsBlackout.forEach(btnBlackout => {
            if (isBlackout) {
                btnBlackout.classList.add('active');
            } else {
                btnBlackout.classList.remove('active');
            }
        });
        
        // Update badges based on what is active
        // If it's a song, show badge on Louvor
        // If it's a bible verse, show badge on Biblia
        // If it's media, show badge on Media
        document.getElementById('badge-louvor').style.display = 'none';
        document.getElementById('badge-biblia').style.display = 'none';
        document.getElementById('badge-midia').style.display = 'none';
        
        if (!isRestScreen) {
            if (state.media && state.media.type !== 'NONE') {
                document.getElementById('badge-midia').style.display = 'block';
            } else if (currentSong) {
                // Determine if it's a bible verse or song by checking the title
                if (currentSong.titulo && currentSong.titulo.match(/^[1-3]?\s?[a-zA-Záéíóúãõç]+ \d+/)) {
                    // Simple heuristic: starts with Book Name and Number -> Bible
                    // Or if current verse has verse number formatting "1. ..."
                    const firstVerse = currentSong.estrofes[0];
                    if (firstVerse && firstVerse.match(/^\d+\./)) {
                        document.getElementById('badge-biblia').style.display = 'block';
                    } else {
                        document.getElementById('badge-louvor').style.display = 'block';
                    }
                } else {
                    document.getElementById('badge-louvor').style.display = 'block';
                }
            }
        }

        updateLiveStatusPill(state, isRestScreen);
    }

    // Toggle Rest Screen Button Class (ALL buttons, on all views)
    const btnRestAll = document.querySelectorAll('.rest-btn');
    btnRestAll.forEach(btnRest => {
        if (isRestScreen) {
            btnRest.classList.add('active');
            const label = btnRest.querySelector('.action-label');
            if (label) label.textContent = 'ATIVO';
        } else {
            btnRest.classList.remove('active');
            const label = btnRest.querySelector('.action-label');
            if (label) label.textContent = 'Descanso';
        }
    });

    // Handle Media State globally for Display
    if (role === 'display') {
        const videoContainer = document.getElementById('video-container');
        const imageContainer = document.getElementById('media-image-container');
        const announcementContainer = document.getElementById('media-announcement-container');
        const tithesContainer = document.getElementById('media-tithes-container');

        const iframe = document.getElementById('youtube-player');
        const img = document.getElementById('media-image');
        const announcementText = document.getElementById('announcement-text');

        // Reset all first
        videoContainer.style.display = 'none';
        imageContainer.style.display = 'none';
        announcementContainer.style.display = 'none';
        tithesContainer.style.display = 'none';
        document.getElementById('media-clock-container').style.display = 'none';
        stopClockDisplay();

        if (!isRestScreen) {
            if (state.media && state.media.type !== 'NONE') {
                if (state.media.type === 'VIDEO') {
                    videoContainer.style.display = 'block';
                    const newSrc = `https://www.youtube.com/embed/${state.media.payload.id}?autoplay=1&controls=0&rel=0`;
                    if (iframe.src !== newSrc) iframe.src = newSrc;

                } else if (state.media.type === 'IMAGE') {
                    imageContainer.style.display = 'flex';
                    // Stop video audio if switching
                    iframe.src = '';
                    img.src = state.media.payload.url;
                    stopClockDisplay();

                } else if (state.media.type === 'CLOCK') {
                    // Show clock
                    stopClockDisplay();
                    const clockContainer = document.getElementById('media-clock-container');
                    clockContainer.style.display = 'flex';
                    iframe.src = '';
                    startClockDisplay();

                } else if (state.media.type === 'TITHES') {
                    tithesContainer.style.display = 'flex';
                    iframe.src = '';
                    stopClockDisplay();

                } else if (state.media.type === 'ANNOUNCEMENT') {
                    announcementContainer.style.display = 'flex';
                    // Stop video audio if switching
                    iframe.src = '';
                    
                    const imgAnnounce = document.getElementById('announcement-display-image');
                    const textAnnounce = document.getElementById('announcement-text');
                    
                    if (state.media.payload.image) {
                        imgAnnounce.src = state.media.payload.image;
                        imgAnnounce.style.display = 'block';
                    } else {
                        imgAnnounce.src = '';
                        imgAnnounce.style.display = 'none';
                    }

                    // Render Rich Text
                    if (textAnnounce) {
                        textAnnounce.innerHTML = state.media.payload.html || '';
                    }
                }
            } else {
                // No media active
                iframe.src = '';
            }
        }
    }
}

function loadLibrary() {
    fetch('lyrics.json?t=' + new Date().getTime()) // Cache busting
        .then(res => res.json())
        .then(data => {
            let serverSongs = normalizeSongs(data);
            
            // Merge with local storage custom/edited songs to survive Render ephemeral disk restarts
            try {
                const storedCustom = localStorage.getItem('canaa_custom_songs');
                if (storedCustom) {
                    const customSongs = JSON.parse(storedCustom);
                    customSongs.forEach(customSong => {
                        const index = serverSongs.findIndex(s => s.titulo.toLowerCase() === customSong.titulo.toLowerCase());
                        if (index !== -1) {
                            // Replace base song with user's edited version
                            serverSongs[index] = customSong;
                        } else {
                            // Add user's custom song to the list
                            serverSongs.push(customSong);
                        }
                    });
                }
            } catch (e) {
                console.error('Erro ao carregar musicas do cache local:', e);
            }

            songs = serverSongs;
            populateSongSelect();
            if (role === 'control') {
                renderFullPlaylist();
            }
        });
}

function normalizeSongs(data) {
    return data.map(song => {
        let newEstrofes = [];
        song.estrofes.forEach(verso => {
            const lines = verso.split('\n');
            if (lines.length > 2) {
                for (let i = 0; i < lines.length; i += 2) {
                    newEstrofes.push(lines.slice(i, i + 2).join('\n'));
                }
            } else {
                newEstrofes.push(verso);
            }
        });
        song.estrofes = newEstrofes;
        return song;
    });
}

function persistSongs() {
    if (checkConnection()) {
        ws.send(JSON.stringify({
            type: 'SAVE_SONGS',
            payload: songs
        }));
    }
}

function renderDisplay(isRestScreen) {
    const container = document.getElementById('lyrics-container');
    const restOverlay = document.getElementById('rest-screen-overlay');

    if (isRestScreen) {
        // Show Rest Screen, Hide Lyrics and everything else
        restOverlay.style.display = 'flex';
        container.style.display = 'none'; // hide lyrics
        
        // Hide bubbles
        const bubblesContainer = document.getElementById('bubbles-container');
        if (bubblesContainer) bubblesContainer.style.display = 'none';

        // Hide all media
        document.getElementById('video-container').style.display = 'none';
        document.getElementById('media-image-container').style.display = 'none';
        document.getElementById('media-announcement-container').style.display = 'none';
        document.getElementById('media-tithes-container').style.display = 'none';
        document.getElementById('media-clock-container').style.display = 'none';
        
        // Force stop video playback if running
        const iframe = document.getElementById('youtube-player');
        if (iframe && iframe.src) {
           iframe.src = ''; 
        }
        
    } else {
        // Hide Rest Screen, Show Lyrics
        restOverlay.style.display = 'none';
        container.style.display = 'flex'; // Restore inline-block or whatever calls for it
        
        // Restore bubbles
        const bubblesContainer = document.getElementById('bubbles-container');
        if (bubblesContainer) bubblesContainer.style.display = 'block';

        // Render Lyrics Logic
        // Fade out first
        container.classList.remove('fade-in');
        container.classList.add('fade-out');

        setTimeout(() => {
            // Update content
            if (!currentSong || isBlackout || currentVerseIndex < 0) {
                container.innerHTML = '';
            } else {
                const verseLines = currentSong.estrofes[currentVerseIndex].split('\n');
                container.innerHTML = verseLines.map(line => `<div class="lyric-line">${line}</div>`).join('');
            }

            // Fade in
            container.classList.remove('fade-out');
            container.classList.add('fade-in');
        }, 300);
    }
}

function createBubbles() {
    // Starfield Canvas Engine — substitui as bolhas coloridas
    const canvas = document.getElementById('projection-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let width = 0, height = 0;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const palette = [
        { r: 242, g: 191, b: 65,  weight: 0.38 }, // Ouro Celestial
        { r: 78,  g: 222, b: 163, weight: 0.36 }, // Aurora Esmeralda
        { r: 235, g: 242, b: 240, weight: 0.26 }  // Luz Estelar Pura
    ];

    function pickColor() {
        const rand = Math.random();
        let acc = 0;
        for (let i = 0; i < palette.length; i++) {
            acc += palette[i].weight;
            if (rand <= acc) return palette[i];
        }
        return palette[0];
    }

    function resize() {
        width  = window.innerWidth;
        height = window.innerHeight;
        dpr    = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width  = Math.floor(width  * dpr);
        canvas.height = Math.floor(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const PARTICLE_COUNT = 85;
    const particles = [];

    function createParticle(initial) {
        const color  = pickColor();
        const radius = 0.75 + Math.random() * 2.3;
        return {
            x: Math.random() * (width  || window.innerWidth),
            y: initial ? Math.random() * (height || window.innerHeight) : (height || window.innerHeight) + 20 + Math.random() * 60,
            radius,
            speedY:      0.12 + Math.random() * 0.30,
            driftAmp:    0.18 + Math.random() * 0.38,
            driftFreq:   0.0004 + Math.random() * 0.0008,
            driftPhase:  Math.random() * Math.PI * 2,
            twinkleFreq: 0.001  + Math.random() * 0.0024,
            twinklePhase:Math.random() * Math.PI * 2,
            baseAlpha:   0.25  + Math.random() * 0.55,
            glowScale:   3.5   + Math.random() * 4.5,
            color
        };
    }

    // Estrelas cadentes / cometas
    const shootingStars = [];
    let lastSpawnTime  = performance.now();
    let nextSpawnDelay = 3500 + Math.random() * 4000;

    function spawnShootingStar(time) {
        const isComet = Math.random() < 0.28;
        const angle   = (Math.PI / 180) * (30 + Math.random() * 15);
        const speed   = isComet ? (4.5 + Math.random() * 2.5) : (8.0 + Math.random() * 5.0);
        let startX, startY;
        if (Math.random() < 0.7) {
            startX = Math.random() * (width * 0.75); startY = -40;
        } else {
            startX = -40; startY = Math.random() * (height * 0.4);
        }
        const length     = isComet ? (220 + Math.random() * 160) : (90 + Math.random() * 110);
        const headRadius = isComet ? (2.8 + Math.random() * 1.6)  : (1.4 + Math.random() * 1.0);
        const cometColor = Math.random() < 0.65 ? { r: 245, g: 215, b: 120 } : { r: 110, g: 251, b: 190 };
        shootingStars.push({
            x: startX, y: startY,
            vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
            length, headRadius, isComet, color: cometColor,
            alpha: 0, maxAlpha: isComet ? 0.95 : 0.82,
            fadeIn: true, life: 0,
            maxLife: isComet ? (180 + Math.random() * 100) : (90 + Math.random() * 60)
        });
        lastSpawnTime  = time;
        nextSpawnDelay = 4000 + Math.random() * 4000;
    }

    resize();
    for (let i = 0; i < PARTICLE_COUNT; i++) particles.push(createParticle(true));
    window.addEventListener('resize', resize);

    function animate(time) {
        ctx.clearRect(0, 0, width, height);

        // 1. Partículas flutuantes
        for (let i = 0; i < particles.length; i++) {
            const p = particles[i];
            p.y -= p.speedY;
            p.x += Math.sin(time * p.driftFreq + p.driftPhase) * p.driftAmp;
            if (p.y < -30) { particles[i] = createParticle(false); continue; }
            if (p.x < -20)       p.x = width + 20;
            if (p.x > width + 20) p.x = -20;
            const twinkle = 0.45 + 0.55 * Math.sin(time * p.twinkleFreq + p.twinklePhase);
            const alpha   = Math.max(0.04, Math.min(0.95, p.baseAlpha * twinkle));
            const gr      = p.radius * p.glowScale;
            const grad    = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, gr);
            grad.addColorStop(0,    `rgba(${p.color.r},${p.color.g},${p.color.b},${alpha})`);
            grad.addColorStop(0.35, `rgba(${p.color.r},${p.color.g},${p.color.b},${alpha * 0.35})`);
            grad.addColorStop(1,    `rgba(${p.color.r},${p.color.g},${p.color.b},0)`);
            ctx.beginPath(); ctx.arc(p.x, p.y, gr, 0, Math.PI * 2);
            ctx.fillStyle = grad; ctx.fill();
            ctx.beginPath(); ctx.arc(p.x, p.y, p.radius * 0.65, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(255,255,255,${alpha * 0.85})`; ctx.fill();
        }

        // 2. Spawn de estrelas cadentes
        if (time - lastSpawnTime > nextSpawnDelay) spawnShootingStar(time);

        // 3. Renderizar estrelas cadentes / cometas
        for (let j = shootingStars.length - 1; j >= 0; j--) {
            const s = shootingStars[j];
            s.x += s.vx; s.y += s.vy; s.life++;
            if (s.fadeIn) {
                s.alpha += 0.055;
                if (s.alpha >= s.maxAlpha) { s.alpha = s.maxAlpha; s.fadeIn = false; }
            } else if (s.life > s.maxLife * 0.6) {
                s.alpha *= 0.96;
            }
            const speedMag = Math.hypot(s.vx, s.vy);
            const nx = s.vx / speedMag, ny = s.vy / speedMag;
            const tailX = s.x - nx * s.length, tailY = s.y - ny * s.length;
            ctx.save();
            const tg = ctx.createLinearGradient(s.x, s.y, tailX, tailY);
            tg.addColorStop(0,    `rgba(255,255,255,${s.alpha * 0.95})`);
            tg.addColorStop(0.12, `rgba(${s.color.r},${s.color.g},${s.color.b},${s.alpha * 0.85})`);
            tg.addColorStop(0.5,  `rgba(242,191,65,${s.alpha * 0.35})`);
            tg.addColorStop(1,    `rgba(${s.color.r},${s.color.g},${s.color.b},0)`);
            ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(tailX, tailY);
            ctx.strokeStyle = tg; ctx.lineWidth = s.isComet ? 3.4 : 1.8;
            ctx.lineCap = 'round'; ctx.stroke();
            if (s.isComet) {
                const sg = ctx.createLinearGradient(s.x, s.y, tailX, tailY);
                sg.addColorStop(0,   `rgba(${s.color.r},${s.color.g},${s.color.b},${s.alpha * 0.4})`);
                sg.addColorStop(0.6, `rgba(242,191,65,${s.alpha * 0.12})`);
                sg.addColorStop(1,   `rgba(${s.color.r},${s.color.g},${s.color.b},0)`);
                ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(tailX, tailY);
                ctx.strokeStyle = sg; ctx.lineWidth = 9; ctx.stroke();
            }
            const hg = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.headRadius * (s.isComet ? 5.5 : 4.0));
            hg.addColorStop(0,   `rgba(255,255,255,${s.alpha})`);
            hg.addColorStop(0.3, `rgba(${s.color.r},${s.color.g},${s.color.b},${s.alpha * 0.8})`);
            hg.addColorStop(1,   `rgba(${s.color.r},${s.color.g},${s.color.b},0)`);
            ctx.beginPath(); ctx.arc(s.x, s.y, s.headRadius * (s.isComet ? 5.5 : 4.0), 0, Math.PI * 2);
            ctx.fillStyle = hg; ctx.fill();
            ctx.beginPath(); ctx.arc(s.x, s.y, s.headRadius, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(255,255,255,${s.alpha})`; ctx.fill();
            ctx.restore();
            if (s.alpha <= 0.01 || s.life >= s.maxLife || (s.x > width + 150 && s.y > height + 150)) {
                shootingStars.splice(j, 1);
            }
        }
        requestAnimationFrame(animate);
    }
    requestAnimationFrame(animate);
}

function goFullScreen() {
    const elem = document.documentElement;
    if (elem.requestFullscreen) {
        elem.requestFullscreen().catch(err => console.log(err));
    }
}

// --- Controller Logic ---

function updateConnectionStatus(connected) {
    // Update status text
    const statusEl = document.getElementById('connection-status');
    const dotEl = document.getElementById('connection-dot');
    const bibleStatusEl = document.getElementById('bible-connection-status');

    const unifiedStatusEl = document.getElementById('unified-connection-status');
    const unifiedDotEl = document.getElementById('unified-connection-dot');

    if (statusEl) {
        statusEl.textContent = connected ? 'Conectado' : 'Desconectado';
    }
    
    if (unifiedStatusEl) {
        unifiedStatusEl.textContent = connected ? 'Conectado' : 'Desconectado';
    }

    if (dotEl) {
        if (connected) {
            dotEl.classList.add('connected');
        } else {
            dotEl.classList.remove('connected');
        }
    }
    
    const unifiedBadgeEl = document.getElementById('unified-conn-badge');
    if (unifiedDotEl) {
        if (connected) {
            unifiedDotEl.classList.add('connected');
            unifiedDotEl.classList.remove('disconnected');
            if (unifiedBadgeEl) unifiedBadgeEl.classList.remove('is-disconnected');
        } else {
            unifiedDotEl.classList.remove('connected');
            unifiedDotEl.classList.add('disconnected');
            if (unifiedBadgeEl) unifiedBadgeEl.classList.add('is-disconnected');
        }
    }

    if (bibleStatusEl) {
        bibleStatusEl.textContent = connected ? '🟢 Conectado' : '🔴 Desconectado';
        if (connected) {
            bibleStatusEl.classList.add('connected');
        } else {
            bibleStatusEl.classList.remove('connected');
        }
    }

    const videoStatusEl = document.getElementById('video-connection-status');
    if (videoStatusEl) {
        videoStatusEl.textContent = connected ? '🟢 Conectado' : '🔴 Desconectado';
        if (connected) {
            videoStatusEl.classList.add('connected');
        } else {
            videoStatusEl.classList.remove('connected');
        }
    }
}

let filteredSongs = [];

function populateSongSelect() {
    const select = document.getElementById('song-select');
    select.innerHTML = '<option value="">Selecione uma música...</option>';
    songs.forEach((song, index) => {
        const option = document.createElement('option');
        option.value = index;
        option.textContent = song.titulo;
        select.appendChild(option);
    });
    filteredSongs = [...songs];
}

function normalizeSearchText(str) {
    return String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

function addSongToSetlist(song) {
    if (!song || !song.titulo) return false;
    const exists = setlist.some(s => s.titulo.toLowerCase() === song.titulo.toLowerCase());
    if (exists) {
        return false;
    }
    setlist.push({
        titulo: song.titulo,
        artista: song.artista || 'Biblioteca',
        estrofes: song.estrofes
    });
    saveSetlist();
    return true;
}

function filterSongs() {
    const searchInput = document.getElementById('song-search');
    const resultsContainer = document.getElementById('search-results');
    const query = normalizeSearchText(searchInput.value);

    if (!query) {
        resultsContainer.style.display = 'none';
        filteredSongs = [...songs];
        return;
    }

    filteredSongs = songs.filter(song =>
        normalizeSearchText(song.titulo).includes(query) ||
        normalizeSearchText(song.artista).includes(query) ||
        (song.estrofes && song.estrofes.some(verse => normalizeSearchText(verse).includes(query)))
    );

    // Update results list
    resultsContainer.innerHTML = '';

    if (filteredSongs.length > 0) {
        filteredSongs.forEach((song) => {
            const originalIndex = songs.indexOf(song);
            const inSetlist = setlist.some(s => s.titulo.toLowerCase() === song.titulo.toLowerCase());

            const div = document.createElement('div');
            div.className = 'search-result-item';

            const infoDiv = document.createElement('div');
            infoDiv.className = 'search-result-main';

            const titleSpan = document.createElement('span');
            titleSpan.className = 'search-result-title';
            titleSpan.textContent = song.titulo;
            infoDiv.appendChild(titleSpan);

            if (song.artista) {
                const artistSpan = document.createElement('span');
                artistSpan.className = 'search-result-artist';
                artistSpan.textContent = song.artista;
                infoDiv.appendChild(artistSpan);
            }

            infoDiv.onclick = () => {
                selectSong(originalIndex);
                resultsContainer.style.display = 'none';
                searchInput.value = ''; // Clear search
            };

            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = `btn-search-add-setlist${inSetlist ? ' added' : ''}`;
            addBtn.textContent = inSetlist ? '✓ Na Setlist' : '+ Setlist';
            addBtn.title = inSetlist ? 'Já está na Setlist' : 'Adicionar à Setlist do Culto';
            addBtn.onclick = (e) => {
                e.stopPropagation();
                if (addSongToSetlist(song)) {
                    addBtn.classList.add('added');
                    addBtn.textContent = '✓ Na Setlist';
                    addBtn.title = 'Já está na Setlist';
                }
            };

            div.appendChild(infoDiv);
            div.appendChild(addBtn);
            resultsContainer.appendChild(div);
        });
        resultsContainer.style.display = 'block';
    } else {
        resultsContainer.innerHTML = '<div class="search-result-item search-result-empty">Nenhuma música encontrada</div>';
        resultsContainer.style.display = 'block';
    }

    // Update hidden select
    const select = document.getElementById('song-select');
    select.innerHTML = '<option value="">Selecione uma música...</option>';
    filteredSongs.forEach((song) => {
        const originalIndex = songs.indexOf(song);
        const option = document.createElement('option');
        option.value = originalIndex;
        option.textContent = song.titulo;
        select.appendChild(option);
    });
}

function showResults() {
    const searchInput = document.getElementById('song-search');
    if (searchInput.value.trim().length > 0) {
        document.getElementById('search-results').style.display = 'block';
    }
}

function selectSong(index) {
    const select = document.getElementById('song-select');
    select.value = index;
    loadSelectedSong();
}

// Close results when clicking outside
document.addEventListener('click', (e) => {
    const searchWrapper = document.querySelector('.search-wrapper');
    if (searchWrapper && !searchWrapper.contains(e.target)) {
        const results = document.getElementById('search-results');
        if (results) results.style.display = 'none';
    }
});

function openPlaylist() {
    document.getElementById('playlist-modal').style.display = 'block';
    renderFullPlaylist();
}

function closePlaylist() {
    document.getElementById('playlist-modal').style.display = 'none';
}

function renderFullPlaylist() {
    const list = document.getElementById('full-song-list');
    list.innerHTML = '';

    songs.forEach((song, index) => {
        const div = document.createElement('div');
        div.className = 'verse-item'; // Reuse styling
        div.style.display = 'flex';
        div.style.justifyContent = 'space-between';
        div.style.alignItems = 'center';
        div.style.gap = '10px';

        const contentDiv = document.createElement('div');
        contentDiv.style.flex = '1';
        contentDiv.style.cursor = 'pointer';

        const titleSpan = document.createElement('span');
        titleSpan.textContent = song.titulo;
        titleSpan.style.fontWeight = '600';

        contentDiv.appendChild(titleSpan);
        contentDiv.onclick = () => {
            selectSong(index);
            closePlaylist();
        };

        const editBtn = document.createElement('button');
        editBtn.className = 'icon-btn';
        editBtn.innerHTML = '✏️';
        editBtn.style.padding = '8px';
        editBtn.style.fontSize = '16px';
        editBtn.onclick = (e) => {
            e.stopPropagation();
            closePlaylist();
            openEditModal(index);
        };

        div.appendChild(contentDiv);
        div.appendChild(editBtn);
        list.appendChild(div);
    });
}



function loadSelectedSong() {
    const select = document.getElementById('song-select');
    const index = select.value;

    if (index === "") {
        alert('Por favor, busque e selecione uma música primeiro.');
        return;
    }

    const selectedSong = songs[index];
    saveRecentSong(selectedSong.titulo);

    // Send to server
    ws.send(JSON.stringify({
        type: 'SET_SONG',
        payload: selectedSong
    }));
}

function getRecentSongs() {
    try {
        const stored = JSON.parse(localStorage.getItem('canaa_recent_songs') || '[]');
        if (Array.isArray(stored) && stored.length > 0) return stored.slice(0, 4);
    } catch (e) {}
    return ['Santo Espírito', 'Tu És', 'Faz Chover'];
}

function saveRecentSong(title) {
    if (!title) return;
    try {
        let list = JSON.parse(localStorage.getItem('canaa_recent_songs') || '[]');
        if (!Array.isArray(list)) list = [];
        list = list.filter(t => t.toLowerCase() !== title.toLowerCase());
        list.unshift(title);
        localStorage.setItem('canaa_recent_songs', JSON.stringify(list.slice(0, 4)));
    } catch (e) {}
}

function playQuickRecentSong(title) {
    const idx = songs.findIndex(s => s.titulo.toLowerCase() === title.toLowerCase())
        !== -1
        ? songs.findIndex(s => s.titulo.toLowerCase() === title.toLowerCase())
        : songs.findIndex(s => s.titulo.toLowerCase().includes(title.toLowerCase()));

    if (idx !== -1) {
        selectSong(idx);
    } else {
        const searchInput = document.getElementById('song-search');
        if (searchInput) {
            searchInput.value = title;
            filterSongs();
            searchInput.focus();
        }
    }
}

function updateLiveStatusPill(state, isRestScreen) {
    const statusTexts = document.querySelectorAll('.live-status-value');
    const statusDots = document.querySelectorAll('.live-status-dot');
    if (statusTexts.length === 0 || statusDots.length === 0) return;

    let label = 'Aguardando projeção';
    let stateClass = 'is-idle';

    if (isBlackout) {
        label = 'Blackout Ativo';
        stateClass = 'is-error';
    } else if (isRestScreen) {
        label = 'Tela de Descanso';
        stateClass = '';
    } else if (state && state.media && state.media.type !== 'NONE') {
        const mediaLabels = {
            CLOCK: 'Relógio',
            TITHES: 'Dízimos e Ofertas',
            ANNOUNCEMENT: 'Aviso',
            IMAGE: 'Imagem',
            VIDEO: 'Vídeo',
            YOUTUBE: 'Vídeo'
        };
        label = mediaLabels[state.media.type] || 'Mídia Ativa';
        stateClass = '';
    } else if (currentSong && currentSong.titulo) {
        label = currentSong.titulo;
        stateClass = 'is-primary';
    }

    statusDots.forEach(dot => {
        dot.className = 'live-status-dot' + (stateClass ? ' ' + stateClass : '');
    });
    statusTexts.forEach(txt => {
        txt.className = 'live-status-value' + (stateClass ? ' ' + stateClass : '');
        txt.textContent = label;
    });
}

function loadSong() {
    loadSelectedSong();
}

function checkConnection() {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
        console.error('[DEBUG] WebSocket desconectado! ReadyState:', ws?.readyState);
        alert("⚠️ ERRO: Desconectado do Servidor!\n\nCertifique-se de que o terminal com 'node server.js' está aberto.\n\nStatus: " + (ws ? `ReadyState ${ws.readyState}` : 'WebSocket não inicializado'));
        return false;
    }
    console.log('[DEBUG] WebSocket conectado OK');
    return true;
}

function prevVerse() {
    if (checkConnection()) ws.send(JSON.stringify({ type: 'PREV_VERSE' }));
}

function nextVerse() {
    if (checkConnection()) ws.send(JSON.stringify({ type: 'NEXT_VERSE' }));
}

function toggleBlackout() {
    if (checkConnection()) ws.send(JSON.stringify({ type: 'BLACKOUT' }));
}

function toggleRestScreen() {
    if (checkConnection()) ws.send(JSON.stringify({ type: 'TOGGLE_REST_SCREEN' }));
}

function setVerse(index) {
    if (checkConnection()) {
        ws.send(JSON.stringify({
            type: 'SET_VERSE',
            payload: index
        }));
    }
}

function clearSong() {
    if (checkConnection()) {
        ws.send(JSON.stringify({
            type: 'CLEAR_SONG'
        }));
    }
}

function requestFullScreenDisplay() {
    alert("Para ativar fullscreen na TV, clique no botão 'TV / Telão' na própria TV.");
}

function renderControl() {
    const activeTitleEl = document.getElementById('active-song-title');
    const list = document.getElementById('verse-list');
    if (!list) return;

    if (!currentSong) {
        if (activeTitleEl) activeTitleEl.textContent = "Nenhuma música selecionada";
        list.innerHTML = '';

        const emptyWrap = document.createElement('div');
        emptyWrap.className = 'louvor-empty-state';
        emptyWrap.innerHTML = `
            <div class="louvor-empty-icon">
                <span class="material-symbols-outlined">music_note</span>
            </div>
            <h3 class="louvor-empty-title">Nenhuma música selecionada</h3>
            <p class="louvor-empty-desc">
                Escolha uma música no Setlist do Culto ou pesquise pelo nome para projetar as estrofes no telão.
            </p>
            <div class="louvor-recent-box">
                <span class="louvor-recent-label">Últimas músicas usadas</span>
                <div class="louvor-recent-chips"></div>
            </div>
        `;

        const chipsWrap = emptyWrap.querySelector('.louvor-recent-chips');
        getRecentSongs().forEach(title => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'louvor-recent-chip';
            chip.textContent = title;
            chip.onclick = () => playQuickRecentSong(title);
            chipsWrap.appendChild(chip);
        });

        list.appendChild(emptyWrap);
        return;
    }

    if (activeTitleEl) activeTitleEl.textContent = currentSong.titulo;
    list.innerHTML = '';

    currentSong.estrofes.forEach((verse, index) => {
        const div = document.createElement('div');
        const isActive = index === currentVerseIndex;
        div.className = `verse-item ${isActive ? 'active' : ''}`;

        // Check if verse has a tag like [Refrão] or [Verso 1] (case insensitive)
        const tagMatch = verse.match(/^\[(.*?)\]/i);
        if (tagMatch) {
            const tag = document.createElement('div');
            tag.className = 'verse-tag';
            tag.textContent = tagMatch[1].toUpperCase();
            div.appendChild(tag);

            // Remove tag from verse text
            const verseText = verse.replace(/^\[[^\]]+\]\n?/, '');
            const textNode = document.createTextNode(verseText.replace(/\n/g, ' / '));
            div.appendChild(textNode);
        } else {
            div.textContent = verse.replace(/\n/g, ' / ');
        }

        div.onclick = (e) => {
            e.stopPropagation();
            setVerse(index);
        };
        list.appendChild(div);

        if (isActive) {
            setTimeout(() => {
                div.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            }, 60);
        }
    });
}

// --- Add Song Logic ---

// --- Add Song Logic ---

function openAddModal() {
    console.log("DEBUG: Botão + clicado!");
    editingSongIndex = null;
    const modal = document.getElementById('add-song-modal');

    if (!modal) {
        console.error("ERRO: O elemento '#add-song-modal' não existe no DOM!");
        alert("Erro ao abrir modal: elemento não encontrado.");
        return;
    }

    const header = modal.querySelector('h2');
    if (header) header.textContent = 'Adicionar Nova Música';

    console.log("DEBUG: Alterando display para block...");
    modal.style.display = 'block';

    // Reset to online search tab by default
    switchModalTab('search-online');
    const searchInput = document.getElementById('online-search-input');
    if (searchInput) searchInput.value = '';
    const resultsList = document.getElementById('online-results-list');
    if (resultsList) resultsList.innerHTML = '';
}

function switchModalTab(tabId) {
    // Content
    document.querySelectorAll('.modal-tab-content').forEach(el => el.classList.remove('active'));
    const content = document.getElementById(tabId);
    if (content) content.classList.add('active');

    // Buttons
    document.querySelectorAll('.tab-container .tab-btn').forEach(btn => {
        btn.classList.remove('active');
        // Simple check to highlight the correct button
        if (btn.getAttribute('onclick') && btn.getAttribute('onclick').includes(tabId)) {
            btn.classList.add('active');
        }
    });
}

// --- Online Search Logic ---
function searchOnlineSong() {
    const query = document.getElementById('online-search-input').value.trim();
    if (!query) return;

    const resultsList = document.getElementById('online-results-list');
    const loading = document.getElementById('online-loading');

    resultsList.innerHTML = '';
    loading.style.display = 'block';

    fetch(`/api/search?q=${encodeURIComponent(query)}`)
        .then(res => res.json())
        .then(data => {
            loading.style.display = 'none';
            if (data.error) {
                resultsList.innerHTML = `<div style="text-align:center; padding:10px;">Erro ao buscar: ${data.error}</div>`;
                return;
            }
            displayOnlineResults(data.data); // lyrics.ovh structure
        })
        .catch(err => {
            loading.style.display = 'none';
            resultsList.innerHTML = '<div style="text-align:center; padding:10px;">Erro de conexão.</div>';
            console.error(err);
        });
}

function displayOnlineResults(results) {
    const list = document.getElementById('online-results-list');
    list.innerHTML = '';

    if (!results || results.length === 0) {
        list.innerHTML = '<div style="text-align:center; padding:10px;">Nenhuma música encontrada.</div>';
        return;
    }

    results.forEach(item => {
        const div = document.createElement('div');
        div.className = 'online-result-item';
        div.innerHTML = `
            <div class="online-song-title">${item.title}</div>
            <div class="online-artist-name">${item.artist.name}</div>
        `;
        // Pass the Lrclib ID to the selection function
        div.onclick = () => selectOnlineSong(item.id, item.artist.name, item.title);
        list.appendChild(div);
    });
}

function selectOnlineSong(id, artist, title) {
    const loading = document.getElementById('online-loading');
    loading.style.display = 'block';
    loading.textContent = '⌛ Baixando letra...';

    // Send ID (Lrclib)
    let apiUrl = `/api/lyrics?id=${id}`;

    fetch(apiUrl)
        .then(res => res.json())
        .then(data => {
            loading.style.display = 'none';
            loading.textContent = '⌛ Buscando...'; // Reset text

            if (data.error || !data.lyrics) {
                alert('Erro: Letra não encontrada na biblioteca.');
                return;
            }

            // Fill Manual Form
            document.getElementById('new-song-title').value = title;
            document.getElementById('new-song-lyrics').value = data.lyrics;

            // Switch to Manual Tab
            switchModalTab('manual-add');
        })
        .catch(err => {
            loading.style.display = 'none';
            alert('Erro ao baixar letra.');
            console.error(err);
        });
}

// --- Vagalume Search Logic ---
function searchVagalumeSong() {
    const query = document.getElementById('vagalume-search-input').value.trim();
    if (!query) return;

    const resultsList = document.getElementById('vagalume-results-list');
    const loading = document.getElementById('vagalume-loading');

    resultsList.innerHTML = '';
    loading.style.display = 'block';

    fetch(`/api/search/vagalume?q=${encodeURIComponent(query)}`)
        .then(res => res.json())
        .then(data => {
            loading.style.display = 'none';
            if (data.error) {
                resultsList.innerHTML = `<div style="text-align:center; padding:10px; color:#fc8181;">Erro: ${data.error}</div>`;
                return;
            }
            displayVagalumeResults(data.data);
        })
        .catch(err => {
            loading.style.display = 'none';
            resultsList.innerHTML = '<div style="text-align:center; padding:10px; color:#fc8181;">Erro de conexão com o Vagalume.</div>';
            console.error(err);
        });
}

function displayVagalumeResults(results) {
    const list = document.getElementById('vagalume-results-list');
    list.innerHTML = '';

    if (!results || results.length === 0) {
        list.innerHTML = '<div style="text-align:center; padding:10px; color:#a0aec0;">Nenhuma música encontrada no Vagalume.</div>';
        return;
    }

    results.forEach(item => {
        const div = document.createElement('div');
        div.className = 'online-result-item';
        div.innerHTML = `
            <div class="online-song-title">${item.title}</div>
            <div class="online-artist-name">${item.artist ? item.artist.name : 'Artista Desconhecido'}</div>
        `;
        div.onclick = () => selectVagalumeSong(item.artist ? item.artist.name : '', item.title);
        list.appendChild(div);
    });
}

function selectVagalumeSong(artist, title) {
    const loading = document.getElementById('vagalume-loading');
    loading.style.display = 'block';
    loading.textContent = '⌛ Baixando letra do Vagalume...';

    fetch(`/api/lyrics/vagalume?art=${encodeURIComponent(artist)}&mus=${encodeURIComponent(title)}`)
        .then(res => res.json())
        .then(data => {
            loading.style.display = 'none';
            loading.textContent = '⌛ Buscando no Vagalume...';

            if (data.error || !data.lyrics) {
                alert('Erro: Letra não encontrada no Vagalume.\n\nTente buscar na Biblioteca Mundial (LrcLib) ou adicione manualmente.');
                return;
            }

            // Fill Manual Form with the retrieved lyrics
            document.getElementById('new-song-title').value = title;
            document.getElementById('new-song-lyrics').value = data.lyrics;

            // Switch to Manual Tab so user can review before saving
            switchModalTab('manual-add');
        })
        .catch(err => {
            loading.style.display = 'none';
            loading.textContent = '⌛ Buscando no Vagalume...';
            alert('Erro ao baixar letra do Vagalume.');
            console.error(err);
        });
}

function openEditModal(index) {
    editingSongIndex = index;
    const song = songs[index];

    document.querySelector('#add-song-modal h2').textContent = 'Editar Música';
    document.getElementById('new-song-title').value = song.titulo;
    // Reconstruct lyrics from verses
    document.getElementById('new-song-lyrics').value = song.estrofes.join('\n\n');

    document.getElementById('add-song-modal').style.display = 'block';
    switchModalTab('manual-add'); // Always start editing in manual
}

function closeAddModal() {
    editingSongIndex = null;
    document.getElementById('add-song-modal').style.display = 'none';
    document.getElementById('new-song-title').value = '';
    document.getElementById('new-song-lyrics').value = '';
}

function saveNewSong() {
    const title = document.getElementById('new-song-title').value.trim();
    const lyricsRaw = document.getElementById('new-song-lyrics').value.trim();

    if (!title || !lyricsRaw) {
        alert('Por favor, preencha o título e a letra.');
        return;
    }

    // SMART VERSE DETECTION (Hybrid: Blank lines + Max 4 lines per slide)
    let verses = [];
    const MAX_LINES = 4;

    // 1. Split by user-defined blank lines first (preserving user intent)
    const blocks = lyricsRaw.split(/\n\s*\n/).map(v => v.trim()).filter(v => v.length > 0);

    blocks.forEach(block => {
        const lines = block.split('\n').map(l => l.trim()).filter(l => l.length > 0);

        // 2. If a block is too long (e.g. pasted a whole chorus without spacing), sub-split it
        if (lines.length > MAX_LINES) {
            for (let i = 0; i < lines.length; i += MAX_LINES) {
                const chunk = lines.slice(i, i + MAX_LINES);
                verses.push(chunk.join('\n'));
            }
        } else {
            verses.push(block);
        }
    });

    if (verses.length === 0) {
        alert('Letra vazia ou inválida.');
        return;
    }

    const isEditing = editingSongIndex !== null;
    const confirmed = confirm(
        `📋 ${isEditing ? 'Atualizar' : 'Salvar'} música?\n\n` +
        `Título: ${title}\n` +
        `Total de estrofes detectadas: ${verses.length}\n\n` +
        `Clique OK para ${isEditing ? 'atualizar' : 'salvar'} ou Cancelar para revisar.`
    );

    if (!confirmed) return;

    const updatedSong = {
        titulo: title,
        estrofes: verses
    };

    if (isEditing) {
        songs[editingSongIndex] = updatedSong;
    } else {
        songs.push(updatedSong);
    }

    // Save to browser localStorage to survive server ephemeral disk restarts
    try {
        let customSongs = JSON.parse(localStorage.getItem('canaa_custom_songs') || '[]');
        // Filter out any existing item with the same title to prevent duplication
        customSongs = customSongs.filter(s => s.titulo.toLowerCase() !== title.toLowerCase());
        customSongs.push(updatedSong);
        localStorage.setItem('canaa_custom_songs', JSON.stringify(customSongs));
    } catch(e) {
        console.error('Erro ao salvar musica no cache local:', e);
    }

    populateSongSelect();

    // Select the song automatically
    const select = document.getElementById('song-select');
    select.value = isEditing ? editingSongIndex : songs.length - 1;

    closeAddModal();

    if (checkConnection()) {
        persistSongs();
        loadSong();
    } else {
        alert('Música salva localmente, mas sistema está desconectado.');
    }
}

// --- Bible Logic ---

const bibleBooks = [
    "Gênesis", "Êxodo", "Levítico", "Números", "Deuteronômio",
    "Josué", "Juízes", "Rute", "1 Samuel", "2 Samuel", "1 Reis", "2 Reis",
    "1 Crônicas", "2 Crônicas", "Esdras", "Neemias", "Ester", "Jó", "Salmos",
    "Provérbios", "Eclesiastes", "Cânticos", "Isaías", "Jeremias", "Lamentações",
    "Ezequiel", "Daniel", "Oseias", "Joel", "Amós", "Obadias", "Jonas", "Miqueias",
    "Naum", "Habacuque", "Sofonias", "Ageu", "Zacarias", "Malaquias",
    "Mateus", "Marcos", "Lucas", "João", "Atos", "Romanos", "1 Coríntios",
    "2 Coríntios", "Gálatas", "Efésios", "Filipenses", "Colossenses",
    "1 Tessalonicenses", "2 Tessalonicenses", "1 Timóteo", "2 Timóteo",
    "Tito", "Filemom", "Hebreus", "Tiago", "1 Pedro", "2 Pedro",
    "1 João", "2 João", "3 João", "Judas", "Apocalipse"
];

function populateBibleBooks() {
    const select = document.getElementById('bible-book');
    bibleBooks.forEach(book => {
        const option = document.createElement('option');
        option.value = book;
        option.textContent = book;
        select.appendChild(option);
    });
    // Set default to Salmos
    select.value = "Salmos";
    document.getElementById('bible-chapter').value = 23;
}

function getRecentBiblePassages() {
    try {
        const stored = JSON.parse(localStorage.getItem('canaa_recent_bible') || '[]');
        if (Array.isArray(stored) && stored.length > 0) return stored.slice(0, 5);
    } catch (e) {}
    return [
        { book: 'Salmos', chapter: 23, verse: 1, label: 'Salmos 23:1' },
        { book: 'João', chapter: 3, verse: 16, label: 'João 3:16' },
        { book: 'Filipenses', chapter: 4, verse: 13, label: 'Filipenses 4:13' }
    ];
}

function saveRecentBiblePassage(book, chapter, verse) {
    if (!book || !chapter) return;
    const validVerse = (!isNaN(verse) && verse >= 1) ? verse : null;
    const label = validVerse ? `${book} ${chapter}:${validVerse}` : `${book} ${chapter}`;
    try {
        let list = getRecentBiblePassages().filter(p => p.label.toLowerCase() !== label.toLowerCase());
        list.unshift({ book, chapter, verse: validVerse, label });
        localStorage.setItem('canaa_recent_bible', JSON.stringify(list.slice(0, 5)));
        renderRecentBiblePassages();
    } catch (e) {}
}

function renderRecentBiblePassages() {
    const container = document.getElementById('bible-recent-list');
    const countEl = document.getElementById('bible-recent-count');
    const passages = getRecentBiblePassages();
    if (countEl) {
        countEl.textContent = `${passages.length} ${passages.length === 1 ? 'salva' : 'salvas'}`;
    }
    if (!container) return;

    container.innerHTML = '';
    passages.forEach(item => {
        const bookIdx = bibleBooks.indexOf(item.book);
        const testament = (bookIdx !== -1 && bookIdx < 39) ? 'Antigo Testamento' : 'Novo Testamento';

        const div = document.createElement('div');
        div.className = 'setlist-item bible-recent-item';
        div.innerHTML = `
            <div class="setlist-info">
                <div class="setlist-title"></div>
                <div class="setlist-artist"></div>
            </div>
            <span class="material-symbols-outlined bible-recent-arrow">arrow_forward</span>
        `;
        div.querySelector('.setlist-title').textContent = item.label;
        div.querySelector('.setlist-artist').textContent = testament;
        div.onclick = () => loadQuickBible(item.book, item.chapter, item.verse);
        container.appendChild(div);
    });
}

function loadQuickBible(book, chapter, verse) {
    const bookSelect = document.getElementById('bible-book');
    const chInput = document.getElementById('bible-chapter');
    const vsInput = document.getElementById('bible-verse');
    if (bookSelect) bookSelect.value = book;
    if (chInput) chInput.value = chapter;
    if (vsInput) vsInput.value = verse || '';
    loadBibleChapter();
}

function renderBibleControl() {
    const activeRefEl = document.getElementById('active-bible-ref');
    const list = document.getElementById('bible-verse-list');
    if (!list) return;

    const isBibleActive = currentSong && currentSong.estrofes && currentSong.estrofes[0] && /^\d+\./.test(currentSong.estrofes[0]);

    if (!isBibleActive) {
        if (activeRefEl) activeRefEl.textContent = "Pré-visualização & Projeção";
        list.innerHTML = '';

        const emptyWrap = document.createElement('div');
        emptyWrap.className = 'louvor-empty-state';
        emptyWrap.innerHTML = `
            <div class="louvor-empty-icon">
                <span class="material-symbols-outlined">menu_book</span>
            </div>
            <h3 class="louvor-empty-title">Nenhum capítulo selecionado</h3>
            <p class="louvor-empty-desc">
                Escolha um livro e capítulo ao lado ou selecione uma passagem recente para projetar os versículos no telão.
            </p>
            <div class="louvor-recent-box">
                <span class="louvor-recent-label">Atalhos rápidos</span>
                <div class="louvor-recent-chips"></div>
            </div>
        `;

        const shortcuts = [
            { label: 'Salmos 91', book: 'Salmos', chapter: 91 },
            { label: 'Romanos 8', book: 'Romanos', chapter: 8 },
            { label: 'Provérbios 3', book: 'Provérbios', chapter: 3 }
        ];
        const chipsWrap = emptyWrap.querySelector('.louvor-recent-chips');
        shortcuts.forEach(sc => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'louvor-recent-chip';
            chip.textContent = sc.label;
            chip.onclick = () => loadQuickBible(sc.book, sc.chapter);
            chipsWrap.appendChild(chip);
        });

        list.appendChild(emptyWrap);
        return;
    }

    if (activeRefEl) activeRefEl.textContent = currentSong.titulo;
    list.innerHTML = '';

    currentSong.estrofes.forEach((verse, index) => {
        const div = document.createElement('div');
        const isActive = index === currentVerseIndex;
        div.className = `verse-item ${isActive ? 'active' : ''}`;

        // Format verse with number highlight if present
        const match = verse.match(/^(\d+)\.\s*(.*)/s);
        if (match) {
            const numSpan = document.createElement('span');
            numSpan.className = 'bible-verse-num';
            numSpan.textContent = match[1];
            div.appendChild(numSpan);
            div.appendChild(document.createTextNode(match[2].replace(/\n/g, ' ')));
        } else {
            div.textContent = verse;
        }

        div.onclick = (e) => {
            e.stopPropagation();
            setVerse(index);
        };
        list.appendChild(div);

        if (isActive) {
            setTimeout(() => {
                div.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            }, 60);
        }
    });
}

function loadBibleChapter() {
    const bookIndex = document.getElementById('bible-book').selectedIndex;
    const bookName = document.getElementById('bible-book').value;
    const chapterInput = document.getElementById('bible-chapter');
    const chapter = parseInt(chapterInput.value);

    // Validate
    if (!bibleData) {
        alert('A Bíblia offline ainda está carregando. Tente novamente em alguns segundos.');
        return;
    }

    if (isNaN(chapter) || chapter < 1) {
        alert('Capítulo inválido');
        return;
    }

    const btn = document.querySelector('#bible-view button.primary');
    if (btn) {
        btn.textContent = 'Carregando...';
        btn.disabled = true;
    }

    try {
        const bookData = bibleData[bookIndex];
        if (!bookData) throw new Error('Livro não encontrado');

        const chapterData = bookData.chapters[chapter - 1];
        if (!chapterData) throw new Error('Capítulo não encontrado');

        // Verse list for Bible View
        const verseList = document.getElementById('bible-verse-list');
        verseList.innerHTML = '';

        // Update active ref
        document.getElementById('active-bible-ref').textContent = `${bookName} ${chapter}`;

        // Send to server (Initial State)
        if (checkConnection()) {
            ws.send(JSON.stringify({
                type: 'SET_SONG',
                payload: {
                    titulo: `${bookName} ${chapter}`,
                    estrofes: chapterData.map((text, i) => `${i + 1}. ${text}`)
                }
            }));
        }

        // Create verse preview cards
        chapterData.forEach((text, i) => {
            const verseNum = i + 1;
            const div = document.createElement('div');
            div.className = 'verse-item';
            const numSpan = document.createElement('span');
            numSpan.className = 'bible-verse-num';
            numSpan.textContent = verseNum;
            div.appendChild(numSpan);
            div.appendChild(document.createTextNode(text));
            div.onclick = () => {
                verseList.querySelectorAll('.verse-item').forEach(c => c.classList.remove('active'));
                div.classList.add('active');
                setVerse(i);
            };
            verseList.appendChild(div);
        });

        // Check if user requested a specific verse
        const verseInput = document.getElementById('bible-verse');
        const targetVerse = parseInt(verseInput.value);
        saveRecentBiblePassage(bookName, chapter, targetVerse);

        if (!isNaN(targetVerse) && targetVerse >= 1 && targetVerse <= chapterData.length) {
            setTimeout(() => {
                const targetDiv = verseList.children[targetVerse - 1];
                if (targetDiv) {
                    targetDiv.click();
                    targetDiv.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            }, 100);
        }

    } catch (err) {
        alert('Erro: ' + err.message);
        console.error(err);
    } finally {
        if (btn) {
            btn.textContent = 'Carregar';
            btn.disabled = false;
        }
    }
}

// Global variable for Bible Data
let bibleData = null;

async function loadBibleOffline() {
    try {
        const title = document.getElementById('active-bible-ref');
        if (title) title.textContent = 'Carregando Bíblia NVI...';

        const res = await fetch('bible-nvi.json');
        if (!res.ok) throw new Error('Falha ao carregar arquivo da Bíblia');
        bibleData = await res.json();

        if (title) title.textContent = 'Bíblia NVI Offline Pronta';
        console.log('Bíblia NVI carregada com sucesso via JSON local.');
    } catch (err) {
        console.error('Erro ao carregar Bíblia offline:', err);
        const title = document.getElementById('active-bible-ref');
        if (title) title.textContent = 'Erro ao carregar NVI';
    }
}

// Call init
populateBibleBooks();

// --- Video Logic ---

// --- Media Logic (Generalized) ---

function showTithes() {
    console.log('[DEBUG] showTithes() chamado');
    // Envia o comando para exibir o painel customizado de HTML
    if (checkConnection()) {
        console.log('[DEBUG] Enviando comando SET_MEDIA para Dízimos (HTML personalisado)');
        ws.send(JSON.stringify({
            type: 'SET_MEDIA',
            payload: {
                type: 'TITHES',
                payload: {}
            }
        }));
    }
}

function showClock() {
    console.log('[DEBUG] showClock() chamado');
    if (checkConnection()) {
        ws.send(JSON.stringify({
            type: 'SET_MEDIA',
            payload: {
                type: 'CLOCK',
                payload: {}
            }
        }));
    }
}

function startClockDisplay() {
    function updateClock() {
        const now = new Date();
        const timeStr = now.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', second: '2-digit' });
        const dateStr = now.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
        const clockTimeEl = document.getElementById('clock-time');
        const clockDateEl = document.getElementById('clock-date');
        if (clockTimeEl) clockTimeEl.textContent = timeStr;
        if (clockDateEl) clockDateEl.textContent = dateStr.charAt(0).toUpperCase() + dateStr.slice(1);
    }
    updateClock();
    clockInterval = setInterval(updateClock, 1000);
}

function stopClockDisplay() {
    if (clockInterval) {
        clearInterval(clockInterval);
        clockInterval = null;
    }
}

let announcementImageBase64 = null;

function formatText(cmd) {
    document.execCommand(cmd, false, null);
    document.getElementById('announcement-input').focus();
}

function formatTextColor(color) {
    document.execCommand('foreColor', false, color);
    document.getElementById('announcement-input').focus();
}

function changeFontSize(direction) {
    const selection = window.getSelection();
    if (selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        
        // Se seleção vazia, melhor não fazer nada
        if (range.collapsed) return;

        const span = document.createElement('span');
        
        // Pega tamanho atual ou default
        let currentSize = 3; // Fonte padrão visualmente grande na TV
        const parent = range.commonAncestorContainer.parentElement;
        if (parent && parent.getAttribute('style') && parent.getAttribute('style').includes('font-size')) {
            const match = parent.getAttribute('style').match(/font-size:\s*([\d.]+)(vh|vw|rem|px)/);
            if (match) currentSize = parseFloat(match[1]);
        }

        const newSize = currentSize + (direction * 0.5);
        span.style.fontSize = `${newSize}vh`; // Usando vh para manter proporção da TV
        range.surroundContents(span);
        document.getElementById('announcement-input').focus();
    }
}

function handleImageUpload(event) {
    const file = event.target.files[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
        alert('Por favor, selecione uma imagem.');
        return;
    }

    // Limit size to ~2MB just to avoid socket bottlenecks
    if (file.size > 3 * 1024 * 1024) {
        alert('A imagem é muito grande. Máximo 3MB.');
        return;
    }

    const reader = new FileReader();
    reader.onload = function(e) {
        announcementImageBase64 = e.target.result;
        const preview = document.getElementById('announcement-image-preview');
        preview.src = announcementImageBase64;
        document.getElementById('image-preview-container').style.display = 'block';
    };
    reader.readAsDataURL(file);
}

function removeImagePreview() {
    announcementImageBase64 = null;
    document.getElementById('announcement-image-preview').src = '';
    document.getElementById('image-preview-container').style.display = 'none';
    document.getElementById('image-upload-input').value = '';
}

function showAnnouncement() {
    console.log('[DEBUG] showAnnouncement() chamado');
    const editor = document.getElementById('announcement-input');
    const htmlContent = editor.innerHTML;
    const textContent = editor.textContent.trim();
    
    console.log('[DEBUG] HTML do aviso:', htmlContent);

    if (!textContent && !announcementImageBase64) {
        console.warn('[DEBUG] Aviso vazio, exibindo alerta');
        return alert('Digite um aviso ou insira uma imagem!');
    }

    if (checkConnection()) {
        console.log('[DEBUG] Enviando comando SET_MEDIA para Aviso (HTML + Image)');
        ws.send(JSON.stringify({
            type: 'SET_MEDIA',
            payload: {
                type: 'ANNOUNCEMENT',
                payload: { 
                    html: htmlContent,
                    image: announcementImageBase64
                }
            }
        }));
    }
}

function playCustomVideo() {
    console.log('[DEBUG] playCustomVideo() chamado');
    const input = document.getElementById('video-url-input');
    const url = input.value.trim();
    console.log('[DEBUG] URL do vídeo:', url);

    if (!url) {
        console.warn('[DEBUG] URL vazia, exibindo alerta');
        alert('Por favor, cole um link do YouTube.');
        return;
    }

    const id = extractYouTubeID(url);
    console.log('[DEBUG] ID extraído:', id);

    if (!id) {
        console.warn('[DEBUG] ID inválido, exibindo alerta');
        alert('Link inválido ou não reconhecido.');
        return;
    }

    sendMediaCommand('VIDEO', { id: id });
}

function playPresetVideo() {
    console.log('[DEBUG] playPresetVideo() chamado');
    const presetID = 's8Gkn3kFLGE';
    console.log('[DEBUG] Reproduzindo vídeo preset:', presetID);
    sendMediaCommand('VIDEO', { id: presetID });
}

function stopMedia() {
    console.log('[DEBUG] stopMedia() chamado');
    if (checkConnection()) {
        console.log('[DEBUG] Enviando comando STOP_MEDIA');
        ws.send(JSON.stringify({ type: 'STOP_MEDIA' }));
    }
}

// Deprecated separate stopVideo, but keeping alias just in case
function stopVideo() { stopMedia(); }

function sendMediaCommand(type, payload) {
    console.log('[DEBUG] sendMediaCommand() chamado com tipo:', type, 'payload:', payload);
    if (checkConnection()) {
        console.log('[DEBUG] Enviando comando SET_MEDIA');
        ws.send(JSON.stringify({
            type: 'SET_MEDIA',
            payload: {
                type: type,
                payload: payload
            }
        }));
    }
}

function extractYouTubeID(url) {
    // Regex for various YouTube formats
    const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
    const match = url.match(regExp);
    return (match && match[2].length === 11) ? match[2] : null;
}

function renderVideoControl(mediaState) {
    // Optional status update
}
loadBibleOffline();

// --- Vagalume Search ---
function searchVagalumeSong() {
    const query = document.getElementById('vagalume-search-input').value.trim();
    if (!query) return;

    const resultsList = document.getElementById('vagalume-results-list');
    const loading = document.getElementById('vagalume-loading');

    resultsList.innerHTML = '';
    loading.style.display = 'block';

    fetch(`/api/search/vagalume?q=${encodeURIComponent(query)}`)
        .then(res => res.json())
        .then(data => {
            loading.style.display = 'none';
            if (data.error) {
                resultsList.innerHTML = `<div style="text-align:center; padding:10px; color:#f56565;">Erro ao buscar: ${data.error}</div>`;
                return;
            }
            displayVagalumeResults(data.data);
        })
        .catch(err => {
            loading.style.display = 'none';
            resultsList.innerHTML = '<div style="text-align:center; padding:10px; color:#f56565;">Erro de conexão.</div>';
            console.error(err);
        });
}

function displayVagalumeResults(results) {
    const list = document.getElementById('vagalume-results-list');
    list.innerHTML = '';

    if (!results || results.length === 0) {
        list.innerHTML = '<div style="text-align:center; padding:10px; color:#a0aec0;">Nenhuma música encontrada.</div>';
        return;
    }

    results.forEach(item => {
        const div = document.createElement('div');
        div.className = 'online-result-item';
        div.innerHTML = `
            <div class="online-song-title">${item.title}</div>
            <div class="online-artist-name">${item.artist.name}</div>
        `;
        div.onclick = () => selectVagalumeSong(item.artist.name, item.title, item.url);
        list.appendChild(div);
    });
}

function selectVagalumeSong(artist, title, url) {
    const loading = document.getElementById('vagalume-loading');
    loading.style.display = 'block';
    loading.textContent = '⌛ Baixando letra...';

    const fetchUrl = `/api/lyrics/vagalume?art=${encodeURIComponent(artist)}&mus=${encodeURIComponent(title)}&url=${encodeURIComponent(url || '')}`;

    fetch(fetchUrl)
        .then(res => res.json())
        .then(data => {
            loading.style.display = 'none';
            loading.textContent = '⌛ Buscando no Vagalume...'; // Reset text

            if (data.error || !data.lyrics) {
                alert('Erro: Letra não encontrada no Vagalume.');
                return;
            }

            // Fill Manual Form
            document.getElementById('new-song-title').value = title;
            document.getElementById('new-song-lyrics').value = data.lyrics;

            // Switch to Manual Tab
            switchModalTab('manual-add');
        })
        .catch(err => {
            loading.style.display = 'none';
            loading.textContent = '⌛ Buscando no Vagalume...';
            alert('Erro ao baixar letra.');
            console.error(err);
        });
}

// --- Setlist System ---
function loadSetlist() {
    // 1. Try to load from localStorage first as instant cache/fallback
    try {
        const stored = localStorage.getItem('canaa_setlist');
        if (stored) {
            setlist = JSON.parse(stored);
            renderSetlist();
        }
    } catch (e) {
        console.error('Failed to load local setlist cache:', e);
    }

    // 2. Fetch the server's setlist JSON to stay in sync with other devices
    fetch('/api/setlist')
        .then(res => res.json())
        .then(data => {
            if (data && Array.isArray(data) && data.length > 0) {
                setlist = data;
                // Update local storage too to keep in sync
                try {
                    localStorage.setItem('canaa_setlist', JSON.stringify(setlist));
                } catch(e) {}
                renderSetlist();
            }
        })
        .catch(err => {
            console.log('Server setlist not available, using offline cache:', err);
        });
}

function saveSetlist() {
    // 1. Update localStorage instantly
    try {
        localStorage.setItem('canaa_setlist', JSON.stringify(setlist));
    } catch (e) {
        console.error('Failed to save setlist locally:', e);
    }
    renderSetlist();

    // 2. Post to server to sync with other devices
    fetch('/api/setlist', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(setlist)
    })
    .then(res => res.json())
    .then(data => {
        if (!data || !data.ok) {
            console.warn('Server failed to save setlist');
        }
    })
    .catch(err => {
        console.error('Failed to sync setlist with server:', err);
    });
}

function renderSetlist() {
    const container = document.getElementById('setlist-container');
    const countEl = document.getElementById('setlist-count');
    if (countEl) {
        countEl.textContent = `${setlist.length} ${setlist.length === 1 ? 'música' : 'músicas'}`;
    }
    if (!container) return;

    if (setlist.length === 0) {
        container.innerHTML = `<div style="color: #86948a; font-size: 12px; text-align: center; padding: 10px;">Nenhuma música na setlist</div>`;
        return;
    }

    container.innerHTML = '';
    setlist.forEach((song, index) => {
        const div = document.createElement('div');
        div.className = 'setlist-item';

        // Check if this song is currently playing on the projector
        const isCurrent = currentSong && currentSong.titulo.toLowerCase() === song.titulo.toLowerCase();
        if (isCurrent) {
            div.classList.add('is-playing');
        }

        div.innerHTML = `
            <div class="setlist-info">
                <div class="setlist-title">${song.titulo}</div>
                <div class="setlist-artist">${song.artista || 'Biblioteca'}</div>
            </div>
            <div class="setlist-actions">
                <button class="btn-setlist-del" title="Remover da Setlist">✕</button>
            </div>
        `;

        // Click info to load/project song
        div.querySelector('.setlist-info').onclick = () => {
            playSetlistSong(index);
        };

        // Click delete to remove from setlist
        div.querySelector('.btn-setlist-del').onclick = (e) => {
            e.stopPropagation();
            removeFromSetlist(index);
        };

        container.appendChild(div);
    });
}

function playSetlistSong(index) {
    if (index < 0 || index >= setlist.length) return;
    const song = setlist[index];
    
    // Normalize estrofes if not already formatted properly
    const normalized = normalizeSongs([song])[0];
    currentSong = normalized;
    currentVerseIndex = 0;
    isBlackout = false;
    
    // Send to server
    if (checkConnection()) {
        ws.send(JSON.stringify({
            type: 'SET_SONG',
            payload: normalized
        }));
    }
    
    // Update local UI
    saveRecentSong(song.titulo);
    document.getElementById('active-song-title').textContent = song.titulo;
    renderControl();
    renderSetlist(); // Re-render to highlight active one
}

function addToSetlistCurrent() {
    const select = document.getElementById('song-select');
    const val = select ? select.value : '';
    let songToAdd = null;

    if (val !== '') {
        const index = parseInt(val, 10);
        if (!isNaN(index) && index >= 0 && index < songs.length) {
            songToAdd = songs[index];
        }
    }

    // Fallback: if nothing selected in dropdown, use currentSong or single/first filtered search result
    if (!songToAdd) {
        const searchInput = document.getElementById('song-search');
        if (searchInput && searchInput.value.trim().length > 0 && filteredSongs.length > 0) {
            songToAdd = filteredSongs[0];
        } else if (currentSong) {
            songToAdd = currentSong;
        }
    }

    if (!songToAdd) {
        alert('Pesquise e selecione uma música primeiro, ou clique em "+ Setlist" ao lado do resultado da busca!');
        return;
    }

    const added = addSongToSetlist(songToAdd);
    if (!added) {
        alert('Esta música já está na setlist!');
    }
}

function removeFromSetlist(index) {
    if (index < 0 || index >= setlist.length) return;
    setlist.splice(index, 1);
    saveSetlist();
    const resultsContainer = document.getElementById('search-results');
    if (resultsContainer && resultsContainer.style.display === 'block') {
        filterSongs();
    }
}

function saveNewSongToSetlist() {
    const titleInput = document.getElementById('new-song-title');
    const lyricsInput = document.getElementById('new-song-lyrics');
    
    const title = titleInput.value.trim();
    const lyrics = lyricsInput.value.trim();
    
    if (!title || !lyrics) {
        alert('Por favor, preencha o título e a letra!');
        return;
    }
    
    // Parse estrofes (double line break splits)
    const estrofes = lyrics.split(/\n\s*\n/).map(e => e.trim()).filter(e => e.length > 0);
    
    if (estrofes.length === 0) {
        alert('Letra inválida!');
        return;
    }
    
    // Check if exists
    const exists = setlist.some(s => s.titulo.toLowerCase() === title.toLowerCase());
    if (exists) {
        if (!confirm('Já existe uma música com este nome na setlist. Deseja adicionar mesmo assim?')) {
            return;
        }
    }
    
    setlist.push({
        titulo: title,
        artista: 'Personalizada',
        estrofes: estrofes
    });
    
    saveSetlist();
    closeAddModal();
}

// ==========================================
// AUDIO RECORDER MODULE
// ==========================================

let recMediaRecorder = null;
let recAudioChunks = [];
let recStream = null;
let recState = 'idle'; // 'idle' | 'recording' | 'paused'
let recTimerInterval = null;
let recStartTime = 0;
let recPausedTime = 0;
let recAudioContext = null;
let recAnalyser = null;
let recLevelAnimFrame = null;
let recCurrentPlayingAudio = null;

let recBassNode = null;
let recMidNode = null;
let recTrebleNode = null;
let recCompressorNode = null;

function updateEQSettings() {
    const bass = parseFloat(document.getElementById('eq-bass')?.value || 0);
    const mid = parseFloat(document.getElementById('eq-mid')?.value || 0);
    const treble = parseFloat(document.getElementById('eq-treble')?.value || 0);
    const limiterActive = document.getElementById('rec-dsp-limiter')?.checked ?? true;

    if (recBassNode) recBassNode.gain.value = bass;
    if (recMidNode) recMidNode.gain.value = mid;
    if (recTrebleNode) recTrebleNode.gain.value = treble;

    if (recCompressorNode) {
        if (limiterActive) {
            recCompressorNode.threshold.value = -12;
            recCompressorNode.ratio.value = 8;
        } else {
            recCompressorNode.threshold.value = 0;
            recCompressorNode.ratio.value = 1;
        }
    }
}

// Fix EBML duration metadata header in recorded WebM Blob
function fixWebmDuration(blob, durationMs) {
    return new Promise((resolve) => {
        if (!blob || durationMs <= 0 || !blob.type.includes('webm')) {
            return resolve(blob);
        }
        const reader = new FileReader();
        reader.onloadend = () => {
            try {
                const buffer = reader.result;
                const view = new DataView(buffer);
                const bytes = new Uint8Array(buffer);

                // Find Segment Info header [0x15, 0x49, 0xA9, 0x66]
                let sectionPos = -1;
                for (let i = 0; i < bytes.length - 4; i++) {
                    if (bytes[i] === 0x15 && bytes[i + 1] === 0x49 && bytes[i + 2] === 0xA9 && bytes[i + 3] === 0x66) {
                        sectionPos = i;
                        break;
                    }
                }

                if (sectionPos === -1) {
                    return resolve(blob);
                }

                // Read section length
                let pos = sectionPos + 4;
                let firstByte = bytes[pos];
                let numBytes = 1;
                let mask = 0x80;
                while ((firstByte & mask) === 0 && mask > 0) {
                    numBytes++;
                    mask >>= 1;
                }
                let sectionLen = firstByte & (~mask);
                for (let i = 1; i < numBytes; i++) {
                    sectionLen = (sectionLen << 8) | bytes[pos + i];
                }
                pos += numBytes;
                const sectionEnd = pos + sectionLen;

                // Look for Duration element (0x44, 0x89)
                let durationPos = -1;
                let p = pos;
                while (p < sectionEnd && p < bytes.length - 2) {
                    if (bytes[p] === 0x44 && bytes[p + 1] === 0x89) {
                        durationPos = p;
                        break;
                    }
                    p++;
                }

                if (durationPos !== -1) {
                    // Duration element exists (0x44 0x89 0x88 ...)
                    const valPos = durationPos + 3;
                    if (valPos + 8 <= bytes.length) {
                        view.setFloat64(valPos, durationMs, false); // Big-endian Float64
                        return resolve(new Blob([buffer], { type: blob.type }));
                    }
                }

                // Inject 11-byte Duration element (0x44, 0x89, 0x88 + 8 bytes Float64)
                const durBuffer = new ArrayBuffer(11);
                const durView = new DataView(durBuffer);
                const durBytes = new Uint8Array(durBuffer);
                durBytes[0] = 0x44;
                durBytes[1] = 0x89;
                durBytes[2] = 0x88;
                durView.setFloat64(3, durationMs, false);

                const part1 = buffer.slice(0, pos);
                const part2 = buffer.slice(pos);
                const fixedBlob = new Blob([part1, durBuffer, part2], { type: blob.type });
                resolve(fixedBlob);
            } catch (err) {
                console.warn('[RECORDER] Duration header fix skipped:', err);
                resolve(blob);
            }
        };
        reader.readAsArrayBuffer(blob);
    });
}

let recFinalDurationMs = 0;

function toggleRecording() {
    if (recState === 'idle') {
        startRecording();
    } else {
        stopRecording();
    }
}

function togglePauseResume() {
    if (recState === 'recording') {
        pauseRecording();
    } else if (recState === 'paused') {
        resumeRecording();
    }
}

// Live Monitor State (para testar o microfone/mesa sem gravar)
let isAudioMonitoring = false;
let monitorStream = null;

async function getAudioStream() {
    const selectedDeviceId = document.getElementById('rec-mic-select')?.value;
    const constraints = {
        audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: true
        }
    };
    if (selectedDeviceId && selectedDeviceId !== 'default' && selectedDeviceId !== '') {
        constraints.audio.deviceId = { ideal: selectedDeviceId };
    }
    return await navigator.mediaDevices.getUserMedia(constraints);
}

async function toggleAudioMonitor() {
    const btn = document.getElementById('btn-test-mic');
    if (isAudioMonitoring) {
        stopAudioMonitor();
        if (btn) {
            btn.classList.remove('is-active');
            btn.innerHTML = '<span class="material-symbols-outlined" style="font-size:16px;">headphones</span><span>Testar Áudio</span>';
            btn.style.background = '';
            btn.style.color = '';
            btn.style.borderColor = '';
        }
        updateRecorderStatus('Pronto para gravar');
    } else {
        if (recState !== 'idle') return;
        try {
            await startAudioMonitor();
            if (btn) {
                btn.classList.add('is-active');
                btn.innerHTML = '<span class="material-symbols-outlined" style="font-size:16px;">stop</span><span>Parar Teste</span>';
                btn.style.background = '';
                btn.style.color = '';
                btn.style.borderColor = '';
            }
            updateRecorderStatus('Microfone ativo — fale para testar os níveis');
        } catch (err) {
            console.error('Error starting audio monitor:', err);
            alert('Não foi possível acessar o microfone: ' + err.message);
        }
    }
}

async function startAudioMonitor() {
    stopMixerIdleAnimation();
    monitorStream = await getAudioStream();
    await loadAudioInputDevices();
    isAudioMonitoring = true;
    startAudioLevelMeter(monitorStream);
}

function stopAudioMonitor() {
    isAudioMonitoring = false;
    if (monitorStream) {
        monitorStream.getTracks().forEach(t => t.stop());
        monitorStream = null;
    }
    stopAudioLevelMeter();
}

async function onAudioDeviceChange() {
    if (isAudioMonitoring) {
        stopAudioMonitor();
        await startAudioMonitor();
    } else if (recState === 'recording') {
        alert('Para trocar de microfone, pare a gravação atual e inicie novamente.');
    }
}

async function loadAudioInputDevices() {
    const select = document.getElementById('rec-mic-select');
    if (!select) return;
    
    try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
            select.innerHTML = '<option value="">🎤 Microfone Padrão do Sistema</option>';
            return;
        }

        const devices = await navigator.mediaDevices.enumerateDevices();
        const audioInputs = devices.filter(d => d.kind === 'audioinput');

        const currentVal = select.value;
        select.innerHTML = '';

        if (audioInputs.length === 0) {
            select.innerHTML = '<option value="">🎤 Microfone Padrão do Sistema</option>';
            return;
        }

        audioInputs.forEach((device, index) => {
            const option = document.createElement('option');
            option.value = device.deviceId;
            let label = device.label;
            if (!label) {
                label = `Microfone / Entrada ${index + 1}`;
            }
            if (device.deviceId === 'default') {
                label = '🎤 Padrão do Windows (' + label.replace(/^Padrão - /i, '') + ')';
            } else if (label.toLowerCase().includes('usb') || label.toLowerCase().includes('line') || label.toLowerCase().includes('linha')) {
                label = '🎚️ ' + label;
            } else {
                label = '🎙️ ' + label;
            }
            option.textContent = label;
            select.appendChild(option);
        });

        if (currentVal && Array.from(select.options).some(o => o.value === currentVal)) {
            select.value = currentVal;
        }

        // Listen for plug/unplug events
        if (navigator.mediaDevices.ondevicechange === null) {
            navigator.mediaDevices.ondevicechange = loadAudioInputDevices;
        }
    } catch (err) {
        console.warn('[RECORDER] Error loading audio input devices:', err);
    }
}

async function startRecording() {
    try {
        if (isAudioMonitoring && monitorStream) {
            // REAPROVEITA o fluxo de áudio que já está ativo e batendo no VU meter! Sem interromper o som!
            recStream = monitorStream;
            monitorStream = null;
            isAudioMonitoring = false;
            const btn = document.getElementById('btn-test-mic');
            if (btn) {
                btn.textContent = '🎧 Testar Áudio';
                btn.style.background = 'rgba(0, 168, 255, 0.15)';
                btn.style.color = '#00a8ff';
                btn.style.borderColor = '#00a8ff';
            }
        } else {
            // Requisita entrada de áudio caso não estivesse testando antes
            recStream = await getAudioStream();
            await loadAudioInputDevices();
            await startAudioLevelMeter(recStream);
        }

        // Determine supported MIME type
        let mimeType = 'audio/webm;codecs=opus';
        if (!MediaRecorder.isTypeSupported(mimeType)) {
            mimeType = 'audio/webm';
            if (!MediaRecorder.isTypeSupported(mimeType)) {
                mimeType = 'audio/ogg;codecs=opus';
                if (!MediaRecorder.isTypeSupported(mimeType)) {
                    mimeType = ''; // let browser choose
                }
            }
        }

        // Set state to recording BEFORE starting audio meter so animation loop never halts
        recState = 'recording';

        const options = mimeType ? { mimeType } : {};
        // Record direct hardware stream for 100% fidelity & zero silence glitches
        recMediaRecorder = new MediaRecorder(recStream, options);
        recAudioChunks = [];
        recFinalDurationMs = 0;

        recMediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) {
                recAudioChunks.push(e.data);
            }
        };

        recMediaRecorder.onstop = async () => {
            let audioBlob = new Blob(recAudioChunks, { type: recMediaRecorder.mimeType || 'audio/webm' });
            if (recFinalDurationMs > 0) {
                try {
                    audioBlob = await fixWebmDuration(audioBlob, recFinalDurationMs);
                } catch (e) {
                    console.warn('[RECORDER] Duration header fix error:', e);
                }
            }
            uploadRecording(audioBlob);
            cleanupRecordingResources();
        };

        recMediaRecorder.start(1000); // collect data every 1s

        // Start timer
        recStartTime = Date.now();
        recPausedTime = 0;
        recTimerInterval = setInterval(updateRecordingTimer, 100);

        // Update UI
        updateRecorderUI();
        updateRecorderStatus('🔴 Gravando áudio do culto ao vivo...');

        // Show REC badge
        const badge = document.getElementById('badge-gravador');
        if (badge) badge.style.display = 'block';

        console.log('[RECORDER] Started recording seamlessly, mimeType:', recMediaRecorder.mimeType);

    } catch (err) {
        console.error('[RECORDER] Error starting:', err);
        if (err.name === 'NotAllowedError') {
            alert('❌ Permissão de microfone negada!\n\nPor favor, permita o acesso ao microfone no navegador.');
        } else if (err.name === 'NotFoundError') {
            alert('❌ Nenhum microfone encontrado!\n\nConecte um microfone e tente novamente.');
        } else {
            alert('❌ Erro ao iniciar gravação: ' + err.message);
        }
    }
}

function pauseRecording() {
    if (recState !== 'recording' || !recMediaRecorder) return;
    recMediaRecorder.pause();
    recState = 'paused';
    recPausedTime = Date.now();
    updateRecorderUI();
    updateRecorderStatus('⏸️ Gravação pausada');
    console.log('[RECORDER] Paused');
}

function resumeRecording() {
    if (recState !== 'paused' || !recMediaRecorder) return;
    const pauseDuration = Date.now() - recPausedTime;
    recStartTime += pauseDuration;
    recMediaRecorder.resume();
    recState = 'recording';
    updateRecorderUI();
    updateRecorderStatus('🔴 Gravando...');
    console.log('[RECORDER] Resumed');
}

function stopRecording() {
    if (recState === 'idle' || !recMediaRecorder) return;

    if (recState === 'paused') {
        recFinalDurationMs = recPausedTime - recStartTime;
    } else {
        recFinalDurationMs = Date.now() - recStartTime;
    }

    recState = 'idle';
    if (recTimerInterval) clearInterval(recTimerInterval);

    try {
        if (recMediaRecorder.state !== 'inactive') {
            recMediaRecorder.stop();
        }
    } catch (e) {
        console.warn('[RECORDER] Error stopping MediaRecorder:', e);
    }

    stopAudioLevelMeter();
    updateRecorderUI();
    updateRecorderStatus('⬆️ Enviando gravação...');

    // Hide REC badge
    const badge = document.getElementById('badge-gravador');
    if (badge) badge.style.display = 'none';

    console.log('[RECORDER] Stopped');
}

function cleanupRecordingResources() {
    if (recStream) {
        recStream.getTracks().forEach(track => track.stop());
        recStream = null;
    }
    if (recAudioContext) {
        recAudioContext.close().catch(() => {});
        recAudioContext = null;
    }
}

function updateRecordingTimer() {
    const timerEl = document.getElementById('rec-timer');
    if (!timerEl) return;
    
    let elapsed;
    if (recState === 'paused') {
        elapsed = recPausedTime - recStartTime;
    } else {
        elapsed = Date.now() - recStartTime;
    }
    
    const totalSec = Math.floor(elapsed / 1000);
    const h = String(Math.floor(totalSec / 3600)).padStart(2, '0');
    const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
    const s = String(totalSec % 60).padStart(2, '0');
    timerEl.textContent = `${h}:${m}:${s}`;
}

function updateRecorderUI() {
    const mainBtn = document.getElementById('rec-main-btn');
    const btnLabel = document.getElementById('rec-btn-label');
    const pauseBtn = document.getElementById('rec-pause-btn');
    const stopBtn = document.getElementById('rec-stop-btn');
    const timerEl = document.getElementById('rec-timer');
    const levelContainer = document.getElementById('audio-level-container');
    const typeSelect = document.getElementById('rec-type');
    const titleInput = document.getElementById('rec-title');

    if (recState === 'idle') {
        if (mainBtn) {
            mainBtn.className = 'recorder-btn';
            mainBtn.innerHTML = '<span class="rec-v2-btn-circle"><span class="material-symbols-outlined">mic</span></span><span class="recorder-btn-label" id="rec-btn-label">GRAVAR</span>';
        }
        if (pauseBtn) {
            pauseBtn.disabled = true;
            pauseBtn.innerHTML = '<span class="material-symbols-outlined" style="font-size:18px;">pause</span><span>Pausar</span>';
        }
        if (stopBtn) {
            stopBtn.disabled = true;
        }
        if (timerEl) timerEl.className = 'recording-timer';
        if (levelContainer) levelContainer.style.visibility = 'visible';
        if (typeSelect) typeSelect.disabled = false;
        if (titleInput) titleInput.disabled = false;

    } else if (recState === 'recording') {
        if (mainBtn) {
            mainBtn.className = 'recorder-btn stop-mode';
            mainBtn.innerHTML = '<span class="rec-v2-btn-circle"><span class="material-symbols-outlined">mic</span></span><span class="recorder-btn-label active-label" id="rec-btn-label">GRAVANDO...</span>';
        }
        if (pauseBtn) {
            pauseBtn.disabled = false;
            pauseBtn.innerHTML = '<span class="material-symbols-outlined" style="font-size:18px;">pause</span><span>Pausar</span>';
        }
        if (stopBtn) {
            stopBtn.disabled = false;
        }
        if (timerEl) timerEl.className = 'recording-timer rec-active';
        if (levelContainer) levelContainer.style.visibility = 'visible';
        if (typeSelect) typeSelect.disabled = true;
        if (titleInput) titleInput.disabled = true;

    } else if (recState === 'paused') {
        if (mainBtn) {
            mainBtn.className = 'recorder-btn paused';
            mainBtn.innerHTML = '<span class="rec-v2-btn-circle"><span class="material-symbols-outlined">pause</span></span><span class="recorder-btn-label" id="rec-btn-label">PAUSADO</span>';
        }
        if (pauseBtn) {
            pauseBtn.disabled = false;
            pauseBtn.innerHTML = '<span class="material-symbols-outlined" style="font-size:18px;">play_arrow</span><span>Retomar</span>';
        }
        if (stopBtn) {
            stopBtn.disabled = false;
        }
        if (timerEl) timerEl.className = 'recording-timer';
        if (levelContainer) levelContainer.style.visibility = 'visible';
    }
}

function updateRecorderStatus(text) {
    const el = document.getElementById('recorder-status');
    if (!el) return;
    el.textContent = text;
    if (recState === 'recording') {
        el.classList.add('is-recording');
    } else {
        el.classList.remove('is-recording');
    }
}

// --- Audio Level Meter & Virtual Mixer ---
let mixerIdleAnimFrame = null;
const mixerChannels = ['mic', 'louvor', 'inst', 'aux'];

function toggleMixerMute(channel) {
    const btn = document.getElementById('mute-' + channel);
    if (!btn) return;
    btn.classList.toggle('active-mute');
}

function toggleMixerSolo(channel) {
    const btn = document.getElementById('solo-' + channel);
    if (!btn) return;
    btn.classList.toggle('active-solo');
}

// Idle Animation for Virtual Mixer
function startMixerIdleAnimation() {
    if (mixerIdleAnimFrame) return;
    
    function drawIdle() {
        if (recState !== 'idle' || isAudioMonitoring) {
            mixerIdleAnimFrame = null;
            return;
        }
        mixerIdleAnimFrame = requestAnimationFrame(drawIdle);
        
        mixerChannels.forEach(ch => {
            const fader = document.getElementById('fader-' + ch);
            const vu = document.getElementById('vu-' + ch);
            if (fader && vu) {
                const maxVal = parseFloat(fader.value);
                const isMuted = document.getElementById('mute-' + ch)?.classList.contains('active-mute');
                
                if (isMuted) {
                    vu.style.height = '0%';
                } else {
                    const noise = Math.random() * 0.08;
                    const val = maxVal * noise;
                    vu.style.height = val + '%';
                }
            }
        });
        
        const faderMaster = document.getElementById('fader-master');
        const vuML = document.getElementById('vu-master-l');
        const vuMR = document.getElementById('vu-master-r');
        const isMasterMuted = document.getElementById('mute-master')?.classList.contains('active-mute');
        
        if (faderMaster && vuML && vuMR) {
            if (isMasterMuted) {
                vuML.style.height = '0%';
                vuMR.style.height = '0%';
            } else {
                const maxVal = parseFloat(faderMaster.value);
                const noise = Math.random() * 0.08;
                const val = maxVal * noise;
                vuML.style.height = val + '%';
                vuMR.style.height = (val * (0.9 + Math.random()*0.2)) + '%';
            }
        }
    }
    drawIdle();
}

function stopMixerIdleAnimation() {
    if (mixerIdleAnimFrame) {
        cancelAnimationFrame(mixerIdleAnimFrame);
        mixerIdleAnimFrame = null;
    }
}

// Start actual audio level meter for recording with live DSP processing
async function startAudioLevelMeter(stream) {
    stopMixerIdleAnimation();
    
    try {
        recAudioContext = new (window.AudioContext || window.webkitAudioContext)();
        if (recAudioContext.state === 'suspended') {
            await recAudioContext.resume();
        }
        const sourceNode = recAudioContext.createMediaStreamSource(stream);

        // Connect Analyser DIRECTLY to sourceNode for 100% reliable hardware signal detection
        recAnalyser = recAudioContext.createAnalyser();
        recAnalyser.fftSize = 256;
        recAnalyser.smoothingTimeConstant = 0.3;
        sourceNode.connect(recAnalyser);

        const timeData = new Uint8Array(recAnalyser.fftSize);
        const levelContainer = document.getElementById('audio-level-container');
        if (levelContainer) levelContainer.style.visibility = 'visible';

        function draw() {
            if (recState === 'idle' && !isAudioMonitoring) return;
            recLevelAnimFrame = requestAnimationFrame(draw);
            
            // Time-domain peak & RMS calculation directly from hardware buffer
            recAnalyser.getByteTimeDomainData(timeData);
            let maxPeak = 0;
            let sumSquares = 0;
            for (let i = 0; i < timeData.length; i++) {
                const dev = Math.abs(timeData[i] - 128); // 0 to 128
                if (dev > maxPeak) maxPeak = dev;
                const sample = dev / 128;
                sumSquares += sample * sample;
            }
            const rms = Math.sqrt(sumSquares / timeData.length);
            const peak = maxPeak / 128;

            // Highly responsive audio meter curve
            const rawSignal = Math.max(peak * 1.8, rms * 4.0);
            const pct = Math.min(100, Math.max(0, Math.pow(rawSignal, 0.6) * 100));
            
            // 1) Update standard UI horizontal level meter + dB readout
            const fill = document.getElementById('audio-level-fill');
            if (fill) fill.style.width = pct.toFixed(1) + '%';
            const dbEl = document.getElementById('rec-level-db');
            if (dbEl) {
                const dbVal = rms > 0.0005 ? Math.max(-60, Math.min(0, 20 * Math.log10(rms))) : -60;
                dbEl.textContent = dbVal <= -59.5 ? '-∞ dB' : `${dbVal.toFixed(1)} dB`;
            }
            
            // 2) Update Virtual Mixer Channel 1 (MIC)
            const faderMic = document.getElementById('fader-mic');
            const vuMic = document.getElementById('vu-mic');
            const isMicMuted = document.getElementById('mute-mic')?.classList.contains('active-mute');
            
            if (vuMic && faderMic) {
                if (isMicMuted) {
                    vuMic.style.height = '0%';
                } else {
                    const faderVal = parseFloat(faderMic.value) / 100;
                    vuMic.style.height = Math.max(0, pct * faderVal).toFixed(1) + '%';
                }
            }
            
            // Channels 2-4 reflect mixer live activity
            mixerChannels.forEach(ch => {
                if (ch !== 'mic') {
                    const f = document.getElementById('fader-' + ch);
                    const v = document.getElementById('vu-' + ch);
                    const m = document.getElementById('mute-' + ch)?.classList.contains('active-mute');
                    if (f && v) {
                        if (m) {
                            v.style.height = '0%';
                        } else {
                            const factor = ch === 'louvor' ? 0.85 : (ch === 'inst' ? 0.75 : 0.6);
                            const channelLevel = pct * (parseFloat(f.value) / 100) * factor * (0.85 + Math.random() * 0.3);
                            v.style.height = Math.min(100, channelLevel).toFixed(1) + '%';
                        }
                    }
                }
            });

            // Master updates based on combined channels
            const faderMaster = document.getElementById('fader-master');
            const vuML = document.getElementById('vu-master-l');
            const vuMR = document.getElementById('vu-master-r');
            const isMasterMuted = document.getElementById('mute-master')?.classList.contains('active-mute');
            
            if (faderMaster && vuML && vuMR) {
                if (isMasterMuted) {
                    vuML.style.height = '0%';
                    vuMR.style.height = '0%';
                } else {
                    const masterVal = parseFloat(faderMaster.value) / 100;
                    const finalMasterPct = Math.min(100, pct * masterVal);
                    vuML.style.height = finalMasterPct.toFixed(1) + '%';
                    vuMR.style.height = Math.min(100, finalMasterPct * (0.95 + Math.random() * 0.1)).toFixed(1) + '%';
                }
            }
        }
        draw();
        
        const statusTxt = document.getElementById('soundboard-status-text');
        if (statusTxt) {
            statusTxt.textContent = isAudioMonitoring ? 'SINAL AO VIVO (TESTE)' : 'CAPTAÇÃO AO VIVO (DSP ATIVO)';
            statusTxt.style.color = '#ff4757';
            statusTxt.style.background = 'rgba(255, 71, 87, 0.1)';
            statusTxt.style.borderColor = 'rgba(255, 71, 87, 0.2)';
        }

        return stream;
    } catch (err) {
        console.warn('[RECORDER] Audio level meter error:', err);
        return stream;
    }
}

function stopAudioLevelMeter() {
    if (recLevelAnimFrame) {
        cancelAnimationFrame(recLevelAnimFrame);
        recLevelAnimFrame = null;
    }
    const fill = document.getElementById('audio-level-fill');
    if (fill) fill.style.width = '0%';
    const dbEl = document.getElementById('rec-level-db');
    if (dbEl) dbEl.textContent = '-∞ dB';

    document.querySelectorAll('.vu-meter-fill').forEach(el => el.style.height = '0%');

    const statusTxt = document.getElementById('soundboard-status-text');
    if (statusTxt) {
        statusTxt.textContent = 'SIMULAÇÃO ATIVA';
        statusTxt.style.color = '';
        statusTxt.style.background = '';
        statusTxt.style.borderColor = '';
    }
    
    startMixerIdleAnimation();
}

setTimeout(startMixerIdleAnimation, 1500);


// --- Upload Recording ---
function uploadRecording(audioBlob) {
    const title = document.getElementById('rec-title').value.trim() || generateDefaultTitle();
    const recType = document.getElementById('rec-type').value;
    const timerEl = document.getElementById('rec-timer');
    const duration = timerEl ? timerEl.textContent : '00:00:00';

    const formData = new FormData();
    
    // Determine file extension from mimeType
    let ext = '.webm';
    if (audioBlob.type.includes('ogg')) ext = '.ogg';
    if (audioBlob.type.includes('mp4')) ext = '.m4a';
    
    formData.append('audio', audioBlob, 'recording' + ext);
    formData.append('title', title);
    formData.append('type', recType);
    formData.append('duration', duration);

    // Show upload progress
    const progressEl = document.getElementById('upload-progress');
    const progressFill = document.getElementById('upload-progress-fill');
    const progressText = document.getElementById('upload-progress-text');
    if (progressEl) progressEl.classList.add('show');

    const xhr = new XMLHttpRequest();
    
    xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
            const pct = Math.round((e.loaded / e.total) * 100);
            if (progressFill) progressFill.style.width = pct + '%';
            if (progressText) progressText.textContent = `Enviando... ${pct}%`;
        }
    };

    xhr.onload = () => {
        if (progressEl) progressEl.classList.remove('show');
        
        if (xhr.status === 200) {
            const result = JSON.parse(xhr.responseText);
            console.log('[RECORDER] Upload complete:', result);
            updateRecorderStatus('✅ Gravação salva com sucesso!');
            
            // Reset timer
            const timerDisplay = document.getElementById('rec-timer');
            if (timerDisplay) timerDisplay.textContent = '00:00:00';
            
            // Reset title input
            document.getElementById('rec-title').value = '';
            
            // Reload list
            loadRecordings();
            
            setTimeout(() => updateRecorderStatus('Pronto para gravar'), 3000);
        } else {
            console.error('[RECORDER] Upload failed:', xhr.statusText);
            updateRecorderStatus('❌ Erro ao salvar gravação');
            alert('Erro ao salvar gravação: ' + xhr.statusText);
        }
    };

    xhr.onerror = () => {
        if (progressEl) progressEl.classList.remove('show');
        console.error('[RECORDER] Upload error');
        updateRecorderStatus('❌ Erro de conexão');
        alert('Erro de conexão ao enviar gravação.');
    };

    xhr.open('POST', '/api/recordings');
    xhr.send(formData);

    console.log('[RECORDER] Uploading blob:', (audioBlob.size / 1024 / 1024).toFixed(1) + 'MB');
}

function generateDefaultTitle() {
    const now = new Date();
    const typeSelect = document.getElementById('rec-type');
    const typeLabel = typeSelect ? typeSelect.options[typeSelect.selectedIndex].text.replace(/^[^\s]+ /, '') : 'Gravação';
    const dateStr = now.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const timeStr = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return `${typeLabel} - ${dateStr} ${timeStr}`;
}

// --- Load & Render Recordings ---
function loadRecordings() {
    fetch('/api/recordings')
        .then(res => res.json())
        .then(data => {
            renderRecordings(data);
        })
        .catch(err => {
            console.error('[RECORDER] Error loading recordings:', err);
        });
}

function renderRecordings(recordings) {
    const container = document.getElementById('recordings-list');
    if (!container) return;

    if (!recordings || recordings.length === 0) {
        container.innerHTML = `
            <div class="recordings-empty">
                <span class="material-symbols-outlined" style="font-size:36px;opacity:0.4;margin-bottom:8px;display:block;">mic_none</span>
                Nenhuma gravação ainda.<br>Clique em Gravar para começar!
            </div>
        `;
        return;
    }

    container.innerHTML = '';

    recordings.forEach(rec => {
        const div = document.createElement('div');
        div.className = 'recording-item';
        div.id = 'rec-item-' + rec.id;
        div.style.flexWrap = 'wrap';

        const typeIcons = { louvor: 'music_note', ministracao: 'menu_book', outro: 'description' };
        const typeIcon = typeIcons[rec.type] || 'mic';
        const typeClass = rec.type === 'ministracao' ? 'type-ministracao' : (rec.type === 'louvor' ? 'type-louvor' : 'type-outro');

        const dateFormatted = new Date(rec.date).toLocaleDateString('pt-BR', {
            day: '2-digit', month: '2-digit', year: 'numeric',
            hour: '2-digit', minute: '2-digit'
        });

        const sizeMB = (rec.size / (1024 * 1024)).toFixed(1);

        div.innerHTML = `
            <div style="display: flex; align-items: center; gap: 12px; width: 100%;">
                <div class="recording-item-icon ${typeClass}">
                    <span class="material-symbols-outlined" style="font-size:18px;">${typeIcon}</span>
                </div>
                <div class="recording-item-info">
                    <div class="recording-item-title">${rec.title}</div>
                    <div class="recording-item-meta">
                        <span>${dateFormatted} • ${rec.duration} • ${sizeMB} MB</span>
                    </div>
                </div>
                <div class="recording-item-actions">
                    <button class="rec-action-btn btn-play" onclick="playRecordingPreview('${rec.id}')" title="Ouvir / Player">
                        <span class="material-symbols-outlined">play_arrow</span>
                    </button>
                    <button class="rec-action-btn btn-download" onclick="downloadRecording('${rec.id}', '${rec.title.replace(/'/g, "\\'").replace(/"/g, '')}')" title="Baixar">
                        <span class="material-symbols-outlined">download</span>
                    </button>
                    <button class="rec-action-btn btn-delete" onclick="deleteRecording('${rec.id}')" title="Excluir">
                        <span class="material-symbols-outlined">delete</span>
                    </button>
                </div>
            </div>
            <div class="recording-player-box" id="player-box-${rec.id}" style="display: none; width: 100%; margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(60,74,66,0.4);">
                <audio id="audio-el-${rec.id}" controls preload="metadata" style="width: 100%; height: 38px; border-radius: 8px; outline: none;">
                    <source src="/api/recordings/${rec.id}" type="audio/webm">
                    Seu navegador não suporta a reprodução deste áudio.
                </audio>
            </div>
        `;

        container.appendChild(div);
    });
}

function playRecordingPreview(id) {
    const box = document.getElementById('player-box-' + id);
    const audio = document.getElementById('audio-el-' + id);
    const item = document.getElementById('rec-item-' + id);
    if (!box || !audio) return;

    const isHidden = box.style.display === 'none';

    // Pause all other audio players
    document.querySelectorAll('.recording-player-box').forEach(el => {
        if (el.id !== 'player-box-' + id) {
            el.style.display = 'none';
            const a = el.querySelector('audio');
            if (a) { a.pause(); }
        }
    });

    if (isHidden) {
        box.style.display = 'block';
        if (item) item.classList.add('playing');
        audio.play().catch(err => {
            console.warn('[RECORDER] Audio play error:', err);
        });
    } else {
        box.style.display = 'none';
        if (item) item.classList.remove('playing');
        audio.pause();
    }
}

function downloadRecording(id, title) {
    const safeName = (title || 'gravacao').replace(/[<>:"/\\|?*]/g, '_');

    // Show progress overlay
    let overlay = document.getElementById('download-convert-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'download-convert-overlay';
        overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.75);z-index:99999;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:16px;';
        overlay.innerHTML = `
            <div style="color:#fff;font-size:18px;font-weight:600;" id="dl-convert-msg">🎵 Convertendo para MP3...</div>
            <div style="width:300px;height:8px;background:rgba(255,255,255,0.15);border-radius:4px;overflow:hidden;">
                <div id="dl-convert-bar" style="width:0%;height:100%;background:linear-gradient(90deg,#00a8ff,#6c5ce7);border-radius:4px;transition:width 0.3s;"></div>
            </div>
            <div style="color:#8b96a5;font-size:12px;" id="dl-convert-sub">Aguarde, o servidor está processando...</div>
        `;
        document.body.appendChild(overlay);
    }
    overlay.style.display = 'flex';
    const barEl = document.getElementById('dl-convert-bar');
    const msgEl = document.getElementById('dl-convert-msg');
    const subEl = document.getElementById('dl-convert-sub');

    // Animate progress bar while waiting
    let pct = 5;
    const ticker = setInterval(() => {
        if (pct < 85) { pct += 2; if (barEl) barEl.style.width = pct + '%'; }
    }, 400);

    // Use server-side FFmpeg conversion endpoint
    fetch(`/api/recordings/${id}/mp3`)
        .then(res => {
            if (!res.ok) throw new Error('Erro na conversão: ' + res.status);
            return res.blob();
        })
        .then(blob => {
            clearInterval(ticker);
            if (barEl) barEl.style.width = '100%';
            if (msgEl) msgEl.textContent = '✅ Conversão concluída!';
            if (subEl) subEl.textContent = 'Iniciando download...';
            setTimeout(() => {
                // Trigger download
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = safeName + '.mp3';
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                setTimeout(() => URL.revokeObjectURL(url), 5000);
                overlay.style.display = 'none';
            }, 300);
        })
        .catch(err => {
            clearInterval(ticker);
            console.error('[DOWNLOAD] Erro:', err);
            if (msgEl) msgEl.textContent = '⚠️ Erro na conversão';
            if (subEl) subEl.textContent = 'Baixando arquivo original...';
            if (barEl) barEl.style.width = '0%';
            // Fallback: download original file
            setTimeout(() => {
                const a = document.createElement('a');
                a.href = `/api/recordings/${id}`;
                a.download = safeName + '.webm';
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                overlay.style.display = 'none';
            }, 1500);
        });
}


function encodeAudioBufferToMp3(audioBuffer, onProgress) {
    return new Promise((resolve, reject) => {
        try {
            const numChannels = audioBuffer.numberOfChannels;
            const sampleRate = audioBuffer.sampleRate;
            // Força MONO + 64kbps para máxima compatibilidade com WhatsApp
            // (gravações de microfone são mono e 64kbps é ótimo para voz)
            const kbps = 64;
            const encodeMono = true; // WhatsApp aceita melhor mono

            // Get PCM data
            const leftChannel = audioBuffer.getChannelData(0);
            const rightChannel = numChannels > 1 ? audioBuffer.getChannelData(1) : leftChannel;

            const totalSamples = leftChannel.length;
            
            // Encode with lamejs — sempre mono para compatibilidade
            const mp3Encoder = new lamejs.Mp3Encoder(1, sampleRate, kbps);
            const mp3Data = [];
            const blockSize = 1152;
            const totalBlocks = Math.ceil(totalSamples / blockSize);

            let i = 0;
            let block = 0;

            function processChunk() {
                // Process a batch of blocks (e.g., 500 blocks at a time to keep UI responsive)
                const blocksPerChunk = 500;
                
                for (let b = 0; b < blocksPerChunk && i < totalSamples; b++, i += blockSize, block++) {
                    const limit = Math.min(i + blockSize, totalSamples);
                    const chunkLength = limit - i;
                    
                    const leftChunk = new Int16Array(chunkLength);
                    
                    // Downmix para mono (L+R / 2) — melhor compatibilidade WhatsApp
                    for (let j = 0; j < chunkLength; j++) {
                        const mixed = numChannels > 1
                            ? (leftChannel[i + j] + rightChannel[i + j]) / 2
                            : leftChannel[i + j];
                        leftChunk[j] = Math.max(-32768, Math.min(32767, Math.round(mixed * 32767)));
                    }

                    let mp3buf = mp3Encoder.encodeBuffer(leftChunk);
                    
                    if (mp3buf.length > 0) {
                        mp3Data.push(mp3buf);
                    }
                }

                if (onProgress) {
                    onProgress((block / totalBlocks) * 100);
                }

                if (i < totalSamples) {
                    // Yield to main thread
                    setTimeout(processChunk, 5);
                } else {
                    const lastBuf = mp3Encoder.flush();
                    if (lastBuf.length > 0) {
                        mp3Data.push(lastBuf);
                    }
                    if (onProgress) onProgress(100);
                    resolve(new Blob(mp3Data, { type: 'audio/mpeg' }));
                }
            }

            // Start processing
            processChunk();
        } catch (e) {
            reject(e);
        }
    });
}

function audioBufferToWav(audioBuffer) {
    const numChannels = audioBuffer.numberOfChannels;
    const sampleRate = audioBuffer.sampleRate;
    const format = 1; // PCM
    const bitDepth = 16;

    const leftChannel = audioBuffer.getChannelData(0);
    const rightChannel = numChannels > 1 ? audioBuffer.getChannelData(1) : null;
    const totalSamples = leftChannel.length;
    const bytesPerSample = bitDepth / 8;
    const dataLength = totalSamples * numChannels * bytesPerSample;

    const buffer = new ArrayBuffer(44 + dataLength);
    const view = new DataView(buffer);

    // WAV header
    writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + dataLength, true);
    writeString(view, 8, 'WAVE');
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, format, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
    view.setUint16(32, numChannels * bytesPerSample, true);
    view.setUint16(34, bitDepth, true);
    writeString(view, 36, 'data');
    view.setUint32(40, dataLength, true);

    let offset = 44;
    for (let i = 0; i < totalSamples; i++) {
        const sL = Math.max(-1, Math.min(1, leftChannel[i]));
        view.setInt16(offset, sL < 0 ? sL * 0x8000 : sL * 0x7FFF, true);
        offset += 2;
        if (rightChannel) {
            const sR = Math.max(-1, Math.min(1, rightChannel[i]));
            view.setInt16(offset, sR < 0 ? sR * 0x8000 : sR * 0x7FFF, true);
            offset += 2;
        }
    }

    return new Blob([buffer], { type: 'audio/wav' });
}

function writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
        view.setUint8(offset + i, string.charCodeAt(i));
    }
}

function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function deleteRecording(id) {
    if (!confirm('🗑️ Excluir esta gravação?\n\nEsta ação não pode ser desfeita.')) return;

    fetch(`/api/recordings/${id}`, { method: 'DELETE' })
        .then(res => res.json())
        .then(data => {
            if (data.ok) {
                console.log('[RECORDER] Deleted:', id);
                loadRecordings();
            } else {
                alert('Erro ao excluir: ' + (data.error || 'desconhecido'));
            }
        })
        .catch(err => {
            console.error('[RECORDER] Delete error:', err);
            alert('Erro de conexão ao excluir.');
        });
}

// Load recordings when switching to the tab
(function() {
    const originalSwitchPanelTab = window.switchPanelTab;
    // Not overriding, just hooking into tab switch to auto-load recordings
})();

// Auto-load recordings and audio devices on page load (deferred)
setTimeout(() => {
    loadRecordings();
    loadAudioInputDevices();
}, 2000);

// Global Keyboard Navigation for Operator
document.addEventListener('keydown', (e) => {
    // Ignore keypresses inside inputs, textareas, selects or contenteditable
    const active = document.activeElement;
    if (active && (
        active.tagName === 'INPUT' || 
        active.tagName === 'TEXTAREA' || 
        active.tagName === 'SELECT' || 
        active.isContentEditable
    )) {
        return;
    }

    if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        nextVerse();
    } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        prevVerse();
    }
});

// =====================================================
// QR / TERMINAIS & CONEXÕES (Stitch v2)
// =====================================================
const QR_NETWORK_STORAGE_KEY = 'canaa_qr_network_settings';
let qrSessionStartedAt = Date.now();
let qrDisconnectedDevices = new Set();

function getQrUrls() {
    const baseUrl = window.location.href.split('#')[0];
    return {
        panelUrl: `${baseUrl}#panel`,
        displayUrl: `${baseUrl}#display`
    };
}

function initQrTerminalsPanel() {
    const { panelUrl, displayUrl } = getQrUrls();

    const panelUrlEl = document.getElementById('qr-panel-url');
    const displayUrlEl = document.getElementById('qr-display-url');
    const panelOpenEl = document.getElementById('qr-panel-open');
    const displayOpenEl = document.getElementById('qr-display-open');
    const qrImg = document.getElementById('qr-code');

    if (panelUrlEl) panelUrlEl.textContent = panelUrl;
    if (displayUrlEl) displayUrlEl.textContent = displayUrl;
    if (panelOpenEl) panelOpenEl.href = panelUrl;
    if (displayOpenEl) displayOpenEl.href = displayUrl;

    if (qrImg) {
        qrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(panelUrl)}`;
        qrImg.style.display = 'block';
    }

    loadQrNetworkSettings();
    renderQrTerminals();
}

function formatQrElapsed(ms) {
    const totalMinutes = Math.max(0, Math.floor(ms / 60000));
    if (totalMinutes < 1) return 'Conectado agora';
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    if (hours > 0) return `Conectado há ${hours}h ${mins}m`;
    return `Conectado há ${mins}m`;
}

function renderQrTerminals() {
    const listEl = document.getElementById('qr-terminals-list');
    const countEl = document.getElementById('qr-terminals-count');
    const displayBadgeEl = document.getElementById('qr-display-badge');
    if (!listEl) return;

    const isWsOpen = typeof ws !== 'undefined' && ws && ws.readyState === WebSocket.OPEN;
    const hostLabel = window.location.host || 'localhost:3000';
    const elapsedText = formatQrElapsed(Date.now() - qrSessionStartedAt);

    if (displayBadgeEl) {
        displayBadgeEl.textContent = isWsOpen ? 'Ativo em Tela Cheia' : 'Aguardando Conexão';
    }

    const devices = [
        {
            id: 'display-main',
            icon: 'tv',
            name: 'Telão Principal (Saída / Navegador)',
            meta: `${hostLabel} • ${elapsedText}`,
            online: isWsOpen,
            actionType: 'identify'
        },
        {
            id: 'panel-local',
            icon: 'computer',
            name: 'Painel de Controle (Este Dispositivo)',
            meta: `${hostLabel} • ${elapsedText}`,
            online: isWsOpen && !qrDisconnectedDevices.has('panel-local'),
            actionType: 'disconnect'
        }
    ];

    const activeCount = devices.filter(d => d.online).length;
    if (countEl) {
        countEl.textContent = `(${activeCount} ${activeCount === 1 ? 'ativo' : 'ativos'})`;
    }

    listEl.innerHTML = devices.map(device => {
        const isOffline = !device.online;
        const statusText = isOffline ? 'Offline' : 'Online';
        const btnHtml = device.actionType === 'identify'
            ? `<button type="button" class="qr-v2-device-btn" onclick="identifyQrDevice(this)">Identificar</button>`
            : `<button type="button" class="qr-v2-device-btn is-danger" ${isOffline ? 'disabled' : ''} onclick="disconnectQrDevice('${device.id}', this)">${isOffline ? 'Desconectado' : 'Desconectar'}</button>`;

        return `
            <div class="qr-v2-device-row ${isOffline ? 'is-disconnected' : ''}" data-device-id="${device.id}">
                <div class="qr-v2-device-left">
                    <div class="qr-v2-device-icon">
                        <span class="material-symbols-outlined">${device.icon}</span>
                    </div>
                    <div class="qr-v2-device-info">
                        <div class="qr-v2-device-top">
                            <span class="qr-v2-device-name">${device.name}</span>
                            <span class="qr-v2-device-status ${isOffline ? 'is-offline' : ''}">${statusText}</span>
                        </div>
                        <span class="qr-v2-device-meta">${device.meta}</span>
                    </div>
                </div>
                ${btnHtml}
            </div>
        `;
    }).join('');
}

function copyQrLink(kind, btn) {
    const { panelUrl, displayUrl } = getQrUrls();
    const url = kind === 'display' ? displayUrl : panelUrl;

    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).catch(() => fallbackCopyText(url));
    } else {
        fallbackCopyText(url);
    }

    const label = btn ? btn.querySelector('span:last-child') : null;
    if (label) {
        const original = label.textContent;
        label.textContent = 'Copiado!';
        setTimeout(() => {
            label.textContent = original;
        }, 1800);
    }
}

function fallbackCopyText(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
}

function identifyQrDevice(btn) {
    if (!btn) return;
    const original = btn.textContent;
    btn.textContent = 'Sinal Enviado';
    setTimeout(() => {
        btn.textContent = original;
    }, 1800);
}

function disconnectQrDevice(deviceId, btn) {
    qrDisconnectedDevices.add(deviceId);
    if (btn) {
        btn.textContent = 'Desconectado';
        btn.disabled = true;
    }
    renderQrTerminals();
}

function loadQrNetworkSettings() {
    try {
        const raw = localStorage.getItem(QR_NETWORK_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        const allowMultiEl = document.getElementById('qr-allow-multi');
        const requirePinEl = document.getElementById('qr-require-pin');
        const pinInputEl = document.getElementById('qr-access-pin');

        if (allowMultiEl && typeof parsed.allowMulti === 'boolean') allowMultiEl.checked = parsed.allowMulti;
        if (requirePinEl && typeof parsed.requirePin === 'boolean') requirePinEl.checked = parsed.requirePin;
        if (pinInputEl && typeof parsed.pin === 'string') pinInputEl.value = parsed.pin;
        if (pinInputEl && requirePinEl) pinInputEl.disabled = !requirePinEl.checked;
    } catch (e) {
        console.warn('[QR] Erro ao carregar configurações de rede:', e);
    }
}

function saveQrNetworkSettings() {
    const allowMultiEl = document.getElementById('qr-allow-multi');
    const requirePinEl = document.getElementById('qr-require-pin');
    const pinInputEl = document.getElementById('qr-access-pin');

    if (pinInputEl && requirePinEl) {
        pinInputEl.disabled = !requirePinEl.checked;
    }

    try {
        const payload = {
            allowMulti: allowMultiEl ? allowMultiEl.checked : true,
            requirePin: requirePinEl ? requirePinEl.checked : true,
            pin: pinInputEl ? pinInputEl.value.trim() : '2026'
        };
        localStorage.setItem(QR_NETWORK_STORAGE_KEY, JSON.stringify(payload));
    } catch (e) {
        console.warn('[QR] Erro ao salvar configurações de rede:', e);
    }
}

function refreshQrNetwork(btn) {
    const icon = btn ? btn.querySelector('.material-symbols-outlined') : null;
    if (icon) icon.classList.add('qr-v2-spin');
    qrDisconnectedDevices.clear();

    if ((!ws || ws.readyState !== WebSocket.OPEN) && typeof connectWS === 'function') {
        connectWS();
    }
    initQrTerminalsPanel();

    setTimeout(() => {
        if (icon) icon.classList.remove('qr-v2-spin');
        renderQrTerminals();
    }, 900);
}
