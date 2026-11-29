#!/usr/bin/env node
// merge-databases.js - One-time merge of the separate personal and shared
// databases into a single, new database.
//
// Usage:
//   PERSONAL_DATABASE_URL=postgresql://...  \
//   SHARED_DATABASE_URL=postgresql://...    \
//   TARGET_DATABASE_URL=postgresql://...    \
//   node scripts/merge-databases.js [--dry-run]
//
// - Source databases are only read, never written.
// - The target must be empty (no transactions yet). Its schema is created with
//   the same code the server uses (schema.js).
// - Every source category becomes a category on that source's side; rows with a
//   blank category go to that side's "Uncategorized".
// - Everything runs in one transaction on the target. Before committing, the
//   script checks, for each side, that the row count, paid count, total amount
//   and every per-month/per-category count and total match the source exactly.
//   On any mismatch it rolls back and exits with status 1.
// - --dry-run does all of the above and then rolls back.

const { Client } = require('pg');
const { initSchema, UNCATEGORIZED } = require('../schema');

const DRY_RUN = process.argv.includes('--dry-run');

const SOURCES = [
  { side: 'personal', url: process.env.PERSONAL_DATABASE_URL },
  { side: 'shared', url: process.env.SHARED_DATABASE_URL }
];
const TARGET_URL = process.env.TARGET_DATABASE_URL;

const fail = (msg) => {
  console.error(`✗ ${msg}`);
  process.exit(1);
};

const columnsOf = async (client, table) => {
  const { rows } = await client.query(
    'SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1',
    [table]
  );
  return rows.map(r => r.column_name);
};

// SQL for a source transaction's category name. Pre-merge databases store it in
// budget_type; one that already ran a newer server may also have category_id.
const sourceCategoryExpr = async (client) => {
  const txCols = await columnsOf(client, 'transactions');
  if (txCols.includes('category_id')) {
    return {
      join: 'LEFT JOIN categories c ON c.id = t.category_id',
      expr: txCols.includes('budget_type') ? 'COALESCE(c.name, t.budget_type)' : 'c.name'
    };
  }
  return { join: '', expr: 't.budget_type' };
};

// Blank / missing names become "Uncategorized"
const normalizedName = (expr) => `CASE WHEN TRIM(COALESCE(${expr}, '')) = '' THEN '${UNCATEGORIZED}' ELSE ${expr} END`;

const summarize = async (client, { from, nameExpr, where = '', params = [] }) => {
  const totals = (await client.query(
    `SELECT COUNT(*)::int AS count,
            COUNT(*) FILTER (WHERE t."payedOff")::int AS paid,
            COALESCE(SUM(t.amount), 0)::text AS total
     FROM ${from} ${where}`,
    params
  )).rows[0];
  const groups = (await client.query(
    `SELECT TO_CHAR(t.date, 'YYYY-MM') AS month, ${normalizedName(nameExpr)} AS category,
            COUNT(*)::int AS count, SUM(t.amount)::text AS total
     FROM ${from} ${where}
     GROUP BY 1, 2`,
    params
  )).rows;
  const byKey = new Map(groups.map(g => [`${g.month} | ${g.category}`, g]));
  return { ...totals, byKey };
};

const compare = (side, source, target) => {
  const problems = [];
  for (const field of ['count', 'paid', 'total']) {
    if (String(source[field]) !== String(target[field])) {
      problems.push(`${field}: source ${source[field]} vs merged ${target[field]}`);
    }
  }
  const keys = new Set([...source.byKey.keys(), ...target.byKey.keys()]);
  for (const key of keys) {
    const s = source.byKey.get(key);
    const t = target.byKey.get(key);
    if (!s || !t || s.count !== t.count || s.total !== t.total) {
      problems.push(`${key}: source ${s ? `${s.count} / ${s.total}` : 'missing'} vs merged ${t ? `${t.count} / ${t.total}` : 'missing'}`);
    }
  }
  console.log(
    `  ${side.padEnd(8)} transactions ${String(source.count).padStart(5)} → ${String(target.count).padStart(5)}` +
    `   paid ${String(source.paid).padStart(5)} → ${String(target.paid).padStart(5)}` +
    `   total ${source.total} → ${target.total}` +
    `   month×category groups ${source.byKey.size} → ${target.byKey.size}` +
    `   ${problems.length ? '✗ MISMATCH' : '✓'}`
  );
  problems.slice(0, 20).forEach(p => console.log(`      ${p}`));
  if (problems.length > 20) console.log(`      ...and ${problems.length - 20} more`);
  return problems.length === 0;
};

