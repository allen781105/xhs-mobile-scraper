const DeviceManager = require('./adb/device');
const path = require('path');

async function main() {
    console.log('🔍 正在抓取当前屏幕布局...');
    
    try {
        const device = await DeviceManager.connectFirst();
        console.log(`✓ 已连接设备: ${device.deviceId}`);

        const xmlPath = await device.dumpLayout();
        console.log(`\n📄 XML已保存: ${xmlPath}`);
        console.log('请查看该文件以分析 UI 结构。');

    } catch (e) {
        console.error('FAIL:', e);
    }
}

main();
