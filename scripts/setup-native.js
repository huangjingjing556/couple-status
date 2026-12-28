'use strict';
/**
 * Run AFTER: npm install && npx cap add android && npx cap add ios
 * Copies the native background-location plugin into the generated platform
 * projects and injects required permissions / service declarations.
 * Safe to run more than once (idempotent).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ANDROID = path.join(ROOT, 'android');
const IOS = path.join(ROOT, 'ios');
const PKG_DIR = path.join(ANDROID, 'app/src/main/java/com/couplechannel/app');

function ensureDir(p) {
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
}

function copyIfChanged(src, dst) {
  ensureDir(path.dirname(dst));
  const from = fs.readFileSync(src);
  if (!fs.existsSync(dst) || !from.equals(fs.readFileSync(dst))) {
    fs.writeFileSync(dst, from);
    console.log('  wrote ' + path.relative(ROOT, dst));
  }
}

function injectOnce(file, marker, build) {
  let text = fs.readFileSync(file, 'utf8');
  if (text.includes(marker)) {
    console.log('  already patched ' + path.relative(ROOT, file));
    return;
  }
  const next = build(text);
  if (next === text) {
    console.warn('  WARNING: could not find insertion point in ' + path.relative(ROOT, file));
    return;
  }
  fs.writeFileSync(file, next);
  console.log('  patched ' + path.relative(ROOT, file));
}

let didSomething = false;

if (fs.existsSync(ANDROID)) {
  console.log('Android:');
  ensureDir(PKG_DIR);
  copyIfChanged(path.join(ROOT, 'native/android/BackgroundLocationPlugin.java'), path.join(PKG_DIR, 'BackgroundLocationPlugin.java'));
  copyIfChanged(path.join(ROOT, 'native/android/LocationForegroundService.java'), path.join(PKG_DIR, 'LocationForegroundService.java'));
  copyIfChanged(path.join(ROOT, 'native/android/MainActivity.java'), path.join(PKG_DIR, 'MainActivity.java'));

  const manifest = path.join(ANDROID, 'app/src/main/AndroidManifest.xml');
  if (fs.existsSync(manifest)) {
    injectOnce(manifest, 'android.permission.ACCESS_BACKGROUND_LOCATION', (t) =>
      t.replace(
        '<application',
        '    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />\n' +
        '    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />\n' +
        '    <uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" />\n' +
        '    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />\n' +
        '    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION" />\n' +
        '    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />\n' +
        '    <uses-permission android:name="android.permission.INTERNET" />\n\n    <application'
      ).replace(
        '</application>',
        '    <service\n' +
        '        android:name=".LocationForegroundService"\n' +
        '        android:exported="false"\n' +
        '        android:foregroundServiceType="location" />\n' +
        '    </application>'
      )
    );
  }
  didSomething = true;
} else {
  console.log('Android platform not found, skipping (run: npx cap add android)');
}

if (fs.existsSync(IOS)) {
  console.log('iOS:');
  copyIfChanged(path.join(ROOT, 'native/ios/BackgroundLocationPlugin.swift'), path.join(IOS, 'App/App/BackgroundLocationPlugin.swift'));

  const plist = path.join(IOS, 'App/App/Info.plist');
  if (fs.existsSync(plist)) {
    injectOnce(plist, 'NSLocationAlwaysAndWhenInUseUsageDescription', (t) =>
      t.replace(
        '</dict>',
        '    <key>NSLocationWhenInUseUsageDescription</key>\n' +
        '    <string>用于和 TA 共享彼此的位置与距离</string>\n' +
        '    <key>NSLocationAlwaysAndWhenInUseUsageDescription</key>\n' +
        '    <string>开启后台位置共享后，锁屏时也会定时更新位置给 TA</string>\n' +
        '    <key>UIBackgroundModes</key>\n' +
        '    <array>\n        <string>location</string>\n    </array>\n' +
        '</dict>'
      )
    );
  }
  didSomething = true;
} else {
  console.log('iOS platform not found, skipping (run: npx cap add ios)');
}

if (!didSomething) {
  console.log('\nNo platform folders found yet. First run:');
  console.log('  npm install');
  console.log('  npx cap add android');
  console.log('  npx cap add ios');
  console.log('Then run this script again.');
}

console.log('\nNext: set window.APP_SERVER_URL in public/config.js to your deployed backend URL,');
console.log('then run: npx cap sync');
