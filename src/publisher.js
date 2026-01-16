const DeviceManager = require('./adb/device');
const LayoutParser = require('./parser/layout');
const fs = require('fs-extra');
const path = require('path');
const { exec } = require('child_process');

// ADB Keyboard Package Info
const ADB_KBD_PKG = 'com.android.adbkeyboard';
const ADB_KBD_IME = 'com.android.adbkeyboard/.AdbIME';

async function checkAndInstallADBKeyboard(device) {
    console.log('⌨️ 正在检查 ADB KeyBoard...');
    const imes = await device.shell('ime list -a');
    
    if (!imes.includes(ADB_KBD_IME)) {
        console.log('   ℹ️ 未检测到 ADB KeyBoard，准备安装...');
        const apkPath = path.join(process.cwd(), 'ADBKeyBoard.apk');
        
        if (!fs.existsSync(apkPath)) {
            throw new Error(`找不到 ADBKeyBoard.apk，请确保已下载到 ${apkPath}`);
        }

        console.log('   ⬇️ 正在安装 APK...');
        // Use -r to reinstall if needed, -g to grant permissions
        await device.shell(`pm install -r -g /data/local/tmp/ADBKeyBoard.apk`).catch(async () => {
             // If shell install fails, try push + install
             await device.pushFile(apkPath, '/data/local/tmp/ADBKeyBoard.apk');
             await device.shell('pm install -r -g /data/local/tmp/ADBKeyBoard.apk');
        });
        
        console.log('   ✅ 安装完成，启用输入法...');
        await device.shell(`ime enable ${ADB_KBD_IME}`);
    } else {
        console.log('   ✅ ADB KeyBoard 已安装');
    }
    
    // Switch to ADB Keyboard
    console.log('   🔄 切换输入法到 ADB KeyBoard...');
    try {
        await device.shell(`ime enable ${ADB_KBD_IME}`);
        await device.shell(`ime set ${ADB_KBD_IME}`);
    } catch (err) {
        console.warn('   ⚠️ 切换输入法失败，尝试重新安装 helper...', err.message);
        // Force reinstall
        const apkPath = path.join(process.cwd(), 'ADBKeyBoard.apk');
        await device.pushFile(apkPath, '/data/local/tmp/ADBKeyBoard.apk');
        await device.shell('pm install -r -g /data/local/tmp/ADBKeyBoard.apk');
        await new Promise(r => setTimeout(r, 2000));
        await device.shell(`ime enable ${ADB_KBD_IME}`);
        await device.shell(`ime set ${ADB_KBD_IME}`);
    }
    await new Promise(r => setTimeout(r, 1000));

    // Verify switch
    const current = await device.shell('settings get secure default_input_method');
    console.log(`   ℹ️ 当前输入法: ${current.trim()}`);
    
    if (!current.includes(ADB_KBD_PKG)) {
        console.warn('   ⚠️ 切换输入法可能失败，请在手机上手动选择 ADB Keyboard');
    }
}

async function inputTextViaADBKeyboard(device, text) {
    console.log(`   ⌨️ [ADBInput] 输入: "${text}"...`);
    
    // Use Base64 to avoid encoding issues with Chinese characters
    const b64 = Buffer.from(text).toString('base64');
    
    // Broadcast Base64 text
    await device.shell(`am broadcast -a ADB_INPUT_B64 --es msg "${b64}"`);
    await new Promise(r => setTimeout(r, 1000));
}

