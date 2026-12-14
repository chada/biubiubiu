// Shared by the landing pages and the installer, including after a language change.
const manualHeading = {
  en: 'manually',
  es: 'despliegue-manual',
  ja: '手動デプロイ',
  ko: '수동-배포',
  zh: '手动部署',
};

export function docsLinks(lang) {
  const home = lang === 'en' ? '/' : '/' + lang + '/';
  const docs = home + 'docs/';
  return { home, docs, installer: docs + 'web-installer/', manual: docs + 'deployment/#' + manualHeading[lang] };
}
