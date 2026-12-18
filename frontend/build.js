// Copies the web UI into www/, the folder the Android and desktop apps package.
const fs = require('node:fs');
const path = require('node:path');

const destDir = path.join(__dirname, 'www');

for (const file of fs.readdirSync(__dirname)) {
    if (file.endsWith('.html')) {
        fs.cpSync(path.join(__dirname, file), path.join(destDir, file));
    }
}
for (const folder of ['css', 'fonts', 'js']) {
    fs.cpSync(path.join(__dirname, folder), path.join(destDir, folder), { recursive: true });
}

console.log('Build completed: files copied to www/');
