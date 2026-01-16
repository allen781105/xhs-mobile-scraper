const cheerio = require('cheerio');
const fs = require('fs-extra');

class LayoutParser {
    constructor() {
        this.$ = null;
    }

    /**
     * 解析 XML 文件
     * @param {string} xmlPath 
     */
    async load(xmlPath) {
        const xml = await fs.readFile(xmlPath, 'utf-8');
        this.$ = cheerio.load(xml, { xmlMode: true });
    }

    /**
     * 解析商品列表 (针对小红书混导代码优化)
     * 策略：
     * 1. 找到所有包含 '¥' 的价格节点
     * 2. 向上追溯到公共容器 (通常是 FrameLayout)
     * 3. 在容器内查找标题 (通常是字数最多的文本节点)
     * 4. 提取其他元数据 (销量等)
     */
    parseProductList() {
        const products = [];
        const $ = this.$;
        if (!$) return [];

        // 查找所有价格节点 (特征: text 以 ¥ 开头)
        // 注意：有时价格和销量会合并，如 '¥98已售362'
        const priceNodes = $('node[text^="¥"]');

        priceNodes.each((i, el) => {
            try {
                const priceText = $(el).attr('text');
                
                // 向上寻找父级容器 (一般往上找 3-5 层能覆盖整个卡片)
                // 我们通过寻找包含 "Title" 的兄弟节点来确定容器边界
                let cardNode = $(el).parent();
                let title = '';
                let foundTitle = false;

                // 尝试向上遍历 6 层
                for (let k = 0; k < 6; k++) {
                    // 在当前层级下查找可能是标题的文本节点
                    // 标题特征：文本长度 > 4，且不是价格
                    const potentialTitles = cardNode.find('node[text]');
                    potentialTitles.each((j, tNode) => {
                        const tText = $(tNode).attr('text') || '';
                        // 排除价格自身和一些短标签
                        if (tText.includes('¥') || tText.length < 4 || tText.includes('已售') || tText.includes('好评')) return;
                        
                        // 假设最长的文本是标题
                        if (tText.length > title.length) {
                             title = tText;
                             foundTitle = true;
                        }
                    });

                    if (foundTitle && title.length > 5) break; // 找到足够长的标题就停止
                    cardNode = cardNode.parent();
                }

                if (title) {
                    // 解析销量 (如果价格文本里包含 '已售')
                    let soldCount = '';
                    if (priceText.includes('已售')) {
                        soldCount = priceText.split('已售')[1];
                    } else {
                        // 尝试在卡片内找 "已售" 节点
                        const soldNode = cardNode.find('node[text*="已售"]');
                        if (soldNode.length > 0) {
                            soldCount = soldNode.attr('text').replace('已售', '').replace('¥', ''); // 清理一下
                        }
                    }

                    // 获取边界坐标，未来可用于截图
                    const bounds = cardNode.attr('bounds'); 

                    products.push({
                        title: title,
                        price: priceText.split('已售')[0], // 简单的价格提取
                        soldCount: soldCount,
                        bounds: bounds
                    });
                }
            } catch (err) {
                console.error('Error parsing item:', err);
            }
        });

        // 去重
        const uniqueProducts = [];
        const seen = new Set();
        products.forEach(p => {
            const key = p.title + p.price;
            if (!seen.has(key)) {
                seen.add(key);
                uniqueProducts.push(p);
            }
        });

        return uniqueProducts;
    }

    /**
     * 解析搜索框内的文本 (用于获取粘贴的链接)
     */
    parseSearchInputText() {
        const $ = this.$;
        if (!$) return '';
        
        // 搜索框通常是 EditText，且有内容
        // 我们找字数最多的 EditText
        const editTexts = $('node[class$="EditText"]');
        let maxLen = 0;
        let bestText = '';
        
        editTexts.each((i, el) => {
            const text = $(el).attr('text') || '';
            if (text.length > maxLen) {
                maxLen = text.length;
                bestText = text;
            }
        });
        
        return bestText;
    }

    /**
     * 判断当前是否在商品详情页
     */
    isProductDetailPage() {
        const text = this.$.text();
        return text.includes('立即购买') || text.includes('加入购物车') || text.includes('店铺') || text.includes('说点什么');
    }

    /**
     * 判断分享菜单是否打开
     */
    isShareSheetOpen() {
        const text = this.$.text();
        return text.includes('复制链接') || text.includes('口令');
    }

    /**
     * 判断是否在搜索页
     */
    isSearchPage() {
        // 搜索页特征：搜索历史、发现想要、搜索框
        const text = this.$.text();
        return text.includes('搜索历史') || text.includes('猜你想搜') || this.$('node[class$="EditText"]').length > 0;
    }

    static parseBounds(boundsStr) {
        // [x1,y1][x2,y2]
        try {
            const matches = boundsStr.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
            if (matches) {
                return {
                    x1: parseInt(matches[1]),
                    y1: parseInt(matches[2]),
                    x2: parseInt(matches[3]),
                    y2: parseInt(matches[4]),
                    centerX: (parseInt(matches[1]) + parseInt(matches[3])) / 2,
                    centerY: (parseInt(matches[2]) + parseInt(matches[4])) / 2
                };
            }
        } catch (e) {
            return null;
        }
        return null;
    }

    /**
     * 根据文本查找节点坐标
     * @param {string} text 完整或部分文本
     */
    findNodeByText(text) {
        const $ = this.$;
        if (!$) return null;
        // 模糊匹配
        const node = $(`node[text*="${text}"]`).first();
        if (node.length > 0) {
            return LayoutParser.parseBounds(node.attr('bounds'));
        }
        return null;
    }

    /**
     * 根据 Content-Desc 查找节点坐标
     * @param {string} desc
     */
    findNodeByContentDesc(desc) {
        const $ = this.$;
        if (!$) return null;
        const node = $(`node[content-desc*="${desc}"]`).first();
        if (node.length > 0) {
            return LayoutParser.parseBounds(node.attr('bounds'));
        }
        return null;
    }
}

module.exports = LayoutParser;
