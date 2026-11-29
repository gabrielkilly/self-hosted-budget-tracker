// schema.js - Creates / upgrades the database schema.
//
// Used by server.js on startup and by scripts/merge-databases.js on the
// target database, so both always produce the same tables.
//
// `db` is an adapter: { dialect: 'sqlite' | 'postgres', query(sql, params) -> rows,
//                       exec(sql, params) -> affected row count }
//
// Data model:
//   categories(id, name, side, is_system, created_at)  UNIQUE(side, name)
//   transactions(..., category_id -> categories.id)
// A transaction's side (personal/shared) comes only from its category.
// Each side has a system "Uncategorized" category that can't be renamed or deleted.

const SIDES = ['personal', 'shared'];
const UNCATEGORIZED = 'Uncategorized';

const columnNames = async (db, table) => {
  if (db.dialect === 'sqlite') {
    const rows = await db.query(`PRAGMA table_info(${table})`);
    return rows.map(r => r.name);
  }
  const rows = await db.query(
    'SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1',
    [table]
  );
  return rows.map(r => r.column_name);
};

const initSqlite = async (db, legacySide) => {
  await db.exec(`CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    side TEXT NOT NULL DEFAULT 'personal' CHECK (side IN ('personal', 'shared')),
    is_system INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (side, name)
  )`);

  // v0.0.9 created categories with UNIQUE(name) and no side. SQLite can't drop
  // an inline constraint, so rebuild the table, keeping ids.
  const catCols = await columnNames(db, 'categories');
  if (!catCols.includes('side')) {
    await db.exec('ALTER TABLE categories RENAME TO categories_old');
    await db.exec(`CREATE TABLE categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      side TEXT NOT NULL DEFAULT 'personal' CHECK (side IN ('personal', 'shared')),
      is_system INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (side, name)
    )`);
    await db.exec(
      'INSERT INTO categories (id, name, side, is_system, created_at) SELECT id, name, ?, 0, created_at FROM categories_old',
      [legacySide]
    );
    await db.exec('DROP TABLE categories_old');
  }

  await db.exec(`CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date DATE NOT NULL,
    name TEXT,
    description TEXT,
    category_id INTEGER REFERENCES categories(id),
    amount DECIMAL(10, 2) NOT NULL,
    "payedOff" BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`);
  const txCols = await columnNames(db, 'transactions');
  if (!txCols.includes('category_id')) {
    await db.exec('ALTER TABLE transactions ADD COLUMN category_id INTEGER REFERENCES categories(id)');
  }
  await db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_category_id ON transactions(category_id)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date)');

  for (const side of SIDES) {
    await db.exec('INSERT OR IGNORE INTO categories (name, side, is_system) VALUES (?, ?, 1)', [UNCATEGORIZED, side]);
    await db.exec('UPDATE categories SET is_system = 1 WHERE name = ? AND side = ?', [UNCATEGORIZED, side]);
  }

  // Legacy rows identified their category by name in budget_type
  if (txCols.includes('budget_type')) {
    await db.exec(
      `INSERT OR IGNORE INTO categories (name, side)
       SELECT DISTINCT budget_type, ? FROM transactions
       WHERE category_id IS NULL AND TRIM(COALESCE(budget_type, '')) <> ''`,
      [legacySide]
    );
    await db.exec(
      `UPDATE transactions SET category_id =
         (SELECT c.id FROM categories c WHERE c.side = ? AND c.name = transactions.budget_type)
       WHERE category_id IS NULL AND TRIM(COALESCE(budget_type, '')) <> ''`,
      [legacySide]
    );
  }
  await db.exec(
    `UPDATE transactions SET category_id =
       (SELECT id FROM categories WHERE side = ? AND name = ?)
     WHERE category_id IS NULL`,
    [legacySide, UNCATEGORIZED]
  );
};

const initPostgres = async (db, legacySide) => {
  await db.exec(`CREATE TABLE IF NOT EXISTS categories (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    side VARCHAR(10) NOT NULL DEFAULT 'personal' CHECK (side IN ('personal', 'shared')),
    is_system BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`);

  // Upgrade a v0.0.9 categories table (UNIQUE(name), no side)
  await db.exec('ALTER TABLE categories ADD COLUMN IF NOT EXISTS side VARCHAR(10)');
  await db.exec('UPDATE categories SET side = $1 WHERE side IS NULL', [legacySide]);
  await db.exec("ALTER TABLE categories ALTER COLUMN side SET DEFAULT 'personal'");
  await db.exec('ALTER TABLE categories ALTER COLUMN side SET NOT NULL');
  await db.exec('ALTER TABLE categories ADD COLUMN IF NOT EXISTS is_system BOOLEAN NOT NULL DEFAULT FALSE');
  await db.exec('ALTER TABLE categories DROP CONSTRAINT IF EXISTS categories_name_key');
  await db.exec('CREATE UNIQUE INDEX IF NOT EXISTS categories_side_name_key ON categories (side, name)');

  await db.exec(`CREATE TABLE IF NOT EXISTS transactions (
    id SERIAL PRIMARY KEY,
    date DATE NOT NULL,
    name VARCHAR(255),
    description TEXT,
    category_id INTEGER REFERENCES categories(id),
    amount DECIMAL(10, 2) NOT NULL,
    "payedOff" BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`);
  await db.exec('ALTER TABLE transactions ADD COLUMN IF NOT EXISTS category_id INTEGER REFERENCES categories(id)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_category_id ON transactions(category_id)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date)');

  for (const side of SIDES) {
    await db.exec(
      `INSERT INTO categories (name, side, is_system) VALUES ($1, $2, TRUE)
       ON CONFLICT (side, name) DO UPDATE SET is_system = TRUE`,
      [UNCATEGORIZED, side]
    );
  }

  const txCols = await columnNames(db, 'transactions');
  if (txCols.includes('budget_type')) {
    await db.exec(
      `INSERT INTO categories (name, side)
       SELECT DISTINCT budget_type, $1 FROM transactions
       WHERE category_id IS NULL AND TRIM(COALESCE(budget_type, '')) <> ''
       ON CONFLICT (side, name) DO NOTHING`,
      [legacySide]
    );
    await db.exec(
      `UPDATE transactions t SET category_id = c.id
       FROM categories c
       WHERE t.category_id IS NULL AND c.side = $1 AND c.name = t.budget_type
         AND TRIM(COALESCE(t.budget_type, '')) <> ''`,
      [legacySide]
    );
  }
  await db.exec(
    `UPDATE transactions SET category_id =
       (SELECT id FROM categories WHERE side = $1 AND name = $2)
     WHERE category_id IS NULL`,
    [legacySide, UNCATEGORIZED]
  );
};

const initSchema = async (db, { legacySide = 'personal' } = {}) => {
  if (!SIDES.includes(legacySide)) {
    throw new Error(`LEGACY_SIDE must be one of ${SIDES.join(', ')} (got "${legacySide}")`);
  }
  if (db.dialect === 'sqlite') await initSqlite(db, legacySide);
  else await initPostgres(db, legacySide);
};

module.exports = { initSchema, SIDES, UNCATEGORIZED };
