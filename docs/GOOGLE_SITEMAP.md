# Google Search Console sitemap

The public sitemap is published at `https://www.invenmon.com/sitemap.xml`; `robots.txt` points crawlers to it. Submit `sitemap.xml` under Sitemaps in the Search Console property for the canonical `https://www.invenmon.com/` site after deploying this change. Verify the property separately; the HTML verification tag was added previously. A sitemap submission or verification does not guarantee indexing.

Only the public homepage is listed. The application uses URL fragments (`#...`) for page views. Google does not treat fragment URLs as separate sitemap pages, and account/admin/API routes are not public content to list. To index additional pages separately, give actual public content distinct, crawlable URL paths with appropriate server routing, titles and canonical URLs first. `robots.txt` blocks `/api/` from cooperating crawlers; it is not a security or access-control mechanism. Authentication and authorization must protect private data.

Run `npm run test:sitemap` and `npm run build`; verify that `dist/sitemap.xml` and `dist/robots.txt` contain the expected canonical host. After deployment, check that the public URLs return HTTP 200 with the expected content before submitting. No Search Console submission or production deployment is performed by this change.
