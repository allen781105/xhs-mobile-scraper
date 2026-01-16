const DeviceManager = require('./adb/device');
const LayoutParser = require('./parser/layout');
const fs = require('fs-extra');
const path = require('path');

async function main() {
    console.log('🚀 启动移动端采集器...');

    // 1. 连接设备
    let device;
    try {
        device = await DeviceManager.connectFirst();
        console.log(`✓ 已连接设备: ${device.deviceId}`);
    } catch (e) {
        console.error(`✗ 连接失败: ${e.message}`);
        console.log('请确保模拟器已启动，并且 adb devices 能看到设备');
        process.exit(1);
    }

    // 2. 循环采集
    const allItems = [];
    const maxPages = 2; // 只采2页主要测试流程
    const parser = new LayoutParser();
    try {
        // 1. 启动应用 (Systematic Step 1)
        console.log('📱 正在启动小红书...');
        await device.launchApp('com.xingin.xhs');
        await new Promise(r => setTimeout(r, 6000)); // 等待冷启动

        console.log('⏳ 请确保手机处于【博主主页 -> 商品】列表页面...');
        console.log('   (目前脚本假设已到达商品列表，未来可增加自动搜索入口)');
        await new Promise(r => setTimeout(r, 3000));

        for (let i = 0; i < maxPages; i++) {
            console.log(`\n📄 正在采集第 ${i + 1} 页...`);
            
            // --- 容错：防止已经在详情页 ---
            await ensureBackToList(device, parser);

            // Dump XML
            const xmlPath = await device.dumpLayout();
            console.log(`  XML已保存: ${path.basename(xmlPath)}`);

            await parser.load(xmlPath);
            const products = parser.parseProductList();
            
            console.log(`  解析到 ${products.length} 个商品，准备逐个获取链接...`);

            for (const item of products) {
                console.log(`  > 处理: ${item.title.substring(0, 15)}...`);
                
                // 1. 进入详情
                const bounds = LayoutParser.parseBounds(item.bounds);
                if (!bounds) continue;
                
                console.log('    👆 进入详情页...');
                await device.tap(bounds.centerX, bounds.centerY);
                await new Promise(r => setTimeout(r, 4000));

                // 2. 动态寻找并点击分享
                // 重新 dump 详情页
                const detailXml = await device.dumpLayout();
                await parser.load(detailXml);
                
                // 优先找 content-desc="分享"，其次找右上角区域
                let shareBtn = parser.findNodeByContentDesc('分享');
                if (!shareBtn) shareBtn = parser.findNodeByContentDesc('更多'); // 有时是“更多”
                
                if (shareBtn) {
                     console.log(`    ↗️ 点击分享按钮 ([${shareBtn.centerX}, ${shareBtn.centerY}])...`);
                     await device.tap(shareBtn.centerX, shareBtn.centerY);
                } else {
                     // 降级方案：还是点右上角，但记录日志
                     console.warn('    ⚠️ 未找到分享按钮，尝试点击固定坐标(1000, 170)...');
                     await device.tap(1000, 170);
                }
                await new Promise(r => setTimeout(r, 1500)); 

                // 3. 动态寻找并点击“复制链接”
                const menuXml = await device.dumpLayout();
                await parser.load(menuXml);
                
                let copyBtn = parser.findNodeByText('复制链接') || parser.findNodeByText('复制');
                if (copyBtn) {
                    console.log(`    🔗 点击复制链接 ([${copyBtn.centerX}, ${copyBtn.centerY}])...`);
                    await device.tap(copyBtn.centerX, copyBtn.centerY);
                } else {
                    console.warn('    ⚠️ 未找到复制按钮，尝试点击固定坐标(135, 2014)...');
                    await device.tap(135, 2014); // 降级
                }
                await new Promise(r => setTimeout(r, 1000));

                // 4. 动态寻找并点击搜索 (用于粘贴)
                // 通常详情页顶部有搜索按钮
                // 注意：这里需要点击顶部的搜索图标进入搜索页
                // 我们重新 dump 详情页 (或者是之前的 detailXml，但最好重新 dump 确认状态)
                // 搜索按钮通常 content-desc="搜索"
               
                // 特殊逻辑：现在的 APP 界面可能已经变了，需要确保还在详情页
                // 如果刚才点了复制链接，通常 Toast 提示后还在详情页
                // 我们找顶部的搜索按钮
                const currentXml = await device.dumpLayout();
                await parser.load(currentXml);
                
                let searchBtn = parser.findNodeByContentDesc('搜索');
                if (!searchBtn) {
                    // 有些页面显示的是搜索框 EditText
                     searchBtn = parser.findNodeByText('搜索');
                }

                if (searchBtn) {
                     console.log(`    🔍 点击搜索 ([${searchBtn.centerX}, ${searchBtn.centerY}])...`);
                     await device.tap(searchBtn.centerX, searchBtn.centerY);
                } else {
                     console.warn('    ⚠️ 未找到搜索入口，尝试点击固定坐标(774, 174)...');
                     await device.tap(774, 174);
                }
                await new Promise(r => setTimeout(r, 2000));

                console.log('    📋 执行粘贴...');
                await device.paste();
                await new Promise(r => setTimeout(r, 1000));

                // 提取链接
                const searchPageXml = await device.dumpLayout();
                await parser.load(searchPageXml);
                let link = parser.parseSearchInputText();
                const linkMatch = link.match(/(http[s]?:\/\/[^\s]+)/);
                if (linkMatch) {
                    link = linkMatch[0];
                    console.log(`    ✅ 获取链接: ${link.substring(0, 40)}...`);
                    item.link = link;
                } else {
                    console.warn('    ⚠️ 未能提取有效链接');
                }

                // 回退
                console.log('    🔙 准备返回列表...');
                await device.back(); 
                await new Promise(r => setTimeout(r, 800));
                await device.back(); 
                await new Promise(r => setTimeout(r, 1000));
                
                // 确保回到列表
                await ensureBackToList(device, parser);
            }

            // 翻页
            // 翻页后
            console.log('  👆 正在翻页(慢速)...');
            await device.scrollUp(); // 使用默认的温和滑动参数
            
            // 等待加载
            await new Promise(r => setTimeout(r, 4000));
            
            // 调试：翻页后立即抓取
            const postScrollXml = await device.dumpLayout();
            console.log(`  [调试] 翻页后页面结构已保存: ${path.basename(postScrollXml)}`);
        }
    } catch (err) {
        console.error('❌ 发生严重错误:', err);
    }

    console.log(`\n🎉 采集结束，共收集 ${allItems.length} 条数据`);
    // 保存
    const outputPath = path.join(__dirname, '../scraped_products.json');
    await fs.writeJson(outputPath, allItems, { spaces: 2 });
    console.log(`💾 数据已完整保存: ${outputPath}`);
}

/**
 * 智能回退直到回到列表页
 */
async function ensureBackToList(device, parser) {
    let attempts = 0;
    while (attempts < 5) {
        attempts++;
        
        // 1. 获取当前状态
        const xmlPath = await device.dumpLayout();
        const xml = await fs.readFile(xmlPath, 'utf-8');
        
        // 2. 判断特征
        const isDetailPage = xml.includes('立即购买') || xml.includes('加入购物车') || xml.includes('店铺');
        const isListPage = !isDetailPage && (xml.includes('综合') || xml.includes('销量') || xml.includes('筛选')); // 列表页通常有排序栏
        // 也可以简单用排除法：只要还在详情页，就退
        
        if (isDetailPage) {
            console.log('      [状态] 仍在详情页/菜单，执行后退');
            await device.back();
            await new Promise(r => setTimeout(r, 1500));
        } else {
            console.log('      [状态] 已退出详情页 (假设回到列表)');
            break;
        }
    }
}

main().catch(console.error);
