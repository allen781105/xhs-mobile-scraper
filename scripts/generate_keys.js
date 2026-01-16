const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// 生成各种格式的密钥对
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: {
    type: 'pkcs1', // "Public Key Cryptography Standards #1"
    format: 'pem'  // Most common formatting choice
  },
  privateKeyEncoding: {
    type: 'pkcs1', // "Public Key Cryptography Standards #1"
    format: 'pem'
  }
});

// 输出路径
const outDir = path.join(__dirname, '..');
const privatePath = path.join(outDir, 'private.pem');
const publicPath = path.join(outDir, 'public.pem');

// 保存文件
fs.writeFileSync(privatePath, privateKey);
fs.writeFileSync(publicPath, publicKey);

console.log('✅ 密钥对生成成功！(RSA 2048 bit)');
console.log('---------------------------------------------------');
console.log(`🔒 私钥 (仅管理员持有): ${privatePath}`);
console.log(`🔑 公钥 (内置到软件):   ${publicPath}`);
console.log('---------------------------------------------------');
console.log('⚠️  请务必将 private.pem 妥善保管，不要泄露！');
