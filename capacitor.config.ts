import type { CapacitorConfig } from '@capacitor/cli';

// The app opens the public site. Opt in only when preparing the isolated device-test bundle, and
// then name the preview explicitly in MEDICEA_ANDROID_TEST_PREVIEW_URL: no preview address is kept
// in this file or in the native code, so a retired preview can never be shipped by accident.
// Never package credentials or a deployment-protection bypass in this URL.
const PRODUCTION = 'https://medicea.global';
const previewTest = process.env.MEDICEA_ANDROID_TEST_PREVIEW === 'true';
const previewUrl = (process.env.MEDICEA_ANDROID_TEST_PREVIEW_URL || '').trim();
if (previewTest) {
  let valid = false;
  try {
    const parsed = new URL(previewUrl);
    valid = parsed.protocol === 'https:' && !parsed.search && !parsed.hash && !parsed.username && !parsed.password &&
      (parsed.pathname === '/' || parsed.pathname === '') && parsed.origin !== PRODUCTION;
  } catch { valid = false; }
  if (!valid) throw new Error('MEDICEA_ANDROID_TEST_PREVIEW=true needs MEDICEA_ANDROID_TEST_PREVIEW_URL set to the https origin of the preview to test, with no path, query or credentials.');
}
const config: CapacitorConfig = {
  appId: 'global.medicea.app',
  appName: 'mediceaGO',
  webDir: 'build', // value is ignored when `server.url` is set
  server: {
    url: previewTest ? new URL(previewUrl).origin : PRODUCTION,
    cleartext: false,
  },
};

export default config;
