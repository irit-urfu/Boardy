CREATE DATABASE IF NOT EXISTS boardy_api
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS boardy_api.comments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ad_id BIGINT UNSIGNED NOT NULL,
  author_id BIGINT UNSIGNED NOT NULL,
  author_name VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX comments_ad_id_id_index (ad_id, id),
  INDEX comments_author_id_index (author_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO boardy_api.comments
  (id, ad_id, author_id, author_name, body, created_at, updated_at)
SELECT c.id, c.ad_id, c.user_id, COALESCE(u.name, 'unknown'), c.body, c.created_at, c.updated_at
FROM boardy.comments c
LEFT JOIN boardy.users u ON u.id = c.user_id;

GRANT ALL PRIVILEGES ON boardy_api.* TO 'boardy'@'%';
FLUSH PRIVILEGES;
