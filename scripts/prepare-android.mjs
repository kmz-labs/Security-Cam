import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { ICON_BACKGROUND, keyOutIconBackground } from './icon-foreground.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const androidDir = path.join(root, 'android');
const capBin = path.join(
  root,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'cap.cmd' : 'cap',
);
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));

if (!existsSync(androidDir)) {
  execFileSync(capBin, ['add', 'android'], { cwd: root, stdio: 'inherit' });
}

const manifestPath = path.join(
  androidDir,
  'app',
  'src',
  'main',
  'AndroidManifest.xml',
);
let manifest = await readFile(manifestPath, 'utf8');

const permissions = [
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.WAKE_LOCK',
  'android.permission.VIBRATE',
];
for (const permission of permissions) {
  if (!manifest.includes(permission)) {
    manifest = manifest.replace(
      '</manifest>',
      `    <uses-permission android:name="${permission}" />\n</manifest>`,
    );
  }
}

const features = [
  '<uses-feature android:name="android.hardware.camera" android:required="false" />',
  '<uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />',
  '<uses-feature android:name="android.hardware.microphone" android:required="false" />',
];
for (const feature of features) {
  const name = feature.match(/android:name="([^"]+)"/)[1];
  if (!manifest.includes(name)) {
    manifest = manifest.replace('</manifest>', `    ${feature}\n</manifest>`);
  }
}
for (const permission of permissions) {
  if (!manifest.includes(permission)) {
    throw new Error(`prepare-android: permissão ${permission} não entrou no AndroidManifest.xml`);
  }
}
// Recurso do launcher com nome novo (ic_launcher_kmz): o APK 1.3.2 já
// tinha a arte nova resolvida pelo manifesto, mas o aparelho seguiu
// mostrando o ícone antigo no gerenciador/launcher (cache por recurso).
// Nome/ID novos forçam o Android a resolver um drawable diferente.
manifest = manifest
  .replaceAll('@mipmap/ic_launcher_round', '@mipmap/__kmz_round__')
  .replaceAll('@mipmap/ic_launcher"', '@mipmap/ic_launcher_kmz"')
  .replaceAll('@mipmap/__kmz_round__', '@mipmap/ic_launcher_kmz_round');
if (!manifest.includes('android:icon="@mipmap/ic_launcher_kmz"') ||
    !manifest.includes('android:roundIcon="@mipmap/ic_launcher_kmz_round"')) {
  throw new Error('prepare-android: icon/roundIcon ic_launcher_kmz não entrou no AndroidManifest.xml');
}
await writeFile(manifestPath, manifest);

// Versão e assinatura: o projeto android/ é gerado do zero no CI, então
// versionCode/versionName e a signingConfig precisam ser reaplicados aqui.
// versionCode sempre crescente (base + número da execução) para o Android
// aceitar atualizar por cima. A base subiu para 20100 no 1.3.3: o APK
// 1.3.2 instalado é 1.3.2+6 (versionCode 20006 pelo workflow AudioMIX,
// 20000 + run), então 20100 + run fica acima dele com margem e continua
// crescendo a cada execução. Nunca baixar esta base, senão o Android
// recusa a atualização por cima. Assinatura release vem da chave
// fixa KMZ via
// variáveis de ambiente (secrets), nunca de chave debug gerada no runner.
const runNumber = Number.parseInt(process.env.GITHUB_RUN_NUMBER || '0', 10) || 0;
const versionCode = 20100 + runNumber;
const versionName = runNumber ? `${pkg.version}+${runNumber}` : pkg.version;

const gradlePath = path.join(androidDir, 'app', 'build.gradle');
let gradle = await readFile(gradlePath, 'utf8');
gradle = gradle
  .replace(/versionCode\s+\d+/, `versionCode ${versionCode}`)
  .replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);

