const { app, BrowserWindow, screen, ipcMain, Menu, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

// Ensure data is saved in standard AppData folder in production
process.env.ELECTRON_USER_DATA = app.getPath('userData');

// Start local HTTP & WebSocket Server
try {
    require('./server.js');
    console.log('[ELECTRON] Embedded server started.');
} catch (err) {
    console.error('[ELECTRON] Failed to start embedded server:', err);
}

let mainWindow = null;
let displayWindow = null;

// Enforce single instance
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
    app.quit();
} else {
    app.on('second-instance', () => {
        // Second click opens the projection display (telão)
        if (mainWindow) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.focus();
            // Automatically open the display/projection window
            openDisplayWindow();
        }
    });
}

function createMainWindow() {
    const iconPath = path.join(__dirname, 'icon-512.png');

    mainWindow = new BrowserWindow({
        width: 1366,
        height: 820,
        minWidth: 1024,
        minHeight: 680,
        title: 'CANAÃ - Sistema de Projeção e Gravação',
        icon: fs.existsSync(iconPath) ? iconPath : undefined,
        backgroundColor: '#0c0f16',
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            webSecurity: false // allow local audio & websocket
        }
    });

    // Load control panel
    mainWindow.loadURL('http://localhost:3000/#panel');

    // Create custom App Menu
    createAppMenu();

    mainWindow.on('closed', () => {
        mainWindow = null;
        if (displayWindow) {
            displayWindow.close();
        }
    });
}

function openDisplayWindow() {
    if (displayWindow) {
        displayWindow.focus();
        return;
    }

    const iconPath = path.join(__dirname, 'icon-512.png');
    const displays = screen.getAllDisplays();
    const primaryDisplay = screen.getPrimaryDisplay();
    
    // Find external display (HDMI / Projector / Second Monitor)
    const externalDisplay = displays.find((d) => d.id !== primaryDisplay.id);

    let windowOptions = {
        title: 'CANAÃ - Telão / Projeção',
        icon: fs.existsSync(iconPath) ? iconPath : undefined,
        backgroundColor: '#000000',
        autoHideMenuBar: true,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true
        }
    };

    if (externalDisplay) {
        // Position directly on the external screen in fullscreen
        windowOptions.x = externalDisplay.bounds.x;
        windowOptions.y = externalDisplay.bounds.y;
        windowOptions.width = externalDisplay.bounds.width;
        windowOptions.height = externalDisplay.bounds.height;
        windowOptions.fullscreen = true;
        windowOptions.frame = false;
    } else {
        // Only one monitor available, open normal window
        windowOptions.width = 1024;
        windowOptions.height = 600;
    }

    displayWindow = new BrowserWindow(windowOptions);
    displayWindow.loadURL('http://localhost:3000/#display');

    displayWindow.on('closed', () => {
        displayWindow = null;
    });
}

function createAppMenu() {
    const template = [
        {
            label: 'Sistema',
            submenu: [
                {
                    label: '🖥️ Abrir Telão / Projeção (HDMI)',
                    accelerator: 'CmdOrCtrl+T',
                    click: () => openDisplayWindow()
                },
                {
                    label: '📖 Abrir Bíblia',
                    accelerator: 'CmdOrCtrl+B',
                    click: () => {
                        if (mainWindow) mainWindow.loadURL('http://localhost:3000/#bible');
                    }
                },
                {
                    label: '🎛️ Painel de Controle',
                    accelerator: 'CmdOrCtrl+P',
                    click: () => {
                        if (mainWindow) mainWindow.loadURL('http://localhost:3000/#panel');
                    }
                },
                { type: 'separator' },
                {
                    label: '🔄 Recarregar Interface',
                    accelerator: 'F5',
                    click: () => {
                        if (mainWindow) mainWindow.reload();
                    }
                },
                { type: 'separator' },
                {
                    label: 'Sair',
                    accelerator: 'Alt+F4',
                    click: () => app.quit()
                }
            ]
        },
        {
            label: 'Exibir',
            submenu: [
                { role: 'resetZoom', label: 'Zoom Padrão' },
                { role: 'zoomIn', label: 'Aumentar Zoom' },
                { role: 'zoomOut', label: 'Diminuir Zoom' },
                { type: 'separator' },
                { role: 'togglefullscreen', label: 'Tela Cheia (F11)' }
            ]
        },
        {
            label: 'Ajuda',
            submenu: [
                {
                    label: 'Sobre o Sistema CANAÃ',
                    click: () => {
                        dialog.showMessageBox(mainWindow, {
                            type: 'info',
                            title: 'Sobre o Sistema',
                            message: 'Igreja Evangélica Caminhando para CANAÃ',
                            detail: 'Versão Desktop Nativa 1.0.0 (Offline)\nSistema Profissional de Projeção, Bíblia e Gravação de Áudio.'
                        });
                    }
                }
            ]
        }
    ];

    const menu = Menu.buildFromTemplate(template);
    Menu.setApplicationMenu(menu);
}

// App lifecycle
app.whenReady().then(() => {
    createMainWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createMainWindow();
        }
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});
