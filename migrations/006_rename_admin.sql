UPDATE users
SET email = 'admin'
WHERE email = 'admin@liantiange.local'
  AND NOT EXISTS (SELECT 1 FROM users WHERE email = 'admin');
