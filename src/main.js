
import './style.css';

import {
  getInitialBalances,
  saveInitialBalances,
  getAllMovements,
  getCategories,
  addCategory,
  renameCategory,
  deleteCategory,
  addMovement,
  updateMovement,
  deleteMovement,
  createBackupData,
  validateBackupData,
  restoreBackupData
} from './database/db.js';

// ==========================================
// 1. CONFIGURACIÓN
// ==========================================

const app = document.querySelector('#app');

const THEME_STORAGE_KEY = 'toty-bolsas-theme';
const GOALS_STORAGE_KEY = 'toty-bolsas-goals-v1';

function getGoalSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(GOALS_STORAGE_KEY) || '{}');
    const legacy = Number.isFinite(Number(saved.alertThreshold)) ? Math.max(0, Number(saved.alertThreshold)) : 100;
    return { target: Number(saved.target) || 0, payrollMinimum: Number.isFinite(Number(saved.payrollMinimum)) ? Math.max(0, Number(saved.payrollMinimum)) : legacy, personalMinimum: Number.isFinite(Number(saved.personalMinimum)) ? Math.max(0, Number(saved.personalMinimum)) : legacy };
  } catch {
    return { target: 0, payrollMinimum: 100, personalMinimum: 100 };
  }
}

function saveGoalSettings(settings) {
  localStorage.setItem(GOALS_STORAGE_KEY, JSON.stringify(settings));
}

function getSavedTheme() {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) || 'light';
  } catch {
    return 'light';
  }
}

let currentTheme = getSavedTheme();

function applyTheme(theme) {
  currentTheme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = currentTheme;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, currentTheme);
  } catch (error) {
    console.warn('No se pudo guardar la preferencia de tema:', error);
  }
}


const walletNames = {
  payroll: 'Nómina',
  expenses: 'Gastos',
  personal: 'Personal'
};

let categories = {
  payroll: ['Nómina', 'Otros ingresos', 'Devoluciones', 'Otros'],
  expenses: [
    'Electricidad', 'Agua', 'Gas', 'Internet y teléfono',
    'Supermercado', 'Préstamo coche', 'Seguros',
    'Mantenimiento y reparaciones', 'Impuestos',
    'Gastos extraordinarios', 'Otros'
  ],
  personal: [
    'Gasóleo', 'Ocio', 'Ropa y calzado', 'Restaurantes y cafeterías',
    'Médicos y farmacia', 'Viajes', 'Suscripciones', 'Regalos',
    'Compras personales', 'Otros'
  ]
};

const euro = new Intl.NumberFormat('es-ES', {
  style: 'currency',
  currency: 'EUR'
});

let initialBalances = {
  payroll: 0,
  expenses: 0,
  personal: 0
};

let movements = [];

let currentView = 'home';
let currentWallet = 'all';
let editingId = null;
let currentCategoryWallet = 'expenses';

let historyFilters = {
  search: '',
  type: 'all'
};

let reportPeriod = 'month';
let reportDate = new Date();
let monthlyRange = '6';
let exportScope = 'period';

// ==========================================
// 2. FUNCIONES GENERALES
// ==========================================

function toCents(value) {
  return Math.round(Number(value) * 100);
}

function formatMoney(cents) {
  return euro.format(cents / 100);
}

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);
}

function getLocalDate(value) {
  const date = new Date(value);

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

function getDateLabel(value) {
  return new Date(value).toLocaleDateString('es-ES');
}

function getWalletLabel(key) {
  return walletNames[key] || 'Sin asignar';
}

// ==========================================
// 3. CÁLCULO DE SALDOS
// ==========================================

function calculateBalances(list = movements) {
  const result = {
    payroll: toCents(initialBalances.payroll),
    expenses: toCents(initialBalances.expenses),
    personal: toCents(initialBalances.personal)
  };

  list.forEach(movement => {
    if (movement.type === 'income') {
      result[movement.wallet] += movement.amount;
    }

    if (movement.type === 'expense') {
      result[movement.wallet] -= movement.amount;
    }

    if (movement.type === 'transfer') {
      result[movement.from] -= movement.amount;
      result[movement.to] += movement.amount;
    }
  });

  return result;
}

function getTotalBalance() {
  return Object.values(calculateBalances())
    .reduce((sum, value) => sum + value, 0);
}

// ==========================================
// 4. MOVIMIENTOS
// ==========================================

function getMovementDescription(movement, wallet = 'all') {
  if (movement.type === 'income') {
    return `${movement.category || 'Otros'} · ${getWalletLabel(movement.wallet)}`;
  }

  if (movement.type === 'expense') {
    return `${movement.category} · ${getWalletLabel(movement.wallet)}`;
  }

  if (movement.type === 'transfer') {
    if (wallet === movement.from) {
      return `Transferencia enviada a ${getWalletLabel(movement.to)}`;
    }

    if (wallet === movement.to) {
      return `Transferencia recibida de ${getWalletLabel(movement.from)}`;
    }

    return `${getWalletLabel(movement.from)} → ${getWalletLabel(movement.to)}`;
  }

  return 'Movimiento';
}

function getMovementSign(movement, wallet = 'all') {
  if (movement.type === 'transfer') {
    if (wallet === movement.from) return '−';
    if (wallet === movement.to) return '+';
    return '⇄';
  }

  return movement.type === 'income' ? '+' : '−';
}

function getMovementAmount(movement, wallet = 'all') {
  return `${getMovementSign(movement, wallet)} ${formatMoney(movement.amount)}`;
}

function renderMovementRow(movement, wallet = 'all') {
  const sign = getMovementSign(movement, wallet);

  const typeLabel = {
    income: 'Ingreso',
    expense: 'Gasto',
    transfer: 'Transferencia'
  }[movement.type];

  return `
    <article class="movement-row">

      <div class="movement-info">
        <strong>${escapeHTML(movement.description)}</strong>

        <small>
          ${escapeHTML(getMovementDescription(movement, wallet))}
          · ${getDateLabel(movement.date)}
        </small>

        <small class="movement-type">${typeLabel}</small>
      </div>

      <div class="movement-actions">

        <strong class="movement-amount ${sign === '+' ? 'positive' : ''}">
          ${getMovementAmount(movement, wallet)}
        </strong>

        <div class="row-buttons">
          <button data-edit="${movement.id}" aria-label="Editar">✎</button>
          <button data-delete="${movement.id}" aria-label="Eliminar">×</button>
        </div>

      </div>
    </article>
  `;
}

// ==========================================
// 5. NAVEGACIÓN
// ==========================================

function renderNavigation() {
  return `
    <nav class="bottom-nav">

      <button data-view="home"
        class="${currentView === 'home' ? 'active' : ''}">
        ⌂
        <small>Inicio</small>
      </button>

      <button data-view="wallets"
        class="${currentView === 'wallets' ? 'active' : ''}">
        ⇄
        <small>Bolsas</small>
      </button>

      <button data-action="expense">
        ＋
        <small>Añadir</small>
      </button>

      <button data-view="history"
        class="${currentView === 'history' ? 'active' : ''}">
        ▤
        <small>Historial</small>
      </button>

      <button data-view="reports"
        class="${currentView === 'reports' ? 'active' : ''}">
        ▥
        <small>Informes</small>
      </button>

    </nav>
  `;
}

function renderHeader() {
  return `
    <header class="topbar">

      <div>
        <span class="eyebrow">TOTY · CONTROL FINANCIERO</span>
        <h1>Mis bolsas<span>.</span></h1>
      </div>

      <button class="settings" id="settingsButton"
        aria-label="Copias de seguridad">
        ⚙
      </button>

    </header>
  `;
}

function renderCurrentView() {
  if (currentView === 'history') return renderHistory();
  if (currentView === 'wallets') return renderWallets();
  if (currentView === 'reports') return renderReports();
  if (currentView === 'backup') return renderBackup();
  if (currentView === 'categories') return renderCategories();

  renderDashboard();
}

// ==========================================
// CONFIGURACIÓN DE SALDOS INICIALES
// ==========================================

function renderInitialBalances(isSettings = false) {
  const values = initialBalances || { payroll: 0, expenses: 0, personal: 0 };

  app.innerHTML = `
    <main class="app form-screen">
      <header class="topbar">
        <div>
          <span class="eyebrow">TOTY · CONFIGURACIÓN</span>
          <h1>${isSettings ? 'Saldos iniciales' : 'Empezamos'}<span>.</span></h1>
        </div>
        ${isSettings ? '<button class="settings" id="balancesCancel" aria-label="Volver">✕</button>' : ''}
      </header>

      <section class="total-card">
        <span>${isSettings ? 'ACTUALIZA LOS SALDOS DE PARTIDA' : 'CONFIGURA TUS TRES BOLSAS'}</span>
        <h2>Tu dinero, organizado.</h2>
        <p>Introduce el saldo actual de cada bolsa. Estos importes serán el punto de partida y podrás modificarlos más adelante.</p>
      </section>

      <form id="initialBalancesForm" class="movement-form">
        <label><span>Saldo inicial de Nómina (€)</span><input name="payroll" type="number" min="0" step="0.01" inputmode="decimal" value="${Number(values.payroll || 0)}" required></label>
        <label><span>Saldo inicial de Gastos (€)</span><input name="expenses" type="number" min="0" step="0.01" inputmode="decimal" value="${Number(values.expenses || 0)}" required></label>
        <label><span>Saldo inicial de Personal (€)</span><input name="personal" type="number" min="0" step="0.01" inputmode="decimal" value="${Number(values.personal || 0)}" required></label>
        <p class="report-note">Las transferencias entre bolsas no aumentarán el dinero total: solo cambiarán el saldo de la bolsa de origen y de destino.</p>
        <button type="submit" class="action primary save-button">Guardar saldos iniciales</button>
      </form>
    </main>
  `;

  document.querySelector('#balancesCancel')?.addEventListener('click', () => {
    currentView = 'backup';
    renderBackup();
  });

  document.querySelector('#initialBalancesForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const balances = {};
    for (const wallet of ['payroll', 'expenses', 'personal']) {
      const amount = Number(form.get(wallet));
      if (!Number.isFinite(amount) || amount < 0 || !/^\d+(?:[.,]\d{1,2})?$/.test(String(form.get(wallet)).trim())) {
        alert('Introduce importes válidos, con un máximo de dos decimales.');
        return;
      }
      balances[wallet] = amount;
    }

    try {
      await saveInitialBalances(balances);
      initialBalances = balances;
      currentView = 'home';
      renderDashboard();
      alert('Los saldos iniciales se han guardado correctamente.');
    } catch (error) {
      console.error(error);
      alert('No se han podido guardar los saldos iniciales.');
    }
  });
}

