// App.jsx - React Frontend for Budget Tracker
import React, { useState, useEffect } from 'react';
import './App.css';
import { PieChart, Pie, Cell, ResponsiveContainer, Legend, Tooltip } from 'recharts';

const API_URL = process.env.REACT_APP_API_URL || 'http://192.168.4.88:3001/api';

const COLORS = ['#1E40AF', '#059669', '#D97706', '#DC2626', '#7C3AED', '#0891B2', '#BE185D', '#EA580C', '#15803D', '#6366F1'];

function App() {
  const [transactions, setTransactions] = useState([]);
  const [stats, setStats] = useState(null);
  const [trends, setTrends] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState(() => {
    const saved = localStorage.getItem('activeTab');
    return saved || 'chart';
  });
  const [filters, setFilters] = useState({
    budget_type: '',
    start_date: '',
    end_date: '',
    limit: 50,
    payedOff: 'all'
  });
  const [budgetTypes, setBudgetTypes] = useState([]);
  const [categoryData, setCategoryData] = useState([]);
  const [availableMonths, setAvailableMonths] = useState([]);
  const [selectedMonth, setSelectedMonth] = useState('');
  const [monthlyTransactions, setMonthlyTransactions] = useState([]);
  const [sortConfig, setSortConfig] = useState({ key: 'date', direction: 'desc' });
  const [darkMode, setDarkMode] = useState(() => {
    const saved = localStorage.getItem('darkMode');
    return saved ? JSON.parse(saved) : false;
  });
  const [formData, setFormData] = useState({
    date: new Date().toISOString().split('T')[0],
    name: '',
    description: '',
    budget_type: '',
    amount: '',
    payedOff: false
  });
  const [formMessage, setFormMessage] = useState({ type: '', text: '' });
  const [unpaidTransactions, setUnpaidTransactions] = useState([]);
  const [editingTransaction, setEditingTransaction] = useState(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(null);
  const [importFile, setImportFile] = useState(null);
  const [importMessage, setImportMessage] = useState({ type: '', text: '' });
  const [importResults, setImportResults] = useState(null);
  const [importType, setImportType] = useState('usaa');
  const [categories, setCategories] = useState([]);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [categoryMessage, setCategoryMessage] = useState({ type: '', text: '' });
  const [renamingCategory, setRenamingCategory] = useState(null); // { id, name }
  const [deletingCategory, setDeletingCategory] = useState(null); // category object
  const [reassignTarget, setReassignTarget] = useState('');

  // Fetch data on component mount
  useEffect(() => {
    fetchAllData();
  }, []);

  // Apply dark mode class to body
  useEffect(() => {
    if (darkMode) {
      document.body.classList.add('dark-mode');
    } else {
      document.body.classList.remove('dark-mode');
    }
    localStorage.setItem('darkMode', JSON.stringify(darkMode));
  }, [darkMode]);

  // Save active tab to localStorage
  useEffect(() => {
    localStorage.setItem('activeTab', activeTab);
  }, [activeTab]);

  // Save and restore scroll position
  useEffect(() => {
    // Restore scroll position for current tab
    const savedScrollPosition = localStorage.getItem(`scrollPosition_${activeTab}`);
    if (savedScrollPosition) {
      window.scrollTo(0, parseInt(savedScrollPosition));
    }

    // Save scroll position on scroll
    const handleScroll = () => {
      localStorage.setItem(`scrollPosition_${activeTab}`, window.scrollY.toString());
    };

    window.addEventListener('scroll', handleScroll);

    // Cleanup
    return () => {
      window.removeEventListener('scroll', handleScroll);
    };
  }, [activeTab]);

  const toggleDarkMode = () => {
    setDarkMode(!darkMode);
  };

  const fetchAllData = async () => {
    try {
      setLoading(true);
      await Promise.all([
        fetchTransactions(),
        fetchStats(),
        fetchTrends(),
        fetchBudgetTypes(),
        fetchCategories(),
        fetchAvailableMonths(),
        fetchUnpaidTransactions()
      ]);
    } catch (error) {
      console.error('Error fetching data:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchTransactions = async () => {
    const params = new URLSearchParams();
    if (filters.budget_type) params.append('budget_type', filters.budget_type);
    if (filters.start_date) params.append('start_date', filters.start_date);
    if (filters.end_date) params.append('end_date', filters.end_date);
    params.append('limit', filters.limit);

    const response = await fetch(`${API_URL}/transactions?${params}`);
    const data = await response.json();
    if (data.success) {
      let filteredData = data.data;
      // Client-side filter for payedOff status
      if (filters.payedOff === 'paid') {
        filteredData = filteredData.filter(t => t.payedOff === true || t.payedOff === 1);
      } else if (filters.payedOff === 'unpaid') {
        filteredData = filteredData.filter(t => t.payedOff === false || t.payedOff === 0);
      }
      setTransactions(filteredData);
    }
  };

  const fetchStats = async () => {
    const response = await fetch(`${API_URL}/stats/overview`);
    const data = await response.json();
    if (data.success) setStats(data.data);
  };

  const fetchTrends = async () => {
    const response = await fetch(`${API_URL}/analytics/trends`);
    const data = await response.json();
    if (data.success) setTrends(data.data);
  };

  const fetchBudgetTypes = async () => {
    const response = await fetch(`${API_URL}/budget-types`);
    const data = await response.json();
    if (data.success) setBudgetTypes(data.data);
  };

  const fetchCategories = async () => {
    const response = await fetch(`${API_URL}/categories`);
    const data = await response.json();
    if (data.success) setCategories(data.data);
  };

  // Refresh everything that shows category names after a category change
  const refreshAfterCategoryChange = async () => {
    await Promise.all([
      fetchCategories(),
      fetchBudgetTypes(),
      fetchTransactions(),
      fetchUnpaidTransactions(),
      selectedMonth ? fetchCategoryData(selectedMonth) : null,
      selectedMonth ? fetchMonthlyTransactions(selectedMonth) : null
    ]);
  };

  const handleAddCategory = async (e) => {
    e.preventDefault();
    const name = newCategoryName.trim();
    if (!name) {
      setCategoryMessage({ type: 'error', text: 'Please enter a category name' });
      return;
    }
    try {
      const response = await fetch(`${API_URL}/categories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      const data = await response.json();
      if (data.success) {
        setNewCategoryName('');
        setCategoryMessage({ type: 'success', text: `Category "${data.data.name}" added.` });
        await refreshAfterCategoryChange();
      } else {
        setCategoryMessage({ type: 'error', text: data.error || 'Failed to add category' });
      }
    } catch (error) {
      console.error('Error adding category:', error);
      setCategoryMessage({ type: 'error', text: 'Error adding category. Please try again.' });
    }
  };

  const handleRenameCategory = async (e) => {
    e.preventDefault();
    if (!renamingCategory) return;
    const name = renamingCategory.name.trim();
    if (!name) {
      setCategoryMessage({ type: 'error', text: 'Category name cannot be empty' });
      return;
    }
    try {
      const response = await fetch(`${API_URL}/categories/${renamingCategory.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      const data = await response.json();
      if (data.success) {
        setRenamingCategory(null);
        const n = data.transactionsUpdated || 0;
        setCategoryMessage({
          type: 'success',
          text: `Category renamed to "${data.data.name}"${n ? ` (${n} transaction${n === 1 ? '' : 's'} updated)` : ''}.`
        });
        await refreshAfterCategoryChange();
      } else {
        setCategoryMessage({ type: 'error', text: data.error || 'Failed to rename category' });
      }
    } catch (error) {
      console.error('Error renaming category:', error);
      setCategoryMessage({ type: 'error', text: 'Error renaming category. Please try again.' });
    }
  };

  const openDeleteCategory = (category) => {
    setDeletingCategory(category);
    setReassignTarget('');
  };

  const handleConfirmDeleteCategory = async () => {
    if (!deletingCategory) return;
    const needsReassign = deletingCategory.transaction_count > 0;
    if (needsReassign && !reassignTarget) return;
    try {
      const query = needsReassign ? `?reassign_to=${encodeURIComponent(reassignTarget)}` : '';
      const response = await fetch(`${API_URL}/categories/${deletingCategory.id}${query}`, {
        method: 'DELETE'
      });
      const data = await response.json();
      if (data.success) {
        const n = data.transactionsReassigned || 0;
        setCategoryMessage({
          type: 'success',
          text: `Category "${deletingCategory.name}" deleted${n ? ` (${n} transaction${n === 1 ? '' : 's'} moved to "${reassignTarget}")` : ''}.`
        });
        setDeletingCategory(null);
        await refreshAfterCategoryChange();
      } else {
        setCategoryMessage({ type: 'error', text: data.error || 'Failed to delete category' });
        setDeletingCategory(null);
      }
    } catch (error) {
      console.error('Error deleting category:', error);
      setCategoryMessage({ type: 'error', text: 'Error deleting category. Please try again.' });
      setDeletingCategory(null);
    }
  };

  const fetchUnpaidTransactions = async () => {
    const response = await fetch(`${API_URL}/transactions?limit=1000`);
    const data = await response.json();
    if (data.success) {
      // Filter for unpaid transactions only (payedOff = false or 0)
      const unpaid = data.data.filter(t => t.payedOff === false || t.payedOff === 0);
      setUnpaidTransactions(unpaid);
    }
  };

  const fetchAvailableMonths = async () => {
    const response = await fetch(`${API_URL}/available-months`);
    const data = await response.json();
    if (data.success) {
      setAvailableMonths(data.data);
      if (data.data.length > 0) {
        setSelectedMonth(data.data[0]); // Set the most recent month as default
      }
    }
  };

  const fetchCategoryData = async (month) => {
    if (!month) return;
    const response = await fetch(`${API_URL}/analytics/category-breakdown?month=${month}`);
    const data = await response.json();
    if (data.success) {
      setCategoryData(data.data.map(item => ({
        name: item.budget_type,
        value: parseFloat(item.total_amount),
        count: item.transaction_count
      })));
    }
  };

  const fetchMonthlyTransactions = async (month) => {
    if (!month) return;
    // Get first and last day of the month
    const startDate = `${month}-01`;
    // Get the last day: month is 1-indexed in the string but Date expects 0-indexed
    // So for "2025-10", we want October which is month index 9
    const [year, monthNum] = month.split('-');
    // parseInt(monthNum) gives us 10 for October, but Date months are 0-indexed
    // So we pass monthNum directly (as 10) which Date treats as November (index 10)
    // Then day 0 gives us the last day of October
    const lastDay = new Date(parseInt(year), parseInt(monthNum), 0).getDate();
    const endDate = `${month}-${String(lastDay).padStart(2, '0')}`;

    console.log('Fetching transactions for:', { month, startDate, endDate });
    const response = await fetch(`${API_URL}/transactions?start_date=${startDate}&end_date=${endDate}&limit=1000`);
    const data = await response.json();
    console.log('Received transactions:', data.data?.length, 'transactions');
    if (data.success) {
      setMonthlyTransactions(data.data);
    }
  };

  // Fetch category data when selected month changes
  useEffect(() => {
    if (selectedMonth) {
      fetchCategoryData(selectedMonth);
      fetchMonthlyTransactions(selectedMonth);
    }
  }, [selectedMonth]);

  const handleSort = (key) => {
    let direction = 'asc';
    if (sortConfig.key === key && sortConfig.direction === 'asc') {
      direction = 'desc';
    }
    setSortConfig({ key, direction });
  };

  const sortedTransactions = React.useMemo(() => {
    let sortableItems = [...monthlyTransactions];
    if (sortConfig.key) {
      sortableItems.sort((a, b) => {
        if (a[sortConfig.key] < b[sortConfig.key]) {
          return sortConfig.direction === 'asc' ? -1 : 1;
        }
        if (a[sortConfig.key] > b[sortConfig.key]) {
          return sortConfig.direction === 'asc' ? 1 : -1;
        }
        return 0;
      });
    }
    return sortableItems;
  }, [monthlyTransactions, sortConfig]);

  const handleFilterChange = (e) => {
    setFilters({ ...filters, [e.target.name]: e.target.value });
  };

  const applyFilters = () => {
    fetchTransactions();
  };

  const resetFilters = () => {
    setFilters({ budget_type: '', start_date: '', end_date: '', limit: 50, payedOff: 'all' });
    setTimeout(fetchTransactions, 100);
  };

  const formatCurrency = (amount) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD'
    }).format(amount);
  };

  const formatDate = (dateString) => {
    return new Date(dateString).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  };

  const handleFormChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
    setFormMessage({ type: '', text: '' });
  };

  const handleFormSubmit = async (e) => {
    e.preventDefault();
    setFormMessage({ type: '', text: '' });

    if (!formData.date || !formData.budget_type || !formData.amount) {
      setFormMessage({ type: 'error', text: 'Please fill in all required fields (Date, Category, Amount)' });
      return;
    }

    if (isNaN(parseFloat(formData.amount)) || parseFloat(formData.amount) <= 0) {
      setFormMessage({ type: 'error', text: 'Please enter a valid amount greater than 0' });
      return;
    }

    try {
      const response = await fetch(`${API_URL}/transactions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          date: formData.date,
          name: formData.name || null,
          description: formData.description || null,
          budget_type: formData.budget_type,
          amount: parseFloat(formData.amount),
          payedOff: formData.payedOff
        })
      });

      const data = await response.json();

      if (data.success) {
        setFormMessage({ type: 'success', text: 'Transaction added successfully!' });
        setFormData({
          date: new Date().toISOString().split('T')[0],
          name: '',
          description: '',
          budget_type: '',
          amount: '',
          payedOff: false
        });
        fetchAllData();
      } else {
        setFormMessage({ type: 'error', text: data.error || 'Failed to add transaction' });
      }
    } catch (error) {
      console.error('Error adding transaction:', error);
      setFormMessage({ type: 'error', text: 'Network error. Please try again.' });
    }
  };

  const handleEdit = (transaction) => {
    // Save the current tab and scroll position before editing
    localStorage.setItem('previousTab', activeTab);
    localStorage.setItem('previousScrollPosition', window.scrollY.toString());

    setEditingTransaction({
      ...transaction,
      date: transaction.date.split('T')[0] // Ensure proper date format
    });
    setActiveTab('edit');
  };

  const handleCancelEdit = () => {
    setEditingTransaction(null);

    // Return to the previous tab
    const previousTab = localStorage.getItem('previousTab') || 'transactions';
    setActiveTab(previousTab);

    // Restore scroll position after a short delay to allow tab content to render
    setTimeout(() => {
      const previousScroll = localStorage.getItem('previousScrollPosition');
      if (previousScroll) {
        window.scrollTo(0, parseInt(previousScroll));
      }
    }, 100);
  };

  const handleUpdateTransaction = async (e) => {
    e.preventDefault();
    if (!editingTransaction.date || !editingTransaction.budget_type || !editingTransaction.amount) {
      alert('Please fill in all required fields (Date, Category, Amount)');
      return;
    }

    if (isNaN(parseFloat(editingTransaction.amount)) || parseFloat(editingTransaction.amount) <= 0) {
      alert('Please enter a valid amount greater than 0');
      return;
    }

    try {
      const response = await fetch(`${API_URL}/transactions/${editingTransaction.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          date: editingTransaction.date,
          name: editingTransaction.name || null,
          description: editingTransaction.description || null,
          budget_type: editingTransaction.budget_type,
          amount: parseFloat(editingTransaction.amount),
          payedOff: editingTransaction.payedOff
        })
      });

      const data = await response.json();

      if (data.success) {
        setEditingTransaction(null);
        fetchAllData();

        // Return to the previous tab and scroll position
        const previousTab = localStorage.getItem('previousTab') || 'transactions';
        setActiveTab(previousTab);

        // Restore scroll position after a short delay to allow tab content to render
        setTimeout(() => {
          const previousScroll = localStorage.getItem('previousScrollPosition');
          if (previousScroll) {
            window.scrollTo(0, parseInt(previousScroll));
          }
        }, 100);
      } else {
        alert(data.error || 'Failed to update transaction');
      }
    } catch (error) {
      console.error('Error updating transaction:', error);
      alert('Network error. Please try again.');
    }
  };

  const handleDelete = (transaction) => {
    setShowDeleteConfirm(transaction);
  };

  const confirmDelete = async () => {
    if (!showDeleteConfirm) return;

    try {
      const response = await fetch(`${API_URL}/transactions/${showDeleteConfirm.id}`, {
        method: 'DELETE'
      });

      const data = await response.json();

      if (data.success) {
        setShowDeleteConfirm(null);
        fetchAllData();
      } else {
        alert(data.error || 'Failed to delete transaction');
      }
    } catch (error) {
      console.error('Error deleting transaction:', error);
      alert('Network error. Please try again.');
    }
  };

  const cancelDelete = () => {
    setShowDeleteConfirm(null);
  };

  const handleMarkCategoryAsPaid = async (categoryTransactions, categoryName) => {
    if (!window.confirm(`Mark all ${categoryTransactions.length} transactions in "${categoryName}" as paid?`)) {
      return;
    }

    try {
      let successCount = 0;
      let errorCount = 0;

      for (const transaction of categoryTransactions) {
        try {
          const response = await fetch(`${API_URL}/transactions/${transaction.id}`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              date: transaction.date.split('T')[0],
              name: transaction.name,
              description: transaction.description,
              budget_type: transaction.budget_type,
              amount: parseFloat(transaction.amount),
              payedOff: true
            })
          });

          const data = await response.json();
          if (data.success) {
            successCount++;
          } else {
            errorCount++;
          }
        } catch (error) {
          errorCount++;
        }
      }

      if (errorCount > 0) {
        alert(`Marked ${successCount} as paid. ${errorCount} failed.`);
      }

      fetchAllData();
    } catch (error) {
      console.error('Error marking category as paid:', error);
      alert('Error updating transactions. Please try again.');
    }
  };

  const handleDeleteCategory = async (categoryTransactions, categoryName) => {
    if (!window.confirm(`⚠️ DELETE all ${categoryTransactions.length} transactions in "${categoryName}"?\n\nThis action cannot be undone!`)) {
      return;
    }

    // Double confirmation for safety
    if (!window.confirm(`Are you absolutely sure? This will permanently delete ${categoryTransactions.length} transactions.`)) {
      return;
    }

    try {
      let successCount = 0;
      let errorCount = 0;

      for (const transaction of categoryTransactions) {
        try {
          const response = await fetch(`${API_URL}/transactions/${transaction.id}`, {
            method: 'DELETE'
          });

          const data = await response.json();
          if (data.success) {
            successCount++;
          } else {
            errorCount++;
          }
        } catch (error) {
          errorCount++;
        }
      }

      if (errorCount > 0) {
        alert(`Deleted ${successCount} transactions. ${errorCount} failed.`);
      } else {
        alert(`Successfully deleted ${successCount} transactions from "${categoryName}".`);
      }

      fetchAllData();
    } catch (error) {
      console.error('Error deleting category:', error);
      alert('Error deleting transactions. Please try again.');
    }
  };

  const parseCSVLine = (line) => {
    const result = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];

      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    result.push(current.trim());

    return result;
  };

  const parseUSAACSV = (lines) => {
    const transactions = [];
    // Skip header row
    const dataLines = lines.slice(1).filter(line => line.trim());

    for (const line of dataLines) {
      // Parse CSV line properly handling empty fields
      const fields = parseCSVLine(line);
      if (fields.length < 6) continue;

      // USAA format: Date,Description,Original Description,Category,Amount,Status
      const [date, description, originalDescription, category, amount] = fields;

      // Skip if invalid data
      if (!date || !amount || !category) continue;

      const parsedAmount = parseFloat(amount);
      if (isNaN(parsedAmount) || parsedAmount === 0) continue;

      // Skip credit card payments (negative amounts)
      if (parsedAmount < 0) continue;

      transactions.push({
        date: date,
        name: description || originalDescription || 'Unknown',
        description: originalDescription || description || '',
        budget_type: "",
        amount: parsedAmount
      });
    }

    return transactions;
  };

  const parseCitiCSV = (lines) => {
    const transactions = [];
    // Skip header row
    const dataLines = lines.slice(1).filter(line => line.trim());

    for (const line of dataLines) {
      // Parse CSV line properly handling empty fields
      const fields = parseCSVLine(line);
      if (fields.length < 6) continue;

      // Citi format: Status,Date,Description,Debit,Credit,Member Name
      const [, dateStr, description, debit] = fields;

      // Skip if invalid data
      if (!dateStr || !description) continue;

      // Convert Citi date format (MM/DD/YYYY) to YYYY-MM-DD
      let date = dateStr;
      if (dateStr.includes('/')) {
        const [month, day, year] = dateStr.split('/');
        date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
      }

      // Citi uses separate Debit/Credit columns
      // Debit is money spent (positive in our system)
      // Credit is money received (we skip these like we skip negative amounts in USAA)
      const debitAmount = debit ? parseFloat(debit) : 0;

      // Use debit amount if it's valid, otherwise skip
      if (!isNaN(debitAmount) && debitAmount > 0) {
        transactions.push({
          date: date,
          name: description || 'Unknown',
          description: description || '',
          budget_type: "",
          amount: debitAmount
        });
      }
      // Skip credit amounts (payments received) and zero amounts
    }

    return transactions;
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setImportFile(file);
    setImportMessage({ type: '', text: '' });
    setImportResults(null);

    // Parse CSV file
    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const text = event.target.result;
        const lines = text.split('\n');

        let transactions = [];

        // Parse based on selected import type
        if (importType === 'usaa') {
          transactions = parseUSAACSV(lines);
        } else if (importType === 'citi') {
          transactions = parseCitiCSV(lines);
        }

        if (transactions.length === 0) {
          setImportMessage({ type: 'error', text: 'No valid transactions found in CSV file' });
          return;
        }

        // Send to backend
        setImportMessage({ type: 'info', text: `Processing ${transactions.length} transactions...` });

        const response = await fetch(`${API_URL}/transactions/import`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ transactions })
        });

        const data = await response.json();

        if (data.success) {
          setImportMessage({
            type: 'success',
            text: `Successfully imported ${data.imported} transactions! ${data.errors > 0 ? `(${data.errors} errors)` : ''}`
          });
          setImportResults(data.details);
          fetchAllData();

          // Clear file input
          e.target.value = '';
          setImportFile(null);
        } else {
          setImportMessage({ type: 'error', text: data.error || 'Failed to import transactions' });
        }
      } catch (error) {
        console.error('Error parsing CSV:', error);
        setImportMessage({ type: 'error', text: 'Error parsing CSV file. Please check the format.' });
      }
    };

    reader.readAsText(file);
  };

  if (loading) {
    return (
      <div className="loading-container">
        <div className="spinner"></div>
        <p>Loading your budget data...</p>
      </div>
    );
  }

  return (
    <div className="App">
      {/* Sidebar Navigation */}
      <aside className="sidebar">
        <nav className="sidebar-nav">
          <button
            className={activeTab === 'chart' ? 'active' : ''}
            onClick={() => setActiveTab('chart')}
          >
            📊 Category Chart
          </button>
          <button
            className={activeTab === 'transactions' ? 'active' : ''}
            onClick={() => setActiveTab('transactions')}
          >
            💳 Transactions
          </button>
          <button
            className={activeTab === 'trends' ? 'active' : ''}
            onClick={() => setActiveTab('trends')}
          >
            📈 Trends
          </button>
          <button
            className={activeTab === 'unpaid' ? 'active' : ''}
            onClick={() => setActiveTab('unpaid')}
          >
            💰 Unpaid
          </button>
          <button
            className={activeTab === 'add' ? 'active' : ''}
            onClick={() => setActiveTab('add')}
          >
            ➕ Add Transaction
          </button>
          <button
            className={activeTab === 'import' ? 'active' : ''}
            onClick={() => setActiveTab('import')}
          >
            📂 Import CSV
          </button>
          <button
            className={activeTab === 'categories' ? 'active' : ''}
            onClick={() => setActiveTab('categories')}
          >
            🏷️ Categories
          </button>
        </nav>

        <button className="dark-mode-toggle" onClick={toggleDarkMode} aria-label="Toggle dark mode">
          {darkMode ? '☀️ Light' : '🌙 Dark'}
        </button>
      </aside>

      {/* Main Content */}
      <main className="main-content">

      {/* Category Chart Tab */}
      {activeTab === 'chart' && (
        <div className="tab-content">
          <h2>Spending by Category</h2>
          <div className="chart-controls">
            <label htmlFor="month-select">Select Month: </label>
            <select
              id="month-select"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="month-selector"
            >
              {availableMonths.map((month) => {
                const [year, monthNum] = month.split('-');
                const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
                const displayName = `${monthNames[parseInt(monthNum) - 1]} ${year}`;
                return (
                  <option key={month} value={month}>
                    {displayName}
                  </option>
                );
              })}
            </select>
          </div>

          {categoryData.length > 0 ? (
            <div className="chart-container">
              <ResponsiveContainer width="100%" height={400}>
                <PieChart>
                  <Pie
                    data={categoryData}
                    cx="50%"
                    cy="50%"
                    labelLine={false}
                    label={({ name, percent }) => `${name}: ${(percent * 100).toFixed(1)}%`}
                    outerRadius={120}
                    fill="#8884d8"
                    dataKey="value"
                  >
                    {categoryData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value) => formatCurrency(value)}
                    contentStyle={{ backgroundColor: '#f5f5f5', border: '1px solid #ccc' }}
                  />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>

              <div className="chart-summary">
                <h3>Category Details</h3>
                <table>
                  <thead>
                    <tr>
                      <th>Category</th>
                      <th>Amount</th>
                      <th>Transactions</th>
                      <th>Percentage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categoryData.map((item, index) => {
                      const total = categoryData.reduce((sum, i) => sum + i.value, 0);
                      const percentage = ((item.value / total) * 100).toFixed(1);
                      return (
                        <tr key={index}>
                          <td>
                            <span
                              className="color-indicator"
                              style={{ backgroundColor: COLORS[index % COLORS.length] }}
                            ></span>
                            {item.name}
                          </td>
                          <td className="amount">{formatCurrency(item.value)}</td>
                          <td>{item.count}</td>
                          <td>{percentage}%</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="no-data">
              <p>No data available for the selected month.</p>
            </div>
          )}

          {/* Monthly Transactions Detail */}
          <div className="monthly-transactions">
            <h3>All Transactions for {(() => {
              const [year, monthNum] = selectedMonth.split('-');
              const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
              return `${monthNames[parseInt(monthNum) - 1]} ${year}`;
            })()}</h3>
            <p className="transaction-count">Total: {monthlyTransactions.length} transactions</p>

            {sortedTransactions.length > 0 ? (
              <div className="transactions-table">
                <table>
                  <thead>
                    <tr>
                      <th onClick={() => handleSort('date')} className="sortable">
                        Date {sortConfig.key === 'date' && (sortConfig.direction === 'asc' ? '↑' : '↓')}
                      </th>
                      <th onClick={() => handleSort('name')} className="sortable">
                        Name {sortConfig.key === 'name' && (sortConfig.direction === 'asc' ? '↑' : '↓')}
                      </th>
                      <th onClick={() => handleSort('budget_type')} className="sortable">
                        Category {sortConfig.key === 'budget_type' && (sortConfig.direction === 'asc' ? '↑' : '↓')}
                      </th>
                      <th onClick={() => handleSort('amount')} className="sortable">
                        Amount {sortConfig.key === 'amount' && (sortConfig.direction === 'asc' ? '↑' : '↓')}
                      </th>
                      <th onClick={() => handleSort('payedOff')} className="sortable">
                        Status {sortConfig.key === 'payedOff' && (sortConfig.direction === 'asc' ? '↑' : '↓')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedTransactions.map((transaction) => (
                      <tr key={transaction.id}>
                        <td>{formatDate(transaction.date)}</td>
                        <td>{transaction.name}</td>
                        <td>
                          <span className="badge">{transaction.budget_type}</span>
                        </td>
                        <td className="amount">{formatCurrency(transaction.amount)}</td>
                        <td>
                          <span className={`status-badge ${transaction.payedOff || transaction.payedOff === 1 ? 'paid' : 'unpaid'}`}>
                            {transaction.payedOff || transaction.payedOff === 1 ? '✓ Paid' : '✗ Unpaid'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>No transactions found for this month.</p>
            )}
          </div>
        </div>
      )}

      {/* Transactions Tab */}
      {activeTab === 'transactions' && (
        <div className="tab-content">
          <div className="filters-section">
            <h2>Filter Transactions</h2>
            <div className="filters">
              <select name="budget_type" value={filters.budget_type} onChange={handleFilterChange}>
                <option value="">All Budget Types</option>
                {budgetTypes.map(type => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </select>

              <input
                type="date"
                name="start_date"
                value={filters.start_date}
                onChange={handleFilterChange}
                placeholder="Start Date"
              />

              <input
                type="date"
                name="end_date"
                value={filters.end_date}
                onChange={handleFilterChange}
                placeholder="End Date"
              />

              <select name="payedOff" value={filters.payedOff} onChange={handleFilterChange}>
                <option value="all">All Status</option>
                <option value="paid">Paid Only</option>
                <option value="unpaid">Unpaid Only</option>
              </select>

              <select name="limit" value={filters.limit} onChange={handleFilterChange}>
                <option value="25">25 results</option>
                <option value="50">50 results</option>
                <option value="100">100 results</option>
                <option value="200">200 results</option>
              </select>

              <button onClick={applyFilters} className="btn-primary">Apply Filters</button>
              <button onClick={resetFilters} className="btn-secondary">Reset</button>
            </div>
          </div>

          <div className="transactions-table">
            <h2>Recent Transactions ({transactions.length})</h2>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Name</th>
                  <th>Budget Type</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((transaction) => (
                  <tr key={transaction.id}>
                    <td>{formatDate(transaction.date)}</td>
                    <td>{transaction.name}</td>
                    <td>
                      <span className="badge">{transaction.budget_type}</span>
                    </td>
                    <td className="amount">{formatCurrency(transaction.amount)}</td>
                    <td>
                      <span className={`status-badge ${transaction.payedOff || transaction.payedOff === 1 ? 'paid' : 'unpaid'}`}>
                        {transaction.payedOff || transaction.payedOff === 1 ? '✓ Paid' : '✗ Unpaid'}
                      </span>
                    </td>
                    <td className="actions-cell">
                      <button
                        className="btn-icon btn-edit"
                        onClick={() => handleEdit(transaction)}
                        title="Edit transaction"
                      >
                        ✏️
                      </button>
                      <button
                        className="btn-icon btn-delete"
                        onClick={() => handleDelete(transaction)}
                        title="Delete transaction"
                      >
                        🗑️
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Trends Tab */}
      {activeTab === 'trends' && (
        <div className="tab-content">
          <h2>Monthly Spending Trends</h2>
          <div className="trends-table">
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Total Spending</th>
                  <th>Transactions</th>
                  <th>Avg per Transaction</th>
                </tr>
              </thead>
              <tbody>
                {trends.map((trend, index) => (
                  <tr key={index}>
                    <td>{formatDate(trend.month)}</td>
                    <td className="amount">{formatCurrency(trend.total_spending)}</td>
                    <td>{trend.transaction_count}</td>
                    <td>{formatCurrency(trend.avg_transaction)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Unpaid Tab */}
      {activeTab === 'unpaid' && (
        <div className="tab-content">
          <h2>Unpaid Transactions</h2>
          <p className="unpaid-summary">
            Total Unpaid: <strong>{unpaidTransactions.length}</strong> transactions -
            <strong className="amount-highlight"> {formatCurrency(unpaidTransactions.reduce((sum, t) => sum + parseFloat(t.amount), 0))}</strong>
          </p>

          {unpaidTransactions.length > 0 ? (
            <div className="unpaid-by-category">
              {(() => {
                // Group transactions by budget_type
                const grouped = unpaidTransactions.reduce((acc, transaction) => {
                  const category = transaction.budget_type || 'Uncategorized';
                  if (!acc[category]) {
                    acc[category] = [];
                  }
                  acc[category].push(transaction);
                  return acc;
                }, {});

                // Sort categories alphabetically
                const sortedCategories = Object.keys(grouped).sort();

                return sortedCategories.map((category) => {
                  const categoryTransactions = grouped[category];
                  const categoryTotal = categoryTransactions.reduce((sum, t) => sum + parseFloat(t.amount), 0);

                  return (
                    <div key={category} className="category-group">
                      <div className="category-header-row">
                        <h3 className="category-header">
                          <span className="category-name">{category}</span>
                          <span className="category-count">({categoryTransactions.length} transactions)</span>
                        </h3>
                        <div className="category-actions">
                          <button
                            className="btn-mark-paid"
                            onClick={() => handleMarkCategoryAsPaid(categoryTransactions, category)}
                            title="Mark all transactions in this category as paid"
                          >
                            ✓ Mark as Paid
                          </button>
                          <button
                            className="btn-delete-all"
                            onClick={() => handleDeleteCategory(categoryTransactions, category)}
                            title="Delete all transactions in this category"
                          >
                            🗑️ Delete All
                          </button>
                        </div>
                      </div>

                      <table className="unpaid-table">
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Name</th>
                            <th>Amount</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {categoryTransactions.map((transaction) => (
                            <tr key={transaction.id}>
                              <td>{formatDate(transaction.date)}</td>
                              <td>{transaction.name}</td>
                              <td className="amount">{formatCurrency(transaction.amount)}</td>
                              <td className="actions-cell">
                                <button
                                  className="btn-icon btn-edit"
                                  onClick={() => handleEdit(transaction)}
                                  title="Edit transaction"
                                >
                                  ✏️
                                </button>
                                <button
                                  className="btn-icon btn-delete"
                                  onClick={() => handleDelete(transaction)}
                                  title="Delete transaction"
                                >
                                  🗑️
                                </button>
                              </td>
                            </tr>
                          ))}
                          <tr className="category-total-row">
                            <td colSpan="3" className="total-label">
                              <strong>{category} Total:</strong>
                            </td>
                            <td className="amount total-amount">
                              <strong>{formatCurrency(categoryTotal)}</strong>
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  );
                });
              })()}
            </div>
          ) : (
            <div className="no-data">
              <p>🎉 No unpaid transactions! All caught up!</p>
            </div>
          )}
        </div>
      )}

      {/* Add Transaction Tab */}
      {activeTab === 'add' && (
        <div className="tab-content">
          <h2>Add New Transaction</h2>
          <div className="add-transaction-form">
            <form onSubmit={handleFormSubmit}>
              {formMessage.text && (
                <div className={`form-message ${formMessage.type}`}>
                  {formMessage.text}
                </div>
              )}

              <div className="form-group">
                <label htmlFor="date">Date <span className="required">*</span></label>
                <input
                  type="date"
                  id="date"
                  name="date"
                  value={formData.date}
                  onChange={handleFormChange}
                  required
                />
              </div>

              <div className="form-group">
                <label htmlFor="budget_type">Category <span className="required">*</span></label>
                <select
                  id="budget_type"
                  name="budget_type"
                  value={formData.budget_type}
                  onChange={handleFormChange}
                  required
                >
                  <option value="">Select a category</option>
                  {budgetTypes.map(type => (
                    <option key={type} value={type}>{type}</option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="amount">Amount <span className="required">*</span></label>
                <input
                  type="number"
                  id="amount"
                  name="amount"
                  value={formData.amount}
                  onChange={handleFormChange}
                  placeholder="0.00"
                  step="0.01"
                  min="0"
                  required
                />
              </div>

              <div className="form-group">
                <label htmlFor="name">Name</label>
                <input
                  type="text"
                  id="name"
                  name="name"
                  value={formData.name}
                  onChange={handleFormChange}
                  placeholder="e.g., Coffee Shop, Grocery Store"
                />
              </div>

              <div className="form-group">
                <label htmlFor="description">Description</label>
                <textarea
                  id="description"
                  name="description"
                  value={formData.description}
                  onChange={handleFormChange}
                  placeholder="Additional details (optional)"
                  rows="3"
                />
              </div>

              <div className="form-group checkbox-group">
                <label htmlFor="payedOff" className="checkbox-label">
                  <input
                    type="checkbox"
                    id="payedOff"
                    name="payedOff"
                    checked={formData.payedOff}
                    onChange={(e) => setFormData({ ...formData, payedOff: e.target.checked })}
                  />
                  <span>Paid Off</span>
                </label>
                <p className="form-hint">Check if this transaction has been paid off</p>
              </div>

              <div className="form-actions">
                <button type="submit" className="btn-primary">Add Transaction</button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setFormData({
                      date: new Date().toISOString().split('T')[0],
                      name: '',
                      description: '',
                      budget_type: '',
                      amount: '',
                      payedOff: false
                    });
                    setFormMessage({ type: '', text: '' });
                  }}
                >
                  Clear Form
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Transaction Tab */}
      {activeTab === 'edit' && editingTransaction && (
        <div className="tab-content">
          <h2>Edit Transaction</h2>
          <div className="add-transaction-form">
            <form onSubmit={handleUpdateTransaction}>
              <div className="form-group">
                <label htmlFor="edit-date">Date <span className="required">*</span></label>
                <input
                  type="date"
                  id="edit-date"
                  value={editingTransaction.date}
                  onChange={(e) => setEditingTransaction({ ...editingTransaction, date: e.target.value })}
                  required
                />
              </div>

              <div className="form-group">
                <label htmlFor="edit-budget_type">Category <span className="required">*</span></label>
                <select
                  id="edit-budget_type"
                  value={editingTransaction.budget_type}
                  onChange={(e) => setEditingTransaction({ ...editingTransaction, budget_type: e.target.value })}
                  required
                >
                  <option value="">Select a category</option>
                  {budgetTypes.map(type => (
                    <option key={type} value={type}>{type}</option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="edit-amount">Amount <span className="required">*</span></label>
                <input
                  type="number"
                  id="edit-amount"
                  value={editingTransaction.amount}
                  onChange={(e) => setEditingTransaction({ ...editingTransaction, amount: e.target.value })}
                  placeholder="0.00"
                  step="0.01"
                  min="0"
                  required
                />
              </div>

              <div className="form-group">
                <label htmlFor="edit-name">Name</label>
                <input
                  type="text"
                  id="edit-name"
                  value={editingTransaction.name || ''}
                  onChange={(e) => setEditingTransaction({ ...editingTransaction, name: e.target.value })}
                  placeholder="e.g., Coffee Shop, Grocery Store"
                />
              </div>

              <div className="form-group">
                <label htmlFor="edit-description">Description</label>
                <textarea
                  id="edit-description"
                  value={editingTransaction.description || ''}
                  onChange={(e) => setEditingTransaction({ ...editingTransaction, description: e.target.value })}
                  placeholder="Additional details (optional)"
                  rows="3"
                />
              </div>

              <div className="form-group checkbox-group">
                <label htmlFor="edit-payedOff" className="checkbox-label">
                  <input
                    type="checkbox"
                    id="edit-payedOff"
                    checked={editingTransaction.payedOff || editingTransaction.payedOff === 1}
                    onChange={(e) => setEditingTransaction({ ...editingTransaction, payedOff: e.target.checked })}
                  />
                  <span>Paid Off</span>
                </label>
                <p className="form-hint">Check if this transaction has been paid off</p>
              </div>

              <div className="form-actions">
                <button type="submit" className="btn-primary">Update Transaction</button>
                <button type="button" className="btn-secondary" onClick={handleCancelEdit}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import CSV Tab */}
      {activeTab === 'import' && (
        <div className="tab-content">
          <h2>Import Transactions from CSV</h2>
          <div className="add-transaction-form">
            <div className="form-group">
              <label htmlFor="import-type">Bank/Import Type</label>
              <select
                id="import-type"
                value={importType}
                onChange={(e) => setImportType(e.target.value)}
                className="import-type-selector"
              >
                <option value="usaa">USAA</option>
                <option value="citi">Citi Bank</option>
              </select>
            </div>

            <div className="import-instructions">
              <h3>Instructions</h3>

              {importType === 'usaa' && (
                <>
                  <p>Upload a USAA CSV file with the following format:</p>
                  <ul>
                    <li><strong>Date</strong> - Transaction date (YYYY-MM-DD)</li>
                    <li><strong>Description</strong> - Transaction name</li>
                    <li><strong>Original Description</strong> - Full description</li>
                    <li><strong>Category</strong> - Budget category</li>
                    <li><strong>Amount</strong> - Transaction amount</li>
                    <li><strong>Status</strong> - Transaction status (Pending/Posted)</li>
                  </ul>
                </>
              )}

              {importType === 'citi' && (
                <>
                  <p>Upload a Citi Bank CSV file with the following format:</p>
                  <ul>
                    <li><strong>Status</strong> - Transaction status (Cleared)</li>
                    <li><strong>Date</strong> - Transaction date (MM/DD/YYYY)</li>
                    <li><strong>Description</strong> - Transaction description</li>
                    <li><strong>Debit</strong> - Money spent (positive amounts)</li>
                    <li><strong>Credit</strong> - Money received (will be skipped)</li>
                    <li><strong>Member Name</strong> - Cardholder name</li>
                  </ul>
                </>
              )}

              <p className="import-note">
                ⚠️ All imported transactions will be marked as <strong>unpaid</strong>.
                <br />
                💡 {importType === 'usaa' ? 'Negative amounts (payments) and zero amounts will be skipped.' : 'Credit amounts (payments received) and zero amounts will be skipped.'}
              </p>
            </div>

            {importMessage.text && (
              <div className={`form-message ${importMessage.type}`}>
                {importMessage.text}
              </div>
            )}

            <div className="form-group">
              <label htmlFor="csv-file">Select CSV File</label>
              <input
                type="file"
                id="csv-file"
                accept=".csv"
                onChange={handleFileUpload}
                className="file-input"
              />
            </div>

            {importResults && importResults.errors && importResults.errors.length > 0 && (
              <div className="import-errors">
                <h3>Import Errors ({importResults.errors.length})</h3>
                <div className="error-list">
                  {importResults.errors.slice(0, 10).map((error, index) => (
                    <div key={index} className="error-item">
                      <strong>Row {error.row}:</strong> {error.error}
                    </div>
                  ))}
                  {importResults.errors.length > 10 && (
                    <p>...and {importResults.errors.length - 10} more errors</p>
                  )}
                </div>
              </div>
            )}

            {importResults && importResults.imported && importResults.imported.length > 0 && (
              <div className="import-success">
                <h3>Successfully Imported ({importResults.imported.length})</h3>
                <div className="success-summary">
                  <p>Preview of first 5 transactions:</p>
                  <table>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Name</th>
                        <th>Category</th>
                        <th>Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importResults.imported.slice(0, 5).map((tx, index) => (
                        <tr key={index}>
                          <td>{formatDate(tx.date)}</td>
                          <td>{tx.name}</td>
                          <td><span className="badge">{tx.budget_type}</span></td>
                          <td className="amount">{formatCurrency(tx.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {importResults.imported.length > 5 && (
                    <p>...and {importResults.imported.length - 5} more transactions</p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Manage Categories Tab */}
      {activeTab === 'categories' && (
        <div className="tab-content">
          <h2>Manage Categories</h2>

          {categoryMessage.text && (
            <div className={`form-message ${categoryMessage.type}`}>
              {categoryMessage.text}
            </div>
          )}

          <form className="category-add-form" onSubmit={handleAddCategory}>
            <input
              type="text"
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="New category name"
              maxLength={100}
              aria-label="New category name"
            />
            <button type="submit" className="btn-primary">Add Category</button>
          </form>

          {categories.length === 0 ? (
            <p className="no-data">No categories yet. Add one above.</p>
          ) : (
            <table className="categories-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Transactions</th>
                  <th>Total</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {categories.map((category) => (
                  <tr key={category.id}>
                    <td>
                      {renamingCategory && renamingCategory.id === category.id ? (
                        <form className="category-rename-form" onSubmit={handleRenameCategory}>
                          <input
                            type="text"
                            value={renamingCategory.name}
                            onChange={(e) => setRenamingCategory({ ...renamingCategory, name: e.target.value })}
                            onKeyDown={(e) => { if (e.key === 'Escape') setRenamingCategory(null); }}
                            maxLength={100}
                            autoFocus
                            aria-label={`New name for ${category.name}`}
                          />
                          <button type="submit" className="btn-primary">Save</button>
                          <button type="button" className="btn-secondary" onClick={() => setRenamingCategory(null)}>
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <span className="badge">{category.name}</span>
                      )}
                    </td>
                    <td>{category.transaction_count}</td>
                    <td className="amount">{formatCurrency(category.total_amount)}</td>
                    <td className="actions-cell">
                      <button
                        className="btn-icon btn-edit"
                        onClick={() => setRenamingCategory({ id: category.id, name: category.name })}
                        title="Rename category"
                      >
                        ✏️
                      </button>
                      <button
                        className="btn-icon btn-delete"
                        onClick={() => openDeleteCategory(category)}
                        title="Delete category"
                      >
                        🗑️
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="form-hint">
            Renaming a category updates every transaction that uses it.
          </p>
        </div>
      )}

      {/* Delete Category Modal */}
      {deletingCategory && (
        <div className="modal-overlay" onClick={() => setDeletingCategory(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h2>Delete Category</h2>
            {deletingCategory.transaction_count > 0 ? (
              <>
                <p>
                  <strong>{deletingCategory.name}</strong> is used by {deletingCategory.transaction_count} transaction
                  {deletingCategory.transaction_count === 1 ? '' : 's'}. Choose a category to move them to:
                </p>
                <div className="form-group">
                  <select
                    value={reassignTarget}
                    onChange={(e) => setReassignTarget(e.target.value)}
                    aria-label="Move transactions to"
                  >
                    <option value="">Select a category</option>
                    {categories
                      .filter(c => c.id !== deletingCategory.id)
                      .map(c => (
                        <option key={c.id} value={c.name}>{c.name}</option>
                      ))}
                  </select>
                </div>
              </>
            ) : (
              <p>Delete the category <strong>{deletingCategory.name}</strong>? No transactions use it.</p>
            )}
            <div className="modal-actions">
              <button
                className="btn-danger"
                onClick={handleConfirmDeleteCategory}
                disabled={deletingCategory.transaction_count > 0 && !reassignTarget}
              >
                {deletingCategory.transaction_count > 0 ? 'Move & Delete' : 'Yes, Delete'}
              </button>
              <button className="btn-secondary" onClick={() => setDeletingCategory(null)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {showDeleteConfirm && (
        <div className="modal-overlay" onClick={cancelDelete}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h2>Confirm Delete</h2>
            <p>Are you sure you want to delete this transaction?</p>
            <div className="transaction-details">
              <p><strong>Date:</strong> {formatDate(showDeleteConfirm.date)}</p>
              <p><strong>Name:</strong> {showDeleteConfirm.name}</p>
              <p><strong>Category:</strong> {showDeleteConfirm.budget_type}</p>
              <p><strong>Amount:</strong> {formatCurrency(showDeleteConfirm.amount)}</p>
            </div>
            <div className="modal-actions">
              <button className="btn-danger" onClick={confirmDelete}>
                Yes, Delete
              </button>
              <button className="btn-secondary" onClick={cancelDelete}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
      </main>
    </div>
  );
}

export default App;
