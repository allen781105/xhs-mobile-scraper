# XHS Mobile Automation (小红书移动端自动化工具)

这是一个基于 ADB (Android Debug Bridge) 和 Node.js 开发的安卓端小红书自动化工具。它能够模拟用户操作，实现自动采集数据和自动发布笔记的功能，并提供了一个简易的 Web 控制台进行管理。

## 🚀 功能特性

*   **🔍 自动采集 (Scraper)**
    *   自动启动小红书 APP。
    *   智能识别商品/笔记列表。
    *   自动进入详情页，通过“分享 -> 复制链接”的方式提取数据。
    *   支持自动翻页采集。
*   **✍️ 自动发布 (Publisher)**
    *   支持批量发布图文笔记。
    *   自动将素材（图片/视频）推送到手机相册。
    *   自动填写标题、正文。
    *   使用 ADB Keyboard 解决中文输入问题。
*   **🖥️ Web 控制台**
    *   可视化的设备管理界面。
    *   实时查看设备屏幕镜像。
    *   一键启动采集或发布任务。

## � 效果演示

<!-- 请将截图文件放入 assets 文件夹，并将下方文件名修改为您实际的图片名 -->
![Web控制台截图](assets/demo.png)

## �🛠️ 环境准备

在开始之前，请确保您的开发环境满足以下要求：

1.  **Node.js**: 已安装 Node.js (建议 v14+)。
2.  **ADB 环境**: 系统已配置 `adb` 环境变量，在终端运行 `adb devices` 能正常识别设备。
3.  **Android 设备**:
    *   物理真机。
    *   **开启 USB 调试模式**。
    *   已安装小红书 APP 并登录账号。

## 📦 安装说明

1.  克隆项目到本地：
    ```bash
    git clone https://github.com/allen781105/xhs-mobile-scraper.git
    cd xhs-mobile-scraper
    ```

2.  安装依赖：
    ```bash
    npm install
    ```

3.  (可选) 检查 `ADBKeyBoard.apk`：
    项目根目录下包含 `ADBKeyBoard.apk`，发布器运行时候会自动安装到手机，用于支持自动化输入中文。

## 🎮 使用指南

### 方式一：Web 控制台 (推荐)

启动可视化 Web 界面，方便管理多个设备和任务。
需提前配置发布资料文件夹，文件夹内需包含设备别名文件夹，设备别名文件夹内需包含 `content.txt` (第一行标题，其余正文) 和图片文件。
在页面配置设备别名，与文件夹名称对应。

```bash
npm run web
```
*   启动后浏览器会自动打开 `http://localhost:3000`。
*   您可以在界面上看到已连接的设备，并分配发布任务。

### 方式二：命令行工具

#### 1. 启动采集器

采集博主主页的笔记链接。

```bash
npm start
```
*   **注意**: 启动后，请确保手机停留在【博主主页 -> 笔记/商品】列表页面，脚本会自动识别并抓取。
*   数据将保存至 `scraped_products.json`。

#### 2. 启动发布器

自动发布一条笔记。

```bash
npm run publish-post
```
*   默认模式：使用项目 `images/` 目录下的素材进行测试发布。
*   指定素材模式：
    ```bash
    # 指定素材根目录和设备别名
    node src/publisher.js --contentRoot "/你的/素材/目录" --alias "设备别名"
    ```
    *   目录结构要求：`contentRoot/设备别名/` 下需包含 `content.txt` (第一行标题，其余正文) 和图片文件。

## 📂 项目结构

```
.
├── src/
│   ├── adb/            # ADB 封装类 (DeviceManager)
│   ├── parser/         # 页面布局解析 (XML Parser)
│   ├── web/            # Web 控制台服务器及前端
│   ├── index.js        # 采集器入口
│   └── publisher.js    # 发布器入口
├── images/             # 默认测试素材目录
├── ADBKeyBoard.apk     # 输入法安装包
├── package.json
└── README.md
```

## ⚠️ 免责声明

本项目仅供学习和研究 ADB 自动化技术使用。请勿用于发送垃圾信息或进行任何违反平台规则的操作。使用者需自行承担因使用本工具而产生的一切法律后果和平台风险。