// ==========================================
// 6. PANTALLA PRINCIPAL
// ==========================================

function renderDashboard() {
  const balances = calculateBalances();
  const total = getTotalBalance();
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const monthMovements = movements.filter(item => String(item.date || '').slice(0, 7) === monthKey);
  const monthIncome = monthMovements.filter(item => item.type === 'income').reduce((sum, item) => sum + item.amount, 0);
  const monthExpense = monthMovements.filter(item => item.type === 'expense').reduce((sum, item) => sum + item.amount, 0);
  const monthNet = monthIncome - monthExpense;
  const recent = [...movements].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  const goalSettings = getGoalSettings();
  const goalProgress = goalSettings.target > 0 ? Math.min(100, Math.max(0, total / goalSettings.target * 100)) : 0;
  const minimums = { payroll: goalSettings.payrollMinimum, personal: goalSettings.personalMinimum };
  const lowWallets = ['payroll', 'personal'].filter(key => (balances[key] || 0) < toCents(minimums[key]));
  const alerts = lowWallets.map(key => `<p class="dashboard-alert"><strong>${walletNames[key]}:</strong> saldo inferior a su mínimo de ${formatMoney(toCents(minimums[key]))} (actual: ${formatMoney(balances[key] || 0)}).</p>`).join('');
  const walletCards = Object.entries(walletNames).map(([key, name]) => {
    const amount = balances[key] || 0;
    const share = total > 0 ? Math.max(0, amount / total * 100) : 0;
    return `<article class="wallet ${key}">
      <div class="wallet-icon">${key === 'payroll' ? '↗' : key === 'expenses' ? '⌂' : '♙'}</div>
      <span>${name.toUpperCase()}</span>
      <strong>${formatMoney(amount)}</strong>
      <div class="wallet-share-track"><i style="width:${Math.min(100, share)}%"></i></div>
      <small>${share.toLocaleString('es-ES', { maximumFractionDigits: 1 })}% del total</small>
    </article>`;
  }).join('');

  app.innerHTML = `
    <main class="app">
      ${renderHeader()}
      <section class="total-card">
        <span>DINERO TOTAL DISPONIBLE</span>
        <h2>${formatMoney(total)}</h2>
        <p>Tu dinero, organizado en tres bolsas.</p>
      </section>

      <section class="section">
        <div class="section-heading"><h3>Mis cuentas</h3><span>3 bolsas</span></div>
        <div class="wallets">${walletCards}</div>
      </section>

      <section class="section dashboard-month">
        <div class="section-heading"><h3>Resumen del mes</h3><span>${now.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })}</span></div>
        <div class="dashboard-metrics">
          <article class="dashboard-metric"><span>Ingresos</span><strong class="positive">${formatMoney(monthIncome)}</strong></article>
          <article class="dashboard-metric"><span>Gastos</span><strong class="negative">${formatMoney(monthExpense)}</strong></article>
          <article class="dashboard-metric"><span>Balance neto</span><strong class="${monthNet >= 0 ? 'positive' : 'negative'}">${formatMoney(monthNet)}</strong></article>
        </div>
        <p class="dashboard-note">Las transferencias entre bolsas no se cuentan como ingresos ni gastos.</p>
        <button class="text-button dashboard-report-link" data-view="reports">Ver informes completos →</button>
      </section>

      <section class="section goal-section">
        <div class="section-heading"><h3>Objetivo de ahorro</h3><span>Configuración local</span></div>
        <div class="goal-card">
          ${goalSettings.target > 0 ? `<div class="goal-summary"><strong>${formatMoney(total)}</strong><span>de ${formatMoney(toCents(goalSettings.target))}</span></div><div class="goal-track"><i style="width:${goalProgress.toFixed(1)}%"></i></div><p class="goal-caption">${goalProgress.toLocaleString('es-ES', { maximumFractionDigits: 1 })}% del objetivo alcanzado</p>` : '<p class="goal-caption">Define una meta para seguir el progreso del ahorro conjunto de tus tres bolsas.</p>'}
          <p class="goal-caption">El objetivo y los mínimos de cada bolsa se configuran desde Ajustes.</p>
        </div>
        ${lowWallets.length ? `<div class="dashboard-alerts"><strong>Revisa estos saldos</strong>${alerts}</div>` : '<p class="dashboard-note">No hay avisos de saldo bajo en Nómina o Personal.</p>'}
      </section>

      <section class="actions">
        <button class="action primary" data-action="expense"><span>−</span> Registrar gasto</button>
        <button class="action" data-action="income"><span>+</span> Ingreso</button>
        <button class="action" data-action="transfer"><span>⇄</span> Transferir</button>
      </section>

      <section class="section movements">
        <div class="section-heading"><h3>Últimos movimientos</h3><span><button class="text-button" data-view="history">Ver todos →</button></span></div>
        <div class="movement-list">${recent.length ? recent.map(item => renderMovementRow(item)).join('') : '<div class="empty">Todavía no tienes movimientos.</div>'}</div>
      </section>
      ${renderNavigation()}
    </main>`;
  attachCommonEvents();
}

// ==========================================
// 7. HISTORIAL
// ==========================================

