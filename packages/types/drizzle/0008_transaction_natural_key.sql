ALTER TABLE `transactions` ADD `occurrence` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
-- Backfill (hand-written, ADR-0005): number identical Transactions per Account
-- in the order they were stored. Rows numbered 1 already hold the default.
UPDATE `transactions` SET `occurrence` = `numbered`.`rn`
FROM (
	SELECT `id`, ROW_NUMBER() OVER (
		PARTITION BY `account_id`, `date`, `description`, `amount_cents`
		ORDER BY `created_at`, `id`
	) AS `rn`
	FROM `transactions`
) AS `numbered`
WHERE `numbered`.`id` = `transactions`.`id` AND `numbered`.`rn` > 1;--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_natural_key_unq` ON `transactions` (`account_id`,`date`,`description`,`amount_cents`,`occurrence`);
