UPDATE post_media
SET url = regexp_replace(url, '^https?://[^/]+/', '')
WHERE url ~ '^https?://';

UPDATE post_media
SET url = regexp_replace(url, '^/+', '')
WHERE url LIKE '/uploads/%';
