-- Initial Hostinger MySQL / MariaDB schema for BanglaKhata
-- Engine: InnoDB, Charset: utf8mb4 (full Bengali + emoji support)

CREATE TABLE IF NOT EXISTS `businesses` (
  `id` VARCHAR(36) NOT NULL,
  `name` VARCHAR(255) NOT NULL DEFAULT 'আমার খাতা',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `app_users` (
  `id` VARCHAR(36) NOT NULL,
  `clerk_user_id` VARCHAR(255) NULL,
  `firebase_uid` VARCHAR(255) NULL,
  `supabase_uid` VARCHAR(255) NULL,
  `phone` VARCHAR(64) NULL,
  `verified_email` VARCHAR(255) NULL,
  `language` VARCHAR(32) NULL,
  `phone_session_version` INT NOT NULL DEFAULT 0,
  `business_id` VARCHAR(36) NOT NULL,
  `role` ENUM('owner', 'staff') NOT NULL DEFAULT 'owner',
  `display_name` VARCHAR(255) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `login_source` ENUM('play_store', 'app_store', 'web') NULL DEFAULT 'web',
  `device_meta` TEXT NULL,
  `last_login` DATETIME(3) NULL,
  `last_logout` DATETIME(3) NULL,
  `status` ENUM('active', 'suspended') NOT NULL DEFAULT 'active',
  `worker_access_deleted_at` DATETIME(3) NULL,
  `adjustment_party_ids` JSON NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `app_users_clerk_user_id_unique` (`clerk_user_id`),
  UNIQUE KEY `app_users_firebase_uid_unique` (`firebase_uid`),
  UNIQUE KEY `app_users_supabase_uid_unique` (`supabase_uid`),
  UNIQUE KEY `app_users_phone_unique` (`phone`),
  KEY `app_users_business_id_idx` (`business_id`),
  CONSTRAINT `app_users_business_id_fk` FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `app_user_login_sessions` (
  `user_id` VARCHAR(36) NOT NULL,
  `session_id` VARCHAR(191) NOT NULL,
  `revoked_at` DATETIME(3) NULL,
  PRIMARY KEY (`user_id`, `session_id`),
  CONSTRAINT `app_user_login_sessions_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `app_users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `business_settings` (
  `id` VARCHAR(36) NOT NULL,
  `business_id` VARCHAR(36) NULL,
  `store_name` VARCHAR(255) NOT NULL DEFAULT 'আমার খাতা',
  `language` VARCHAR(64) NOT NULL DEFAULT 'English',
  `online_collection_balance` DECIMAL(20, 2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (`id`),
  UNIQUE KEY `business_settings_business_id_unique` (`business_id`),
  CONSTRAINT `business_settings_business_id_fk` FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `parties` (
  `id` VARCHAR(36) NOT NULL,
  `business_id` VARCHAR(36) NULL,
  `name` VARCHAR(255) NOT NULL,
  `phone` VARCHAR(64) NOT NULL DEFAULT '',
  `role` ENUM('CUSTOMER', 'SUPPLIER') NOT NULL,
  `current_balance` DECIMAL(20, 2) NOT NULL DEFAULT 0.00,
  `balance_type` ENUM('YOU_WILL_GIVE', 'YOU_WILL_GET') NOT NULL DEFAULT 'YOU_WILL_GET',
  `due_date` VARCHAR(10) NULL,
  `last_transaction_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `parties_business_recent_activity_idx` (`business_id`, `last_transaction_at`, `created_at`),
  CONSTRAINT `parties_business_id_fk` FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ledger_entries` (
  `id` VARCHAR(36) NOT NULL,
  `party_id` VARCHAR(36) NOT NULL,
  `created_by_user_id` VARCHAR(36) NULL,
  `type` ENUM('YOU_GAVE', 'YOU_GOT') NOT NULL,
  `amount` DECIMAL(20, 2) NOT NULL,
  `description` TEXT NOT NULL,
  `bill_reference` VARCHAR(255) NULL,
  `bill_image` TEXT NULL,
  `due_date` VARCHAR(10) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `is_transfer` TINYINT(1) NOT NULL DEFAULT 0,
  `transfer_party_id` VARCHAR(36) NULL,
  `linked_entry_id` VARCHAR(36) NULL,
  PRIMARY KEY (`id`),
  KEY `ledger_entries_party_created_idx` (`party_id`, `created_at`),
  KEY `ledger_entries_transfer_party_idx` (`transfer_party_id`),
  KEY `ledger_entries_linked_entry_idx` (`linked_entry_id`),
  CONSTRAINT `ledger_entries_party_id_fk` FOREIGN KEY (`party_id`) REFERENCES `parties` (`id`) ON DELETE CASCADE,
  CONSTRAINT `ledger_entries_transfer_party_id_fk` FOREIGN KEY (`transfer_party_id`) REFERENCES `parties` (`id`) ON DELETE SET NULL,
  CONSTRAINT `ledger_entries_linked_entry_id_fk` FOREIGN KEY (`linked_entry_id`) REFERENCES `ledger_entries` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ledger_request_receipts` (
  `id` VARCHAR(36) NOT NULL,
  `business_id` VARCHAR(36) NOT NULL,
  `actor_id` VARCHAR(128) NOT NULL,
  `client_request_id` VARCHAR(36) NOT NULL,
  `fingerprint` VARCHAR(128) NOT NULL,
  `source_entry` JSON NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `ledger_request_actor_business_unique` (`business_id`, `actor_id`, `client_request_id`),
  CONSTRAINT `ledger_request_receipts_business_id_fk` FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_businesses` (
  `user_id` VARCHAR(36) NOT NULL,
  `business_id` VARCHAR(36) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`user_id`, `business_id`),
  KEY `user_businesses_business_id_idx` (`business_id`),
  CONSTRAINT `user_businesses_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `app_users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `user_businesses_business_id_fk` FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `worker_invites` (
  `id` VARCHAR(36) NOT NULL,
  `business_id` VARCHAR(36) NOT NULL,
  `email` VARCHAR(255) NULL,
  `phone` VARCHAR(64) NULL,
  `pending_email` VARCHAR(255) NULL,
  `pending_phone` VARCHAR(64) NULL,
  `party_ids` JSON NOT NULL,
  `adjustment_party_ids` JSON NOT NULL,
  `status` ENUM('pending', 'claimed', 'revoked') NOT NULL DEFAULT 'pending',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `claimed_at` DATETIME(3) NULL,
  `claimed_user_id` VARCHAR(36) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `worker_invites_pending_email_unique` (`pending_email`),
  UNIQUE KEY `worker_invites_pending_phone_unique` (`pending_phone`),
  KEY `worker_invites_business_id_idx` (`business_id`),
  CONSTRAINT `worker_invites_business_id_fk` FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`) ON DELETE CASCADE,
  CONSTRAINT `worker_invites_claimed_user_id_fk` FOREIGN KEY (`claimed_user_id`) REFERENCES `app_users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `worker_party_assignments` (
  `user_id` VARCHAR(36) NOT NULL,
  `party_id` VARCHAR(36) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`user_id`, `party_id`),
  KEY `worker_party_assignments_party_id_idx` (`party_id`),
  CONSTRAINT `worker_party_assignments_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `app_users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `worker_party_assignments_party_id_fk` FOREIGN KEY (`party_id`) REFERENCES `parties` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `otp_codes` (
  `id` VARCHAR(36) NOT NULL,
  `phone` VARCHAR(64) NOT NULL,
  `code` VARCHAR(128) NOT NULL,
  `verified` TINYINT(1) NOT NULL DEFAULT 0,
  `expires_at` DATETIME(3) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `otp_codes_phone_created_idx` (`phone`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `otp_rate_limit_counters` (
  `scope` VARCHAR(64) NOT NULL,
  `key_hash` VARCHAR(128) NOT NULL,
  `total_hits` INT NOT NULL,
  `reset_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`scope`, `key_hash`),
  KEY `otp_rate_limit_counters_reset_at_idx` (`reset_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `admin_otp_config` (
  `id` VARCHAR(36) NOT NULL,
  `gateway_url` VARCHAR(512) NOT NULL DEFAULT '',
  `api_key` VARCHAR(512) NOT NULL DEFAULT '',
  `remaining_balance` INT NOT NULL DEFAULT 0,
  `updated_at` DATETIME(3) NULL,
  `enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `sender` VARCHAR(128) NOT NULL DEFAULT '',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_login_events` (
  `id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `occurred_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `ip` VARCHAR(64) NULL,
  `device` TEXT NOT NULL,
  `auth_method` VARCHAR(64) NOT NULL,
  `source` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `user_login_events_user_time_idx` (`user_id`, `occurred_at`),
  KEY `user_login_events_time_idx` (`occurred_at`),
  CONSTRAINT `user_login_events_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `app_users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_presence` (
  `user_id` VARCHAR(36) NOT NULL,
  `session_id` VARCHAR(191) NOT NULL,
  `last_seen_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`user_id`, `session_id`),
  KEY `user_presence_last_seen_idx` (`last_seen_at`),
  CONSTRAINT `user_presence_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `app_users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `blocked_ips` (
  `ip` VARCHAR(64) NOT NULL,
  `reason` TEXT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`ip`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `preapproved_logins` (
  `id` VARCHAR(36) NOT NULL,
  `kind` VARCHAR(32) NOT NULL,
  `identifier` VARCHAR(191) NOT NULL,
  `note` TEXT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `preapproved_logins_kind_identifier_idx` (`kind`, `identifier`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_login_attempts` (
  `id` VARCHAR(36) NOT NULL,
  `identifier` VARCHAR(191) NOT NULL,
  `auth_method` VARCHAR(64) NOT NULL,
  `stage` VARCHAR(64) NOT NULL,
  `error_code` VARCHAR(128) NOT NULL,
  `ip` VARCHAR(64) NULL,
  `device` TEXT NOT NULL,
  `occurred_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `user_login_attempts_time_idx` (`occurred_at`),
  KEY `user_login_attempts_identifier_time_idx` (`identifier`, `occurred_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `download_configs` (
  `id` VARCHAR(36) NOT NULL,
  `android_store_url` VARCHAR(512) NOT NULL DEFAULT '',
  `android_apk_url` VARCHAR(512) NOT NULL DEFAULT '',
  `ios_store_url` VARCHAR(512) NOT NULL DEFAULT '',
  `website_url` VARCHAR(512) NOT NULL DEFAULT '',
  `support_phone` VARCHAR(64) NOT NULL DEFAULT '',
  `support_email` VARCHAR(255) NOT NULL DEFAULT '',
  `windows_exe_url` VARCHAR(512) NOT NULL DEFAULT '',
  `updated_at` DATETIME(3) NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `notifications` (
  `id` VARCHAR(36) NOT NULL,
  `business_id` VARCHAR(36) NOT NULL,
  `recipient_user_id` VARCHAR(36) NOT NULL,
  `actor_user_id` VARCHAR(36) NULL,
  `actor_name` VARCHAR(255) NOT NULL,
  `party_id` VARCHAR(36) NULL,
  `party_name` VARCHAR(255) NULL,
  `entry_id` VARCHAR(36) NULL,
  `entry_count` INT NOT NULL DEFAULT 1,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `read_at` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  KEY `notifications_recipient_business_created_idx` (`recipient_user_id`, `business_id`, `created_at`),
  CONSTRAINT `notifications_business_id_fk` FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`) ON DELETE CASCADE,
  CONSTRAINT `notifications_recipient_user_id_fk` FOREIGN KEY (`recipient_user_id`) REFERENCES `app_users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `notifications_actor_user_id_fk` FOREIGN KEY (`actor_user_id`) REFERENCES `app_users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `owner_push_tokens` (
  `id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `token` VARCHAR(255) NOT NULL,
  `platform` VARCHAR(64) NOT NULL,
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `owner_push_tokens_token_unique` (`token`),
  KEY `owner_push_tokens_user_id_idx` (`user_id`),
  CONSTRAINT `owner_push_tokens_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `app_users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `staff_personnel` (
  `id` VARCHAR(36) NOT NULL,
  `business_id` VARCHAR(36) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `queue_order` INT NOT NULL DEFAULT 0,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `staff_personnel_business_id_idx` (`business_id`),
  CONSTRAINT `staff_personnel_business_id_fk` FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `staff_deployment_logs` (
  `id` VARCHAR(36) NOT NULL,
  `business_id` VARCHAR(36) NOT NULL,
  `staff_id` VARCHAR(36) NULL,
  `staff_name` VARCHAR(255) NOT NULL,
  `destination` VARCHAR(255) NOT NULL,
  `deployed_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `staff_deployment_logs_business_id_idx` (`business_id`),
  CONSTRAINT `staff_deployment_logs_business_id_fk` FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `staff_destinations` (
  `id` VARCHAR(36) NOT NULL,
  `business_id` VARCHAR(36) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `staff_destinations_business_id_idx` (`business_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `realtime_events` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `business_id` VARCHAR(36) NOT NULL,
  `publisher_id` VARCHAR(36) NOT NULL,
  `event_type` VARCHAR(64) NOT NULL,
  `payload` JSON NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `realtime_events_business_id_idx` (`business_id`, `id`),
  KEY `realtime_events_created_at_idx` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
