-- Widen app_users.phone from VARCHAR(64) to VARCHAR(191) so archived/deleted phone tombstones fit cleanly
ALTER TABLE `app_users` MODIFY COLUMN `phone` VARCHAR(191) NULL;
