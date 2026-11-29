// server.js - Node.js/Express API for Transaction Data
// For SQLite (development) or PostgreSQL (production)
//
// Every transaction belongs to a category, and every category belongs to a
// side: 'personal' or 'shared'. Most read endpoints accept ?side=personal|shared
// (omit it for both sides).

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const { Pool } = require('pg'); // For PostgreSQL
const { initSchema, SIDES, UNCATEGORIZED } = require('./schema');

const app = express();
const PORT = process.env.PORT || 3001;
const HOST = process.env.HOST || '0.0.0.0'; // Listen on all network interfaces
// Side given to existing categories when upgrading a pre-merge (single side) database
const LEGACY_SIDE = process.env.LEGACY_SIDE || 'personal';

// CORS configuration
const allowedOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map(origin => origin.trim())
  : [
      'http://localhost:3000'
    ];

console.log('✓ CORS allowed origins:', allowedOrigins);

app.use(cors({
  origin: function (origin, callback) {
    // Allow requests with no origin (like mobile apps, curl, Postman)
    if (!origin) return callback(null, true);

    if (allowedOrigins.indexOf(origin) !== -1) {
      callback(null, true);
    } else {
      console.log('❌ CORS blocked origin:', origin);
      callback(new Error('Not allowed by CORS'));
    }
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true
}));
app.use(express.json({ limit: '5mb' }));

// Database configuration
const USE_SQLITE = process.env.DB_TYPE === 'sqlite' || !process.env.DATABASE_URL;

let db;
if (USE_SQLITE) {
  // SQLite configuration (development)
  db = new sqlite3.Database(process.env.SQLITE_PATH || '../database/transactions.db', (err) => {
    if (err) {
      console.error('Error connecting to SQLite:', err);
    } else {
      console.log('✓ Connected to SQLite database');
    }
  });
} else {
  // PostgreSQL configuration (production)
  db = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
  });
  console.log('✓ Connected to PostgreSQL database');
}

// ============ DB HELPERS ============

// Run a query and return its rows
const queryDB = (sql, params = [], client = null) => {
  return new Promise((resolve, reject) => {
    if (USE_SQLITE) {
      db.all(sql, params, (err, rows) => {
        if (err) reject(err);
        else resolve(rows);
      });
    } else {
      (client || db).query(sql, params)
        .then(result => resolve(result.rows))
        .catch(err => reject(err));
    }
  });
};

// Run a write statement and return the number of affected rows
const execDB = (sql, params = [], client = null) => {
  return new Promise((resolve, reject) => {
    if (USE_SQLITE) {
      db.run(sql, params, function (err) {
        if (err) reject(err);
        else resolve(this.changes);
      });
    } else {
      (client || db).query(sql, params)
        .then(result => resolve(result.rowCount))
        .catch(err => reject(err));
    }
  });
};

// Insert a row and return its new id
const insertDB = (sql, params = [], client = null) => {
  return new Promise((resolve, reject) => {
    if (USE_SQLITE) {
      db.run(sql, params, function (err) {
        if (err) reject(err);
        else resolve(this.lastID);
      });
    } else {
      (client || db).query(`${sql} RETURNING id`, params)
        .then(result => resolve(result.rows[0].id))
        .catch(err => reject(err));
    }
  });
};

// Placeholder for the Nth (1-based) query parameter
const ph = (n) => (USE_SQLITE ? '?' : `$${n}`);

// Booleans are 1/0 in SQLite
const boolParam = (b) => (USE_SQLITE ? (b ? 1 : 0) : !!b);
const toBool = (v) => v === true || v === 1 || v === '1' || v === 't' || v === 'true';