function getVisibleMovements() {
  return [...movements]

    .filter(movement => {
      if (currentWallet === 'all') return true;

      if (movement.type === 'transfer') {
        return movement.from === currentWallet ||
          movement.to === currentWallet;
      }

      return movement.wallet === currentWallet;
    })

    .filter(movement => {
      if (historyFilters.type === 'all') return true;
      return movement.type === historyFilters.type;
    })

    .filter(movement => {
      const text = historyFilters.search.trim().toLowerCase();

      if (!text) return true;

      return [
        movement.description,
        movement.category,
        walletNames[movement.wallet],
        walletNames[movement.from],
        walletNames[movement.to]
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(text);
    })

    .sort((a, b) => b.date.localeCompare(a.date));
}

function renderHistory() {
  const visible = getVisibleMovements();

  app.innerHTML = `
    <main class="app">

      ${renderHeader()}

      <section class="section history-section">

        <div class="section-heading">
          <h3>Historial de movimientos</h3>
          <span>${visible.length} resultados</span>
        </div>

        <div class="wallet-tabs">

          <button data-wallet="all"
            class="${currentWallet === 'all' ? 'selected' : ''}">
            Todos
          </button>

          <button data-wallet="payroll"
            class="${currentWallet === 'payroll' ? 'selected' : ''}">
            Nómina
          </button>

          <button data-wallet="expenses"
            class="${currentWallet === 'expenses' ? 'selected' : ''}">
            Gastos
          </button>

          <button data-wallet="personal"
            class="${currentWallet === 'personal' ? 'selected' : ''}">
            Personal
          </button>

        </div>

        <div class="history-filters">

          <input
            id="historySearch"
            type="search"
            placeholder="Buscar concepto o categoría..."
            value="${escapeHTML(historyFilters.search)}"
          >

          <select id="historyType">

            <option value="all"
              ${historyFilters.type === 'all' ? 'selected' : ''}>
              Todos los tipos
            </option>

            <option value="income"
              ${historyFilters.type === 'income' ? 'selected' : ''}>
              Ingresos
            </option>

            <option value="expense"
              ${historyFilters.type === 'expense' ? 'selected' : ''}>
              Gastos
            </option>

            <option value="transfer"
              ${historyFilters.type === 'transfer' ? 'selected' : ''}>
              Transferencias
            </option>

          </select>

        </div>

        <div class="movement-list history-list">

          ${visible.length
            ? visible.map(item =>
                renderMovementRow(item, currentWallet)
              ).join('')
            : '<div class="empty">No hay movimientos con estos filtros.</div>'}

        </div>

      </section>

      ${renderNavigation()}

    </main>
  `;

  attachCommonEvents();

  document.querySelectorAll('[data-wallet]').forEach(button => {
    button.addEventListener('click', () => {
      currentWallet = button.dataset.wallet;
      renderHistory();
    });
  });

  document.querySelector('#historySearch')
    .addEventListener('input', event => {
      historyFilters.search = event.target.value;

      const position = event.target.selectionStart;

      renderHistory();

      const search = document.querySelector('#historySearch');
      search.focus();
      search.setSelectionRange(position, position);
    });

  document.querySelector('#historyType')
    .addEventListener('change', event => {
      historyFilters.type = event.target.value;
      renderHistory();
    });
}

// ==========================================
// 8. BOLSAS
// ==========================================

function renderWallets() {
  const balances = calculateBalances();

  app.innerHTML = `
    <main class="app">

      ${renderHeader()}

      <section class="section">
        <h3>Mis bolsas</h3>

        <div class="wallets">

          ${Object.entries(walletNames).map(([key, name]) => `

            <button class="wallet ${key} wallet-select"
              data-wallet="${key}">

              <span>${name.toUpperCase()}</span>
              <strong>${formatMoney(balances[key])}</strong>
              <small>Consultar movimientos →</small>

            </button>

          `).join('')}

        </div>
      </section>

      ${renderNavigation()}

    </main>
  `;

  attachCommonEvents();

  document.querySelectorAll('.wallet-select').forEach(button => {
    button.addEventListener('click', () => {
      currentWallet = button.dataset.wallet;
      currentView = 'history';
      renderHistory();
    });
  });
}

// ==========================================
// 9. FORMULARIOS
// ==========================================

function openMovementForm(type, movement = null) {

  editingId = movement?.id ?? null;

  const isEditing = Boolean(movement);
  const isTransfer = type === 'transfer';
  const isIncome = type === 'income';

  const titles = {
    income: isEditing ? 'Editar ingreso' : 'Registrar ingreso',
    expense: isEditing ? 'Editar gasto' : 'Registrar gasto',
    transfer: isEditing ? 'Editar transferencia' : 'Transferir dinero'
  };

  const defaultWallet = walletNames[currentWallet]
    ? currentWallet
    : 'expenses';

  const allowedWallets = isIncome || type === 'expense'
    ? ['payroll', 'personal']
    : ['payroll'];
  // Al editar un movimiento antiguo, mantenemos su bolsa para no bloquear
  // la corrección de datos históricos; las altas nuevas siguen las reglas actuales.
  if (isEditing && movement?.wallet && !allowedWallets.includes(movement.wallet)) {
    allowedWallets.push(movement.wallet);
  }
  const preferredWallet = allowedWallets.includes(currentWallet)
    ? currentWallet
    : (allowedWallets.includes(defaultWallet) ? defaultWallet : 'payroll');
  const wallet = movement?.wallet || preferredWallet;
  const from = movement?.from || 'payroll';
  const to = movement?.to || 'expenses';

  // Las categorías de ingresos son independientes de la bolsa.
  const availableCategories = [...(isIncome
    ? categories.payroll
    : (categories[wallet] || []))];

  // Si el movimiento antiguo usa una categoría que ya no está en la lista,
  // la mantenemos disponible al editarlo para no alterar su histórico.
  if (movement?.category && !availableCategories.includes(movement.category)) {
    availableCategories.unshift(movement.category);
  }

  const defaultCategory = isIncome
    ? 'Nómina'
    : (availableCategories[0] || 'Otros');

  const selectedCategory = availableCategories.includes(movement?.category)
    ? movement.category
    : defaultCategory;

  app.innerHTML = `
    <main class="app form-screen">

      <header class="topbar">

        <div>
          <span class="eyebrow">TOTY · MOVIMIENTOS</span>
          <h1>${titles[type]}<span>.</span></h1>
        </div>

        <button class="settings" id="cancelButton">✕</button>

      </header>

      <form id="movementForm" class="movement-form">

        ${isTransfer ? `

          <label>
            <span>Bolsa de origen</span>

            <select name="from">

              ${[...new Set(['payroll', ...(isEditing && movement?.from ? [movement.from] : [])])].map(key => [key, walletNames[key]]).map(([key, name]) => `
                <option value="${key}"
                  ${from === key ? 'selected' : ''}>
                  ${name}
                </option>
              `).join('')}

            </select>
          </label>

          <label>
            <span>Bolsa de destino</span>

            <select name="to">

              ${[...new Set(['expenses', 'personal', ...(isEditing && movement?.to ? [movement.to] : [])])].map(key => [key, walletNames[key]]).map(([key, name]) => `
                <option value="${key}"
                  ${to === key ? 'selected' : ''}>
                  ${name}
                </option>
              `).join('')}

            </select>
          </label>

        ` : `

          <label>
            <span>Bolsa</span>

            <select name="wallet">

              ${['payroll', 'personal'].map(key => [key, walletNames[key]]).map(([key, name]) => `
                <option value="${key}"
                  ${wallet === key ? 'selected' : ''}>
                  ${name}
                </option>
              `).join('')}

            </select>
          </label>

        `}

        ${!isTransfer ? `

          <label>
            <span>Categoría</span>

            <select name="category">

              ${availableCategories.map(category => `
                <option value="${escapeHTML(category)}"
                  ${selectedCategory === category ? 'selected' : ''}>
                  ${escapeHTML(category)}
                </option>
              `).join('')}

            </select>
          </label>

        ` : ''}

        <label>
          <span>Importe (€)</span>

          <input
            name="amount"
            type="number"
            min="0.01"
            step="0.01"
            value="${movement ? movement.amount / 100 : ''}"
            placeholder="0,00"
            required
          >
        </label>

        <label>
          <span>Concepto</span>

          <input
            name="description"
            type="text"
            maxlength="100"
            value="${escapeHTML(movement?.description || '')}"
            placeholder="Describe el movimiento"
            required
          >
        </label>

        <label>
          <span>Fecha</span>

          <input
            name="date"
            type="date"
            value="${movement
              ? getLocalDate(movement.date)
              : getLocalDate(new Date())}"
            required
          >
        </label>

        <button type="submit" class="action primary save-button">
          ${isEditing ? 'Guardar cambios' : 'Guardar movimiento'}
        </button>

      </form>

    </main>
  `;

  document.querySelector('#cancelButton')
    .addEventListener('click', () => {
      editingId = null;
      renderCurrentView();
    });

  const walletSelect = document.querySelector('[name="wallet"]');

  if (walletSelect && !isIncome) {
    walletSelect.addEventListener('change', () => {

      const categorySelect =
        document.querySelector('[name="category"]');

      const walletCategories = categories[walletSelect.value] || [];
      categorySelect.innerHTML = walletCategories
        .map(category => `
          <option value="${escapeHTML(category)}">
            ${escapeHTML(category)}
          </option>
        `).join('');

    });
  }

  document.querySelector('#movementForm')
    .addEventListener('submit', async event => {

      event.preventDefault();

      const form = new FormData(event.currentTarget);

      const amount = toCents(form.get('amount'));
      const description = String(form.get('description')).trim();

      if (
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        !description
      ) {
        alert('Comprueba el importe y el concepto.');
        return;
      }

      const dateValue = form.get('date');

      if (!dateValue || !/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
        alert('Introduce una fecha válida.');
        return;
      }

      const date = new Date(`${dateValue}T12:00:00`);

      if (getLocalDate(date) !== dateValue) {
        alert('La fecha introducida no es válida.');
        return;
      }

      const updated = {
        ...(movement || {}),
        type,
        amount,
        description,
        date: date.toISOString(),
        createdAt: movement?.createdAt || new Date().toISOString()
      };

      if (isTransfer) {

        updated.from = form.get('from');
        updated.to = form.get('to');

        const legacyTransferUnchanged = isEditing && updated.from === movement?.from && updated.to === movement?.to;
        if (!legacyTransferUnchanged && (updated.from !== 'payroll' || !['expenses', 'personal'].includes(updated.to))) {
          alert('Las transferencias solo pueden salir de Nómina y llegar a Gastos o Personal.');
          return;
        }

      } else {

        updated.wallet = form.get('wallet');

        const legacyWalletUnchanged = isEditing && updated.wallet === movement?.wallet;
        if (!legacyWalletUnchanged && !['payroll', 'personal'].includes(updated.wallet)) {
          alert('En Gastos solo se registran transferencias recibidas de Nómina.');
          return;
        }

        updated.category = form.get('category');

      }

      const candidate = editingId === null
        ? [...movements, updated]
        : movements.map(item =>
            item.id === editingId ? updated : item
          );

      const newBalances = calculateBalances(candidate);

      if (Object.values(newBalances).some(value => value < 0)) {
        alert(
          'Esta operación dejaría una bolsa con saldo negativo. ' +
          'Comprueba los importes.'
        );
        return;
      }

      try {

        if (editingId === null) {

          const id = await addMovement(updated);

          movements.push({
            ...updated,
            id
          });

        } else {

          updated.id = editingId;

          await updateMovement(updated);

          movements = movements.map(item =>
            item.id === editingId ? updated : item
          );

        }

        editingId = null;
        currentView = 'history';

        renderHistory();

      } catch (error) {

        console.error(error);
        alert('No se ha podido guardar el movimiento.');

      }

    });

}

// ==========================================
// 10. ELIMINAR MOVIMIENTOS
// ==========================================

async function removeMovement(id) {

  const movement = movements.find(item => item.id === id);

  if (!movement) return;

  const confirmed = confirm(
    `¿Quieres eliminar "${movement.description}"?\n\n` +
    'Los saldos se recalcularán automáticamente.'
  );

  if (!confirmed) return;

  try {

    await deleteMovement(id);

    movements = movements.filter(item => item.id !== id);

    renderCurrentView();

  } catch (error) {

    console.error(error);
    alert('No se ha podido eliminar el movimiento.');

  }

}

// ==========================================
// 11. EVENTOS
// ==========================================

function attachCommonEvents() {

  document.querySelectorAll('[data-view]').forEach(button => {
    button.addEventListener('click', () => {
      currentView = button.dataset.view;
      renderCurrentView();
    });
  });


  document.querySelectorAll('[data-action]').forEach(button => {
    button.addEventListener('click', () => {
      openMovementForm(button.dataset.action);
    });
  });

  document.querySelectorAll('[data-edit]').forEach(button => {
    button.addEventListener('click', () => {

      const movement = movements.find(item =>
        item.id === Number(button.dataset.edit)
      );

      if (movement) {
        openMovementForm(movement.type, movement);
      }

    });
  });

  document.querySelectorAll('[data-delete]').forEach(button => {
    button.addEventListener('click', () => {
      removeMovement(Number(button.dataset.delete));
    });
  });

  const settings = document.querySelector('#settingsButton');

  if (settings) {
    settings.addEventListener('click', () => {
      currentView = 'backup';
      renderBackup();
    });
  }

}

// ==========================================
// 12. GESTIÓN DE CATEGORÍAS
// ==========================================

function renderCategories() {
  const wallet = currentCategoryWallet;
  const walletLabel = walletNames[wallet];
  const list = categories[wallet] || [];

  app.innerHTML = `
    <main class="app">
      <header class="topbar">
        <div>
          <span class="eyebrow">TOTY · PERSONALIZACIÓN</span>
          <h1>Categorías<span>.</span></h1>
        </div>
        <button class="settings" id="categoriesBack" aria-label="Volver">←</button>
      </header>

      <section class="section">
        <div class="section-heading">
          <h3>Organiza tus categorías</h3>
          <span>${list.length} categorías</span>
        </div>

        <p class="report-note">
          Cada bolsa tiene su propia lista. Cambiar una categoría no modifica
          los movimientos que ya has registrado.
        </p>

        <div class="wallet-tabs">
          <button data-category-wallet="payroll"
            class="${wallet === 'payroll' ? 'selected' : ''}">Nómina</button>
          <button data-category-wallet="expenses"
            class="${wallet === 'expenses' ? 'selected' : ''}">Gastos</button>
          <button data-category-wallet="personal"
            class="${wallet === 'personal' ? 'selected' : ''}">Personal</button>
        </div>

        <section class="backup-card">
          <h3>Añadir categoría a ${escapeHTML(walletLabel)}</h3>
          <form id="newCategoryForm" class="movement-form">
            <label>
              <span>Nombre de la categoría</span>
              <input name="categoryName" type="text" maxlength="50"
                placeholder="Ej. Mascotas" required>
            </label>
            <button type="submit" class="action primary save-button">
              Añadir categoría
            </button>
          </form>
        </section>

        <section class="section">
          <div class="section-heading">
            <h3>Categorías de ${escapeHTML(walletLabel)}</h3>
          </div>
          <div class="movement-list">
            ${list.length ? list.map((name, index) => `
              <article class="movement-row">
                <div class="movement-info">
                  <strong>${escapeHTML(name)}</strong>
                  <small>Categoría ${index + 1}</small>
                </div>
                <div class="row-buttons">
                  <button type="button" data-category-rename="${index}"
                    aria-label="Renombrar ${escapeHTML(name)}">✎</button>
                  <button type="button" data-category-delete="${index}"
                    aria-label="Eliminar ${escapeHTML(name)}">×</button>
                </div>
              </article>
            `).join('') : '<div class="empty">Todavía no hay categorías.</div>'}
          </div>
        </section>
      </section>
    </main>
  `;

  document.querySelector('#categoriesBack').addEventListener('click', () => {
    currentView = 'backup';
    renderBackup();
  });

  document.querySelectorAll('[data-category-wallet]').forEach(button => {
    button.addEventListener('click', () => {
      currentCategoryWallet = button.dataset.categoryWallet;
      renderCategories();
    });
  });

  document.querySelector('#newCategoryForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get('categoryName') || '').trim();

    if (!name) {
      alert('Escribe un nombre para la categoría.');
      return;
    }

    try {
      await addCategory(wallet, name);
      categories = await getCategories();
      renderCategories();
    } catch (error) {
      alert(error.message || 'No se ha podido añadir la categoría.');
    }
  });

  document.querySelectorAll('[data-category-rename]').forEach(button => {
    button.addEventListener('click', async () => {
      const index = Number(button.dataset.categoryRename);
      const oldName = list[index];
      if (oldName === undefined) return;

      const newName = prompt('Nuevo nombre para la categoría:', oldName);
      if (newName === null) return;

      try {
        await renameCategory(wallet, oldName, newName.trim());
        categories = await getCategories();
        renderCategories();
      } catch (error) {
        alert(error.message || 'No se ha podido renombrar la categoría.');
      }
    });
  });

  document.querySelectorAll('[data-category-delete]').forEach(button => {
    button.addEventListener('click', async () => {
      const index = Number(button.dataset.categoryDelete);
      const name = list[index];
      if (name === undefined) return;

      const confirmed = confirm(
        `¿Quieres eliminar la categoría "${name}" de ${walletLabel}?\n\n` +
        'Los movimientos ya registrados conservarán su categoría original.'
      );
      if (!confirmed) return;

      try {
        await deleteCategory(wallet, name);
        categories = await getCategories();
        renderCategories();
      } catch (error) {
        alert(error.message || 'No se ha podido eliminar la categoría.');
      }
    });
  });
}


