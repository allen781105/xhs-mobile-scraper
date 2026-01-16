# 小红书移动端自动化：Electron 打包与商业化授权方案

## 1. 核心目标
将目前的 Node.js 脚本 (`xhs-mobile-scraper`) 封装为一个**商业级桌面软件**，要求：
1.  **跨平台运行**：一套代码，同时打包出 macOS (`.dmg`) 和 Windows (`.exe`) 安装包。
2.  **环境内置**：用户无需配置 Node.js、ADB、Java 环境，安装即用。
3.  **授权保护**：实现基于机器码 (Machine ID) 的激活码验证机制，防止软件被随意拷贝使用。

## 2. 架构演进

### 当前架构 (Web Server)
`Node.js (Server)` <--> `Browser (UI)`

### 目标架构 (Electron)
```mermaid
graph TD
    A[Electron Main Process] --> |管理窗口 & IPC| B[Electron Renderer Process (UI)]
    A --> |Node spawn| C[ADB Server (内置)]
    A --> |Node spawn| D[Scrcpy (内置)]
    A --> |验证| E[授权模块 (License)]
    
    subgraph "Vendor 资源目录"
       F[win32/adb.exe]
       G[win32/scrcpy.exe]
       H[mac/adb]
    end
    
    C -.-> F
    D -.-> G
```

## 3. Windows 环境适配 (难点与对策)

### A. 内置二进制文件 (Vendor Strategy)
Windows 用户最大的痛点是配环境。我们必须把所有依赖都打进安装包。
*   **实施方案**：
    1.  建立 `resources/vendor` 目录。
    2.  下载 `platform-tools-windows.zip` (含 adb.exe) 解压入 `resources/vendor/win32/adb/`。
    3.  下载 `scrcpy-win64.zip` 解压入 `resources/vendor/win32/scrcpy/`。
    4.  在代码中 (`DeviceManager.js`) 动态判断系统：
        ```javascript
        const isWin = process.platform === 'win32';
        const adbPath = isWin 
            ? path.join(process.resourcesPath, 'vendor/win32/adb/adb.exe') 
            : '/usr/local/bin/adb'; // Mac 依然建议调系统命令或也内置
        ```

### B. Windows 路径与编码
*   Windows 路径使用反斜杠 `\`，且可能包含空格（如 `Program Files`）。
*   **对策**：所有路径拼接必须使用 `path.join()`，所有 shell 命令中的路径必须用双引号包裹 `"${path}"`。

## 4. 授权验证系统 (Licensing - RSA 非对称加密)

### A. 原理 (Asymmetric)
*   **私钥 (Private Key)**：管理员持有，用于生成激活码 (签名)。
*   **公钥 (Public Key)**：内置在软件中，用于验证激活码。
*   **流程**：`Sign(MachineID, PrivateKey)` -> `激活码` -> `Verify(激活码, MachineID, PublicKey)`

### B. 验证流程
1.  **启动检查 (Silent Check)**：
    *   读取本地存储 (`electron-store`) 的激活码。
    *   **持久化机制**：激活码保存在 `%APPDATA%`，卸载重装不丢失（除非格式化）。
2.  **校验逻辑**：
    *   获取当前 `MachineID`。
    *   使用内置 `PUBLIC_KEY` 验证激活码是否由管理员的 `PRIVATE_KEY` 签名生成。
    *   **失败**：全屏拦截。
    *   **成功**：进入主界面。

### C. 客户端代码实现 (验证端)
需要引入 `node-machine-id` 和 `crypto`。

```javascript
// pseudocode
import { machineIdSync } from 'node-machine-id';
import crypto from 'crypto';

const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA...
-----END PUBLIC KEY-----`;

function checkLicense() {
    const hwid = machineIdSync();
    const savedLicense = store.get('license'); // 这是 Base64 格式的签名
    
    if (!savedLicense) return false;

    try {
        const isValid = crypto.verify(
            "sha256",
            Buffer.from(hwid),
            {
                key: PUBLIC_KEY,
                padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
            },
            Buffer.from(savedLicense, 'base64')
        );
        return isValid;
    } catch (e) {
        return false;
    }
}
```

### D. 管理员发卡器 (Admin Key Generator - 签发端)
这是您私有的工具，严禁泄露 `private.key`。

```javascript
const crypto = require('crypto');
const fs = require('fs');

// 您的私钥 (保存好!)
const PRIVATE_KEY = fs.readFileSync('private.pem', 'utf8');

function generateLicense(machineId) {
    const signature = crypto.sign(
        "sha256",
        Buffer.from(machineId),
        {
            key: PRIVATE_KEY,
            padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
        }
    );
    // 生成给用户的激活码 (Base64字符串)
    return signature.toString('base64');
}
```

## 5. 打包工具链
我们将使用 **Electron Builder** 进行打包。
*   它支持从 Mac 电脑构建 Windows 安装包 (通过 `wine`，但不推荐，建议在 Windows 虚拟机里打 Windows 包)。
*   它支持 `extraResources` 配置，能把我们的 `vendor` 文件夹原封不动地塞进安装包里。

## 6. 实施步骤

1.  **项目初始化**：在 `xhs-mobile-scraper` 里安装 `electron`, `electron-builder`。
2.  **入口改造**：新建 `main.js` (Electron 主进程)，将现在的 `server.js` 逻辑迁移进去（或者让 Electron 直接启动 express server，但这有点怪，建议改为 IPC 通信）。
3.  **UI 迁移**：把 `index.html` 改为 Electron 的 Renderer 进程。
4.  **授权开发**：开发登录锁屏界面和 Key 校验逻辑。
5.  **资源集成**：下载并放置 Windows 版 ADB/Scrcpy。
6.  **打包验证**：运行 `electron-builder --win --mac`。

---
*Created by Antigravity*
