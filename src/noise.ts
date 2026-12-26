/** Every visit gets another advertisement, so they are not part of the look of a site. */
const adverts = [
  'adform.net',
  'adnxs.com',
  'adroll.com',
  'adsafeprotected.com',
  'adservice.google.com',
  'adsrvr.org',
  'amazon-adsystem.com',
  'bidswitch.net',
  'buysellads.com',
  'carbonads.com',
  'carbonads.net',
  'casalemedia.com',
  'criteo.com',
  'criteo.net',
  'doubleclick.net',
  'doubleverify.com',
  'googleadservices.com',
  'googlesyndication.com',
  'moatads.com',
  'openx.net',
  'outbrain.com',
  'pubmatic.com',
  'rubiconproject.com',
  'smartadserver.com',
  'taboola.com',
  'teads.tv',
  'yieldmo.com',
];

/** What counts visitors shows nothing. A comparison is not a visit. */
const counters = [
  'ads-twitter.com',
  'analytics.google.com',
  'analytics.tiktok.com',
  'bat.bing.com',
  'chartbeat.com',
  'chartbeat.net',
  'clarity.ms',
  'fullstory.com',
  'google-analytics.com',
  'hotjar.com',
  'hotjar.io',
  'mixpanel.com',
  'mouseflow.com',
  'px.ads.linkedin.com',
  'quantserve.com',
  'scorecardresearch.com',
  'segment.io',
  'static.ads-twitter.com',
];

function isOneOf(hosts: readonly string[], host: string): boolean {
  return hosts.some((known) => host === known || host.endsWith(`.${known}`));
}

export function isAdvert(host: string): boolean {
  return isOneOf(adverts, host);
}

export function isCounter(host: string): boolean {
  return isOneOf(counters, host);
}

/** The cookie notices of the services that most sites use, with the element that holds each. */
export const notices: Record<string, string> = {
  Axeptio: '#axeptio_overlay',
  Borlabs: '#BorlabsCookieBox',
  Civic: '#ccc:has(#ccc-module, #ccc-notify)',
  Complianz: '#cmplz-cookiebanner-container',
  Consentmanager: '#cmpwrapper, #cmpbox, #cmpbox2',
  CookieFirst: '.cookiefirst-root',
  CookieScript: '#cookiescript_injected, #cookiescript_injected_wrapper',
  CookieYes: '.cky-consent-container, .cky-overlay, #cookie-law-info-bar',
  Cookiebot: '#CybotCookiebotDialog, #CybotCookiebotDialogBodyUnderlay',
  Didomi: '#didomi-host',
  'Google Funding Choices': '.fc-consent-root',
  Iubenda: '#iubenda-cs-banner',
  Klaro: '.klaro .cookie-notice, .klaro .cookie-modal',
  Moove: '#moove_gdpr_cookie_info_bar',
  OneTrust: '#onetrust-consent-sdk',
  Osano: '.osano-cm-window, .cc-window.cc-banner',
  Quantcast: '#qc-cmp2-container, .qc-cmp2-container',
  Shopify: '#shopify-pc__banner',
  Sourcepoint: 'div[id^="sp_message_container_"]',
  Termly: '#termly-code-snippet-support',
  TrustArc: '#truste-consent-track, .truste_overlay, .truste_box_overlay, #consent_blackbar',
  Usercentrics: '#usercentrics-root, #usercentrics-cmp-ui',
};
