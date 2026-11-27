export type MigrationPreset = {
  id: string;
  label: string;
  description: string;
  sql: string;
};

export const migrationPresets: MigrationPreset[] = [
  {
    id: "safe",
    label: "Safe addition",
    description: "Nullable column and concurrent index build.",
    sql: `ALTER TABLE customers
  ADD COLUMN preferred_name TEXT;

CREATE INDEX CONCURRENTLY customers_preferred_name_idx
  ON customers (preferred_name);`,
  },
  {
    id: "locking",
    label: "Locking risks",
    description: "Type change, non-concurrent index, and volatile default.",
    sql: `ALTER TABLE orders
  ALTER COLUMN total_cents TYPE BIGINT;

ALTER TABLE orders
  ADD COLUMN tracking_token UUID DEFAULT gen_random_uuid();

CREATE INDEX orders_customer_id_idx
  ON orders (customer_id);`,
  },
  {
    id: "destructive",
    label: "Destructive & integrity",
    description: "Table drop, column removal, NOT NULL, and disabled trigger.",
    sql: `DROP TABLE legacy_sessions;

ALTER TABLE users
  DROP COLUMN deprecated_username;

ALTER TABLE users
  ALTER COLUMN email SET NOT NULL;

ALTER TABLE orders
  DISABLE TRIGGER ALL;`,
  },
];

export const defaultPreset = migrationPresets[0]!;
