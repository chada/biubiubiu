// Google Analytics 4 and/or Google Tag Manager. Configured here rather than inline because the CSP
// allows no inline scripts; build.mjs only adds this (and gtag.js / gtm.js) when GA_ID or GTM_ID is set.
// Consent Mode: no analytics cookies in the EEA, UK and Switzerland, where they need consent
// this site doesn't ask for; GA still gets cookieless pings there. No ads, so ad storage is off everywhere.
window.dataLayer = window.dataLayer || [];
function gtag() {
  dataLayer.push(arguments);
}
const { ga, gtm } = document.currentScript.dataset;
const denied = { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };
gtag('consent', 'default', {
  ...denied,
  analytics_storage: 'denied',
  region: ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'GB', 'CH'],
});
gtag('consent', 'default', { ...denied, analytics_storage: 'granted' });
if (ga) {
  gtag('js', new Date());
  gtag('config', ga);
}
// The container's own tags are set up in the Tag Manager UI.
if (gtm) dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
