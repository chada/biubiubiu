// Google Analytics 4 and/or Google Tag Manager. Configured here rather than inline because the CSP
// allows no inline scripts; build.mjs only adds this when GA_ID or GTM_ID is set.
// Google's scripts are inserted from here, after the dataLayer is primed: loaded as separate tags they
// can run first, and then the container's tags never fire.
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
const load = (src) => {
  const script = document.createElement('script');
  script.async = true;
  script.src = src;
  document.head.append(script);
};
if (ga) {
  gtag('js', new Date());
  gtag('config', ga);
  load(`https://www.googletagmanager.com/gtag/js?id=${ga}`);
}
// The container's own tags are set up in the Tag Manager UI.
if (gtm) {
  dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
  load(`https://www.googletagmanager.com/gtm.js?id=${gtm}`);
}
