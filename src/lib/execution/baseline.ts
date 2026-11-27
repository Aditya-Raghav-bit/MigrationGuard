/**
 * Sample baseline schema and seed data loaded into disposable test databases
 * before executing a submitted migration. This lets developers test migrations
 * (including adding NOT NULL constraints, indexes, or column drops) against
 * realistic existing tables and rows.
 */
export const BASELINE_SCHEMA_SQL = `
CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  deprecated_username TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE customers (
  id SERIAL PRIMARY KEY,
  full_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE orders (
  id SERIAL PRIMARY KEY,
  customer_id INT NOT NULL REFERENCES customers(id),
  total_cents INT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE legacy_sessions (
  id SERIAL PRIMARY KEY,
  token TEXT NOT NULL
);

CREATE TABLE audit_events (
  id SERIAL PRIMARY KEY,
  event_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO users (email, deprecated_username) VALUES
  ('alice@example.com', 'alice'),
  ('bob@example.com', 'bob');

INSERT INTO customers (full_name) VALUES
  ('Alice Johnson'),
  ('Bob Smith');

INSERT INTO orders (customer_id, total_cents, status) VALUES
  (1, 4900, 'paid'),
  (2, 12500, 'pending');
`;
