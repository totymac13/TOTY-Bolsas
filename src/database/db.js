
import { openDB } from 'idb';

const DB_NAME = 'toty-bolsas-db';
const DB_VERSION = 2;

// ==========================================
// 1. CATEGORÍAS PREDETERMINADAS
// ==========================================

export const DEFAULT_CATEGORIES = {
  payroll: [
    'Nómina',
    'Otros ingresos',
    'Devoluciones',
    'Otros'
  ],

  expenses: [
    'Electricidad',
    'Agua',
    'Gas',
    'Internet y teléfono',
    'Supermercado',
    'Préstamo coche',
    'Seguros',
    'Mantenimiento y reparaciones',
    'Impuestos',
    'Gastos extraordinarios',
    'Otros'
  ],

  personal: [
    'Gasóleo',
    'Ocio',
    'Ropa y calzado',
    'Restaurantes y cafeterías',
    'Médicos y farmacia',
    'Viajes',
    'Suscripciones',
    'Regalos',
    'Compras personales',
    'Otros'
  ]
};

function cloneCategories(categories) {
  return {
    payroll: [...categories.payroll],
    expenses: [...categories.expenses],
    personal: [...categories.personal]
  };
}

// ==========================================
// 2. CONEXIÓN INDEXEDDB
// ==========================================

export const dbPromise = openDB(DB_NAME, DB_VERSION, {
  upgrade(db) {

    if (!db.objectStoreNames.contains('settings')) {
      db.createObjectStore('settings', {
        keyPath: 'id'
      });
    }

    if (!db.objectStoreNames.contains('movements')) {

      const store = db.createObjectStore('movements', {
        keyPath: 'id',
        autoIncrement: true
      });

      store.createIndex('date', 'date');

    }

    // No se elimina ni modifica ningún movimiento existente.
    // Las categorías se guardan en settings.

  }
});

// ==========================================
// 3. SALDOS INICIALES
// ==========================================

export async function getInitialBalances() {
  const db = await dbPromise;
  return db.get('settings', 'initialBalances');
}

export async function saveInitialBalances(balances) {
  const db = await dbPromise;

  await db.put('settings', {
    id: 'initialBalances',
    balances,
    configuredAt: new Date().toISOString()
  });
}

// ==========================================
// 4. GESTIÓN DE CATEGORÍAS
// ==========================================

export async function getCategories() {

  const db = await dbPromise;

  const saved = await db.get('settings', 'categories');

  if (!saved?.categories) {

    const defaults = cloneCategories(DEFAULT_CATEGORIES);

    await saveCategories(defaults);

    return defaults;

  }

  return {
    payroll: Array.isArray(saved.categories.payroll)
      ? [...saved.categories.payroll]
      : [...DEFAULT_CATEGORIES.payroll],

    expenses: Array.isArray(saved.categories.expenses)
      ? [...saved.categories.expenses]
      : [...DEFAULT_CATEGORIES.expenses],

    personal: Array.isArray(saved.categories.personal)
      ? [...saved.categories.personal]
      : [...DEFAULT_CATEGORIES.personal]
  };

}

export async function saveCategories(categories) {

  validateCategories(categories);

  const db = await dbPromise;

  await db.put('settings', {
    id: 'categories',
    categories: cloneCategories(categories),
    updatedAt: new Date().toISOString()
  });

  return true;

}

export function validateCategories(categories) {

  const wallets = ['payroll', 'expenses', 'personal'];

  if (!categories || typeof categories !== 'object') {
    throw new Error('Las categorías no tienen un formato válido.');
  }

  for (const wallet of wallets) {

    const list = categories[wallet];

    if (!Array.isArray(list)) {
      throw new Error(`Las categorías de ${wallet} no son válidas.`);
    }

    const normalized = list.map(category =>
      typeof category === 'string'
        ? category.trim().toLocaleLowerCase('es')
        : ''
    );

    if (normalized.some(category => !category)) {
      throw new Error('Hay categorías vacías o incorrectas.');
    }

    if (new Set(normalized).size !== normalized.length) {
      throw new Error(`Hay categorías duplicadas en ${wallet}.`);
    }

  }

  return true;

}