// Run several statements atomically. `fn` receives { query, exec, insert } bound to the transaction.
const withTransaction = async (fn) => {
  if (USE_SQLITE) {
    await execDB('BEGIN TRANSACTION');
    try {
      const result = await fn({ query: queryDB, exec: execDB, insert: insertDB });
      await execDB('COMMIT');
      return result;
    } catch (err) {
      await execDB('ROLLBACK').catch(() => {});
      throw err;
    }
  }
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await fn({
      query: (sql, params) => queryDB(sql, params, client),
      exec: (sql, params) => execDB(sql, params, client),
      insert: (sql, params) => insertDB(sql, params, client)
    });
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

// Month as 'YYYY-MM' for a date column
const monthExpr = (col) => (USE_SQLITE ? `strftime('%Y-%m', ${col})` : `TO_CHAR(${col}, 'YYYY-MM')`);

const parseSide = (value) => (SIDES.includes(value) ? value : null);

// Builds a WHERE clause for transactions (aliased t) joined to categories (aliased c)
const buildTxFilters = (q = {}) => {
  const clauses = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    clauses.push(sql.replace('?', ph(params.length)));
  };

  const side = parseSide(q.side);
  if (side) add('c.side = ?', side);
  if (q.category_id) add('t.category_id = ?', parseInt(q.category_id));
  if (q.start_date) add('t.date >= ?', q.start_date);
  if (q.end_date) add('t.date <= ?', q.end_date);
  if (q.month) add(`${monthExpr('t.date')} = ?`, q.month);
  if (q.payedOff === 'true' || q.payedOff === 'false') add('t."payedOff" = ?', boolParam(q.payedOff === 'true'));

  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
};

const TX_SELECT = `
  SELECT t.id, t.date, t.name, t.description, t.amount, t."payedOff" AS "payedOff", t.created_at,
         t.category_id, c.name AS budget_type, c.side AS side
  FROM transactions t
  LEFT JOIN categories c ON c.id = t.category_id`;

const formatTx = (t) => ({ ...t, payedOff: toBool(t.payedOff) });

const formatCategory = (c) => ({
  ...c,
  is_system: toBool(c.is_system),
  ...(c.transaction_count !== undefined && { transaction_count: parseInt(c.transaction_count) }),
  ...(c.total_amount !== undefined && { total_amount: parseFloat(c.total_amount) })
});

const getTransaction = async (id) => {
  const rows = await queryDB(`${TX_SELECT} WHERE t.id = ${ph(1)}`, [id]);
  return rows[0] ? formatTx(rows[0]) : undefined;
};

const getCategoryById = async (id, q = queryDB) => {
  const rows = await q(`SELECT * FROM categories WHERE id = ${ph(1)}`, [id]);
  return rows[0] ? formatCategory(rows[0]) : undefined;
};

const getCategoryByName = async (side, name, q = queryDB) => {
  const rows = await q(`SELECT * FROM categories WHERE side = ${ph(1)} AND name = ${ph(2)}`, [side, name]);
  return rows[0] ? formatCategory(rows[0]) : undefined;
};

const categoryUsage = async (id) => {
  const rows = await queryDB(
    `SELECT COUNT(*) as count, COALESCE(SUM(amount), 0) as total FROM transactions WHERE category_id = ${ph(1)}`,
    [id]
  );
  return { count: parseInt(rows[0].count), total: parseFloat(rows[0].total) };
};

// Validates the body shared by create/update transaction. Returns { error } or { values }.
const validateTransactionBody = async (body) => {
  const { date, name, description, category_id, amount, payedOff } = body;
  if (!date || amount === undefined || amount === null || amount === '' || !category_id) {
    return { error: 'Missing required fields: date, amount, and category_id are required' };
  }
  const parsedAmount = parseFloat(amount);
  if (isNaN(parsedAmount)) return { error: 'Amount must be a valid number' };
  const category = await getCategoryById(parseInt(category_id));
  if (!category) return { error: `Category ${category_id} does not exist` };

  return {
    values: [
      date,
      name || null,
      description || null,
      category.id,
      parsedAmount,
      boolParam(payedOff !== undefined ? payedOff : true)
    ]
  };
};

const validateCategoryName = (raw) => {
  const name = (raw || '').trim();
  if (!name) return { error: 'Category name is required' };
  if (name.length > 100) return { error: 'Category name must be 100 characters or fewer' };
  return { name };
};

const sideName = (s) => (s === 'shared' ? 'Shared' : 'Personal');

// ============ API ROUTES ============