// ==========================================
// 13. COPIAS DE SEGURIDAD
// ==========================================

function downloadJSON(data, filename) {

  const blob = new Blob(
    [JSON.stringify(data, null, 2)],
    { type: 'application/json' }
  );

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = url;
  link.download = filename;

  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1000);

}

function getBackupFilename() {

  const now = new Date();
  const date = getLocalDate(now);

  const time = [
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0')
  ].join('');

  return `TOTY_Bolsas_Backup_${date}_${time}.json`;

}

async function exportBackup() {

  try {

    const backup = await createBackupData();
    // Los objetivos y mínimos se guardan en localStorage, por lo que se
    // incorporan explícitamente al archivo para poder trasladarlos entre dispositivos.
    backup.data.goalSettings = getGoalSettings();
    backup.data.theme = currentTheme;

    downloadJSON(backup, getBackupFilename());

    alert(
      `Copia preparada correctamente.\n\n` +
      `Movimientos incluidos: ${backup.data.movements.length}`
    );

  } catch (error) {

    console.error(error);
    alert('No se ha podido crear la copia de seguridad.');

  }

}

function renderBackup() {

  app.innerHTML = `
    <main class="app">

      <header class="topbar">

        <div>
          <span class="eyebrow">TOTY · PROTECCIÓN DE DATOS</span>
          <h1>Copias de seguridad<span>.</span></h1>
        </div>

        <button class="settings" id="backupBack">←</button>

      </header>

      <section class="total-card">
        <span>PROTEGE TU INFORMACIÓN</span>
        <h2>Tu dinero, seguro.</h2>
        <p>Guarda tus saldos y movimientos para recuperarlos cuando quieras.</p>
      </section>

      <section class="backup-card">

        <div class="backup-icon">↓</div>
        <h3>Exportar copia completa</h3>

        <p>
          Descarga un archivo JSON con todos tus saldos iniciales
          y movimientos.
        </p>

        <button class="action primary save-button" id="exportBackup">
          Descargar backup
        </button>

      </section>

      <section class="backup-card">

        <div class="backup-icon">↑</div>
        <h3>Importar copia de seguridad</h3>

        <p>
          Recupera los datos de otro dispositivo.
          La importación sustituirá los datos actuales.
        </p>

        <label class="file-button" for="backupFile">
          Seleccionar archivo JSON
        </label>

        <input
          id="backupFile"
          type="file"
          accept=".json,application/json"
          hidden
        >

      </section>

      <section class="backup-card appearance-card">
        <div class="backup-icon">◐</div>
        <h3>Apariencia</h3>
        <p>Elige el aspecto de TOTY Bolsas. Tu preferencia se guardará en este dispositivo.</p>
        <div class="theme-options" role="group" aria-label="Seleccionar apariencia">
          <button type="button" class="theme-option ${currentTheme === 'light' ? 'selected' : ''}" data-theme-choice="light">
            ☀ Claro
          </button>
          <button type="button" class="theme-option ${currentTheme === 'dark' ? 'selected' : ''}" data-theme-choice="dark">
            ☾ Oscuro
          </button>
        </div>
      </section>

      <section class="backup-card">
        <div class="backup-icon">◎</div>
        <h3>Objetivo y mínimos de las bolsas</h3>
        <p>Configura tu objetivo de ahorro y establece un saldo mínimo independiente para Nómina y Personal. Recibirás un aviso en Inicio cuando alguna bolsa baje de su mínimo.</p>
        <form id="walletMinimumsForm" class="goal-form settings-goals-form">
          <label>Objetivo de ahorro conjunto (€)<input name="target" type="number" min="0" step="0.01" value="${getGoalSettings().target || ''}" placeholder="Ej. 5000"></label>
          <label>Mínimo de Nómina (€)<input name="payrollMinimum" type="number" min="0" step="0.01" value="${getGoalSettings().payrollMinimum}"></label>
          <label>Mínimo de Personal (€)<input name="personalMinimum" type="number" min="0" step="0.01" value="${getGoalSettings().personalMinimum}"></label>
          <button class="action primary" type="submit">Guardar configuración</button>
        </form>
      </section>

      <section class="backup-card">
        <div class="backup-icon">€</div>
        <h3>Saldos iniciales</h3>
        <p>Consulta o modifica el saldo de partida de Nómina, Gastos y Personal. Los movimientos registrados se mantienen y los saldos se recalculan.</p>
        <button class="action save-button" id="manageBalances">Configurar saldos</button>
      </section>

      <section class="backup-card">
        <div class="backup-icon">☷</div>
        <h3>Gestionar categorías</h3>
        <p>
          Personaliza por separado las categorías de Gastos y Personal.
          Los movimientos antiguos conservarán su categoría original.
        </p>
        <button class="action save-button" id="manageCategories">
          Administrar categorías
        </button>
      </section>

      <section class="backup-warning">
        <strong>Antes de restaurar</strong>
        <p>
          Se descargará una copia de los datos actuales.
          No cierres la aplicación mientras se realiza la restauración.
        </p>
      </section>

      ${renderNavigation()}

    </main>
  `;

  document.querySelector('#backupBack')
    .addEventListener('click', () => {
      currentView = 'home';
      renderDashboard();
    });

  document.querySelector('#exportBackup')
    .addEventListener('click', exportBackup);

  const minimumsForm = document.querySelector('#walletMinimumsForm');
  minimumsForm.addEventListener('submit', event => {
    event.preventDefault();
    const data = new FormData(minimumsForm);
    const values = ['target', 'payrollMinimum', 'personalMinimum'].map(name => Number(String(data.get(name) || '0').replace(',', '.')));
    if (values.some(value => !Number.isFinite(value) || value < 0)) {
      alert('Introduce importes válidos, iguales o superiores a cero.');
      return;
    }
    const [target, payrollMinimum, personalMinimum] = values;
    saveGoalSettings({ target, payrollMinimum, personalMinimum });
    alert('La configuración del objetivo y los mínimos se ha guardado.');
    renderBackup();
  });

  document.querySelectorAll('[data-theme-choice]').forEach(button => {
    button.addEventListener('click', () => {
      applyTheme(button.dataset.themeChoice);
      renderBackup();
    });
  });

  document.querySelector('#manageCategories')
    .addEventListener('click', () => {
      currentView = 'categories';
      renderCategories();
    });

  document.querySelector('#manageBalances')
    .addEventListener('click', () => renderInitialBalances(true));

  document.querySelector('#backupFile')
    .addEventListener('change', handleBackupImport);

}