// ==========================================
// 5. AÑADIR CATEGORÍA
// ==========================================

export async function addCategory(wallet, name) {

  const wallets = ['payroll', 'expenses', 'personal'];

  if (!wallets.includes(wallet)) {
    throw new Error('Bolsa no válida.');
  }

  const category = String(name || '').trim();

  if (!category) {
    throw new Error('Introduce un nombre para la categoría.');
  }

  if (category.length > 50) {
    throw new Error('El nombre no puede superar los 50 caracteres.');
  }

  const categories = await getCategories();

  const exists = categories[wallet].some(item =>
    item.toLocaleLowerCase('es') === category.toLocaleLowerCase('es')
  );

  if (exists) {
    throw new Error('Esta categoría ya existe en esta bolsa.');
  }

  categories[wallet].push(category);

  await saveCategories(categories);

  return categories;

}

// ==========================================
// 6. RENOMBRAR CATEGORÍA
// ==========================================

export async function renameCategory(wallet, oldName, newName) {

  const wallets = ['payroll', 'expenses', 'personal'];

  if (!wallets.includes(wallet)) {
    throw new Error('Bolsa no válida.');
  }

  const name = String(newName || '').trim();

  if (!name) {
    throw new Error('Introduce un nombre para la categoría.');
  }

  if (name.length > 50) {
    throw new Error('El nombre no puede superar los 50 caracteres.');
  }

  const categories = await getCategories();

  const index = categories[wallet].findIndex(item => item === oldName);

  if (index === -1) {
    throw new Error('No se ha encontrado la categoría.');
  }

  const duplicate = categories[wallet].some((item, i) =>
    i !== index &&
    item.toLocaleLowerCase('es') === name.toLocaleLowerCase('es')
  );

  if (duplicate) {
    throw new Error('Ya existe una categoría con ese nombre.');
  }

  categories[wallet][index] = name;

  await saveCategories(categories);

  return categories;

}

// ==========================================
// 7. ELIMINAR CATEGORÍA
// ==========================================

export async function deleteCategory(wallet, name) {

  const wallets = ['payroll', 'expenses', 'personal'];

  if (!wallets.includes(wallet)) {
    throw new Error('Bolsa no válida.');
  }

  const categories = await getCategories();

  if (!categories[wallet].includes(name)) {
    throw new Error('No se ha encontrado la categoría.');
  }

  if (categories[wallet].length <= 1) {
    throw new Error('Debe existir al menos una categoría.');
  }

  // Solo se elimina del catálogo.
  // Los movimientos históricos permanecen intactos.

  categories[wallet] = categories[wallet].filter(
    category => category !== name
  );

  await saveCategories(categories);

  return categories;

}

// ==========================================
// 8. MOVIMIENTOS
// ==========================================

export async function getAllMovements() {
  const db = await dbPromise;
  return db.getAll('movements');
}

export async function addMovement(movement) {
  const db = await dbPromise;
  return db.add('movements', movement);
}

export async function updateMovement(movement) {
  const db = await dbPromise;
  return db.put('movements', movement);
}

export async function deleteMovement(id) {
  const db = await dbPromise;
  return db.delete('movements', id);
}

// ==========================================
// 9. CREAR BACKUP
// ==========================================

