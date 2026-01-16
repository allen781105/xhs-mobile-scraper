const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const { exec, spawn } = require('child_process');
const adb = require('adbkit');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = 3000;
const client = adb.createClient();

app.use(express.static(path.join(__dirname)));
app.use(express.json());

// Serve the UI
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

const fs = require('fs');

const CONFIG_FILE = path.join(__dirname, 'device_config.json');

// Helper: Load Config
function loadConfig() {
    if (fs.existsSync(CONFIG_FILE)) {
        try {
            return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
        } catch (e) {
            console.error('Error reading config:', e);
            return {};
        }
    }
    return {};
}

// Helper: Save Config
function saveConfig(config) {
    try {
        fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
    } catch (e) {
        console.error('Error writing config:', e);
    }
}

// API: List Devices
app.get('/api/devices', async (req, res) => {
    try {
        const devices = await client.listDevicesWithPaths();
        const config = loadConfig();

        exec('adb devices -l', (err, stdout) => {
            if (err) return res.json(devices); // fallback
            
            const lines = stdout.split('\n').filter(l => l.trim() !== '' && !l.startsWith('List of devices'));
            const mapped = lines.map(line => {
                const parts = line.split(/\s+/);
                const id = parts[0];
                const modelPart = parts.find(p => p.startsWith('model:'));
                const originalModel = modelPart ? modelPart.split(':')[1] : 'Device';
                
                // Use alias if exists, otherwise model
                const alias = config[id] || '';
                const displayName = alias ? `${alias} (${originalModel})` : originalModel;

                return { id, model: displayName, originalModel, alias };
            });
            res.json(mapped);
        });
    } catch (e) {
        console.error(e);
        res.status(500).json([]);
    }
});

// API: Update Alias
app.post('/api/device/alias', (req, res) => {
    const { id, alias } = req.body;
    if (!id) return res.status(400).json({ error: 'Device ID required' });
    
    const config = loadConfig();
    if (alias && alias.trim()) {
        config[id] = alias.trim();
    } else {
        delete config[id]; // Remove alias if empty
    }
    
    saveConfig(config);
    res.json({ success: true, config });
});

// API: Open Native Folder Picker
app.get('/api/choose-folder', (req, res) => {
    // Only works on Mac/Linux with GUI or Windows with separate tools.
    // Since env is Mac: use AppleScript
    if (process.platform === 'darwin') {
        const cmd = `osascript -e 'POSIX path of (choose folder with prompt "请选择素材根目录:")'`;
        exec(cmd, (err, stdout, stderr) => {
            if (err) {
                // User cancelled or error
                 console.log('Folder picker cancelled or failed');
                 return res.json({ success: false, cancelled: true });
            }
            const pathStr = stdout.trim();
            res.json({ success: true, path: pathStr });
        });
    } else {
        // Fallback for Windows (Powershell) - Optional implementation
        // For now just return error as user is on Mac
        res.json({ success: false, error: 'Only supported on macOS currently' });
    }
});

// Socket Rooms:
// 'view:{deviceId}' -> subscribers for screen updates

let activeStreams = new Map(); // deviceId -> { users: Set<socketId>, interval: Timer }

