WITH ids AS (
  SELECT
    (SELECT id FROM users WHERE email = 'kartik@example.com') AS kartik_id,
    (SELECT id FROM users WHERE email = 'maya@example.com') AS maya_id,
    (SELECT id FROM users WHERE email = 'aditya@example.com') AS aditya_id
)
INSERT INTO follows (follower_id, following_id)
SELECT ids.kartik_id, ids.maya_id FROM ids
WHERE ids.kartik_id IS NOT NULL
  AND ids.maya_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM follows f WHERE f.follower_id = ids.kartik_id AND f.following_id = ids.maya_id
  );

WITH ids AS (
  SELECT
    (SELECT id FROM users WHERE email = 'kartik@example.com') AS kartik_id,
    (SELECT id FROM users WHERE email = 'aditya@example.com') AS aditya_id
)
INSERT INTO follows (follower_id, following_id)
SELECT ids.kartik_id, ids.aditya_id FROM ids
WHERE ids.kartik_id IS NOT NULL
  AND ids.aditya_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM follows f WHERE f.follower_id = ids.kartik_id AND f.following_id = ids.aditya_id
  );

WITH ids AS (
  SELECT
    (SELECT id FROM users WHERE email = 'kartik@example.com') AS kartik_id,
    (SELECT id FROM users WHERE email = 'maya@example.com') AS maya_id,
    (SELECT id FROM users WHERE email = 'aditya@example.com') AS aditya_id
),
posts_to_insert AS (
  SELECT gen_random_uuid() AS post_id, ids.maya_id AS author_id, 'Golden hour, fast shutter, no filter. The street did the work.' AS caption, NOW() - INTERVAL '90 minutes' AS created_at, 'Golden Hour' AS art_label, 42 AS hue_a, 8 AS hue_b
  FROM ids
  WHERE ids.maya_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM posts WHERE caption = 'Golden hour, fast shutter, no filter. The street did the work.')
  UNION ALL
  SELECT gen_random_uuid(), ids.aditya_id, 'Shipped a cleaner profile grid tonight. Small polish compounds fast.', NOW() - INTERVAL '5 hours', 'Ship It', 205, 260
  FROM ids
  WHERE ids.aditya_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM posts WHERE caption = 'Shipped a cleaner profile grid tonight. Small polish compounds fast.')
  UNION ALL
  SELECT gen_random_uuid(), ids.kartik_id, 'First sprint of the redesign done. Feed feels tighter already.', NOW() - INTERVAL '12 hours', 'Sprint One', 18, 330
  FROM ids
  WHERE ids.kartik_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM posts WHERE caption = 'First sprint of the redesign done. Feed feels tighter already.')
),
inserted_posts AS (
  INSERT INTO posts (id, author_id, caption, created_at)
  SELECT post_id, author_id, caption, created_at FROM posts_to_insert
  RETURNING id, caption
)
INSERT INTO post_media (post_id, url, type, position)
SELECT
  p.post_id,
  'data:image/svg+xml;charset=UTF-8,' || replace(replace(replace(replace(replace(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1080"><defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="hsl(' || p.hue_a || ', 80%, 58%)" /><stop offset="100%" stop-color="hsl(' || p.hue_b || ', 80%, 48%)" /></linearGradient></defs><rect width="1080" height="1080" fill="url(#g)" /><circle cx="220" cy="240" r="120" fill="rgba(255,255,255,0.15)" /><circle cx="860" cy="820" r="160" fill="rgba(255,255,255,0.08)" /><text x="84" y="930" fill="white" font-family="Arial, sans-serif" font-size="84" font-weight="700">' || p.art_label || '</text></svg>',
    '%', '%25'),
    ' ', '%20'),
    '#', '%23'),
    '<', '%3C'),
    '>', '%3E'),
  'image',
  0
FROM posts_to_insert p
JOIN inserted_posts i ON i.id = p.post_id;

WITH ids AS (
  SELECT
    (SELECT id FROM users WHERE email = 'kartik@example.com') AS kartik_id,
    (SELECT id FROM users WHERE email = 'maya@example.com') AS maya_id,
    (SELECT id FROM users WHERE email = 'aditya@example.com') AS aditya_id,
    (SELECT id FROM posts WHERE caption = 'Golden hour, fast shutter, no filter. The street did the work.') AS post_one,
    (SELECT id FROM posts WHERE caption = 'Shipped a cleaner profile grid tonight. Small polish compounds fast.') AS post_two,
    (SELECT id FROM posts WHERE caption = 'First sprint of the redesign done. Feed feels tighter already.') AS post_three
)
INSERT INTO likes (post_id, user_id, created_at)
SELECT ids.post_one, ids.kartik_id, NOW() - INTERVAL '45 minutes' FROM ids
WHERE ids.post_one IS NOT NULL AND ids.kartik_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM likes WHERE post_id = ids.post_one AND user_id = ids.kartik_id)
UNION ALL
SELECT ids.post_one, ids.aditya_id, NOW() - INTERVAL '44 minutes' FROM ids
WHERE ids.post_one IS NOT NULL AND ids.aditya_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM likes WHERE post_id = ids.post_one AND user_id = ids.aditya_id)
UNION ALL
SELECT ids.post_two, ids.kartik_id, NOW() - INTERVAL '4 hours' FROM ids
WHERE ids.post_two IS NOT NULL AND ids.kartik_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM likes WHERE post_id = ids.post_two AND user_id = ids.kartik_id)
UNION ALL
SELECT ids.post_three, ids.maya_id, NOW() - INTERVAL '11 hours' FROM ids
WHERE ids.post_three IS NOT NULL AND ids.maya_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM likes WHERE post_id = ids.post_three AND user_id = ids.maya_id);

