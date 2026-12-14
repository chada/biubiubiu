# Analytics and search engines

How biubiubiu.app is measured and submitted to search engines. Everything the site serves for
this is built by `site/build.mjs`: `robots.txt`, `sitemap.xml` (all five locales with `hreflang`
alternates), verification `<meta>` tags, Google Analytics, and the IndexNow key file.

The site publishes a single `/sitemap.xml` for all landing and documentation pages.
Each entry links to all five language versions and uses English as `x-default`.
The documentation URLs follow `/docs/`, `/es/docs/`, `/ja/docs/`, `/ko/docs/` and
`/zh/docs/`. The installer, OAuth callback, search assets and 404 page are excluded.
Run `npm run site:build` to validate local links and alternate URLs without
contacting IndexNow. Check `site/dist/sitemap.xml` before publishing.

Each step below that ends in "put it in `build.mjs`" needs a `npm run site:deploy` afterwards.

## 1. Google Analytics and Tag Manager

The IDs are not in the source. `site/build.mjs` reads them from the environment, or from
`site/.env` (gitignored; copy `site/.env.example`):

```
GA_ID=G-QB51YX6RHY     # GA4 measurement ID: loads gtag.js directly
GTM_ID=GTM-5Q7HRQTM    # Tag Manager container: loads gtm.js
```

Both are optional. Either one adds `ga.js` plus Google's script to every page and opens Google's
origins in the CSP (`_headers`); with neither, no analytics code ships. A malformed ID fails the
build. If the site is ever deployed through Cloudflare Workers Builds, set the same names as build
variables there.

**Set only one of them for GA4**, or every page view loads the Google tag twice. Use `GTM_ID` alone
to manage tags in the Tag Manager UI (the current setup), or `GA_ID` alone for the lighter direct
setup. With `GTM_ID`, nothing reaches GA until the container has a published Google tag.

To set up GA4 from scratch: [analytics.google.com](https://analytics.google.com) → Admin → Create →
Property, add a **Web** data stream for `https://biubiubiu.app`, and copy its Measurement ID. For
Tag Manager, add a **Google Tag** with that ID on **Initialization - All Pages**, then **Submit →
Publish**.

The CSP allows only the site's own scripts and Google's, so Tag Manager **Custom HTML** tags and
third-party tags (other vendors' pixels) are blocked. Stick to Google's built-in tag types, or
widen `script-src` in `site/src/_headers` for the vendor.

Consent Mode is on (`site/src/ga.js`): no analytics cookies in the EEA, UK and Switzerland, since the
site has no consent banner; GA still gets cookieless pings from there and models those visits.
Ad storage is off everywhere. Cloudflare Web Analytics keeps running alongside, cookie-free.

## 2. Google Search Console

1. [search.google.com/search-console](https://search.google.com/search-console) → Add property.
2. Pick **Domain** → `biubiubiu.app` (covers every subdomain and protocol). Google shows a TXT
   record; add it in Cloudflare → biubiubiu.app → DNS → Records, then Verify. *Or* pick **URL
   prefix** → `https://biubiubiu.app/` → HTML tag, and put the `content` value in
   `VERIFY['google-site-verification']`.
3. Sitemaps → submit `https://biubiubiu.app/sitemap.xml`.
4. URL inspection → `https://biubiubiu.app/` → Request indexing (repeat for `/es/`, `/ja/`, `/ko/`, `/zh/`).
5. Optional: link the property to GA4 (Search Console → Settings → Associations).

## 3. Bing Webmaster Tools (also Yahoo, DuckDuckGo, Ecosia)

Yahoo, DuckDuckGo and Ecosia use Bing's index, so there is nothing separate to submit to them.

1. [bing.com/webmasters](https://www.bing.com/webmasters) → **Import from Google Search Console**:
   this verifies the site and copies the sitemap in one step. Otherwise add the site manually and
   verify with the meta tag (`VERIFY['msvalidate.01']`) or a CNAME record in Cloudflare.
2. Sitemaps → confirm `https://biubiubiu.app/sitemap.xml` is listed.

## 4. Yandex Webmaster

1. [webmaster.yandex.com](https://webmaster.yandex.com) → Add site `https://biubiubiu.app`.
2. Verify with the Meta tag method: `VERIFY['yandex-verification']`, deploy, then Check.
3. Indexing → Sitemap files → add `https://biubiubiu.app/sitemap.xml`.

## 5. Naver and Baidu (for the Korean and Chinese pages)

- **Naver** ([searchadvisor.naver.com](https://searchadvisor.naver.com)): add the site, verify with
  `VERIFY['naver-site-verification']`, then submit the sitemap under Requests → Submit sitemap.
- **Baidu** ([ziyuan.baidu.com](https://ziyuan.baidu.com)): needs a Chinese phone number to sign up.
  Verify with `VERIFY['baidu-site-verification']` and submit the sitemap. Optional.

## 6. IndexNow (automatic)

`npm run site:deploy` ends with `site/indexnow.mjs`, which submits every sitemap URL to IndexNow so
Bing, Yandex, Naver, Seznam and Yep recrawl right away. Google does not take part in IndexNow; it
picks up changes from the sitemap. Run it on its own with `npm run site:indexnow`.

The key in `site/indexnow.mjs` is public by design and is served at `/<key>.txt`.

## Checking it worked

- GA: Reports → Realtime, while visiting the site.
- Search Console: Pages report and Sitemaps status, a few days after submitting.
- `site:biubiubiu.app` on each engine, after a week or two.
