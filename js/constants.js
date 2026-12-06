/* Core constants, palettes, font pairings, shapes, default categories, and hub definitions */

export const STORAGE_KEY = 'monthly-budget-planner-v1';
export const DAY = 86400000;

export const DEF_CATS = ['Fixed', 'Variable', 'Debt', 'Savings', 'Subscriptions', 'Miscellaneous'];
export const CAT_COL = ['#0b5d63', '#3b7fb0', '#c08a2b', '#6f8a3a', '#8c4f7f', '#7d8790', '#b5563c', '#4a5fa8', '#2f8f83', '#a0682f'];

export const DCAT_DEF = [
  { id: 'groceries', emoji: '🛒', color: '#257de0', en: 'Groceries', es: 'Supermercado' },
  { id: 'eating', emoji: '🍔', color: '#f47230', en: 'Eating out', es: 'Comer fuera' },
  { id: 'coffee', emoji: '☕', color: '#00b894', en: 'Coffee & snacks', es: 'Café y antojos' },
  { id: 'transport', emoji: '🚌', color: '#f2a600', en: 'Transport', es: 'Transporte' },
  { id: 'shopping', emoji: '🛍️', color: '#ee7fac', en: 'Shopping', es: 'Compras' },
  { id: 'health', emoji: '💊', color: '#008a17', en: 'Health', es: 'Salud' },
  { id: 'fun', emoji: '🎉', color: '#6a4ce2', en: 'Fun', es: 'Ocio' },
  { id: 'home', emoji: '🏠', color: '#ec4647', en: 'Home', es: 'Hogar' },
  { id: 'other', emoji: '✨', color: '#7d8790', en: 'Other', es: 'Otros' },
];

export const PALETTES = {
  ledger: ['Ledger', 'Libro', '#0b5d63', '#5cbcb3'],
  ocean: ['Ocean', 'Océano', '#1f4fb8', '#7ea6ff'],
  plum: ['Plum', 'Ciruela', '#6b3fa0', '#c3a1f0'],
  forest: ['Forest', 'Bosque', '#2f6b2f', '#8fcf86'],
  sunset: ['Sunset', 'Atardecer', '#c2410c', '#ff9a62'],
  rose: ['Rose', 'Rosa', '#b4235a', '#f48fb5'],
  graphite: ['Graphite', 'Grafito', '#1d1d1f', '#f0f0f0'],
};

export const FONTS = {
  classic: ['Classic', 'Clásica', '"Libre Caslon Text",Georgia,serif', null],
  modern: [
    'Modern',
    'Moderna',
    '"Bricolage Grotesque",system-ui,sans-serif',
    'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700&family=Figtree:wght@400;500;600;700&display=swap',
  ],
  friendly: [
    'Friendly',
    'Amigable',
    'Fredoka,"Nunito",system-ui,sans-serif',
    'https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600&family=Nunito:wght@400;600;700&display=swap',
  ],
};

export const SHAPES = {
  soft: ['Soft', 'Suave'],
  round: ['Round', 'Redondo'],
  sharp: ['Sharp', 'Recto'],
};

export const GOALS = {
  daily: ['📅', 'Track my daily spending', 'Controlar mis gastos diarios'],
  save: ['🎯', 'Save for something special', 'Ahorrar para algo especial'],
  emergency: ['🛟', 'Build an emergency fund', 'Crear un fondo de emergencia'],
  debt: ['💳', 'Pay off debt', 'Pagar mis deudas'],
  bills: ['🧾', 'Never miss a bill', 'No olvidar ningún pago'],
  live: ['⚖️', 'Spend less than I earn', 'Gastar menos de lo que gano'],
};

export const INC_KEYS = ['biweekly', 'weekly', 'twice_monthly', 'monthly', 'one_time'];
export const EXP_KEYS = ['monthly', 'twice_monthly', 'biweekly', 'weekly', 'every_n_months', 'one_time'];
export const INC_F = ['name', 'amount', 'freq', 'date', 'day1', 'day2', 'recurring', 'notes'];
export const EXP_F = [
  'name', 'cat', 'amount', 'freq', 'date', 'day1', 'day2', 'term', 'recurring',
  'goalTarget', 'goalSaved', 'goalAsOf', 'notes', 'ahead', 'debtBal', 'debtApr',
  'debtAsOf', 'fundBal', 'fundAsOf', 'tags',
];

export const CAT_ES = {
  Fixed: 'Fijos',
  Variable: 'Variables',
  Debt: 'Deudas',
  Savings: 'Ahorro',
  Subscriptions: 'Suscripciones',
  Miscellaneous: 'Varios',
  Car: 'Auto',
};

export const HUB_KEYS = ['home', 'daily', 'plan', 'forecast', 'insights'];
export const PLAN_SUBS = ['expenses', 'income', 'paychecks'];
export const FORECAST_SUBS = ['cashflow', 'debts'];

/* Maps legacy v1 flat tab names to v2 5-hub + sub-tab routes */
export const LEGACY_TAB_MAP = {
  overview: { hub: 'home' },
  home: { hub: 'home' },
  daily: { hub: 'daily' },
  expenses: { hub: 'plan', sub: 'expenses' },
  income: { hub: 'plan', sub: 'income' },
  paychecks: { hub: 'plan', sub: 'paychecks' },
  plan: { hub: 'plan' },
  calendar: { hub: 'forecast', sub: 'cashflow' },
  cashflow: { hub: 'forecast', sub: 'cashflow' },
  debts: { hub: 'forecast', sub: 'debts' },
  forecast: { hub: 'forecast' },
  reports: { hub: 'insights' },
  insights: { hub: 'insights' },
};