io.on('connection', (socket) => {
    console.log('Web Client Connected');

    // === Mirroring Logic ===
    socket.on('stream-start', ({ deviceId }) => {
        const room = `view:${deviceId}`;
        socket.join(room);
        
        // Check if stream running
        if (!activeStreams.has(deviceId)) {
            console.log(`Starting stream for ${deviceId}`);
            const users = new Set([socket.id]);
            
            // Polling interval
            const interval = setInterval(async () => {
                try {
                    // Pull raw stream
                    const stream = await client.screencap(deviceId);
                    const chunks = [];
                    stream.on('data', chunk => chunks.push(chunk));
                    stream.on('end', () => {
                        const buffer = Buffer.concat(chunks);
                        // Convert to Base64
                        const base64 = buffer.toString('base64');
                        io.to(room).emit(`frame:${deviceId}`, base64);
                    });
                    stream.on('error', (err) => {
                         console.error(`Stream error [${deviceId}]:`, err.message);
                    });
                } catch (e) {
                    // Device might be disconnected or busy
                    console.error(`Capture failed [${deviceId}]:`, e.message);
                    io.to(room).emit('log', { message: `[${deviceId}] 截图失败: ${e.message}`, type: 'error' });
                }
            }, 1500); // 1.5s interval (ADB is slow)
            
            activeStreams.set(deviceId, { users, interval });
        } else {
            activeStreams.get(deviceId).users.add(socket.id);
        }
    });

    socket.on('stream-stop', ({ deviceId }) => {
        const room = `view:${deviceId}`;
        socket.leave(room);
        
        const monitor = activeStreams.get(deviceId);
        if (monitor) {
            monitor.users.delete(socket.id);
            if (monitor.users.size === 0) {
                console.log(`Stopping stream for ${deviceId} (no viewers)`);
                clearInterval(monitor.interval);
                activeStreams.delete(deviceId);
            }
        }
    });

    socket.on('disconnect', () => {
        // Cleanup streams this user was watching
        for (const [deviceId, monitor] of activeStreams.entries()) {
            if (monitor.users.has(socket.id)) {
                monitor.users.delete(socket.id);
                if (monitor.users.size === 0) {
                    clearInterval(monitor.interval);
                    activeStreams.delete(deviceId);
                }
            }
        }
    });


    // === Task Logic ===
    socket.on('start-task', ({ devices, contentRoot }) => {
        console.log('Starting tasks for:', devices, 'ContentRoot:', contentRoot);
        activeTasks = []; // Clear previous tracking
        
        // Parallel execution
        let completedCount = 0;
        const config = loadConfig(); // Reload config to get latest aliases
        
        devices.forEach(deviceId => {
             const scriptPath = path.resolve(__dirname, '../publisher.js');
             const projectRoot = path.resolve(__dirname, '../../');
             const alias = config[deviceId] || '';
             
             io.emit('log', { message: `📱 [${deviceId}] (Alias: ${alias || 'Default'}) 正在启动脚本...`, type: 'info' });
             
             const args = [scriptPath, '--device', deviceId];
             if (alias) args.push('--alias', alias);
             if (contentRoot) args.push('--contentRoot', contentRoot);

             const child = spawn('node', args, {
                 cwd: projectRoot, // Run in root of xhs-mobile-scraper
                 env: { ...process.env, FORCE_COLOR: '1' }
             });
             
             activeTasks.push(child);
             
             child.stdout.on('data', (data) => {
                 const lines = data.toString().split('\n');
                 lines.forEach(line => {
                     if(line.trim()) io.emit('log', { message: `[${deviceId}] ${line}`, type: 'info' });
                 });
             });
             
             child.stderr.on('data', (data) => {
                 const lines = data.toString().split('\n');
                 lines.forEach(line => {
                     if(line.trim()) io.emit('log', { message: `[${deviceId}] ERR: ${line}`, type: 'error' });
                 });
             });
             
             child.on('close', (code) => {
                 const status = code === 0 ? 'success' : 'warning';
                 io.emit('log', { message: `✅ [${deviceId}] 任务结束 (Code: ${code})`, type: status });
                 
                 completedCount++;
                 if (completedCount === devices.length) {
                     io.emit('log', { message: '🎉 所有设备任务完成!', type: 'success' });
                     io.emit('task-finished');
                 }
             });
        });
    });
    
    socket.on('stop-task', () => {
        io.emit('log', { message: '🛑 正在停止所有任务...', type: 'warning' });
        activeTasks.forEach(child => {
            child.kill(); 
        });
        activeTasks = [];
        io.emit('task-finished');
    });
});

server.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
    // Auto open browser?
    const startCmd = process.platform === 'darwin' ? 'open' : (process.platform === 'win32' ? 'start' : 'xdg-open');
    exec(`${startCmd} http://localhost:${PORT}`);
});
