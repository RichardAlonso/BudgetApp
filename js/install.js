/* Installing the web app on a phone or computer: which way works on this device, and the browser's own prompt when it offers one. */

const UA = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
export const IN_APP = /FBAN|FBAV|FB_IAB|Instagram|Line\/|musical_ly|BytedanceWebview|TikTok|Snapchat|LinkedInApp/i.test(UA);
export const IOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && typeof document !== 'undefined' && 'ontouchend' in document);
export const ANDROID = /Android/i.test(UA);
export const MAC_SAFARI = !IOS && /Macintosh/.test(UA) && /Safari\//.test(UA) && !/Chrome|Chromium|Edg|OPR|Firefox/.test(UA);
const IOS_OTHER = IOS && /CriOS|FxiOS|EdgiOS|OPiOS/.test(UA);
const FIREFOX_DESKTOP = !ANDROID && !IOS && /Firefox\//.test(UA);

let promptEvt = null;
const listeners = new Set();
const tell = () => [...listeners].forEach((fn) => { try { fn(); } catch {} });
export const onInstallChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); promptEvt = e; tell(); });
  window.addEventListener('appinstalled', () => { promptEvt = null; tell(); });
}

export const isHosted = () => typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
export const isInstalled = () => typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true);
export const hasPrompt = () => !!promptEvt;

/* 'installed' | 'prompt' (one tap) | 'ios' | 'ios-other' | 'mac-safari' | 'android' | 'firefox' | 'desktop' | 'inapp' */
export function installKind() {
  if (isInstalled()) return 'installed';
  if (IN_APP) return 'inapp';
  if (promptEvt) return 'prompt';
  if (IOS) return IOS_OTHER ? 'ios-other' : 'ios';
  if (MAC_SAFARI) return 'mac-safari';
  if (ANDROID) return 'android';
  if (FIREFOX_DESKTOP) return 'firefox';
  return 'desktop';
}

/* Worth offering: hosted, not installed yet, and this browser can do it */
export const canOfferInstall = () => isHosted() && !['installed', 'firefox'].includes(installKind());

/* Shows the browser's install dialog. Resolves 'accepted', 'dismissed' or 'unavailable'. */
export async function promptInstall() {
  const e = promptEvt;
  if (!e) return 'unavailable';
  promptEvt = null;
  try {
    await e.prompt();
    const c = await e.userChoice;
    tell();
    return c?.outcome === 'accepted' ? 'accepted' : 'dismissed';
  } catch {
    tell();
    return 'unavailable';
  }
}