async function handleBackupImport(event) {

  const file = event.target.files?.[0];

  if (!file) return;

  try {

    if (file.size > 20 * 1024 * 1024) {
      throw new Error('El archivo supera el límite de 20 MB.');
    }

    const content = await file.text();
    const backup = JSON.parse(content);

    validateBackupData(backup);

    const movementCount = backup.data.movements.length;

    const backupDate = backup.exportedAt
      ? new Date(backup.exportedAt).toLocaleString('es-ES')
      : 'Fecha no disponible';

    const confirmed = confirm(
      `BACKUP VÁLIDO\n\n` +
      `Fecha de creación: ${backupDate}\n` +
      `Movimientos: ${movementCount}\n\n` +
      `ATENCIÓN: se sustituirán todos los datos actuales ` +
      `por los del archivo seleccionado.\n\n` +
      `¿Quieres continuar?`
    );

    if (!confirmed) return;

    const currentBackup = await createBackupData();

    downloadJSON(currentBackup, getBackupFilename());

    await restoreBackupData(backup);

    // Compatibilidad: los backups anteriores no incluían estos ajustes.
    if (backup.data.goalSettings && typeof backup.data.goalSettings === 'object') {
      const values = ['target', 'payrollMinimum', 'personalMinimum']
        .map(key => Number(backup.data.goalSettings[key]));
      if (values.every(value => Number.isFinite(value) && value >= 0)) {
        saveGoalSettings({
          target: Number(backup.data.goalSettings.target) || 0,
          payrollMinimum: Number(backup.data.goalSettings.payrollMinimum),
          personalMinimum: Number(backup.data.goalSettings.personalMinimum)
        });
      }
    }
    if (backup.data.theme === 'dark' || backup.data.theme === 'light') {
      applyTheme(backup.data.theme);
    }

    const saved = await getInitialBalances();

    initialBalances = saved.balances;
    movements = await getAllMovements();
    categories = await getCategories();

    currentWallet = 'all';
    currentView = 'home';

    historyFilters = {
      search: '',
      type: 'all'
    };

    renderDashboard();

    alert(
      `Restauración completada.\n\n` +
      `Movimientos recuperados: ${movements.length}`
    );

  } catch (error) {

    console.error(error);

    alert(
      `No se ha podido importar el archivo.\n\n${error.message}`
    );

  } finally {

    event.target.value = '';

  }

}

