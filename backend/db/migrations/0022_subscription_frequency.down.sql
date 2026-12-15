-- An older worker would silently charge non-monthly plans every month.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM subscriptions WHERE frequency <> 'monthly' AND stopped_at IS NULL) THEN
        RAISE EXCEPTION 'Stop non-monthly schedules before rolling back subscription frequencies';
    END IF;
END $$;
ALTER TABLE subscriptions DROP COLUMN frequency;
