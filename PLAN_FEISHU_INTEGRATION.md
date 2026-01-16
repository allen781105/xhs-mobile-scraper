# 小红书多机自动化 v2.0：飞书多维表格集成方案

## 1. 核心目标
将发布内容的来源从本地硬编码改为**飞书多维表格 (Feishu Base)**，实现数据驱动的批量自动化发布。

## 2. 系统架构

```mermaid
graph TD
    A[飞书多维表格] --> |API 读取| B[Node.js 中控服务 (server.js)]
    B --> |1. 获取待发布记录| C{记录分配逻辑}
    C --> |匹配设备别名| D[任务队列]
    
    D --> |分发| E[设备A (Google Pixel)]
    D --> |分发| F[设备B (Huawei P40)]
    
    subgraph "执行单元 (每台设备)"
        G[下载 OSS 图片到本地临时目录]
        H[执行 publisher.js --config task.json]
        I[ADB 推送图片 & 操作手机发布]
        J[清理临时文件]
    end
    
    E --> G
    F --> G
    
    I --> |回写状态| B
    B --> |更新多维表格状态| A
```

## 3. 关键改动点

### A. 飞书 API 对接 (Server 端)
需要集成的飞书 API：
1.  **List Records**: 获取特定 View 下（比如 "待发布" 视图）的所有记录。
2.  **Download Media**: 如果飞书附件链接有鉴权，需通过 API 下载素材；若为公开 OSS 链接则直接下载。
3.  **Update Record**: 发布完成后，将状态字段改为 "已发布"，并回写发布时间。

**数据结构示例 (飞书记录):**
| 字段名 | 示例值 |
| :--- | :--- |
| 标题 | 2024最火美甲款式 |
| 正文 | 集美们快冲，这也太显白了吧... |
| 图片 (附件/甚至文本链接) | `https://oss-cn-beijing.../1.jpg`, `.../2.jpg` |
| 指定设备 (文本/单选) | 直播间主机 |
| 计划日期 | 2024-05-20 |
| 状态 | 待发布 |

### B. 图片下载模块 (Publisher 端)
由于 ADB 只能推送本地文件，脚本必须新增一个 **预处理 (Pre-process)** 流程。

**伪代码逻辑：**
```javascript
// publisher.js 改造思路

async function downloadImages(imageUrls) {
    const tempDir = path.join(__dirname, 'temp', Date.now().toString());
    fs.ensureDirSync(tempDir);
    
    const localPaths = [];
    for (const url of imageUrls) {
        const filePath = path.join(tempDir, `img_${Math.random()}.jpg`);
        const response = await axios({
            url,
            method: 'GET',
            responseType: 'stream'
        });
        // 写入硬盘
        await pipeline(response.data, fs.createWriteStream(filePath));
        localPaths.push(filePath);
    }
    return { tempDir, localPaths };
}

// 主流程
const { tempDir, localPaths } = await downloadImages(config.images);

try {
    // 原有的 ADB 推送逻辑，但使用 localPaths
    await device.pushFiles(localPaths);
    // ... 执行发布自动化 ...
} finally {
    // 无论成功失败，最后必须清理垃圾
    fs.removeSync(tempDir);
}
```

### C. 命令行参数改造
`publisher.js` 将不再接收单一参数，而是接收一个 **JSON 配置对象**（通过 Base64 编码传递，或临时文件路径）。

**调用方式变更：**
*   **之前**：`node publisher.js --device 12345`
*   **之后**：`node publisher.js --device 12345 --payload '{"title":"...","content":"...","images":["http..."]}'`

## 4. 需要安装的依赖
后续实施时，请在 `xhs-mobile-scraper` 目录下安装：
*   `axios`: 用于下载图片。
*   `@larksuiteoapi/node-sdk`: 飞书官方 SDK（可选，或者直接用 axios 调 API）。

## 5. 潜在挑战与解决方案
1.  **图片格式问题**：飞书里的图片可能是 HEIC 或特殊格式，小红书可能不支持。
    *   *解法*：使用 `sharp` 库在下载后统一转码为 JPG。
2.  **网络超时**：多台设备同时下载大图可能拥塞。
    *   *解法*：在 Server 端可以实现简单的下载限流队列。
3.  **设备别名匹配**：
    *   确保飞书里的“指定设备”字段内容，与我们 `device_config.json` 里设定的别名完全一致（推荐使用下拉选项限制输入）。

---
*Created by Antigravity*
