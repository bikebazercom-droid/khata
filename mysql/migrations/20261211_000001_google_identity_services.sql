ALTER TABLE `app_users`
  ADD COLUMN `google_sub` VARCHAR(255) NULL,
  ADD UNIQUE KEY `app_users_google_sub_unique` (`google_sub`);
