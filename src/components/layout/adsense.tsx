/**
 * Google AdSense publisher ID for loanspartner.in. Not a secret: AdSense
 * requires it in the page source. public/ads.txt repeats it without the
 * "ca-" prefix, so change both together.
 */
export const ADSENSE_CLIENT_ID = "ca-pub-7060979762303665";

/**
 * The AdSense loader, exactly as AdSense issues it. A plain async <script>,
 * not next/script: React 19 hoists an async script with a src into <head> of
 * the server HTML, which is where AdSense's site verification looks for it,
 * whereas next/script injects it on the client and adds a data-nscript
 * attribute that AdSense warns about. Rendered only by the public site
 * layout, so sign-in, the dashboards and /admin never load ad code.
 */
export function AdSense() {
  return (
    <script
      async
      src={`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT_ID}`}
      crossOrigin="anonymous"
    />
  );
}
