INSERT INTO users (id, username, email, password, display_name, bio, avatar, is_online, last_seen, created_at)
SELECT
  gen_random_uuid(),
  'kartik',
  'kartik@example.com',
  crypt('password123', gen_salt('bf')),
  'Kartik',
  'Building a louder social app, one post at a time.',
  'data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201080%201080%22%3E%0A%20%20%20%20%20%20%3Cdefs%3E%0A%20%20%20%20%20%20%20%20%3ClinearGradient%20id%3D%22g%22%20x1%3D%220%25%22%20y1%3D%220%25%22%20x2%3D%22100%25%22%20y2%3D%22100%25%22%3E%0A%20%20%20%20%20%20%20%20%20%20%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22hsl(18%2C%2080%25%2C%2058%25)%22%20%2F%3E%0A%20%20%20%20%20%20%20%20%20%20%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22hsl(340%2C%2080%25%2C%2048%25)%22%20%2F%3E%0A%20%20%20%20%20%20%20%20%3C%2FlinearGradient%3E%0A%20%20%20%20%20%20%3C%2Fdefs%3E%0A%20%20%20%20%20%20%3Crect%20width%3D%221080%22%20height%3D%221080%22%20fill%3D%22url(%23g)%22%20%2F%3E%0A%20%20%20%20%20%20%3Ccircle%20cx%3D%22220%22%20cy%3D%22240%22%20r%3D%22120%22%20fill%3D%22rgba(255%2C255%2C255%2C0.15)%22%20%2F%3E%0A%20%20%20%20%20%20%3Ccircle%20cx%3D%22860%22%20cy%3D%22820%22%20r%3D%22160%22%20fill%3D%22rgba(255%2C255%2C255%2C0.08)%22%20%2F%3E%0A%20%20%20%20%20%20%3Ctext%20x%3D%2284%22%20y%3D%22930%22%20fill%3D%22white%22%20font-family%3D%22Arial%2C%20sans-serif%22%20font-size%3D%2284%22%20font-weight%3D%22700%22%3EKartik%3C%2Ftext%3E%0A%20%20%20%20%3C%2Fsvg%3E',
  TRUE,
  NOW(),
  NOW()
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'kartik@example.com');

INSERT INTO users (id, username, email, password, display_name, bio, avatar, is_online, last_seen, created_at)
SELECT
  gen_random_uuid(),
  'maya.frames',
  'maya@example.com',
  crypt('password123', gen_salt('bf')),
  'Maya Frames',
  'Street colors, quick edits, and daily photo walks.',
  'data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2Fsvg%22%20viewBox%3D%220%200%201080%201080%22%3E%0A%20%20%20%20%20%20%3Cdefs%3E%0A%20%20%20%20%20%20%20%20%3ClinearGradient%20id%3D%22g%22%20x1%3D%220%25%22%20y1%3D%220%25%22%20x2%3D%22100%25%22%20y2%3D%22100%25%22%3E%0A%20%20%20%20%20%20%20%20%20%20%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22hsl(35%2C%2080%25%2C%2058%25)%22%20%2F%3E%0A%20%20%20%20%20%20%20%20%20%20%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22hsl(12%2C%2080%25%2C%2048%25)%22%20%2F%3E%0A%20%20%20%20%20%20%20%20%3C%2FlinearGradient%3E%0A%20%20%20%20%20%20%3C%2Fdefs%3E%0A%20%20%20%20%20%20%3Crect%20width%3D%221080%22%20height%3D%221080%22%20fill%3D%22url(%23g)%22%20%2F%3E%0A%20%20%20%20%20%20%3Ccircle%20cx%3D%22220%22%20cy%3D%22240%22%20r%3D%22120%22%20fill%3D%22rgba(255%2C255%2C255%2C0.15)%22%20%2F%3E%0A%20%20%20%20%20%20%3Ccircle%20cx%3D%22860%22%20cy%3D%22820%22%20r%3D%22160%22%20fill%3D%22rgba(255%2C255%2C255%2C0.08)%22%20%2F%3E%0A%20%20%20%20%20%20%3Ctext%20x%3D%2284%22%20y%3D%22930%22%20fill%3D%22white%22%20font-family%3D%22Arial%2C%20sans-serif%22%20font-size%3D%2284%22%20font-weight%3D%22700%22%3EMaya%3C%2Ftext%3E%0A%20%20%20%20%3C%2Fsvg%3E',
  TRUE,
  NOW(),
  NOW()
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'maya@example.com');

INSERT INTO users (id, username, email, password, display_name, bio, avatar, is_online, last_seen, created_at)
SELECT
  gen_random_uuid(),
  'aditya.codes',
  'aditya@example.com',
  crypt('password123', gen_salt('bf')),
  'Aditya Codes',
  'Frontend experiments and coffee-fueled launches.',
  'data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2Fsvg%22%20viewBox%3D%220%200%201080%201080%22%3E%0A%20%20%20%20%20%20%3Cdefs%3E%0A%20%20%20%20%20%20%20%20%3ClinearGradient%20id%3D%22g%22%20x1%3D%220%25%22%20y1%3D%220%25%22%20x2%3D%22100%25%22%20y2%3D%22100%25%22%3E%0A%20%20%20%20%20%20%20%20%20%20%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22hsl(220%2C%2080%25%2C%2058%25)%22%20%2F%3E%0A%20%20%20%20%20%20%20%20%20%20%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22hsl(180%2C%2080%25%2C%2048%25)%22%20%2F%3E%0A%20%20%20%20%20%20%20%20%3C%2FlinearGradient%3E%0A%20%20%20%20%20%20%3C%2Fdefs%3E%0A%20%20%20%20%20%20%3Crect%20width%3D%221080%22%20height%3D%221080%22%20fill%3D%22url(%23g)%22%20%2F%3E%0A%20%20%20%20%20%20%3Ccircle%20cx%3D%22220%22%20cy%3D%22240%22%20r%3D%22120%22%20fill%3D%22rgba(255%2C255%2C255%2C0.15)%22%20%2F%3E%0A%20%20%20%20%20%20%3Ccircle%20cx%3D%22860%22%20cy%3D%22820%22%20r%3D%22160%22%20fill%3D%22rgba(255%2C255%2C255%2C0.08)%22%20%2F%3E%0A%20%20%20%20%20%20%3Ctext%20x%3D%2284%22%20y%3D%22930%22%20fill%3D%22white%22%20font-family%3D%22Arial%2C%20sans-serif%22%20font-size%3D%2284%22%20font-weight%3D%22700%22%3EAditya%3C%2Ftext%3E%0A%20%20%20%20%3C%2Fsvg%3E',
  FALSE,
  NOW(),
  NOW()
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'aditya@example.com');

UPDATE users
SET password = crypt(password, gen_salt('bf'))
WHERE password NOT LIKE '$2%';
