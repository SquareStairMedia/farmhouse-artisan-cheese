## IndexNow
- File 8bbdf94de01a9cb7a6bb7069f02d4871.txt in the repo root is the IndexNow ownership key for farmhouseartisancheese.com.
- Its content must be exactly the key and nothing else. Never add comments, whitespace or text to it.
- Do not delete or rename it. Removing it breaks IndexNow URL submissions to Bing.
- The key is public by design, so it is safe to commit.
- URLs are submitted to Bing through IndexNow after deploys. Results show in Bing Webmaster Tools > IndexNow.

## IndexNow status and how to resubmit
- First submission done 2026-10-16: 26 URLs from sitemap.xml, response HTTP 202 (accepted, key validation pending, which is normal on a first submission).
- Second submission done 2026-11-04 (after the November blog post, recipe and newsletter went live): 27 URLs from sitemap.xml, response HTTP 200 (accepted).
- To resubmit, run tools/indexnow.py from this repo (see tools/README.md for the exact commands). It is a dry run by default and --submit sends for real. Only 200 or 202 count as success.

## Bing Webmaster Tools: background and status (updated 2026-11-29)
- This repo was the first practice site for adding Bing and the Microsoft search ecosystem (Bing Webmaster Tools, IndexNow) to SquareStair Media and client sites. The real goal is using Bing Webmaster Tools data to extend client analysis. IndexNow was a finished side detour.
- Health checks done 2026-11-27: URL Inspection (homepage last crawled 2026-11-25, no SEO/GEO issues) and a Site Scan (26 pages, 0 errors, 0 warnings). The Bing recommendation "H1 is missing" on the homepage was stale; the header H1 added 2026-10-15 is fine. Do not change the hero for it.
- Search Performance (Oct 18 to Nov 25): 549 impressions, 9 clicks. All clicks came from local and brand searches (homepage got 8 of 9). The blog posts cheese-prep, rinds, cheese-caves and heat-proof-cheeses got about half the page impressions and no clicks. Many long queries ending in "-filetype:pdf -site:reddit.com ..." look like AI assistants searching Bing.
- AI Performance (beta): 41 citations from Copilot and partners (heat-proof-cheeses 11, cheese-storage-secrets 9, quebec-cheeses 9, cheese-prep 5, cheese-caves 5, recipes 2). AI citations differ from search impressions. They did not explain the late-November rise in impressions.
- Site Explorer: Bing knows 184 URLs (95 indexed, 0 errors, 80 warnings, 9 excluded) but the site has about 26 pages. The leftover URLs are likely in the warnings and excluded views, which have NOT been exported or reviewed yet.
- Bing data reporting for client analysis has NOT been started. The Bing Webmaster API (Settings > API Access) is the planned route; no key has been generated. When set up, keep the key on a dedicated Claude environment (never in this repo, never in chat), and check whether it can see other sites on the same Bing login.
- Still open: export and review Site Explorer warnings/excluded URLs; Render redirects for old WordPress paths and for lowercase /blogpages/ (see Known issues); Bing API and reporting; automating IndexNow after deploys; rolling this out to other sites.