async function main() {
    let device;
    // Define variables in function scope so they are available in all try/catch blocks
    let postTitle = '';
    let postContent = '';
    let mediaFiles = [];
    let postDir = null;

    try {
        console.log('🚀 启动移动端发布器...');
        
        // Parse args for specific device
        // Parse args
        const args = process.argv.slice(2);
        let targetDeviceId = null;
        let deviceAlias = null;
        let contentRoot = null;

        for (let i = 0; i < args.length; i++) {
            if (args[i] === '--device' && args[i+1]) targetDeviceId = args[i+1];
            if (args[i] === '--alias' && args[i+1]) deviceAlias = args[i+1];
            if (args[i] === '--contentRoot' && args[i+1]) contentRoot = args[i+1];
        }

        if (targetDeviceId) {
            console.log(`🔌 尝试连接指定设备: ${targetDeviceId} (Alias: ${deviceAlias || 'None'})...`);
            device = new DeviceManager(targetDeviceId);
        } else {
            device = await DeviceManager.connectFirst();
        }
        
        console.log(`✓ 已连接设备: ${device.deviceId}`);
        
        // --- Dynamic Content Resolution ---
        if (contentRoot && deviceAlias) {
            postDir = path.join(contentRoot, deviceAlias);
            console.log(`📂 正在从以下目录加载素材: ${postDir}`);

            if (!fs.existsSync(postDir)) {
                 throw new Error(`找不到设备 [${deviceAlias}] 的素材文件夹: ${postDir}`);
            }

            // 1. Strict Check: content.txt
            const txtPath = path.join(postDir, 'content.txt');
            if (!fs.existsSync(txtPath)) {
                throw new Error(`❌ 缺少必须的文本文件: ${txtPath} (第一行标题，剩余正文)`);
            }
            
            const txtRaw = fs.readFileSync(txtPath, 'utf-8').trim();
            if (!txtRaw) throw new Error(`❌ content.txt 内容为空!`);
            
            const lines = txtRaw.split('\n');
            postTitle = lines[0].trim();
            postContent = lines.slice(1).join('\n').trim();
            
            console.log(`   📝 标题: ${postTitle}`);
            console.log(`   📝 正文: ${postContent.substring(0, 20)}...`);

            // 2. Strict Check: Media Files
            // Scan root and 'images' subdir
            const validExts = ['.jpg', '.jpeg', '.png', '.mp4'];
            const getAllFiles = (dir) => {
                if (!fs.existsSync(dir)) return [];
                return fs.readdirSync(dir).map(f => path.join(dir, f));
            };

            let candidates = getAllFiles(postDir);
            const subImgDir = path.join(postDir, 'images');
            candidates = candidates.concat(getAllFiles(subImgDir));

            mediaFiles = candidates.filter(f => validExts.includes(path.extname(f).toLowerCase()));
            
            if (mediaFiles.length === 0) {
                throw new Error(`❌ 未找到任何图片或视频素材! (支持格式: ${validExts.join(', ')})`);
            }
            
            console.log(`   📸 找到 ${mediaFiles.length} 个媒体文件`);
        } else {
            // Fallback (or Error if strict mode required, but for safety lets throw if args missing)
            if (!contentRoot && (deviceAlias || targetDeviceId)) { // If device or alias specified, but no contentRoot
                 throw new Error('如果指定了 --alias 或 --device，则必须同时指定 --contentRoot');
            } else if (contentRoot && !deviceAlias) { // If contentRoot specified, but no alias
                 throw new Error('如果指定了 --contentRoot，则必须同时指定 --alias');
            }

             // Original Logic Fallback if no contentRoot/alias provided at all
             console.warn('⚠️ 未指定 --contentRoot 和 --alias，将使用默认硬编码模式 (仅供测试)');
             postTitle = '';
             postContent = '';
             const localImgDir = path.join(__dirname, '../images');
             await fs.ensureDir(localImgDir);
             const files = await fs.readdir(localImgDir);
             const validExts = ['.jpg', '.jpeg', '.png', '.mp4'];
             mediaFiles = files
                .filter(f => validExts.includes(path.extname(f).toLowerCase()))
                .map(f => path.join(localImgDir, f));
        }

        // 确保 ADB Keyboard 准备就绪
        await checkAndInstallADBKeyboard(device);

    } catch (e) {
        console.error(`✗ 初始化失败: ${e.message}`);
        process.exit(1);
    }
    
    try {
        // Step 0: 图片推送
        if (mediaFiles.length > 0) {
            console.log(`📂 正在推送 ${mediaFiles.length} 个媒体文件到手机相册...`);
            const remoteDir = '/sdcard/DCIM/Camera';
            for (const fileFullPath of mediaFiles) {
                const fileName = path.basename(fileFullPath);
                const remotePath = `${remoteDir}/${fileName}`;
                // console.log(`  -> 推送: ${fileName}`);
                await device.pushFile(fileFullPath, remotePath);
                await device.broadcastMediaScan(remotePath);
            }
            console.log('✅ 图片推送完毕');
            await new Promise(r => setTimeout(r, 1000));
        }

        // Step 1: 启动应用
        console.log('📱 正在启动小红书...');
        await device.launchApp('com.xingin.xhs');
        console.log('⏳ 等待应用加载 (5秒)...');
        await new Promise(r => setTimeout(r, 3000));
        
        // Step 2: 寻找发布入口 +
        console.log('🔍 寻找发布入口 (+号)...');
        const parser = new LayoutParser();
        const homeXml = await device.dumpLayout();
        await parser.load(homeXml);
        let publishBtn = parser.findNodeByContentDesc('发布');
        
        if (!publishBtn) {
            console.warn('⚠️ 未找到[发布]按钮，尝试点击屏幕底部中间位置...');
            await device.tap(540, 1850); 
        } else {
            console.log(`✅ 找到发布按钮: center=[${publishBtn.centerX}, ${publishBtn.centerY}]`);
            await device.tap(publishBtn.centerX, publishBtn.centerY);
        }

        console.log('⏳ 等待相册/拍摄页加载 (3秒)...');
        await new Promise(r => setTimeout(r, 3000));

        // Step 3: 切换到 "相册"
        const pickerXml = await device.dumpLayout();
        await parser.load(pickerXml);
        const albumTab = parser.findNodeByText('相册') || parser.findNodeByContentDesc('相册');
        if (albumTab) {
            console.log(`P: 切换到 [相册] Tab...`);
            await device.tap(albumTab.centerX, albumTab.centerY);
            await new Promise(r => setTimeout(r, 1500));
        }

        // Step 4: 选择图片 (Revised Dynamic Grid)
        const count = mediaFiles.length || 1; 
        console.log(`📸 准备选择前 ${count} 张图片...`);

        // 重新获取布局
        const listXmlPath2 = await device.dumpLayout();
        const listXmlContent2 = await fs.readFile(listXmlPath2, 'utf-8');

        // Dynamic Resolution
        let screenWidth = 720; // Default
        let screenHeight = 1280;
        const rootMatch = listXmlContent2.match(/bounds="\[0,0\]\[(\d+),(\d+)\]"/);
        if (rootMatch) {
            screenWidth = parseInt(rootMatch[1]);
            screenHeight = parseInt(rootMatch[2]);
        }
        console.log(`   ℹ️ 屏幕分辨率: ${screenWidth}x${screenHeight}`);

        // Find Image Cells
        const allNodes = listXmlContent2.match(/bounds="\[\d+,\d+\]\[\d+,\d+\]"/g) || [];
        let candidates = [];
        
        for (const bStr of allNodes) {
             const b = LayoutParser.parseBounds(bStr);
             if (b) {
                const w = b.x2 - b.x1;
                const h = b.y2 - b.y1;
                const ratio = w / h;
                
                // Allow 3 or 4 columns
                // Item width should be roughly W/3 or W/4
                const isCorrectWidth = (w > screenWidth/5) && (w < screenWidth/2.5);
                const isSquareish = ratio > 0.8 && ratio < 1.25;
                const isSafeY = b.y1 > (screenHeight * 0.15); // Below header

                if (isCorrectWidth && isSquareish && isSafeY) {
                     candidates.push(b);
                }
             }
        }
        
        // Strict Sort: Y then X
        candidates.sort((a, b) => {
            if (Math.abs(a.y1 - b.y1) > 50) return a.y1 - b.y1;
            return a.x1 - b.x1;
        });

        // Unique
        candidates = candidates.filter((item, index, self) => 
            index === self.findIndex((t) => (Math.abs(t.centerX - item.centerX) < 20 && Math.abs(t.centerY - item.centerY) < 20))
        );
        
        console.log(`   🔍 筛选出 ${candidates.length} 个可能的图片格`);

        for (let i = 0; i < count; i++) {
            if (i < candidates.length) {
                const pic = candidates[i];
                // Tap Top-Right Corner (85% X, 20% Y) to hit the selection circle
                // Adjust tap per platform behavior, safely inside
                const targetX = pic.x1 + (pic.x2 - pic.x1) * 0.8; 
                const targetY = pic.y1 + (pic.y2 - pic.y1) * 0.2;
                
                console.log(`   ✅ [选中] 第 ${i + 1} 张 (Tap: ${Math.floor(targetX)}, ${Math.floor(targetY)})...`);
                await device.tap(Math.floor(targetX), Math.floor(targetY));
                
                // Small random delay
                await new Promise(r => setTimeout(r, 800 + Math.random() * 500));
            }
        }
        
        // Wait for UI to update (Count badge logic etc)
        console.log('⏳ 等待选择状态更新 (2秒)...');
        await new Promise(r => setTimeout(r, 3000));

        // Step 5: 点击 "下一步"
        const afterSelectXml = await device.dumpLayout();
        await parser.load(afterSelectXml);
        
        // Try strict text, then '完成' (sometimes it says 'Done'), then content-desc
        let nextBtn = parser.findNodeByText('下一步') || 
                      parser.findNodeByText('完成') || 
                      parser.findNodeByContentDesc('下一步') ||
                      parser.findNodeByContentDesc('完成');
                      
        if (nextBtn) {
            console.log(`➡️ 点击 [下一步/完成]: center=[${nextBtn.centerX}, ${nextBtn.centerY}]`);
            await device.tap(nextBtn.centerX, nextBtn.centerY);
        } else {
             // Fallback Dynamic: Top Right Corner
             // Usually (Width - 80, 150)
             const fallbackX = screenWidth - 80;
             const fallbackY = 150; 
             console.warn(`⚠️ 未找到 [下一步]，尝试点击右上角 (${fallbackX}, ${fallbackY})...`);
             await device.tap(fallbackX, fallbackY);
        }

        await new Promise(r => setTimeout(r, 3000));
        
        // Step 6: 编辑页 "下一步"
        const editPageXml = await device.dumpLayout();
        await parser.load(editPageXml);
        let nextBtn2 = parser.findNodeByText('下一步') || parser.findNodeByContentDesc('下一步');
        if (nextBtn2) {
            console.log(`➡️ (编辑页) 点击 [下一步]...`);
            await device.tap(nextBtn2.centerX, nextBtn2.centerY);
        } else {
             const fallbackX = screenWidth - 80;
             const fallbackY = 150;
             console.warn(`⚠️ 未找到 编辑页[下一步]，点击右上角 (${fallbackX}, ${fallbackY})...`);
             await device.tap(fallbackX, fallbackY);
        }

        console.log('📝 等待发布页...');
        await new Promise(r => setTimeout(r, 4000));

        // Step 8: 输入标题 (Dynamic)
        console.log('📝 寻找输入框 (Dynamic Detect)...');
        const publishXml = await device.dumpLayout();
        await parser.load(publishXml);
        
        // Strategy: Key `EditText` inputs
        // 1. By Text Hint
        let titleNode = parser.findNodeByText('填写标题') || parser.findNodeByText('添加标题');
        let contentNode = parser.findNodeByText('添加正文') || parser.findNodeByText('说点什么');

        // 2. By Class + Sort (Robust fallback)
        if (!titleNode || !contentNode) {
             console.log('   ⚠️ 文字匹配失败，尝试通过 EditText 类位置推断...');
             const raw = await fs.readFile(publishXml, 'utf-8');
             const matches = raw.match(/class="android.widget.EditText"[^>]+bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g) || [];
             let inputs = [];
             for (const m of matches) {
                 const bMatch = m.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
                 if (bMatch) {
                     inputs.push({
                         centerX: (parseInt(bMatch[1]) + parseInt(bMatch[3])) / 2,
                         centerY: (parseInt(bMatch[2]) + parseInt(bMatch[4])) / 2,
                         y1: parseInt(bMatch[2])
                     });
                 }
             }
             inputs.sort((a,b) => a.y1 - b.y1);
             if (inputs.length > 0) titleNode = inputs[0];
             if (inputs.length > 1) contentNode = inputs[1];
        }

// Helper to clear text
async function clearInput(device) {
    console.log('   🧹 [Clear] 尝试清除已有文本...');
    // 1. Try ADB Keyboard Clear Broadcast
    await device.shell(`am broadcast -a ADB_CLEAR_TEXT`);
    await new Promise(r => setTimeout(r, 500));
    
    // 2. Fallback: Send Delete keys (just in case)
    // Move to end
    await device.shell('input keyevent 123'); // MOVE_END
    // Delete 20 chars
    for(let i=0; i<5; i++) {
        await device.shell('input keyevent 67 67 67 67 67'); // Batch deletes
    }
}

async function main() {
    let device;
    try {
        // ... (Previous setup code remains same) ...
        // We skip lines 1-278 for brevity in this replacement block, 
        // focusing on the input and publish section which ends naturally.
        // Wait, I need to match the context from `await inputTextViaADBKeyboard...`
        
        // Let's assume we are inside the input logic where Title is being handled.
    } catch (e) {
        // ...
    }
}
// Since I cannot replace the whole file easily without context, I will replace the input section and publish section.
// The user has cursor at 327.

// Let's replace the Input and Publish blocks.

        // Input Actions
        if (titleNode) {
            console.log(`📝 输入标题 (Focus: ${Math.floor(titleNode.centerX)}, ${Math.floor(titleNode.centerY)})...`);
            await device.tap(titleNode.centerX, titleNode.centerY);
            await new Promise(r => setTimeout(r, 500));
            // Double tap to ensure focus
            await device.tap(titleNode.centerX, titleNode.centerY);
            await new Promise(r => setTimeout(r, 1000));
            
            // CLEAR existing text (Fix for auto-filled title)
            await clearInput(device);
            
            await inputTextViaADBKeyboard(device, postTitle); // USE DYNAMIC TITLE
        } else {
            console.error('❌ 未找到标题输入框!');
        }

        await new Promise(r => setTimeout(r, 1000));

        if (contentNode) {
            console.log(`📝 输入正文 (Focus: ${Math.floor(contentNode.centerX)}, ${Math.floor(contentNode.centerY)})...`);
            await device.tap(contentNode.centerX, contentNode.centerY);
            await new Promise(r => setTimeout(r, 1000));
            
            await inputTextViaADBKeyboard(device, postContent); // USE DYNAMIC CONTENT
        } else {
             console.error('❌ 未找到正文输入框!');
             // Fallback for content
             if (titleNode) {
                 await device.tap(titleNode.centerX, titleNode.centerY + 250); 
                 await inputTextViaADBKeyboard(device, postContent);
             }
        }

        await new Promise(r => setTimeout(r, 3000));
        
        // Step 10: 发布
        console.log('🚀 准备发布...');
        const finalXml = await device.dumpLayout();
        // await parser.load(finalXml); // We will parse raw for better control
        const finalRaw = await fs.readFile(finalXml, 'utf-8');
        
        // Strategy: Find node with text="发布" or content-desc="发布"
        // Regex to capture bounds
        // Match: text="发布" or content-desc="发布" or text="发布笔记"
        const pubMatches = finalRaw.match(/(?:text|content-desc)="发布(?:笔记)?"[^>]+bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g) || [];
        
        let targetBtn = null;
        
        for (const m of pubMatches) {
            const bMatch = m.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
            if (bMatch) {
                const x1 = parseInt(bMatch[1]);
                const y1 = parseInt(bMatch[2]);
                const x2 = parseInt(bMatch[3]);
                const y2 = parseInt(bMatch[4]);
                const centerX = (x1 + x2) / 2;
                const centerY = (y1 + y2) / 2;
                
                // Analyze Position
                // Top-Right Button ("发布"): x > W/2 and y < H/5
                const isTopRight = (centerX > screenWidth * 0.6) && (centerY < screenHeight * 0.15);
                
                // Bottom Button ("发布笔记"): y > H * 0.8
                const isBottom = (centerY > screenHeight * 0.8);
                
                console.log(`   ❓ 候选按钮: Pos=[${Math.floor(centerX)}, ${Math.floor(centerY)}] TopRight=${isTopRight} Bottom=${isBottom}`);
                
                if (isTopRight || isBottom) {
                    targetBtn = { centerX, centerY };
                    break; // Found a valid one
                }
            }
        }
        
        if (targetBtn) {
            console.log(`✅ 识别到发布按钮，点击 ([${Math.floor(targetBtn.centerX)}, ${Math.floor(targetBtn.centerY)}])...`);
             await device.tap(targetBtn.centerX, targetBtn.centerY);
        } else {
            console.warn('⚠️ 未识别到有效的[发布]按钮，执行坐标点击策略...');
            // User screenshot shows Red Button at Top Right.
            // Coordinates estimation: 
            // X: 720 * 0.9 = 648
            // Y: 1612 * 0.05 + 20 (status bar offset) approx 100-150
            const fallbackX = Math.floor(screenWidth * 0.92); // More to the right
            const fallbackY = Math.floor(screenHeight * 0.07); // Approx header center
            
            console.log(`   📍 盲点右上角 (${fallbackX}, ${fallbackY})...`);
             await device.tap(fallbackX, fallbackY);
        }

        // Cleanup Dump Files
        console.log('🧹 正在清理临时文件...');
        const outputDir = path.join(process.cwd(), 'output');
        try {
            if (await fs.pathExists(outputDir)) {
                await fs.emptyDir(outputDir);
                console.log('✅ 临时文件已清除');
            }
        } catch (cleanupErr) {
            console.warn('⚠️ 清理临时文件失败:', cleanupErr.message);
        }

    } catch (err) {
        console.error('❌ 运行时错误:', err);
    }
}

if (require.main === module) {
    main().catch(err => {
        console.error('Unhandled Error:', err);
        process.exit(1);
    });
}