export async function createBackupData() {

  const db = await dbPromise;

  const tx = db.transaction(
    ['settings', 'movements'],
    'readonly'
  );

  const settingsStore = tx.objectStore('settings');

  const settings = await settingsStore.get('initialBalances');

  const savedCategories = await settingsStore.get('categories');

  const movements = await tx.objectStore('movements').getAll();

  await tx.done;

  if (!settings?.balances) {
    throw new Error('No se han encontrado los saldos iniciales.');
  }

  const categories = savedCategories?.categories
    ? savedCategories.categories
    : cloneCategories(DEFAULT_CATEGORIES);

  return {

    application: 'TOTY Bolsas',

    backupVersion: 2,

    exportedAt: new Date().toISOString(),

    data: {

      initialBalances: settings.balances,

      categories: cloneCategories(categories),

      movements

    }

  };

}

// ==========================================
// 10. VALIDAR BACKUP
// ==========================================

export function validateBackupData(backup) {

  if (
    !backup ||
    backup.application !== 'TOTY Bolsas' ||
    ![1, 2].includes(backup.backupVersion) ||
    !backup.data
  ) {
    throw new Error(
      'El archivo no es un backup válido de TOTY Bolsas.'
    );
  }

  const balances = backup.data.initialBalances;
  const movements = backup.data.movements;

  const wallets = ['payroll', 'expenses', 'personal'];

  if (!balances || !Array.isArray(movements)) {
    throw new Error('El backup está incompleto.');
  }

  for (const wallet of wallets) {

    const value = balances[wallet];

    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < 0
    ) {
      throw new Error('Los saldos iniciales no son válidos.');
    }

  }

  // Los backups antiguos no tienen categorías.
  // En ese caso se utilizan las categorías predeterminadas.

  if (backup.data.categories !== undefined) {
    validateCategories(backup.data.categories);
  }

  const ids = new Set();

  for (const movement of movements) {

    if (
      !movement ||
      !['income', 'expense', 'transfer'].includes(movement.type) ||
      !Number.isSafeInteger(movement.amount) ||
      movement.amount <= 0 ||
      typeof movement.description !== 'string' ||
      !movement.description.trim() ||
      !Number.isFinite(Date.parse(movement.date))
    ) {
      throw new Error('Hay un movimiento con datos incorrectos.');
    }

    if (
      movement.id !== undefined &&
      (
        !Number.isSafeInteger(movement.id) ||
        movement.id <= 0 ||
        ids.has(movement.id)
      )
    ) {
      throw new Error(
        'Hay identificadores de movimientos duplicados o incorrectos.'
      );
    }

    if (movement.id !== undefined) {
      ids.add(movement.id);
    }

    if (movement.type === 'transfer') {

      if (
        !wallets.includes(movement.from) ||
        !wallets.includes(movement.to) ||
        movement.from === movement.to
      ) {
        throw new Error('Hay una transferencia incorrecta.');
      }

    } else if (!wallets.includes(movement.wallet)) {

      throw new Error('Hay un movimiento asociado a una bolsa incorrecta.');

    }

    if (
      movement.type === 'expense' &&
      typeof movement.category !== 'string'
    ) {
      throw new Error('Hay un gasto sin categoría válida.');
    }

  }

  return true;

}

// ==========================================
// 11. RESTAURAR BACKUP
// ==========================================

export async function restoreBackupData(backup) {

  validateBackupData(backup);

  const db = await dbPromise;

  const tx = db.transaction(
    ['settings', 'movements'],
    'readwrite'
  );

  const settingsStore = tx.objectStore('settings');
  const movementsStore = tx.objectStore('movements');

  try {

    await movementsStore.clear();

    await settingsStore.put({
      id: 'initialBalances',
      balances: backup.data.initialBalances,
      configuredAt: new Date().toISOString()
    });

    const categories = backup.data.categories
      ? cloneCategories(backup.data.categories)
      : cloneCategories(DEFAULT_CATEGORIES);

    await settingsStore.put({
      id: 'categories',
      categories,
      updatedAt: new Date().toISOString()
    });

    for (const movement of backup.data.movements) {
      await movementsStore.put(movement);
    }

    await tx.done;

  } catch (error) {

    try {
      tx.abort();
    } catch {
      // La transacción puede haberse cerrado ya.
    }

    throw error;

  }

}