const main = async () => {
  if (!TARGET_URL || SOURCES.some(s => !s.url)) {
    fail('Set PERSONAL_DATABASE_URL, SHARED_DATABASE_URL and TARGET_DATABASE_URL');
  }
  if (new Set([TARGET_URL, ...SOURCES.map(s => s.url)]).size !== 3) {
    fail('The personal, shared and target database URLs must all be different');
  }

  const target = new Client({ connectionString: TARGET_URL });
  await target.connect();

  const existing = await columnsOf(target, 'transactions');
  if (existing.length) {
    const { rows } = await target.query('SELECT COUNT(*)::int AS n FROM transactions');
    if (rows[0].n > 0) fail(`Target already has ${rows[0].n} transactions. Use an empty database.`);
  }

  console.log(DRY_RUN ? 'DRY RUN: nothing will be committed.\n' : '');
  await target.query('BEGIN');

  try {
    await initSchema({
      dialect: 'postgres',
      query: async (sql, params) => (await target.query(sql, params)).rows,
      exec: async (sql, params) => (await target.query(sql, params)).rowCount
    });

    const sourceSummaries = {};

    for (const { side, url } of SOURCES) {
      const source = new Client({ connectionString: url });
      await source.connect();
      try {
        // Read the source in a read-only transaction so it sees one consistent snapshot
        await source.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const { join, expr } = await sourceCategoryExpr(source);
        const dbName = (await source.query('SELECT current_database() AS db')).rows[0].db;

        // Categories: every name used by a transaction, plus empty ones from a categories table
        const names = new Set(
          (await source.query(`SELECT DISTINCT ${normalizedName(expr)} AS name FROM transactions t ${join}`)).rows.map(r => r.name)
        );
        if ((await columnsOf(source, 'categories')).length) {
          (await source.query('SELECT name FROM categories')).rows
            .filter(r => r.name && r.name.trim())
            .forEach(r => names.add(r.name));
        }
        for (const name of names) {
          await target.query(
            'INSERT INTO categories (name, side) VALUES ($1, $2) ON CONFLICT (side, name) DO NOTHING',
            [name, side]
          );
        }
        const categoryIds = new Map(
          (await target.query('SELECT id, name FROM categories WHERE side = $1', [side])).rows.map(r => [r.name, r.id])
        );

        // Transactions. Dates, timestamps and amounts are read as text so nothing
        // shifts through JavaScript Date/number conversion.
        const { rows } = await source.query(
          `SELECT t.date::text AS date, t.name, t.description, t.amount::text AS amount,
                  t."payedOff" AS paid, t.created_at::text AS created_at,
                  ${normalizedName(expr)} AS category
           FROM transactions t ${join}
           ORDER BY t.id`
        );
        for (const r of rows) {
          await target.query(
            `INSERT INTO transactions (date, name, description, category_id, amount, "payedOff", created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [r.date, r.name, r.description, categoryIds.get(r.category), r.amount, r.paid, r.created_at]
          );
        }

        sourceSummaries[side] = await summarize(source, { from: `transactions t ${join}`, nameExpr: expr });
        console.log(`  read ${String(rows.length).padStart(5)} transactions and ${String(names.size).padStart(3)} categories from ${dbName} → ${side}`);
        await source.query('COMMIT');
      } finally {
        await source.end();
      }
    }

    // ---- Verify ----
    console.log('\nVerifying (source → merged):');
    const orphans = (await target.query('SELECT COUNT(*)::int AS n FROM transactions WHERE category_id IS NULL')).rows[0].n;
    let ok = orphans === 0;
    if (orphans) console.log(`  ✗ ${orphans} merged transactions have no category`);

    for (const { side } of SOURCES) {
      const merged = await summarize(target, {
        from: 'transactions t JOIN categories c ON c.id = t.category_id',
        nameExpr: 'c.name',
        where: 'WHERE c.side = $1',
        params: [side]
      });
      ok = compare(side, sourceSummaries[side], merged) && ok;
    }

    const cats = (await target.query('SELECT side, COUNT(*)::int AS n FROM categories GROUP BY side ORDER BY side')).rows;
    console.log(`\n  categories: ${cats.map(c => `${c.side} ${c.n}`).join(', ')}`);

    if (!ok) {
      await target.query('ROLLBACK');
      fail('Verification failed. Nothing was written to the target.');
    }
    if (DRY_RUN) {
      await target.query('ROLLBACK');
      console.log('\n✓ Dry run passed. Rolled back; the target is unchanged.');
    } else {
      await target.query('COMMIT');
      console.log('\n✓ Merge committed.');
    }
  } catch (err) {
    await target.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await target.end();
  }
};

main().catch((err) => {
  console.error('✗ Merge failed:', err.message);
  process.exit(1);
});