// ==========================================
// 13. EXPORTACIÓN CSV
// ==========================================

function csvCell(value) {

  let text = String(value ?? '');

  if (/^[\s]*[=+@]/.test(text)) {
    text = "'" + text;
  }

  return '"' + text.replace(/"/g, '""') + '"';

}

function csvAmount(cents, type) {

  let amount = cents / 100;

  if (type === 'expense') {
    amount = -amount;
  }

  return amount.toFixed(2).replace('.', ',');

}

function getExportMovements() {

  const sorted = [...movements]
    .sort((a, b) => a.date.localeCompare(b.date));

  if (exportScope === 'all') {
    return sorted;
  }

  const year = reportDate.getFullYear();
  const month = reportDate.getMonth();

  return sorted.filter(movement => {

    const date = new Date(movement.date);

    if (reportPeriod === 'year') {
      return date.getFullYear() === year;
    }

    return date.getFullYear() === year &&
      date.getMonth() === month;

  });

}

function exportMovementsCSV() {

  try {

    const data = getExportMovements();

    if (!data.length) {
      alert('No hay movimientos para exportar en el periodo seleccionado.');
      return;
    }

    const headers = [
      'ID',
      'Fecha',
      'Bolsa',
      'Tipo',
      'Categoría',
      'Concepto',
      'Importe (€)',
      'Bolsa origen',
      'Bolsa destino'
    ];

    const rows = data.map(movement => {

      const isTransfer = movement.type === 'transfer';

      const date = new Date(movement.date)
        .toLocaleDateString('es-ES');

      const wallet = isTransfer
        ? 'Transferencia'
        : getWalletLabel(movement.wallet);

      const type = {
        income: 'Ingreso',
        expense: 'Gasto',
        transfer: 'Transferencia'
      }[movement.type];

      const category = isTransfer
        ? 'Transferencia'
        : movement.category || 'Otros';

      const amount = csvAmount(
        movement.amount,
        movement.type
      );

      return [
        movement.id,
        date,
        wallet,
        type,
        category,
        movement.description,
        amount,
        isTransfer ? getWalletLabel(movement.from) : '',
        isTransfer ? getWalletLabel(movement.to) : ''
      ].map(csvCell).join(';');

    });

    const csv = '\uFEFF' + [
      headers.map(csvCell).join(';'),
      ...rows
    ].join('\r\n');

    const blob = new Blob(
      [csv],
      { type: 'text/csv;charset=utf-8;' }
    );

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    const now = new Date();
    const date = getLocalDate(now);

    const scopeName = exportScope === 'all'
      ? 'Completo'
      : reportPeriod === 'year'
        ? String(reportDate.getFullYear())
        : `${reportDate.getFullYear()}-${String(
            reportDate.getMonth() + 1
          ).padStart(2, '0')}`;

    link.href = url;
    link.download =
      `TOTY_Bolsas_Movimientos_${scopeName}_${date}.csv`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);

    alert(
      `Exportación completada.\n\n` +
      `Movimientos exportados: ${data.length}`
    );

  } catch (error) {

    console.error(error);
    alert('No se ha podido generar el archivo CSV.');

  }

}

// ==========================================
// 14. ESTADÍSTICAS
// ==========================================

