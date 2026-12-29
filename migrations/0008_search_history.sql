/* Google Search Console figures, saved every day by the Worker (src/worker/search-history.mjs) so weekly reports can read them.
   kind: total, device, country, query, page; and total-gb, query-gb, page-gb for UK searches only.
   name: the device, country, search or page ('' for totals). position is that day's average, so weight it by impressions. */
CREATE TABLE IF NOT EXISTS gsc_days (
  site TEXT NOT NULL, kind TEXT NOT NULL, day TEXT NOT NULL, name TEXT NOT NULL,
  clicks INTEGER NOT NULL, impressions INTEGER NOT NULL, position REAL NOT NULL,
  PRIMARY KEY (site, kind, day, name)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS gsc_status (
  site TEXT PRIMARY KEY,
  saved_at INTEGER,      /* last time recent days were saved */
  back_to TEXT,          /* earliest day saved so far */
  tried_at INTEGER, error TEXT, /* last failure, cleared when it works again */
  sitemaps TEXT          /* what Google says about the site's sitemaps (JSON) */
);
