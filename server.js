const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { SerialPort, ReadlineParser } = require('serialport');
const path = require('path');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

// Set up Serial port
let serialPort = null;
let isMockMode = true; // Default to mock, auto-detect otherwise
let lastCaptcha = '';
let lastCaptchaAt = 0;
let generationInProgress = false;

const MOCK_DELAY_MS = 1500;
const CAPTCHA_LENGTH = 6;
const CAPTCHA_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%&*-_=+[]{}?/.>,<:;';

function buildCaptcha(length = CAPTCHA_LENGTH) {
    let token = '';
    for (let i = 0; i < length; i += 1) {
        const index = crypto.randomInt(0, CAPTCHA_CHARS.length);
        token += CAPTCHA_CHARS[index];
    }
    return token;
}

function emitBridgeStatus() {
    io.emit('bridge:status', {
        connected: !isMockMode,
        mode: isMockMode ? 'mock' : 'hardware'
    });
}

function emitCaptcha(captcha) {
    lastCaptcha = captcha;
    lastCaptchaAt = Date.now();
    io.emit('captcha:update', {
        value: captcha,
        issuedAt: lastCaptchaAt
    });
}

// Try to auto-connect to an Arduino if detected
async function connectToArduino() {
    try {
        const ports = await SerialPort.list();
        // Look for common Arduino vendor IDs or named ports
        const arduinoPort = ports.find(p => p.vendorId === '2341' || p.vendorId === '1A86' || (p.path && p.path.toLowerCase().includes('usb')));
        
        if (arduinoPort) {
            console.log(`[Serial] Found Arduino on port: ${arduinoPort.path}`);
            serialPort = new SerialPort({
                path: arduinoPort.path,
                baudRate: 9600,
                autoOpen: true
            });

            const parser = serialPort.pipe(new ReadlineParser({ delimiter: '\r\n' }));

            parser.on('data', (data) => {
                console.log(`[Serial RX] ${data}`);
                const captcha = String(data).trim().replace(/^CAPTCHA:\s*/i, '');
                if (captcha && captcha.length >= CAPTCHA_LENGTH) {
                    generationInProgress = false;
                    emitCaptcha(captcha.slice(0, CAPTCHA_LENGTH));
                }
            });

            serialPort.on('error', (err) => {
                console.error(`[Serial Error] ${err.message}`);
                isMockMode = true;
                generationInProgress = false;
                emitBridgeStatus();
            });

            serialPort.on('open', () => {
                console.log(`[Serial] Successfully connected to Arduino.`);
                isMockMode = false;
                emitBridgeStatus();
            });

            serialPort.on('close', () => {
                console.log('[Serial] Connection closed. Falling back to mock mode.');
                isMockMode = true;
                generationInProgress = false;
                emitBridgeStatus();
            });

        } else {
            console.log(`[Serial] No Arduino detected. Running in Mock Mode.`);
            emitBridgeStatus();
        }
    } catch (err) {
        console.error(`[Serial Search Error] ${err.message}`);
        emitBridgeStatus();
    }
}

connectToArduino();

app.get('/api/health', (req, res) => {
    res.json({
        ok: true,
        mode: isMockMode ? 'mock' : 'hardware',
        serialOpen: Boolean(serialPort && serialPort.isOpen),
        generationInProgress,
        hasCaptcha: Boolean(lastCaptcha),
        lastCaptchaAt
    });
});

// Trigger a new captcha generation and broadcast result by socket event.
app.post('/api/captcha', (req, res) => {
    if (generationInProgress) {
        return res.status(429).json({ success: false, message: 'Generation already in progress.' });
    }

    generationInProgress = true;
    const requestId = crypto.randomUUID();
    io.emit('captcha:pending', { requestId, mode: isMockMode ? 'mock' : 'hardware' });

    res.json({ success: true, requestId, mode: isMockMode ? 'mock' : 'hardware' });

    if (!isMockMode && serialPort && serialPort.isOpen) {
        console.log('[Serial TX] Triggering hardware generation...');
        serialPort.write('G', (err) => {
            if (err) {
                console.error(`[Serial TX Error] ${err.message}`);
                generationInProgress = false;
                io.emit('captcha:error', { message: 'Hardware trigger failed.' });
            }
        });
        return;
    }

    console.log('[Mock] Generating pseudo-random captcha...');
    setTimeout(() => {
        const captcha = buildCaptcha();
        generationInProgress = false;
        emitCaptcha(captcha);
    }, MOCK_DELAY_MS);
});

app.all('/api/captcha', (req, res) => {
    if (req.method !== 'POST') {
        return res.status(405).json({ success: false, message: 'Use POST /api/captcha' });
    }
    return res.status(404).end();
});

io.on('connection', (socket) => {
    console.log(`[Socket] Client connected: ${socket.id}`);

    socket.emit('bridge:status', {
        connected: !isMockMode,
        mode: isMockMode ? 'mock' : 'hardware'
    });
    if (lastCaptcha) {
        socket.emit('captcha:update', {
            value: lastCaptcha,
            issuedAt: lastCaptchaAt
        });
    }
    
    socket.on('disconnect', () => {
        console.log(`[Socket] Client disconnected: ${socket.id}`);
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`[Server] Quantum Portal running at http://localhost:${PORT}`);
});
