/* Core constants, languages, currencies, palettes, font pairings, shapes, default categories, and hub definitions */

export const STORAGE_KEY = 'monthly-budget-planner-v1';
export const DAY = 86400000;
export const APP_VERSION = '4.3';

/* Deployed Google Apps Script Web App URL for saving user feedback into Google Sheets (see scripts/google-sheet-feedback.gs) */
export const FEEDBACK_ENDPOINT = 'https://script.google.com/macros/s/AKfycbz_q7c9L0V3HJ4TNzgJrpOZIeVdKJHlhAkyxKk62sy3Is-elOIsMDnb-eJylwAw1l4oqQ/exec';
/* Supabase cloud sync (optional). Paste your project's URL and its public "anon" key from
   Supabase → Project Settings → API. The anon key is meant to be public: Row Level Security in
   supabase/migrations decides what each signed-in person can see. Leave empty to stay 100% local. */
export const SUPABASE_URL = 'https://mgrdkisguywpzspvvmkw.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_lWc1mtWQVFrHKGIEehJjAQ_eQig9J7v';
export const CLOUD_ENABLED = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const FEEDBACK_ISSUES_URL = 'https://github.com/RichardAlonso/BudgetApp/issues/new';

export const LANGUAGES = {
  en: { code: 'EN', name: 'English', desc: 'Dates, money and labels in English', loc: 'en-US', weekStart: 0 },
  es: { code: 'ES', name: 'Español', desc: 'Fechas, dinero y textos en español', loc: 'es-ES', weekStart: 1 },
  ru: { code: 'RU', name: 'Русский', desc: 'Даты, суммы и интерфейс на русском', loc: 'ru-RU', weekStart: 1 },
  fr: { code: 'FR', name: 'Français', desc: 'Dates, montants et libellés en français', loc: 'fr-FR', weekStart: 1 },
  pt: { code: 'PT', name: 'Português', desc: 'Datas, valores e textos em português', loc: 'pt-BR', weekStart: 0 },
};

export const CURRENCIES = [
  { code: 'USD', sym: '$', en: 'US dollar', es: 'Dólar' },
  { code: 'EUR', sym: '€', en: 'Euro', es: 'Euro' },
  { code: 'RUB', sym: '₽', en: 'Russian ruble', es: 'Rublo' },
  { code: 'GBP', sym: '£', en: 'British pound', es: 'Libra' },
  { code: 'MXN', sym: 'MX$', en: 'Mexican peso', es: 'Peso MX' },
  { code: 'BRL', sym: 'R$', en: 'Brazilian real', es: 'Real' },
];

export const EXTRA_CURRENCIES = [
  { code: 'CAD', sym: 'CA$', en: 'Canadian dollar', es: 'Dólar canadiense' },
  { code: 'CHF', sym: 'CHF', en: 'Swiss franc', es: 'Franco suizo' },
  { code: 'PLN', sym: 'zł', en: 'Polish złoty', es: 'Złoty polaco' },
  { code: 'UAH', sym: '₴', en: 'Ukrainian hryvnia', es: 'Grivna ucraniana' },
  { code: 'COP', sym: 'CO$', en: 'Colombian peso', es: 'Peso colombiano' },
  { code: 'ARS', sym: 'AR$', en: 'Argentine peso', es: 'Peso argentino' },
];

export const ALL_CURRENCIES = [...CURRENCIES, ...EXTRA_CURRENCIES];
export const CURRENCY_CODES = ALL_CURRENCIES.map((c) => c.code);

export const DEF_CATS = ['Fixed', 'Variable', 'Debt', 'Savings', 'Subscriptions', 'Miscellaneous'];
export const CAT_COL = ['#0b5d63', '#3b7fb0', '#c08a2b', '#6f8a3a', '#8c4f7f', '#7d8790', '#b5563c', '#4a5fa8', '#2f8f83', '#a0682f'];