WITH ids AS (
  SELECT
    (SELECT id FROM users WHERE email = 'kartik@example.com') AS kartik_id,
    (SELECT id FROM users WHERE email = 'maya@example.com') AS maya_id,
    (SELECT id FROM posts WHERE caption = 'Golden hour, fast shutter, no filter. The street did the work.') AS post_one,
    (SELECT id FROM posts WHERE caption = 'First sprint of the redesign done. Feed feels tighter already.') AS post_three
)
INSERT INTO comments (id, post_id, author_id, text, created_at)
SELECT gen_random_uuid(), ids.post_one, ids.kartik_id, 'This color balance is sharp.', NOW() - INTERVAL '40 minutes' FROM ids
WHERE ids.post_one IS NOT NULL AND ids.kartik_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM comments WHERE post_id = ids.post_one AND author_id = ids.kartik_id AND text = 'This color balance is sharp.')
UNION ALL
SELECT gen_random_uuid(), ids.post_three, ids.maya_id, 'Now it looks like a real launch.', NOW() - INTERVAL '20 minutes' FROM ids
WHERE ids.post_three IS NOT NULL AND ids.maya_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM comments WHERE post_id = ids.post_three AND author_id = ids.maya_id AND text = 'Now it looks like a real launch.');

WITH ids AS (
  SELECT
    (SELECT id FROM users WHERE email = 'kartik@example.com') AS kartik_id,
    (SELECT id FROM users WHERE email = 'maya@example.com') AS maya_id,
    (SELECT id FROM users WHERE email = 'aditya@example.com') AS aditya_id
)
INSERT INTO messages (id, sender_id, receiver_id, text, created_at, read)
SELECT gen_random_uuid(), ids.maya_id, ids.kartik_id, 'Push the new feed card live when you can.', NOW() - INTERVAL '110 minutes', TRUE FROM ids
WHERE ids.maya_id IS NOT NULL AND ids.kartik_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM messages WHERE sender_id = ids.maya_id AND receiver_id = ids.kartik_id AND text = 'Push the new feed card live when you can.')
UNION ALL
SELECT gen_random_uuid(), ids.kartik_id, ids.maya_id, 'Already on it. Want search next?', NOW() - INTERVAL '105 minutes', TRUE FROM ids
WHERE ids.maya_id IS NOT NULL AND ids.kartik_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM messages WHERE sender_id = ids.kartik_id AND receiver_id = ids.maya_id AND text = 'Already on it. Want search next?')
UNION ALL
SELECT gen_random_uuid(), ids.aditya_id, ids.kartik_id, 'Profile stats route is wired now.', NOW() - INTERVAL '70 minutes', FALSE FROM ids
WHERE ids.aditya_id IS NOT NULL AND ids.kartik_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM messages WHERE sender_id = ids.aditya_id AND receiver_id = ids.kartik_id AND text = 'Profile stats route is wired now.');
