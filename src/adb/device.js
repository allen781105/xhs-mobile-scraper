const adb = require('adbkit');
const client = adb.createClient();
const fs = require('fs-extra');
const path = require('path');
// 使用系统 Path 中的 adb (Homebrew 安装后会自动配置)
const ADB_PATH = 'adb';
const { exec } = require('child_process');

class DeviceManager {
    constructor(deviceId) {
        this.deviceId = deviceId;
    }

    // 获取连接的设备列表
    static async listDevices() {
        try {
            const devices = await client.listDevices();
            return devices;
        } catch (e) {
            console.error('ADB Error:', e);
            return [];
        }
    }

    // 自动连接第一个可用设备
    static async connectFirst() {
        const devices = await this.listDevices();
        if (devices.length === 0) {
            throw new Error('未发现 Android 设备/模拟器，请先启动模拟器');
        }
        return new DeviceManager(devices[0].id);
    }

    /**
     * 获取当前页面布局 XML
     * @returns {Promise<string>} 本地 XML 文件路径
     */
    async dumpLayout() {
        const remotePath = '/sdcard/window_dump.xml';
        const localPath = path.join(process.cwd(), 'output', `dump_${Date.now()}.xml`);
        
        // 确保输出目录存在
        await fs.ensureDir(path.dirname(localPath));

        // 1. 生成 Dump (使用 shell 命令更稳定)
        // 注意：uiautomator dump 有时会失败，需要多试几次
        try {
            await this.shell('uiautomator dump ' + remotePath);
        } catch (e) {
            console.warn('Dump failed, retrying...', e.message);
            await new Promise(r => setTimeout(r, 1000));
            await this.shell('uiautomator dump ' + remotePath);
        }

        // 2. 拉取到本地
        await client.pull(this.deviceId, remotePath)
            .then(transfer => {
                return new Promise((resolve, reject) => {
                    transfer.on('end', resolve);
                    transfer.on('error', reject);
                    transfer.pipe(fs.createWriteStream(localPath));
                });
            });

        return localPath;
    }

    /**
     * 执行 Shell 命令
     */
    async shell(command) {
        // 使用 adbkit 或者直接 child_process
        // 这里为了简单直接用 child_process 调用 adb -s <id> shell
        // 因为 adbkit 的 shell 流处理有时比较麻烦
        return new Promise((resolve, reject) => {
            exec(`${ADB_PATH} -s ${this.deviceId} shell ${command}`, (err, stdout, stderr) => {
                if (err) reject(err);
                else resolve(stdout.trim());
            });
        });
    }

    /**
     * 向上滑动 (翻页)
     * @param {number} distance 滑动距离 (默认 600，约屏幕的一半)
     * @param {number} duration 滑动时间 (默认 800ms，慢一点防惯性)
     */
    async scrollUp(distance = 600, duration = 800) {
        const x = 500;
        const startY = 1500;
        const endY = startY - distance;
        
        // input swipe x1 y1 x2 y2 duration
        await this.shell(`input swipe ${x} ${startY} ${x} ${endY} ${duration}`);
    }

    async tap(x, y) {
        await this.shell(`input tap ${x} ${y}`);
    }

    async back() {
        await this.shell('input keyevent 4');
    }

    async paste() {
        await this.shell('input keyevent 279');
    }

    /**
     * 获取剪贴板内容
     * 兼容性方案: 通过 service call clipboard 获取 hex 并解析
     */
    async getClipboard() {
        try {
            // code 2 = getPrimaryClip (Android 9+) (1 for older versions)
            // 尝试 code 2 (Android 9/10/11+)
            let res = await this.shell('service call clipboard 2');
            let text = this._parseClipboardHex(res);
            
            if (!text || text.length < 5) {
                // 如果失败或为空，尝试 code 1 (旧版)
                res = await this.shell('service call clipboard 1');
                text = this._parseClipboardHex(res);
            }
            
            return text;
        } catch (e) {
            console.error('Clipboard Error:', e);
            return '';
        }
    }

    _parseClipboardHex(hexString) {
        // Output format is like:
        // Result: Parcel(
        //   0x00000000: 00000000 00000001 00000000 00000008 '................'
        //   0x00000010: 00000000 00000000 00000000 0000000d '................'
        //   0x00000020: 00680074 00700074 003a0073 002f002f 'h.t.t.p.s.:././.' 
        // ...
        
        let hex = '';
        const lines = hexString.split('\n');
        
        for (const line of lines) {
            if (line.includes(':')) {
                // Extract the hex part (between : and the quoted string)
                const parts = line.split(':');
                if (parts.length < 2) continue;
                
                const dataPart = parts[1].split('\'')[0].trim();
                // Remove spaces
                hex += dataPart.replace(/\s/g, '');
            }
        }

        // Convert hex to string (UTF-16LE usually)
        let str = '';
        for (let i = 0; i < hex.length; i += 8) {
            // Little Endian: take 4 bytes (8 hex chars), reverse them? 
            // Actually Android parcel uses 32-bit integers. 
            // Standard approach: just look for non-zero bytes if purely text
            
            const chunk = hex.substr(i, 8);
            // 00680074 -> h t 
            const char1 = parseInt(chunk.substr(4, 4), 16);
            const char2 = parseInt(chunk.substr(0, 4), 16); // The byte order might be swapped
            
            // This is a naive parser. A better way for simple text:
            // Just scan for printable chars
        }

        // 简化解析：直接提取所有连续的可打印字符
        // 因为 hex 里面混杂了长度信息等
        // 我们改为直接正则提取单字节和双字节字符是不够准确的
        // 让我们用一个更笨但有效的方法：直接过滤 hex 里的 00
        
        let rawStr = '';
        for (let i = 0; i < hex.length; i += 2) {
            const byte = parseInt(hex.substr(i, 2), 16);
            if (byte > 31 && byte < 127) {
                rawStr += String.fromCharCode(byte);
            }
        }
        
        // 简单的清洗：http 开头
        const match = rawStr.match(/(http[s]?:\/\/[^\s]+)/);
        return match ? match[0] : '';
    }

    /**
     * 启动应用
     * @param {string} packageName 包名
     */
    async launchApp(packageName) {
        // 使用 monkey 命令启动应用 (比较通用，不需要知道 Activity 名)
        await this.shell(`monkey -p ${packageName} -c android.intent.category.LAUNCHER 1`);
    }

    /**
     * 停止应用
     */
    async stopApp(packageName) {
        await this.shell(`am force-stop ${packageName}`);
    }

    /**
     * 推送文件到设备
     */
    async pushFile(localPath, remotePath) {
        // 使用 adbkit 的 push 经常不稳定 (missing , in ID_SEND)
        // 改用直接调用系统 adb push 命令
        return new Promise((resolve, reject) => {
            // 注意: localPath 如果有空格需要引号，但 exec 的参数处理比较麻烦
            // 这里简单处理，假设文件名没有特殊字符，或者使用 execFile
            exec(`${ADB_PATH} -s ${this.deviceId} push "${localPath}" "${remotePath}"`, (err, stdout, stderr) => {
                if (err) {
                    console.error('Push Error:', stderr);
                    reject(err);
                } else {
                    resolve(stdout.trim());
                }
            });
        });
    }

    /**
     * 通知系统扫描媒体文件 (刷新相册)
     */
    async broadcastMediaScan(remotePath) {
        await this.shell(`am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file://${remotePath}`);
    }
}

module.exports = DeviceManager;
