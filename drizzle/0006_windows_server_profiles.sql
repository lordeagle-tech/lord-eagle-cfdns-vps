CREATE TABLE IF NOT EXISTS windows_servers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  owner_id INT NOT NULL,
  name VARCHAR(191) NOT NULL,
  host VARCHAR(255) NOT NULL,
  port INT NOT NULL DEFAULT 3389,
  username VARCHAR(191),
  windows_version VARCHAR(191),
  edition VARCHAR(191),
  build VARCHAR(100),
  machine_name VARCHAR(191),
  server_role VARCHAR(191),
  notes TEXT,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX windows_servers_owner_idx (owner_id)
);