## Internal linking and recipes
- All recipes live on one page, recipes.html, and each has an anchor (for example recipes.html#raclette). Link to the anchor, never to a made-up page. The recipe ID must stay stable once it has been shared (newsletters, blog posts).
- Link only where the two pieces are genuinely related. Do not force a blog post to link to a recipe just to add a link.
- Good recipe links: a recipe to the blog post about its cheese or technique, and a blog post that mentions a cheese or dish back to the recipe that uses it. Use descriptive anchor text, in body text, once per target per page, in the existing inline link style.
- Every new blog post or recipe also needs: a card on notes.html (blog only), an entry in sitemap.xml with today's lastmod, a line in llms.txt, and updated lastmod for every existing page that gets a new link.
- Do not edit visible FAQ text without also updating its FAQPage schema; they must match.
- November 2026 links added: gift box blog (choose-the-perfect-gift-box.html) is linked from notes.html, how-much-cheese-per-person (Next Post), blog-gift-worth-savouring and gift-boxes.html, and links out to gift-boxes, contact, blog-gift-worth-savouring and how-much-cheese-per-person. The Raclette recipe (recipes.html#raclette) is linked from back-to-busy and lactose, and links out to lactose and back-to-busy.
- December 2026 links added: board blog (charcuterie-board-for-every-occasion.html) is linked from notes.html, boards.html (Events), choose-the-perfect-gift-box (Next Post) and the fondue recipe, and links out to how-much-cheese-per-person, choose-the-perfect-gift-box, cheese-prep, ontario-food-cheese-pairings, boards.html and recipes.html#fondue. The Five Brothers Holiday Fondue (recipes.html#fondue) links out to the board blog.
- Still to consider: cheeses.html does not mention Raclette, Laguiole or Five Brothers Reserve. Add them there when stocked so newsletter and recipe links to the cheeses page land on something relevant.

## Newsletter opt-in (CASL)
- Contact forms (contact.html, and the Contact Us modals in faq.html and boards.html) and the gift box order form (gift-boxes.html) have an optional, unchecked "send me The Farmhouse Gazette" checkbox. Only a ticked box subscribes someone; contact and orders never do on their own.
- The newsletter popup (28 pages) has no checkbox. Its consent line sits above the Subscribe button.
- Backend (server/index.js): `handleNewsletterOptIn` adds opt-ins to Campaign Monitor and the owner email carries a consent record (date, form, page, wording). If Campaign Monitor fails, the message or order still goes through and the owner email says to add the address by hand. Opt-ins also get the same "Welcome to Farmhouse Artisan Cheese" email as direct signups (`sendWelcomeEmail`), sent separately from the contact or order confirmation, and only once they are on the list. The confirmation email keeps its own newsletter line.
- Wording: checkbox label "Please email me the monthly Farmhouse Gazette: recipes, seasonal selections and your "Cheese of the Month"." plus the italic express-consent note under it (`.newsletter-optin-note`). Both are in the 4 forms above and in `NEWSLETTER_CONSENT_TEXT` in server/index.js, which must match. Change them together. The popup consent line is separate.
- The popup intro text (27 pages) and the welcome email text (`sendWelcomeEmail`) use the same topics. Keep all of them in step with the checkbox wording.
- After a deploy that touches these forms, send one test contact message with the box ticked. Expect 3 emails (owner copy with consent record, confirmation, welcome) and the address in Campaign Monitor, then unsubscribe the test address. The server on Render must be redeployed too, or opt-ins are not added to Campaign Monitor.
- scripts.js defines a no-op `window.gtag` until analytics loads. Without it, visitors who decline cookies or block analytics could not open the contact/order modals.

## Security headers (Render static site)
- Headers are set by hand in the Render dashboard (service farmhouse-artisan-cheese > Headers), path /*. The header block in render.yaml is NOT applied: the service was created in the dashboard, not from the Blueprint, and its name does not match the file. Do not assume render.yaml or the Helmet setup in server/index.js protects the site. Helmet only covers the Express API.
- Found 2026-11-13 via securityheaders.com (grade D): only X-Content-Type-Options was being sent. Added 2026-11-14 and checked live: Strict-Transport-Security (max-age=31536000; includeSubDomains), X-Frame-Options SAMEORIGIN, Referrer-Policy strict-origin-when-cross-origin, Permissions-Policy (camera, microphone, geolocation, payment, usb all off).
- Content-Security-Policy is DONE and enforced (2026-11-14), set by hand in Render. securityheaders.com grade is A (capped at A because the policy needs 'unsafe-inline' for scripts and styles: the pages use inline scripts and 498 inline style attributes). It was tested as Content-Security-Policy-Report-Only first, and a real contact form submission with the newsletter box ticked passed (success popup, 3 emails). Test with the console open and filter on "Report-Only".
- The policy allows: Google Tag Manager and Google Analytics (after cookie consent), Cloudflare Turnstile (script and frame), the Google Maps embed on contact.html (frame-src https://www.google.com), form posts to farmhouse-backend.onrender.com, and images from cdn-icons-png.flaticon.com, via.placeholder.com and www.google.com. If a new third-party script, iframe, font or form endpoint is added, the policy must be updated in Render first or it will be blocked.
- Console errors from "normal?lang=auto" (data: fetches, WOFF, powerPreference, adapters) come from Cloudflare's own Turnstile frame and are not caused by our policy. Ignore them.
- Always check what the live site really sends (curl -I https://farmhouseartisancheese.com/), not just what the config files say. Re-check after any hosting change.
- For other sites: nosniff, Referrer-Policy and HSTS are safe defaults. Review per site: includeSubDomains (breaks non-HTTPS subdomains), Permissions-Policy (breaks maps, payments, video), X-Frame-Options (breaks legitimate embedding). CSP is always per site.

## Known issues and upkeep
- Soft 404 (tested 2026-11-27): missing URLs that end in a file type (.html, .jpg) return a real 404, but missing URLs with no file ending (/fake-folder/, /category/x/, /feed/) return HTTP 200 with the "Page Not Found" page. The site is hosted on Render and this repo has no rewrite rules, so check the Render dashboard (Redirects/Rewrites), not the code. Cloudflare is only used for Turnstile; the "server: cloudflare" header is Render's own network, not a Cloudflare account for this site.
- Lowercase blog URL: Bing AI Performance lists /blogpages/cheese-prep.html (lowercase) with 5 citations. It returns a real 404. The real page is /BlogPages/cheese-prep.html. Planned fix: a Render redirect from /blogpages/* to /BlogPages/*. Render may match case-insensitively and could loop, so test with curl on both cases right after adding it.
- Old WordPress-style URLs seen in Google Analytics: /product-category/gifts/ and /semi-firm-cheese/ (both soft 404). /wp-login.php returns a 404 (bots). One old URL, /farmhouse-artisan-cheese-shares-the-art-of-the-charcuterie/, already redirects to boards.html.
- /gift-boxes-copy-mockup.html is live (noindex, not in sitemap) and had 15 GA views. Remove it if it is no longer needed.
- The lastmod dates in sitemap.xml are edited by hand. Update them when a page changes.
- The domain used to run WordPress (Rank Math). Old WordPress URLs are still known to Bing (Site Explorer shows 184 URLs against about 26 real pages).
- contact.html: the second inline script adds a click listener to #successModal before that element exists, so clicking outside the success popup does not close it (the Close button works).
- .github/copilot-instructions.md still has stale details outside the forms (file structure, line counts, page count). The forms and email sections are current.