export const DCAT_DEF = [
  { id: 'groceries', emoji: '🛒', color: '#257de0', en: 'Groceries', es: 'Supermercado', ru: 'Продукты', fr: 'Courses', pt: 'Supermercado' },
  { id: 'eating', emoji: '🍔', color: '#f47230', en: 'Eating out', es: 'Comer fuera', ru: 'Кафе и еда', fr: 'Restaurants', pt: 'Comer fora' },
  { id: 'coffee', emoji: '☕', color: '#00b894', en: 'Coffee & snacks', es: 'Café y antojos', ru: 'Кофе и перекусы', fr: 'Café et encas', pt: 'Café e lanches' },
  { id: 'transport', emoji: '🚌', color: '#f2a600', en: 'Transport', es: 'Transporte', ru: 'Транспорт', fr: 'Transport', pt: 'Transporte' },
  { id: 'shopping', emoji: '🛍️', color: '#ee7fac', en: 'Shopping', es: 'Compras', ru: 'Покупки', fr: 'Achats', pt: 'Compras' },
  { id: 'health', emoji: '💊', color: '#008a17', en: 'Health', es: 'Salud', ru: 'Здоровье', fr: 'Santé', pt: 'Saúde' },
  { id: 'fun', emoji: '🎉', color: '#6a4ce2', en: 'Fun', es: 'Ocio', ru: 'Развлечения', fr: 'Loisirs', pt: 'Lazer' },
  { id: 'home', emoji: '🏠', color: '#ec4647', en: 'Home', es: 'Hogar', ru: 'Дом', fr: 'Maison', pt: 'Casa' },
  { id: 'other', emoji: '✨', color: '#7d8790', en: 'Other', es: 'Otros', ru: 'Другое', fr: 'Autres', pt: 'Outros' },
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

export const CAT_NAMES = {
  es: CAT_ES,
  ru: {
    Fixed: 'Постоянные',
    Variable: 'Переменные',
    Debt: 'Долги',
    Savings: 'Сбережения',
    Subscriptions: 'Подписки',
    Miscellaneous: 'Разное',
    Car: 'Авто',
  },
  fr: {
    Fixed: 'Fixes',
    Variable: 'Variables',
    Debt: 'Dettes',
    Savings: 'Épargne',
    Subscriptions: 'Abonnements',
    Miscellaneous: 'Divers',
    Car: 'Voiture',
  },
  pt: {
    Fixed: 'Fixos',
    Variable: 'Variáveis',
    Debt: 'Dívidas',
    Savings: 'Poupança',
    Subscriptions: 'Assinaturas',
    Miscellaneous: 'Diversos',
    Car: 'Carro',
  },
};

export const DEFAULT_BUCKETS = {
  Fixed: 'need',
  Variable: 'want',
  Debt: 'save',
  Savings: 'save',
  Subscriptions: 'want',
  Miscellaneous: 'want',
  Car: 'need',
};

export const DCAT_BUCKETS = {
  groceries: 'need',
  transport: 'need',
  health: 'need',
  home: 'need',
  eating: 'want',
  coffee: 'want',
  shopping: 'want',
  fun: 'want',
  other: 'want',
};

export const ACCOUNT_TYPES = [
  { id: 'checking', emoji: '🏦', liability: false, en: 'Checking', es: 'Cuenta corriente' },
  { id: 'savings', emoji: '🐖', liability: false, en: 'Savings', es: 'Ahorros' },
  { id: 'cash', emoji: '💵', liability: false, en: 'Cash', es: 'Efectivo' },
  { id: 'investment', emoji: '📈', liability: false, en: 'Investments', es: 'Inversiones' },
  { id: 'credit', emoji: '💳', liability: true, en: 'Credit card', es: 'Tarjeta de crédito' },
  { id: 'loan', emoji: '🏛️', liability: true, en: 'Loan / debt', es: 'Préstamo / deuda' },
];

export const HUB_KEYS = ['home', 'daily', 'plan', 'forecast', 'insights'];
export const PLAN_SUBS = ['expenses', 'income', 'paychecks'];
export const FORECAST_SUBS = ['cashflow', 'calendar', 'goals', 'debts', 'accounts'];

/* Maps legacy v1 flat tab names to v2/v3 5-hub + sub-tab routes */
export const LEGACY_TAB_MAP = {
  overview: { hub: 'home' },
  home: { hub: 'home' },
  daily: { hub: 'daily' },
  expenses: { hub: 'plan', sub: 'expenses' },
  income: { hub: 'plan', sub: 'income' },
  paychecks: { hub: 'plan', sub: 'paychecks' },
  plan: { hub: 'plan' },
  calendar: { hub: 'forecast', sub: 'calendar' },
  cashflow: { hub: 'forecast', sub: 'cashflow' },
  goals: { hub: 'forecast', sub: 'goals' },
  debts: { hub: 'forecast', sub: 'debts' },
  accounts: { hub: 'forecast', sub: 'accounts' },
  forecast: { hub: 'forecast' },
  reports: { hub: 'insights' },
  insights: { hub: 'insights' },
};