// Get transactions. Filters: side, category_id, start_date, end_date, month (YYYY-MM), payedOff (true/false)
app.get('/api/transactions', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 100, 10000);
    const offset = parseInt(req.query.offset) || 0;
    const { where, params } = buildTxFilters(req.query);

    const sql = `${TX_SELECT} ${where} ORDER BY t.date DESC, t.id DESC
      LIMIT ${ph(params.length + 1)} OFFSET ${ph(params.length + 2)}`;
    const transactions = (await queryDB(sql, [...params, limit, offset])).map(formatTx);
    res.json({ success: true, data: transactions, count: transactions.length });
  } catch (error) {
    console.error('Error fetching transactions:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get transaction by ID
app.get('/api/transactions/:id', async (req, res) => {
  try {
    const transaction = await getTransaction(req.params.id);
    if (!transaction) {
      return res.status(404).json({ success: false, error: 'Transaction not found' });
    }
    res.json({ success: true, data: transaction });
  } catch (error) {
    console.error('Error fetching transaction:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Create a new transaction
app.post('/api/transactions', async (req, res) => {
  try {
    const { error, values } = await validateTransactionBody(req.body);
    if (error) return res.status(400).json({ success: false, error });

    const id = await insertDB(
      `INSERT INTO transactions (date, name, description, category_id, amount, "payedOff")
       VALUES (${ph(1)}, ${ph(2)}, ${ph(3)}, ${ph(4)}, ${ph(5)}, ${ph(6)})`,
      values
    );
    res.status(201).json({
      success: true,
      data: await getTransaction(id),
      message: 'Transaction created successfully'
    });
  } catch (error) {
    console.error('Error creating transaction:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Update a transaction
app.put('/api/transactions/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { error, values } = await validateTransactionBody(req.body);
    if (error) return res.status(400).json({ success: false, error });

    const changes = await execDB(
      `UPDATE transactions SET date = ${ph(1)}, name = ${ph(2)}, description = ${ph(3)},
         category_id = ${ph(4)}, amount = ${ph(5)}, "payedOff" = ${ph(6)}
       WHERE id = ${ph(7)}`,
      [...values, id]
    );
    if (changes === 0) {
      return res.status(404).json({ success: false, error: 'Transaction not found' });
    }
    res.json({
      success: true,
      data: await getTransaction(id),
      message: 'Transaction updated successfully'
    });
  } catch (error) {
    console.error('Error updating transaction:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Delete a transaction
app.delete('/api/transactions/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const changes = await execDB(`DELETE FROM transactions WHERE id = ${ph(1)}`, [id]);
    if (changes === 0) {
      return res.status(404).json({ success: false, error: 'Transaction not found' });
    }
    res.json({
      success: true,
      message: 'Transaction deleted successfully',
      data: { id: parseInt(id) }
    });
  } catch (error) {
    console.error('Error deleting transaction:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get summary by category
app.get('/api/summary/budget-types', async (req, res) => {
  try {
    const { where, params } = buildTxFilters({ side: req.query.side });
    const sql = `
      SELECT
        c.id as category_id,
        c.name as budget_type,
        c.side,
        COUNT(*) as transaction_count,
        SUM(t.amount) as total_amount,
        AVG(t.amount) as avg_amount,
        MIN(t.amount) as min_amount,
        MAX(t.amount) as max_amount
      FROM transactions t
      JOIN categories c ON c.id = t.category_id
      ${where}
      GROUP BY c.id, c.name, c.side
      ORDER BY total_amount DESC
    `;
    res.json({ success: true, data: await queryDB(sql, params) });
  } catch (error) {
    console.error('Error fetching budget summary:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get monthly summary
app.get('/api/summary/monthly', async (req, res) => {
  try {
    const { where, params } = buildTxFilters({ side: req.query.side });
    const sql = `
      SELECT
        ${monthExpr('t.date')} as month,
        c.id as category_id,
        c.name as budget_type,
        c.side,
        COUNT(*) as transaction_count,
        SUM(t.amount) as total_amount,
        AVG(t.amount) as avg_amount
      FROM transactions t
      JOIN categories c ON c.id = t.category_id
      ${where}
      GROUP BY ${monthExpr('t.date')}, c.id, c.name, c.side
      ORDER BY month DESC, total_amount DESC
    `;
    res.json({ success: true, data: await queryDB(sql, params) });
  } catch (error) {
    console.error('Error fetching monthly summary:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get category breakdown by month
app.get('/api/analytics/category-breakdown', async (req, res) => {
  try {
    const { month, side } = req.query; // Expected format: YYYY-MM
    if (!month) {
      return res.status(400).json({ success: false, error: 'Month parameter is required (format: YYYY-MM)' });
    }

    const { where, params } = buildTxFilters({ month, side });
    const sql = `
      SELECT
        c.id as category_id,
        c.name as budget_type,
        c.side,
        COUNT(*) as transaction_count,
        SUM(t.amount) as total_amount
      FROM transactions t
      JOIN categories c ON c.id = t.category_id
      ${where}
      GROUP BY c.id, c.name, c.side
      ORDER BY total_amount DESC
    `;
    res.json({ success: true, data: await queryDB(sql, params) });
  } catch (error) {
    console.error('Error fetching category breakdown:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get spending trends
app.get('/api/analytics/trends', async (req, res) => {
  try {
    const { where, params } = buildTxFilters({ side: req.query.side });
    // Postgres returns the first day of the month (as before); SQLite returns YYYY-MM
    const monthCol = USE_SQLITE ? `strftime('%Y-%m', t.date)` : `DATE_TRUNC('month', t.date)`;
    const sql = `
      SELECT
        ${monthCol} as month,
        SUM(t.amount) as total_spending,
        COUNT(*) as transaction_count,
        AVG(t.amount) as avg_transaction
      FROM transactions t
      JOIN categories c ON c.id = t.category_id
      ${where}
      GROUP BY ${monthCol}
      ORDER BY month ASC
    `;
    res.json({ success: true, data: await queryDB(sql, params) });
  } catch (error) {
    console.error('Error fetching trends:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get total statistics
app.get('/api/stats/overview', async (req, res) => {
  try {
    const { where, params } = buildTxFilters({ side: req.query.side });
    const sql = `
      SELECT
        COUNT(*) as total_transactions,
        SUM(t.amount) as total_amount,
        AVG(t.amount) as avg_amount,
        MIN(t.date) as first_transaction,
        MAX(t.date) as last_transaction,
        COUNT(DISTINCT t.category_id) as budget_types_count
      FROM transactions t
      JOIN categories c ON c.id = t.category_id
      ${where}
    `;
    const stats = await queryDB(sql, params);
    res.json({ success: true, data: stats[0] });
  } catch (error) {
    console.error('Error fetching stats:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get available months with data
app.get('/api/available-months', async (req, res) => {
  try {
    const { where, params } = buildTxFilters({ side: req.query.side });
    const sql = `
      SELECT DISTINCT ${monthExpr('t.date')} as month
      FROM transactions t
      JOIN categories c ON c.id = t.category_id
      ${where}
      ORDER BY month DESC
    `;
    const months = await queryDB(sql, params);
    res.json({ success: true, data: months.map(m => m.month) });
  } catch (error) {
    console.error('Error fetching available months:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get category names (kept for compatibility; prefer /api/categories)
app.get('/api/budget-types', async (req, res) => {
  try {
    const side = parseSide(req.query.side);
    const sql = side
      ? `SELECT DISTINCT name FROM categories WHERE side = ${ph(1)} ORDER BY name`
      : 'SELECT DISTINCT name FROM categories ORDER BY name';
    const types = await queryDB(sql, side ? [side] : []);
    res.json({ success: true, data: types.map(t => t.name) });
  } catch (error) {
    console.error('Error fetching budget types:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ============ CATEGORY MANAGEMENT ============

// List categories (optionally one side) with how many transactions use each one
app.get('/api/categories', async (req, res) => {
  try {
    const side = parseSide(req.query.side);
    const sql = `
      SELECT c.id, c.name, c.side, c.is_system, c.created_at,
             COUNT(t.id) as transaction_count,
             COALESCE(SUM(t.amount), 0) as total_amount
      FROM categories c
      LEFT JOIN transactions t ON t.category_id = c.id
      ${side ? `WHERE c.side = ${ph(1)}` : ''}
      GROUP BY c.id, c.name, c.side, c.is_system, c.created_at
      ORDER BY c.side, c.is_system, c.name
    `;
    const rows = await queryDB(sql, side ? [side] : []);
    res.json({ success: true, data: rows.map(formatCategory) });
  } catch (error) {
    console.error('Error fetching categories:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Create a category: { name, side }
app.post('/api/categories', async (req, res) => {
  try {
    const { error, name } = validateCategoryName(req.body.name);
    if (error) return res.status(400).json({ success: false, error });
    const side = parseSide(req.body.side);
    if (!side) {
      return res.status(400).json({ success: false, error: `side must be one of: ${SIDES.join(', ')}` });
    }
    if (await getCategoryByName(side, name)) {
      return res.status(409).json({ success: false, error: `${sideName(side)} category "${name}" already exists` });
    }

    const id = await insertDB(`INSERT INTO categories (name, side) VALUES (${ph(1)}, ${ph(2)})`, [name, side]);
    res.status(201).json({ success: true, data: await getCategoryById(id), message: 'Category created successfully' });
  } catch (error) {
    console.error('Error creating category:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Rename a category and/or move it to the other side: { name?, side? }.
// Moving a category moves all of its transactions with it.
app.put('/api/categories/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await getCategoryById(id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Category not found' });
    }

    let name = existing.name;
    if (req.body.name !== undefined) {
      const result = validateCategoryName(req.body.name);
      if (result.error) return res.status(400).json({ success: false, error: result.error });
      name = result.name;
    }
    let side = existing.side;
    if (req.body.side !== undefined) {
      side = parseSide(req.body.side);
      if (!side) {
        return res.status(400).json({ success: false, error: `side must be one of: ${SIDES.join(', ')}` });
      }
    }

    if (name === existing.name && side === existing.side) {
      return res.json({ success: true, data: existing, transactionsMoved: 0 });
    }
    if (existing.is_system) {
      return res.status(403).json({ success: false, error: `"${existing.name}" is a built-in category and can't be renamed or moved` });
    }
    const clash = await getCategoryByName(side, name);
    if (clash && String(clash.id) !== String(id)) {
      return res.status(409).json({ success: false, error: `${sideName(side)} category "${name}" already exists` });
    }

    const usage = side !== existing.side ? await categoryUsage(id) : { count: 0, total: 0 };
    await execDB(`UPDATE categories SET name = ${ph(1)}, side = ${ph(2)} WHERE id = ${ph(3)}`, [name, side, id]);

    res.json({
      success: true,
      data: await getCategoryById(id),
      transactionsMoved: usage.count,
      amountMoved: usage.total,
      message: 'Category updated successfully'
    });
  } catch (error) {
    console.error('Error updating category:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Delete a category. If transactions still use it, `reassign_to` (another
// category's id, on either side) is required and they are moved there first.
app.delete('/api/categories/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await getCategoryById(id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Category not found' });
    }
    if (existing.is_system) {
      return res.status(403).json({ success: false, error: `"${existing.name}" is a built-in category and can't be deleted` });
    }

    const usage = await categoryUsage(id);
    let target = null;
    if (usage.count > 0) {
      if (!req.query.reassign_to) {
        return res.status(409).json({
          success: false,
          error: `"${existing.name}" is used by ${usage.count} transaction(s). Choose a category to move them to.`,
          transaction_count: usage.count
        });
      }
      target = await getCategoryById(parseInt(req.query.reassign_to));
      if (!target) {
        return res.status(400).json({ success: false, error: `Category ${req.query.reassign_to} does not exist` });
      }
      if (String(target.id) === String(id)) {
        return res.status(400).json({ success: false, error: 'Cannot reassign transactions to the category being deleted' });
      }
    }

    const transactionsReassigned = await withTransaction(async ({ exec }) => {
      let moved = 0;
      if (target) {
        moved = await exec(
          `UPDATE transactions SET category_id = ${ph(1)} WHERE category_id = ${ph(2)}`,
          [target.id, id]
        );
      }
      await exec(`DELETE FROM categories WHERE id = ${ph(1)}`, [id]);
      return moved;
    });

    res.json({
      success: true,
      data: { id: parseInt(id) },
      transactionsReassigned,
      amountReassigned: target ? usage.total : 0,
      reassignedTo: target,
      message: 'Category deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting category:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Import transactions from CSV: { side, transactions: [{ date, name, description, amount, category_id? }] }
// Rows without a valid category_id go to the side's "Uncategorized" category.
app.post('/api/transactions/import', async (req, res) => {
  try {
    const { transactions } = req.body;
    const side = parseSide(req.body.side);

    if (!transactions || !Array.isArray(transactions)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid request: transactions array is required'
      });
    }
    if (!side) {
      return res.status(400).json({ success: false, error: `side must be one of: ${SIDES.join(', ')}` });
    }

    const uncategorized = await getCategoryByName(side, UNCATEGORIZED);
    const categoriesById = new Map(
      (await queryDB('SELECT id, name, side FROM categories')).map(c => [c.id, c])
    );

    const imported = [];
    const errors = [];

    for (let i = 0; i < transactions.length; i++) {
      const tx = transactions[i];

      try {
        // Skip transactions with invalid amounts or missing required fields
        if (!tx.date || !tx.amount) {
          errors.push({ row: i + 1, error: 'Missing required fields', data: tx });
          continue;
        }

        const parsedAmount = parseFloat(tx.amount);
        if (isNaN(parsedAmount) || parsedAmount === 0) {
          errors.push({ row: i + 1, error: 'Invalid or zero amount', data: tx });
          continue;
        }

        // Skip credit card payments (negative amounts)
        if (parsedAmount < 0) {
          continue;
        }

        const category = categoriesById.get(parseInt(tx.category_id)) || uncategorized;

        // Insert transaction (marked as unpaid)
        const id = await insertDB(
          `INSERT INTO transactions (date, name, description, category_id, amount, "payedOff")
           VALUES (${ph(1)}, ${ph(2)}, ${ph(3)}, ${ph(4)}, ${ph(5)}, ${ph(6)})`,
          [tx.date, tx.name || null, tx.description || null, category.id, parsedAmount, boolParam(false)]
        );
        imported.push({
          id,
          date: tx.date,
          name: tx.name,
          description: tx.description,
          amount: parsedAmount,
          category_id: category.id,
          budget_type: category.name,
          side: category.side,
          payedOff: false
        });
      } catch (error) {
        errors.push({ row: i + 1, error: error.message, data: tx });
      }
    }

    res.json({
      success: true,
      imported: imported.length,
      errors: errors.length,
      details: { imported, errors }
    });
  } catch (error) {
    console.error('Error importing transactions:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    message: 'API is running',
    database: USE_SQLITE ? 'SQLite' : 'PostgreSQL'
  });
});

// Start server once the schema is ready
initSchema(
  { dialect: USE_SQLITE ? 'sqlite' : 'postgres', query: queryDB, exec: execDB },
  { legacySide: LEGACY_SIDE }
)
  .then(() => {
    console.log(`✓ Schema ready (legacy side: ${LEGACY_SIDE})`);
    app.listen(PORT, HOST, () => {
      console.log(`\n🚀 Server running on ${HOST}:${PORT}`);
      console.log(`📊 Database: ${USE_SQLITE ? 'SQLite' : 'PostgreSQL'}`);
      console.log(`\nAPI Endpoints (most accept ?side=personal|shared):`);
      console.log(`  GET  http://${HOST}:${PORT}/api/health`);
      console.log(`  GET  http://${HOST}:${PORT}/api/transactions`);
      console.log(`  GET  http://${HOST}:${PORT}/api/transactions/:id`);
      console.log(`  GET  http://${HOST}:${PORT}/api/summary/budget-types`);
      console.log(`  GET  http://${HOST}:${PORT}/api/summary/monthly`);
      console.log(`  GET  http://${HOST}:${PORT}/api/analytics/trends`);
      console.log(`  GET  http://${HOST}:${PORT}/api/stats/overview`);
      console.log(`  GET  http://${HOST}:${PORT}/api/budget-types`);
      console.log(`  GET/POST/PUT/DELETE http://${HOST}:${PORT}/api/categories\n`);
    });
  })
  .catch((err) => {
    console.error('✗ Failed to initialize database schema:', err);
    process.exit(1);
  });

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down gracefully...');
  if (USE_SQLITE) {
    db.close();
  } else {
    db.end();
  }
  process.exit(0);
});
