CREATE TABLE IF NOT EXISTS projects (
  id VARCHAR(64) PRIMARY KEY,
  title VARCHAR(255) NOT NULL DEFAULT 'Untitled Project',
  schema_version INT NOT NULL DEFAULT 1,
  clip_count INT NOT NULL DEFAULT 0,
  total_duration DOUBLE NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS project_documents (
  project_id VARCHAR(64) PRIMARY KEY,
  schema_version INT NOT NULL DEFAULT 1,
  document_json JSON NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_project_documents_project
    FOREIGN KEY (project_id) REFERENCES projects(id)
    ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS assets (
  asset_id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  filename VARCHAR(255) NOT NULL UNIQUE,
  mime_type VARCHAR(128) NOT NULL,
  url VARCHAR(512) NOT NULL,
  duration DOUBLE NOT NULL,
  width INT NOT NULL,
  height INT NOT NULL,
  fps DOUBLE NULL,
  video_codec VARCHAR(64) NOT NULL,
  audio_codec VARCHAR(64) NULL,
  has_audio BOOLEAN NOT NULL DEFAULT FALSE,
  bitrate BIGINT NULL,
  size_bytes BIGINT NULL,
  format_name VARCHAR(128) NULL,
  uploaded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS project_assets (
  project_id VARCHAR(64) NOT NULL,
  asset_id VARCHAR(64) NOT NULL,
  added_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (project_id, asset_id),
  CONSTRAINT fk_project_assets_project
    FOREIGN KEY (project_id) REFERENCES projects(id)
    ON DELETE CASCADE,
  CONSTRAINT fk_project_assets_asset
    FOREIGN KEY (asset_id) REFERENCES assets(asset_id)
    ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS exports (
  id VARCHAR(64) PRIMARY KEY,
  project_id VARCHAR(64) NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'queued',
  progress INT NOT NULL DEFAULT 0,
  settings_json JSON NOT NULL,
  total_duration DOUBLE NOT NULL DEFAULT 0,
  output_filename VARCHAR(255) NOT NULL,
  output_path VARCHAR(512) NOT NULL,
  download_url VARCHAR(512) NULL,
  output_metadata_json JSON NULL,
  error_message TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP NULL,
  CONSTRAINT fk_exports_project
    FOREIGN KEY (project_id) REFERENCES projects(id)
    ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS asset_transcripts (
  asset_id VARCHAR(64) PRIMARY KEY,
  language VARCHAR(16) NULL,
  model_size VARCHAR(32) NOT NULL DEFAULT 'base',
  segments_json JSON NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_asset_transcripts_asset
    FOREIGN KEY (asset_id) REFERENCES assets(asset_id)
    ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS asset_highlights (
  asset_id VARCHAR(64) PRIMARY KEY,
  config_json JSON NOT NULL,
  audio_analyzed BOOLEAN NOT NULL DEFAULT FALSE,
  highlights_json JSON NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_asset_highlights_asset
    FOREIGN KEY (asset_id) REFERENCES assets(asset_id)
    ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS media_imports (
  id VARCHAR(64) PRIMARY KEY,
  project_id VARCHAR(64) NULL,
  source_url TEXT NOT NULL,
  platform VARCHAR(32) NOT NULL DEFAULT 'web',
  title VARCHAR(255) NOT NULL DEFAULT 'Imported Video',
  status VARCHAR(32) NOT NULL DEFAULT 'queued',
  progress INT NOT NULL DEFAULT 0,
  options_json JSON NOT NULL,
  asset_id VARCHAR(64) NULL,
  error_message TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP NULL,
  CONSTRAINT fk_media_imports_project
    FOREIGN KEY (project_id) REFERENCES projects(id)
    ON DELETE SET NULL,
  CONSTRAINT fk_media_imports_asset
    FOREIGN KEY (asset_id) REFERENCES assets(asset_id)
    ON DELETE SET NULL
);