function getReportData() {

  const year = reportDate.getFullYear();
  const month = reportDate.getMonth();

  const filtered = movements.filter(movement => {

    const date = new Date(movement.date);

    if (reportPeriod === 'year') {
      return date.getFullYear() === year;
    }

    return date.getFullYear() === year &&
      date.getMonth() === month;

  });

  const income = filtered
    .filter(m => m.type === 'income')
    .reduce((sum, m) => sum + m.amount, 0);

  const expenses = filtered
    .filter(m => m.type === 'expense')
    .reduce((sum, m) => sum + m.amount, 0);

  const byWallet = {
    payroll: 0,
    expenses: 0,
    personal: 0
  };

  const byCategory = {};

  filtered
    .filter(m => m.type === 'expense')
    .forEach(movement => {

      byWallet[movement.wallet] += movement.amount;

      const category = movement.category || 'Otros';

      byCategory[category] =
        (byCategory[category] || 0) + movement.amount;

    });

  const incomeByWallet = {
    payroll: 0,
    expenses: 0,
    personal: 0
  };

  filtered
    .filter(m => m.type === 'income')
    .forEach(movement => {
      incomeByWallet[movement.wallet] += movement.amount;
    });

  // Desglose individual: las transferencias se muestran aparte y nunca
  // se suman a ingresos/gastos del conjunto.
  const walletDetails = {
    payroll: { income: 0, expenses: 0, sent: 0, received: 0 },
    expenses: { income: 0, expenses: 0, sent: 0, received: 0 },
    personal: { income: 0, expenses: 0, sent: 0, received: 0 }
  };

  filtered.forEach(movement => {
    if (movement.type === 'income' && walletDetails[movement.wallet]) {
      walletDetails[movement.wallet].income += movement.amount;
    } else if (movement.type === 'expense' && walletDetails[movement.wallet]) {
      walletDetails[movement.wallet].expenses += movement.amount;
    } else if (movement.type === 'transfer') {
      if (walletDetails[movement.from]) walletDetails[movement.from].sent += movement.amount;
      if (walletDetails[movement.to]) walletDetails[movement.to].received += movement.amount;
    }
  });

  // Evolución mensual hasta el periodo seleccionado. El rango puede ser
  // de 6 meses, 12 meses o todo el histórico disponible.
  const monthlyEvolution = [];
  const datedMovements = movements
    .map(m => new Date(m.date))
    .filter(date => !Number.isNaN(date.getTime()));
  const earliestMovement = datedMovements.length
    ? new Date(Math.min(...datedMovements.map(date => date.getTime())))
    : new Date(year, month, 1);
  const firstMonth = monthlyRange === 'all'
    ? new Date(earliestMovement.getFullYear(), earliestMovement.getMonth(), 1)
    : new Date(year, month - Number(monthlyRange) + 1, 1);
  const monthCount = Math.max(1,
    (year - firstMonth.getFullYear()) * 12 + month - firstMonth.getMonth() + 1);
  for (let offset = monthCount - 1; offset >= 0; offset--) {
    const date = new Date(year, month - offset, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const monthMovements = movements.filter(m => {
      const movementDate = new Date(m.date);
      return movementDate.getFullYear() === date.getFullYear() &&
        movementDate.getMonth() === date.getMonth();
    });
    const monthIncome = monthMovements.filter(m => m.type === 'income')
      .reduce((sum, m) => sum + m.amount, 0);
    const monthExpenses = monthMovements.filter(m => m.type === 'expense')
      .reduce((sum, m) => sum + m.amount, 0);
    monthlyEvolution.push({
      key,
      label: date.toLocaleDateString('es-ES', { month: 'short' }).replace('.', ''),
      income: monthIncome,
      expenses: monthExpenses,
      net: monthIncome - monthExpenses
    });
  }

  return {
    filtered,
    income,
    expenses,
    net: income - expenses,
    byWallet,
    byCategory,
    incomeByWallet,
    walletDetails,
    monthlyEvolution,
    balances: calculateBalances()
  };

}

function renderReportBars(data, labels) {

  const entries = Object.entries(data)
    .filter(([, amount]) => amount > 0)
    .sort((a, b) => b[1] - a[1]);

  if (!entries.length) {
    return '<div class="empty">Todavía no hay datos para este periodo.</div>';
  }

  const max = Math.max(...entries.map(([, amount]) => amount));

  return entries.map(([key, amount]) => `

    <div class="report-bar-item">

      <div class="report-bar-label">
        <span>${escapeHTML(labels[key] || key)}</span>
        <strong>${formatMoney(amount)}</strong>
      </div>

      <div class="report-track">

        <div class="report-fill"
          style="width:${Math.max(2, amount / max * 100)}%">
        </div>

      </div>

    </div>

  `).join('');

}

// ==========================================
// 15. INFORMES Y EXPORTACIÓN
// ==========================================

function renderAnnualWalletSummary(details, labels) {
  return `
    <section class="report-card annual-wallet-summary">
      <h3>Resumen anual por bolsa</h3>
      <p class="comparison-subtitle">Ingresos, gastos y balance neto de cada bolsa durante el año seleccionado. Las transferencias se muestran aparte.</p>
      ${Object.entries(details).map(([key, item]) => `
        <div class="wallet-report-row">
          <div class="wallet-report-heading"><strong>${escapeHTML(labels[key])}</strong><strong class="${item.income - item.expenses >= 0 ? 'positive' : 'negative'}">${formatMoney(item.income - item.expenses)}</strong></div>
          <div class="wallet-report-grid">
            <span>Ingresos del año <b>${formatMoney(item.income)}</b></span>
            <span>Gastos del año <b>${formatMoney(item.expenses)}</b></span>
            <span>Transferencias recibidas <b>${formatMoney(item.received)}</b></span>
            <span>Transferencias enviadas <b>${formatMoney(item.sent)}</b></span>
          </div>
        </div>
      `).join('')}
    </section>
  `;
}

function renderWalletDetails(details, balances, labels) {
  return Object.entries(details).map(([key, item]) => `
    <div class="wallet-report-row">
      <div class="wallet-report-heading">
        <strong>${escapeHTML(labels[key])}</strong>
        <strong>${formatMoney(balances[key] || 0)}</strong>
      </div>
      <div class="wallet-report-grid">
        <span>Ingresos <b>${formatMoney(item.income)}</b></span>
        <span>Gastos <b>${formatMoney(item.expenses)}</b></span>
        <span>Transferencias recibidas <b>${formatMoney(item.received)}</b></span>
        <span>Transferencias enviadas <b>${formatMoney(item.sent)}</b></span>
      </div>
    </div>
  `).join('');
}

function getComparisonTotals(date, period) {
  const year = date.getFullYear();
  const month = date.getMonth();
  const selected = movements.filter(movement => {
    const movementDate = new Date(movement.date);
    return period === 'year'
      ? movementDate.getFullYear() === year
      : movementDate.getFullYear() === year && movementDate.getMonth() === month;
  });
  const income = selected.filter(m => m.type === 'income')
    .reduce((sum, m) => sum + m.amount, 0);
  const expenses = selected.filter(m => m.type === 'expense')
    .reduce((sum, m) => sum + m.amount, 0);
  return { income, expenses, net: income - expenses };
}

function renderComparisonMetric(label, current, previous, kind) {
  const difference = current - previous;
  const percent = previous === 0
    ? (current === 0 ? 0 : null)
    : (difference / Math.abs(previous)) * 100;
  const direction = difference > 0 ? 'up' : difference < 0 ? 'down' : 'same';
  const favorable = kind === 'expenses'
    ? direction === 'down' || direction === 'same'
    : direction === 'up' || direction === 'same';
  const changeText = percent === null
    ? (current === 0 ? 'Sin cambios' : 'Sin base en el periodo anterior')
    : `${difference > 0 ? '+' : difference < 0 ? '−' : ''}${Math.abs(percent).toLocaleString('es-ES', { maximumFractionDigits: 1 })}% respecto al periodo anterior`;
  return `
    <div class="comparison-metric">
      <span>${label}</span>
      <strong>${formatMoney(current)}</strong>
      <small class="comparison-change ${favorable ? 'comparison-good' : 'comparison-caution'}">
        ${difference > 0 ? '▲' : difference < 0 ? '▼' : '—'}
        ${formatMoney(Math.abs(difference))} · ${changeText}
      </small>
    </div>
  `;
}

function renderPeriodComparison() {
  const currentDate = new Date(reportDate.getFullYear(), reportDate.getMonth(), 1);
  const previousDate = reportPeriod === 'year'
    ? new Date(currentDate.getFullYear() - 1, 0, 1)
    : new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1);
  const current = getComparisonTotals(currentDate, reportPeriod);
  const previous = getComparisonTotals(previousDate, reportPeriod);
  const previousLabel = previousDate.toLocaleDateString('es-ES', reportPeriod === 'year'
    ? { year: 'numeric' }
    : { month: 'long', year: 'numeric' });
  return `
    <section class="report-card period-comparison-card">
      <h3>${reportPeriod === 'year' ? 'Comparativa anual' : 'Comparativa mensual'}</h3>
      <p class="comparison-subtitle">${reportPeriod === 'year' ? 'Frente a ' : 'Frente al mes anterior · '}${escapeHTML(previousLabel)}</p>
      <div class="comparison-grid">
        ${renderComparisonMetric('Ingresos', current.income, previous.income, 'income')}
        ${renderComparisonMetric('Gastos', current.expenses, previous.expenses, 'expenses')}
        ${renderComparisonMetric('Balance neto', current.net, previous.net, 'net')}
      </div>
      <p class="monthly-evolution-caption">Las diferencias comparan movimientos reales de cada periodo. Las transferencias entre bolsas no se incluyen.</p>
    </section>
  `;
}