if (!gradle.includes('KMZ_SIGNING')) {
  gradle = gradle.replace(
    '    buildTypes {',
    `    // KMZ_SIGNING: assinatura release com a chave fixa KMZ (env/secrets).
    signingConfigs {
        release {
            def kmzKeystore = System.getenv('KMZ_KEYSTORE_FILE')
            if (kmzKeystore) {
                storeFile file(kmzKeystore)
                storePassword System.getenv('KMZ_KEYSTORE_PASSWORD')
                keyAlias System.getenv('KMZ_KEY_ALIAS')
                keyPassword System.getenv('KMZ_KEY_PASSWORD')
                storeType 'PKCS12'
            }
        }
    }
    buildTypes {`,
  );
  gradle = gradle.replace(
    /(buildTypes \{\s*release \{)/,
    `$1
            if (System.getenv('KMZ_KEYSTORE_FILE')) {
                signingConfig signingConfigs.release
            }`,
  );
}
// Se o template do Capacitor mudar o formato, falhar aqui é melhor do que
// gerar APK sem assinatura KMZ ou com versionCode que não atualiza por cima.
for (const marker of ['KMZ_SIGNING', 'signingConfigs.release', `versionCode ${versionCode}`, `versionName "${versionName}"`]) {
  if (!gradle.includes(marker)) {
    throw new Error(`prepare-android: "${marker}" não entrou no build.gradle`);
  }
}
await writeFile(gradlePath, gradle);

// Ícones do launcher gerados de assets/icon.svg. O ícone adaptativo
// (mipmap-anydpi-v26) é o que o Android moderno mostra: sem reescrever o
// XML dele e o foreground no tamanho certo (108dp), sobra o ícone padrão
// do Capacitor/Cordova gerado pelo cap add.
const resDir = path.join(androidDir, 'app', 'src', 'main', 'res');
const iconSvg = path.join(root, 'assets', 'icon.svg');
const legacySizes = {
  'mipmap-mdpi': 48,
  'mipmap-hdpi': 72,
  'mipmap-xhdpi': 96,
  'mipmap-xxhdpi': 144,
  'mipmap-xxxhdpi': 192,
};
const foregroundSizes = {
  'mipmap-mdpi': 108,
  'mipmap-hdpi': 162,
  'mipmap-xhdpi': 216,
  'mipmap-xxhdpi': 324,
  'mipmap-xxxhdpi': 432,
};
for (const [folder, size] of Object.entries(legacySizes)) {
  const dir = path.join(resDir, folder);
  await mkdir(dir, { recursive: true });
  for (const name of ['ic_launcher_kmz.png', 'ic_launcher_kmz_round.png']) {
    await sharp(iconSvg).resize(size, size).png().toFile(path.join(dir, name));
  }
}
for (const [folder, size] of Object.entries(foregroundSizes)) {
  const dir = path.join(resDir, folder);
  await mkdir(dir, { recursive: true });
  // Foreground com respiro (72%) sobre transparente: a máscara adaptativa
  // recorta as bordas, então o desenho inteiro precisa caber na área segura.
  // O ícone novo é full-bleed opaco (escudo já sobre o fundo escuro), então
  // o fundo precisa sair por keying: sem isso o foreground vira um quadrado
  // encolhido dentro da máscara e o launcher mostra o ícone "antigo".
  const inner = Math.round(size * 0.72);
  const offset = Math.round((size - inner) / 2);
  const { data, info } = await sharp(iconSvg)
    .resize(inner, inner)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  keyOutIconBackground(data, info.width, info.height);
  const art = await sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();
  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: art, left: offset, top: offset }])
    .png()
    .toFile(path.join(dir, 'ic_launcher_kmz_foreground.png'));
  // Monochrome com recurso próprio (mesma arte/alpha): o ícone temático
  // do Android 13+ também resolve um nome novo, sem reaproveitar o
  // foreground nem cair em fallback genérico.
  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: art, left: offset, top: offset }])
    .png()
    .toFile(path.join(dir, 'ic_launcher_kmz_monochrome.png'));
}

const adaptiveDir = path.join(resDir, 'mipmap-anydpi-v26');
await mkdir(adaptiveDir, { recursive: true });
// monochrome usa a mesma arte/alpha do foreground, mas em recurso
// próprio (ic_launcher_kmz_monochrome), para o ícone temático do
// Android 13+ não cair num fallback genérico.
const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_kmz_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_kmz_foreground"/>
    <monochrome android:drawable="@mipmap/ic_launcher_kmz_monochrome"/>
</adaptive-icon>
`;
await writeFile(path.join(adaptiveDir, 'ic_launcher_kmz.xml'), adaptiveXml);
await writeFile(path.join(adaptiveDir, 'ic_launcher_kmz_round.xml'), adaptiveXml);

const valuesDir = path.join(resDir, 'values');
await mkdir(valuesDir, { recursive: true });
await writeFile(
  path.join(valuesDir, 'ic_launcher_kmz_background.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_kmz_background">${ICON_BACKGROUND}</color>
</resources>
`,
);

// Remove os vetores padrão do template (fundo quadriculado e foreground
// genérico) para nenhum caminho de recurso cair no ícone padrão.
await rm(path.join(resDir, 'drawable', 'ic_launcher_background.xml'), { force: true });
// Remove os recursos ic_launcher antigos (template/Capacitor e builds
// anteriores): só o ic_launcher_kmz pode existir no APK final.
for (const folder of [...Object.keys(legacySizes), 'mipmap-anydpi-v26']) {
  for (const name of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png', 'ic_launcher_monochrome.png', 'ic_launcher.xml', 'ic_launcher_round.xml']) {
    await rm(path.join(resDir, folder, name), { force: true });
  }
}
await rm(path.join(valuesDir, 'ic_launcher_background.xml'), { force: true });
await rm(path.join(resDir, 'drawable-v24', 'ic_launcher_foreground.xml'), { force: true });

console.log(
  `Android preparado: permissões, ícones de assets/icon.svg, versionCode ${versionCode}, versionName ${versionName}.`,
);