function renderMonthlyEvolution(items) {
  const max = Math.max(1, ...items.flatMap(item => [
    item.income, item.expenses, Math.abs(item.net)
  ]));
  return `
    <div class="monthly-evolution-legend">
      <span><i class="income-dot"></i>Ingresos</span>
      <span><i class="expense-dot"></i>Gastos</span>
      <span><i class="net-dot"></i>Balance</span>
    </div>
    <div class="monthly-evolution" style="--month-count:${items.length}">
      ${items.map(item => `
        <div class="monthly-column" title="${escapeHTML(item.label)}: ingresos ${formatMoney(item.income)}, gastos ${formatMoney(item.expenses)}, balance ${formatMoney(item.net)}">
          <div class="monthly-bars">
            <div class="monthly-bar income-bar" style="height:${Math.max(item.income ? 3 : 0, item.income / max * 100)}%"></div>
            <div class="monthly-bar expense-bar" style="height:${Math.max(item.expenses ? 3 : 0, item.expenses / max * 100)}%"></div>
            <div class="monthly-bar net-bar ${item.net < 0 ? 'negative-net-bar' : ''}" style="height:${Math.max(item.net ? 3 : 0, Math.abs(item.net) / max * 100)}%"></div>
          </div>
          <small>${escapeHTML(item.label)}</small>
          <b class="${item.net >= 0 ? 'positive' : 'negative'}">${formatMoney(item.net)}</b>
        </div>
      `).join('')}
    </div>
    <p class="monthly-evolution-caption">Cada mes muestra ingresos, gastos y balance neto. El balance puede ser negativo. Las transferencias no se incluyen.</p>
  `;
}

function renderReports() {

  const data = getReportData();

  const periodName = reportPeriod === 'year'
    ? String(reportDate.getFullYear())
    : reportDate.toLocaleDateString('es-ES', {
        month: 'long',
        year: 'numeric'
      });

  const walletLabels = {
    payroll: 'Nómina',
    expenses: 'Gastos',
    personal: 'Personal'
  };

  const categoryLabels = Object.fromEntries(
    Object.keys(data.byCategory).map(key => [key, key])
  );

  const totalBalance = Object.values(data.balances)
    .reduce((sum, value) => sum + value, 0);

  const percentage = data.income > 0
    ? data.expenses / data.income * 100
    : 0;

  app.innerHTML = `
    <main class="app">

      ${renderHeader()}

      <section class="section report-section">

        <div class="section-heading">
          <h3>Estadísticas</h3>
          <span>${data.filtered.length} movimientos</span>
        </div>

        <div class="report-controls">

          <select id="reportPeriod">

            <option value="month"
              ${reportPeriod === 'month' ? 'selected' : ''}>
              Mensual
            </option>

            <option value="year"
              ${reportPeriod === 'year' ? 'selected' : ''}>
              Anual
            </option>

          </select>

          <div class="period-navigation">
            <button id="reportPrevious">←</button>
            <strong>${escapeHTML(periodName)}</strong>
            <button id="reportNext">→</button>
          </div>

        </div>

        <section class="report-card export-panel">

          <h3>Exportar movimientos</h3>

          <p>
            Descarga tus operaciones para Excel o para
            trasladarlas posteriormente a TOTY Finance.
          </p>

          <label>
            <span>Periodo de exportación</span>

            <select id="exportScope">

              <option value="period"
                ${exportScope === 'period' ? 'selected' : ''}>
                Periodo seleccionado
              </option>

              <option value="all"
                ${exportScope === 'all' ? 'selected' : ''}>
                Todo el historial
              </option>

            </select>
          </label>

          <button class="action primary save-button"
            id="exportCSVButton">
            <span>↓</span> Descargar CSV
          </button>

        </section>

        <div class="report-total">

          <span>SALDO ACTUAL DE LAS TRES BOLSAS</span>
          <h2>${formatMoney(totalBalance)}</h2>

          <small>
            Saldo acumulado, no solo del periodo seleccionado
          </small>

        </div>

        <div class="report-summary">

          <article class="report-stat">
            <span>INGRESOS</span>
            <strong class="positive">${formatMoney(data.income)}</strong>
          </article>

          <article class="report-stat">
            <span>GASTOS</span>
            <strong>${formatMoney(data.expenses)}</strong>
          </article>

          <article class="report-stat">
            <span>BALANCE DEL PERIODO</span>

            <strong class="${data.net >= 0 ? 'positive' : 'negative'}">
              ${formatMoney(data.net)}
            </strong>
          </article>

          <article class="report-stat">
            <span>GASTO / INGRESO</span>

            <strong>
              ${percentage.toLocaleString('es-ES', {
                maximumFractionDigits: 1
              })}%
            </strong>
          </article>

        </div>

        ${reportPeriod === 'year' ? renderAnnualWalletSummary(data.walletDetails, walletLabels) : ''}

        <section class="report-card">
          <h3>Gastos por bolsa</h3>
          ${renderReportBars(data.byWallet, walletLabels)}
        </section>

        <section class="report-card">
          <h3>Gastos por categoría</h3>
          ${renderReportBars(data.byCategory, categoryLabels)}
        </section>

        <section class="report-card">
          <h3>Ingresos por bolsa</h3>
          ${renderReportBars(data.incomeByWallet, walletLabels)}
        </section>

        <section class="report-card wallet-details-card">
          <h3>Resumen individual por bolsa · ${escapeHTML(periodName)}</h3>
          ${renderWalletDetails(data.walletDetails, data.balances, walletLabels)}
        </section>

        ${renderPeriodComparison()}

        <section class="report-card">
          <div class="monthly-evolution-heading">
            <h3>${reportPeriod === 'year' ? 'Evolución mensual del año' : 'Evolución mensual'}</h3>
            <select id="monthlyRange" aria-label="Periodo de evolución mensual">
              <option value="6" ${monthlyRange === '6' ? 'selected' : ''}>6 meses</option>
              <option value="12" ${monthlyRange === '12' ? 'selected' : ''}>12 meses</option>
              <option value="all" ${monthlyRange === 'all' ? 'selected' : ''}>Todo el histórico</option>
            </select>
          </div>
          ${renderMonthlyEvolution(data.monthlyEvolution)}
        </section>

        <section class="report-card">
          <h3>Saldo actual por bolsa</h3>
          ${renderReportBars(data.balances, walletLabels)}
        </section>

        <p class="report-note">
          Las transferencias entre bolsas no se contabilizan como
          ingresos ni como gastos. El balance del periodo es
          ingresos menos gastos registrados.
        </p>

      </section>

      ${renderNavigation()}

    </main>
  `;

  attachCommonEvents();

  document.querySelector('#monthlyRange')
    .addEventListener('change', event => {
      monthlyRange = event.target.value;
      renderReports();
    });

  document.querySelector('#reportPeriod')
    .addEventListener('change', event => {
      reportPeriod = event.target.value;
      renderReports();
    });

  document.querySelector('#reportPrevious')
    .addEventListener('click', () => {

      if (reportPeriod === 'year') {
        reportDate.setFullYear(reportDate.getFullYear() - 1);
      } else {
        reportDate.setMonth(reportDate.getMonth() - 1);
      }

      renderReports();
    });

  document.querySelector('#reportNext')
    .addEventListener('click', () => {

      if (reportPeriod === 'year') {
        reportDate.setFullYear(reportDate.getFullYear() + 1);
      } else {
        reportDate.setMonth(reportDate.getMonth() + 1);
      }

      renderReports();
    });

  document.querySelector('#exportScope')
    .addEventListener('change', event => {
      exportScope = event.target.value;
    });

  document.querySelector('#exportCSVButton')
    .addEventListener('click', exportMovementsCSV);

}

// ==========================================
// 16. INICIO DE LA APLICACIÓN
// ==========================================

async function startApp() {

  applyTheme(currentTheme);

  try {

    const saved = await getInitialBalances();

    movements = await getAllMovements();
    categories = await getCategories();

    if (!saved?.balances) {
      initialBalances = { payroll: 0, expenses: 0, personal: 0 };
      renderInitialBalances(false);
      return;
    }

    initialBalances = saved.balances;
    renderDashboard();

  } catch (error) {

    console.error('Error al iniciar TOTY Bolsas:', error);

    app.innerHTML = `
      <main class="app">
        <h1>Error al cargar TOTY Bolsas.</h1>
        <p>Comprueba la consola del navegador.</p>
      </main>
    `;

  }

}

startApp();

// Instala la caché de la aplicación para permitir su apertura sin conexión.
// Los datos financieros permanecen en IndexedDB local de cada dispositivo.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}service-worker.js`).catch(error => {
      console.warn('No se pudo activar el modo sin conexión:', error);
    });
  });
}
