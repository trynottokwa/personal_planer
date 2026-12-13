import {
    state,
    generateId,
    upsertRecord,
    deleteRecord,
    saveSettings,
    calculateBalances,
    roundMoney,
    getEffectiveDueDay,
    getBillPaymentTx,
    initCloudSync,
    loginUser,
    logoutUser,
    isAppSynced,
    getLocalBackups,
    restoreLocalBackup,
    exportStateJSON,
    importStateJSON
 } from './state.js?v=9';
import { renderCalendar, renderLegend } from './calendar.js?v=9';
import { initNotesModule, renderNotesBoard } from './notes.js?v=10';

function formatLocalDate(dt) {
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function getTodayStr() {
    return formatLocalDate(new Date());
}

function getYesterdayStr() {
    const dt = new Date();
    dt.setDate(dt.getDate() - 1);
    return formatLocalDate(dt);
}

const initNow = new Date();
let currentYear = initNow.getFullYear();
let currentMonth = initNow.getMonth();
let selectedDate = getTodayStr();
let activeHorizon = 'today';
let planSearchQuery = '';

let txSearchQuery = '';
let txFilterPeriod = 'month';
let txFilterType = 'all';
let txFilterCategory = 'all';

const MONTHS_NOMINATIVE = [
    'Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень',
    'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень'
];
const MONTHS_GENITIVE = [
    'січня', 'лютого', 'березня', 'квітня', 'травня', 'червня',
    'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'
];
const WEEKDAYS_SHORT = ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

function getCurrentYearMonth() {
    return `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function debounce(fn, delay = 180) {
    let timer;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), delay);
    };
}

function resetFormPreservingSelects(form, selectIds = []) {
    const saved = selectIds.map(id => [id, document.getElementById(id)?.value]);
    form.reset();
    saved.forEach(([id, val]) => {
        const el = document.getElementById(id);
        if (el && val) el.value = val;
    });
}

function formatHistoryDayLabel(dateStr) {
    const parts = String(dateStr || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr || 'Без дати';
    const [y, m, d] = parts;
    const dt = new Date(y, m - 1, d);
    const monthName = MONTHS_GENITIVE[m - 1];
    if (!monthName) return dateStr;

    const baseLabel = `${d} ${monthName} ${y}`;
    if (dateStr === getTodayStr()) return `${baseLabel} • Сьогодні`;
    if (dateStr === getYesterdayStr()) return `${baseLabel} • Вчора`;
    return `${baseLabel} • ${WEEKDAYS_SHORT[dt.getDay()]}`;
}

function formatBackupTime(ts) {
    const dt = new Date(ts);
    const dd = String(dt.getDate()).padStart(2, '0');
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const hh = String(dt.getHours()).padStart(2, '0');
    const min = String(dt.getMinutes()).padStart(2, '0');
    return `${dd}.${mm}.${dt.getFullYear()} о ${hh}:${min}`;
}

document.getElementById('inc-date').value = selectedDate;
document.getElementById('exp-date').value = selectedDate;
document.getElementById('plan-date').value = selectedDate;

// --- ПЛАШКА ПОВІДОМЛЕНЬ ТА UNDO ---
const toastEl = document.getElementById('toast');
const toastMsgEl = document.getElementById('toast-message');
const toastUndoBtn = document.getElementById('toast-undo-btn');
let toastTimer = null;
let undoAction = null;

function showToast(message, onUndo = null) {
    clearTimeout(toastTimer);
    toastMsgEl.textContent = message;
    undoAction = onUndo;
    toastUndoBtn.style.display = onUndo ? 'inline-block' : 'none';
    toastEl.classList.add('show');

    toastTimer = setTimeout(() => {
        toastEl.classList.remove('show');
        undoAction = null;
    }, onUndo ? 5500 : 3000);
}

toastUndoBtn.addEventListener('click', () => {
    if (undoAction) {
        const fn = undoAction;
        undoAction = null;
        clearTimeout(toastTimer);
        toastEl.classList.remove('show');
        fn();
    }
});

// --- ІНДИКАТОР СИНХРОНІЗАЦІЇ ---
const syncPill = document.getElementById('sync-status');
const syncStatusText = document.getElementById('sync-status-text');
const appMain = document.getElementById('app-main');

function updateSyncIndicator(status, label) {
    syncPill.className = `sync-pill sync-pill--${status}`;
    syncStatusText.textContent = label;
    appMain.classList.toggle('is-syncing', !isAppSynced());
}

function guardSynced() {
    if (!isAppSynced()) {
        showToast('Зачекай завершення завантаження даних із хмари');
        return false;
    }
    return true;
}

// --- 1. ТЕМИ ОФОРМЛЕННЯ ---
window.setTheme = (themeName) => {
    if (themeName) {
        document.documentElement.setAttribute('data-theme', themeName);
    } else {
        document.documentElement.removeAttribute('data-theme');
    }
    localStorage.setItem('selected_theme', themeName);
};

const savedTheme = localStorage.getItem('selected_theme');
if (savedTheme) window.setTheme(savedTheme);

// --- 2. ВИСУВНЕ МЕНЮ ТА ВКЛАДКИ ---
const sidebar = document.getElementById('sidebar');
const overlay = document.getElementById('sidebar-overlay');
const navItems = document.querySelectorAll('.nav-item');
const tabContents = document.querySelectorAll('.tab-content');
const pageTitle = document.getElementById('page-title');

function toggleMenu(isOpen) {
    sidebar.classList.toggle('open', isOpen);
    overlay.classList.toggle('open', isOpen);
}

document.getElementById('open-menu-btn').addEventListener('click', () => toggleMenu(true));
document.getElementById('close-menu-btn').addEventListener('click', () => toggleMenu(false));
overlay.addEventListener('click', () => toggleMenu(false));

navItems.forEach(btn => {
    btn.addEventListener('click', () => {
        const targetTab = btn.dataset.tab;
        navItems.forEach(item => item.classList.remove('active'));
        btn.classList.add('active');
        tabContents.forEach(section => section.classList.toggle('active', section.id === `tab-${targetTab}`));
        pageTitle.textContent = btn.textContent.trim();
        toggleMenu(false);
    });
});

// --- 3. НАВІГАЦІЯ КАЛЕНДАРЯ ТА ДНІВ ---
function shiftMonth(delta) {
    currentMonth += delta;
    if (currentMonth < 0) { currentMonth = 11; currentYear--; }
    if (currentMonth > 11) { currentMonth = 0; currentYear++; }
    refreshUI();
}

document.getElementById('prev-month').addEventListener('click', () => shiftMonth(-1));
document.getElementById('next-month').addEventListener('click', () => shiftMonth(1));
document.getElementById('analytics-prev-month')?.addEventListener('click', () => shiftMonth(-1));
document.getElementById('analytics-next-month')?.addEventListener('click', () => shiftMonth(1));

function setSelectedDate(newDateStr) {
    const prevYM = getCurrentYearMonth();
    selectedDate = newDateStr;
    const [y, m] = newDateStr.split('-').map(Number);
    currentYear = y;
    currentMonth = m - 1;
    document.getElementById('inc-date').value = newDateStr;
    document.getElementById('exp-date').value = newDateStr;
    document.getElementById('plan-date').value = newDateStr;

    if (getCurrentYearMonth() !== prevYM) {
        refreshUI();
    } else {
        updateSelectedDayViews();
    }
}

function shiftSelectedDate(deltaDays) {
    const [y, m, d] = selectedDate.split('-').map(Number);
    const dt = new Date(y, m - 1, d + deltaDays);
    setSelectedDate(formatLocalDate(dt));
}

document.getElementById('prev-day-btn').addEventListener('click', () => shiftSelectedDate(-1));
document.getElementById('next-day-btn').addEventListener('click', () => shiftSelectedDate(1));
document.getElementById('today-day-btn').addEventListener('click', () => setSelectedDate(getTodayStr()));

// --- 4. ОБРОБНИКИ ФОРМ (АТОМАРНІ ЗАПИСИ В ПІДКОЛЕКЦІЇ) ---
document.getElementById('quick-expense-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!guardSynced()) return;
    const amount = roundMoney(document.getElementById('quick-exp-amount').value);
    if (amount <= 0) return;

    const tx = {
        id: generateId(),
        date: selectedDate,
        type: 'expense',
        categoryId: document.getElementById('quick-exp-category').value,
        title: document.getElementById('quick-exp-title').value.trim(),
        amount,
        wallet: document.getElementById('quick-exp-wallet').value
    };
    resetFormPreservingSelects(e.target, ['quick-exp-category', 'quick-exp-wallet']);
    upsertRecord('transactions', tx);
    updateFinanceViews();
});

document.getElementById('category-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!guardSynced()) return;
    const name = document.getElementById('cat-name').value.trim();
    const color = document.getElementById('cat-color').value;
    if (!name) return;
    state.categories.push({ id: 'cat_' + generateId(), name, color });
    e.target.reset();
    saveSettings();
    refreshUI();
});

document.getElementById('income-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!guardSynced()) return;
    const amount = roundMoney(document.getElementById('inc-amount').value);
    if (amount <= 0) return;

    const tx = {
        id: generateId(),
        date: document.getElementById('inc-date').value,
        type: 'income',
        categoryId: document.getElementById('inc-category').value,
        title: document.getElementById('inc-title').value.trim(),
        amount,
        extraCosts: roundMoney(document.getElementById('inc-extra').value),
        wallet: document.getElementById('inc-wallet').value
    };
    resetFormPreservingSelects(e.target, ['inc-category', 'inc-wallet']);
    document.getElementById('inc-date').value = selectedDate;
    upsertRecord('transactions', tx);
    updateFinanceViews();
});

const expTypeSelect = document.getElementById('exp-type');
const expWalletSelect = document.getElementById('exp-wallet');

expTypeSelect.addEventListener('change', () => {
    const type = expTypeSelect.value;
    if (type === 'card_to_cash' || type === 'cash_to_card') {
        expWalletSelect.style.display = 'none';
    } else {
        expWalletSelect.style.display = 'block';
        const prefix = type === 'transfer_from_savings' ? 'Зарахувати на' : 'Списати з';
        expWalletSelect.options[0].textContent = `${prefix}: Картка`;
        expWalletSelect.options[1].textContent = `${prefix}: Готівка`;
    }
});

document.getElementById('expense-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!guardSynced()) return;
    const amount = roundMoney(document.getElementById('exp-amount').value);
    if (amount <= 0) return;

    const tx = {
        id: generateId(),
        date: document.getElementById('exp-date').value,
        type: expTypeSelect.value,
        categoryId: document.getElementById('exp-category').value,
        title: document.getElementById('exp-title').value.trim(),
        amount,
        wallet: expWalletSelect.value
    };
    resetFormPreservingSelects(e.target, ['exp-category', 'exp-wallet']);
    document.getElementById('exp-date').value = selectedDate;
    expTypeSelect.dispatchEvent(new Event('change'));
    upsertRecord('transactions', tx);
    updateFinanceViews();
});

document.getElementById('bill-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!guardSynced()) return;
    const amount = roundMoney(document.getElementById('bill-amount').value);
    const dueDay = Math.min(31, Math.max(1, Number(document.getElementById('bill-day').value) || 1));
    if (amount <= 0) return;

    const bill = {
        id: generateId(),
        title: document.getElementById('bill-title').value.trim(),
        amount,
        dueDay,
        categoryId: document.getElementById('bill-category').value,
        wallet: document.getElementById('bill-wallet').value
    };
    resetFormPreservingSelects(e.target, ['bill-category', 'bill-wallet']);
    upsertRecord('bills', bill);
    updateBillsViews();
});

document.querySelectorAll('.horizon-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.horizon-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        activeHorizon = btn.dataset.horizon;
        renderPlans(getCurrentYearMonth());
    });
});

document.getElementById('plan-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!guardSynced()) return;
    const planDate = document.getElementById('plan-date').value || '';

    const plan = {
        id: generateId(),
        horizon: activeHorizon,
        title: document.getElementById('plan-title').value.trim(),
        date: planDate,
        categoryId: document.getElementById('plan-category').value,
        done: false
    };
    resetFormPreservingSelects(e.target, ['plan-category']);
    document.getElementById('plan-date').value = selectedDate;
    upsertRecord('plans', plan);
    updatePlansViews();

    if (planDate && activeHorizon === 'today' && planDate !== getTodayStr()) {
        showToast(`Задачу додано на ${planDate}`);
    } else if (!planDate && activeHorizon !== 'all') {
        showToast('Задачу додано у вкладку «Усі / Без дати»');
    }
});

document.getElementById('plan-search').addEventListener('input', debounce((e) => {
    planSearchQuery = e.target.value.trim().toLowerCase();
    renderPlans(getCurrentYearMonth());
}, 180));

document.getElementById('tx-search').addEventListener('input', debounce((e) => {
    txSearchQuery = e.target.value.trim().toLowerCase();
    renderTransactions(getCurrentYearMonth());
}, 180));

document.getElementById('tx-filter-period').addEventListener('change', (e) => {
    txFilterPeriod = e.target.value;
    renderTransactions(getCurrentYearMonth());
    renderCategoryAnalytics(getCurrentYearMonth());
});

document.getElementById('tx-filter-type').addEventListener('change', (e) => {
    txFilterType = e.target.value;
    renderTransactions(getCurrentYearMonth());
    renderCategoryAnalytics(getCurrentYearMonth());
});

document.getElementById('tx-filter-category').addEventListener('change', (e) => {
    txFilterCategory = e.target.value;
    renderTransactions(getCurrentYearMonth());
    renderCategoryAnalytics(getCurrentYearMonth());
});

document.getElementById('shopping-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!guardSynced()) return;

    const item = {
        id: generateId(),
        horizon: activeHorizon,
        title: document.getElementById('shop-title').value.trim(),
        estPrice: roundMoney(document.getElementById('shop-price').value),
        categoryId: document.getElementById('shop-category').value,
        bought: false,
        charged: false
    };
    resetFormPreservingSelects(e.target, ['shop-category']);
    upsertRecord('shopping', item);
    updateShoppingViews();
});

// --- 5. ДІЇ З ЕЛЕМЕНТАМИ (АТОМАРНЕ ВИДАЛЕННЯ З ПІДТРИМКОЮ UNDO) ---
function updateByCollection(collection) {
    if (collection === 'transactions') updateFinanceViews();
    else if (collection === 'bills') updateBillsViews();
    else if (collection === 'plans') updatePlansViews();
    else if (collection === 'shopping') updateShoppingViews();
    else if (collection === 'notes') { renderNotesBoard(); renderLocalBackups(); }
    else refreshUI();
}

function deleteWithUndo(collection, id, label) {
    if (!guardSynced()) return;
    const list = state[collection];
    const index = list.findIndex(item => item.id === id);
    if (index === -1) return;

    const removed = structuredClone(list[index]);

    if (collection === 'categories') {
        state.categories.splice(index, 1);
        saveSettings();
        refreshUI();

        showToast(`${label} видалено`, () => {
            state.categories.splice(Math.min(index, state.categories.length), 0, removed);
            saveSettings();
            refreshUI();
        });
        return;
    }

    deleteRecord(collection, id);
    updateByCollection(collection);

    showToast(`${label} видалено`, () => {
        upsertRecord(collection, removed);
        updateByCollection(collection);
    });
}

window.deleteCategory = (id) => deleteWithUndo('categories', id, 'Категорію');
window.deleteTransaction = (id) => deleteWithUndo('transactions', id, 'Операцію');
window.deleteBill = (id) => deleteWithUndo('bills', id, 'Платіж');
window.deletePlan = (id) => deleteWithUndo('plans', id, 'Задачу');
window.deleteShop = (id) => deleteWithUndo('shopping', id, 'Покупку');

window.filterHistoryByCategory = (catId) => {
    const isSameActive = txFilterCategory === catId
        && txFilterPeriod === 'month'
        && txFilterType === 'expense';

    if (isSameActive) {
        txFilterCategory = 'all';
        txFilterType = 'all';
    } else {
        txFilterCategory = catId;
        txFilterPeriod = 'month';
        txFilterType = 'expense';
    }

    const catEl = document.getElementById('tx-filter-category');
    const periodEl = document.getElementById('tx-filter-period');
    const typeEl = document.getElementById('tx-filter-type');
    if (catEl) catEl.value = txFilterCategory;
    if (periodEl) periodEl.value = txFilterPeriod;
    if (typeEl) typeEl.value = txFilterType;

    const ym = getCurrentYearMonth();
    renderCategoryAnalytics(ym);
    renderTransactions(ym);
};

window.toggleBillPaid = (id, yearMonth) => {
    if (!guardSynced()) return;
    const bill = state.bills.find(b => b.id === id);
    if (!bill) return;

    const existingTx = getBillPaymentTx(bill.id, yearMonth);
    if (existingTx) {
        deleteRecord('transactions', existingTx.id);
        showToast(`Оплату «${bill.title}» за ${yearMonth} скасовано`);
    } else {
        const today = getTodayStr();
        const [y, m] = yearMonth.split('-').map(Number);
        const effDay = getEffectiveDueDay(bill.dueDay, y, m - 1);
        const txDate = today.startsWith(yearMonth)
            ? today
            : `${yearMonth}-${String(effDay).padStart(2, '0')}`;

        const tx = {
            id: generateId(),
            date: txDate,
            type: 'expense',
            categoryId: bill.categoryId || 'cat_bills',
            title: bill.title,
            amount: roundMoney(bill.amount),
            wallet: bill.wallet === 'cash' ? 'cash' : 'card',
            billId: bill.id,
            billMonth: yearMonth
        };
        upsertRecord('transactions', tx);
        showToast(`Списано платіж «${bill.title}»: ${roundMoney(bill.amount)} ₴`);
    }

    updateBillsViews();
};

window.togglePlan = (id) => {
    if (!guardSynced()) return;
    const p = state.plans.find(item => item.id === id);
    if (!p) return;
    p.done = !p.done;
    upsertRecord('plans', p);
    renderPlans(getCurrentYearMonth());
    renderDayDetails(selectedDate);
    renderLocalBackups();
};

window.toggleShop = (id) => {
    if (!guardSynced()) return;
    const s = state.shopping.find(item => item.id === id);
    if (!s) return;
    s.bought = !s.bought;
    upsertRecord('shopping', s);
    updateShoppingViews();
};

window.buyAndCharge = (id) => {
    if (!guardSynced()) return;
    const item = state.shopping.find(s => s.id === id);
    if (!item || item.charged) return;

    const wallet = document.getElementById('shop-charge-wallet')?.value || 'card';
    item.bought = true;
    item.charged = true;
    upsertRecord('shopping', item);

    if (item.estPrice > 0) {
        const tx = {
            id: generateId(),
            date: getTodayStr(),
            type: 'expense',
            categoryId: item.categoryId,
            title: `Покупка: ${item.title}`,
            amount: roundMoney(item.estPrice),
            wallet
        };
        upsertRecord('transactions', tx);
    }
    updateFinanceViews();
    renderShopping();
    showToast(`Списано (${wallet === 'cash' ? 'Готівка' : 'Картка'}): ${item.estPrice} ₴`);
};

// --- 6. ТОЧКОВІ ФУНКЦІЇ РЕНДЕРУ ---
function updateKPI(yearMonth = getCurrentYearMonth()) {
    document.getElementById('current-date-subtitle').textContent = yearMonth;
    const quickDateBadge = document.getElementById('quick-exp-date-badge');
    if (quickDateBadge) quickDateBadge.textContent = `На дату: ${selectedDate}`;

    const balances = calculateBalances(yearMonth);
    document.getElementById('balance-card').textContent = `${balances.card} ₴`;
    document.getElementById('balance-cash').textContent = `${balances.cash} ₴`;
    document.getElementById('balance-savings').textContent = `${balances.savings} ₴`;
    document.getElementById('net-profit').textContent = `${balances.netProfit} ₴`;
}

function renderCalendarView() {
    renderCalendar(currentYear, currentMonth, selectedDate, (newDate) => {
        setSelectedDate(newDate);
    });
}

function renderCategoriesAndSelects() {
    const optionsHtml = state.categories
        .map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
        .join('');

    const defaultCategoryBySelect = {
        'inc-category': 'cat_shift',
        'bill-category': 'cat_bills',
        'exp-category': 'cat_food',
        'quick-exp-category': 'cat_food',
        'shop-category': 'cat_food',
        'plan-category': 'cat_sport'
    };

    Object.entries(defaultCategoryBySelect).forEach(([selectId, defaultCatId]) => {
        const el = document.getElementById(selectId);
        if (!el) return;
        const prevValue = el.value;
        el.innerHTML = optionsHtml;
        if (prevValue && state.categories.some(c => c.id === prevValue)) {
            el.value = prevValue;
        } else if (state.categories.some(c => c.id === defaultCatId)) {
            el.value = defaultCatId;
        }
    });

    const txCatFilterEl = document.getElementById('tx-filter-category');
    if (txCatFilterEl) {
        const prevCatFilter = txFilterCategory;
        txCatFilterEl.innerHTML = `<option value="all">Усі категорії</option>${optionsHtml}`;
        if (prevCatFilter === 'all' || state.categories.some(c => c.id === prevCatFilter)) {
            txCatFilterEl.value = prevCatFilter;
        } else {
            txFilterCategory = 'all';
            txCatFilterEl.value = 'all';
        }
    }

    document.getElementById('categories-list').innerHTML = state.categories.map(c => `
        <div class="list-item">
            <div class="list-item__left">
                <span class="dot" style="background:${escapeHtml(c.color)}; width:12px; height:12px;"></span>
                <strong>${escapeHtml(c.name)}</strong>
            </div>
            <button class="delete-btn" onclick="deleteCategory('${escapeHtml(c.id)}')">✕</button>
        </div>
    `).join('');
}

function renderWalletsReconcile(yearMonth) {
    const currentBalances = calculateBalances(yearMonth);
    const walletsMeta = [
        { key: 'card', label: 'Картка', current: currentBalances.card, initial: state.initialBalances.card },
        { key: 'cash', label: 'Готівка', current: currentBalances.cash, initial: state.initialBalances.cash },
        { key: 'savings', label: 'Скарбничка', current: currentBalances.savings, initial: state.initialBalances.savings }
    ];

    document.getElementById('wallets-reconcile-list').innerHTML = walletsMeta.map(w => `
        <div class="list-item">
            <div>
                <strong>${w.label}: ${w.current} ₴</strong>
                <div class="muted" style="font-size:0.8rem;">Стартовий залишок: ${w.initial} ₴</div>
            </div>
            <button type="button" class="btn-mini" onclick="openReconcileModal('${w.key}')">Звірити</button>
        </div>
    `).join('');
}

function renderCategoryAnalytics(yearMonth) {
    const listEl = document.getElementById('category-analytics-list');
    const totalEl = document.getElementById('analytics-total-spent');
    const monthLabelEl = document.getElementById('analytics-month-label');
    if (!listEl || !totalEl) return;

    const [y, m] = yearMonth.split('-').map(Number);
    if (monthLabelEl && MONTHS_NOMINATIVE[m - 1]) {
        monthLabelEl.textContent = `${MONTHS_NOMINATIVE[m - 1]} ${y}`;
    }

    const totalsMap = new Map();
    let totalSpent = 0;
    let extraCostsTotal = 0;

    state.transactions.forEach(tx => {
        if (!(tx.date || '').startsWith(yearMonth)) return;

        if (tx.type === 'expense') {
            const amount = roundMoney(tx.amount);
            if (amount <= 0) return;
            const key = tx.categoryId || '__uncategorized__';
            totalsMap.set(key, roundMoney((totalsMap.get(key) || 0) + amount));
            totalSpent = roundMoney(totalSpent + amount);
        } else if (tx.type === 'income' && roundMoney(tx.extraCosts) > 0) {
            const extra = roundMoney(tx.extraCosts);
            extraCostsTotal = roundMoney(extraCostsTotal + extra);
            totalSpent = roundMoney(totalSpent + extra);
        }
    });

    totalEl.textContent = `${totalSpent} ₴`;

    const rows = Array.from(totalsMap.entries()).map(([catId, amount]) => {
        const cat = state.categories.find(c => c.id === catId);
        return {
            id: catId,
            name: cat ? cat.name : 'Без категорії',
            color: cat ? cat.color : '#888888',
            amount,
            clickable: Boolean(cat)
        };
    });

    if (extraCostsTotal > 0) {
        rows.push({
            id: '__extra_costs__',
            name: 'Супутні витрати до доходів',
            color: '#94a3b8',
            amount: extraCostsTotal,
            clickable: false
        });
    }

    rows.sort((a, b) => b.amount - a.amount);

    if (!rows.length) {
        listEl.innerHTML = `<p class="muted">За цей місяць витрат поки немає.</p>`;
        return;
    }

    listEl.innerHTML = rows.map(row => {
        const pct = totalSpent > 0 ? Math.round((row.amount / totalSpent) * 100) : 0;
        const barWidth = totalSpent > 0 ? Math.max(3, Math.round((row.amount / totalSpent) * 100)) : 0;
        const isActive = row.clickable
            && txFilterCategory === row.id
            && txFilterPeriod === 'month'
            && txFilterType === 'expense';

        if (!row.clickable) {
            return `
                <div class="analytics-item analytics-item--static">
                    <div class="analytics-item__head">
                        <span class="analytics-item__name">
                            <span class="dot" style="background:${escapeHtml(row.color)}; width:10px; height:10px;"></span>
                            <strong>${escapeHtml(row.name)}</strong>
                        </span>
                        <span class="analytics-item__values">
                            <strong>${row.amount} ₴</strong>
                            <span class="muted" style="font-size:0.8rem;">${pct}%</span>
                        </span>
                    </div>
                    <div class="analytics-bar-track">
                        <div class="analytics-bar-fill" style="width:${barWidth}%; background:${escapeHtml(row.color)};"></div>
                    </div>
                </div>
            `;
        }

        return `
            <button type="button" class="analytics-item ${isActive ? 'is-active' : ''}" onclick="filterHistoryByCategory('${escapeHtml(row.id)}')">
                <div class="analytics-item__head">
                    <span class="analytics-item__name">
                        <span class="dot" style="background:${escapeHtml(row.color)}; width:10px; height:10px;"></span>
                        <strong>${escapeHtml(row.name)}</strong>
                    </span>
                    <span class="analytics-item__values">
                        <strong>${row.amount} ₴</strong>
                        <span class="muted" style="font-size:0.8rem;">${pct}%</span>
                    </span>
                </div>
                <div class="analytics-bar-track">
                    <div class="analytics-bar-fill" style="width:${barWidth}%; background:${escapeHtml(row.color)};"></div>
                </div>
            </button>
        `;
    }).join('');
}

function renderTransactions(yearMonth) {
    const filteredTx = state.transactions
        .filter(tx => {
            const txDate = tx.date || '';
            if (txFilterPeriod === 'month' && !txDate.startsWith(yearMonth)) return false;
            if (txSearchQuery && !(tx.title || '').toLowerCase().includes(txSearchQuery)) return false;
            if (txFilterCategory !== 'all' && tx.categoryId !== txFilterCategory) return false;
            if (txFilterType === 'expense' && tx.type !== 'expense') return false;
            if (txFilterType === 'income' && tx.type !== 'income') return false;
            if (txFilterType === 'transfers' && (tx.type === 'expense' || tx.type === 'income')) return false;
            return true;
        })
        .sort((a, b) => {
            const dateCmp = (b.date || '').localeCompare(a.date || '');
            return dateCmp !== 0 ? dateCmp : b.id - a.id;
        });

    const txCountBadge = document.getElementById('tx-count-badge');
    if (txCountBadge) txCountBadge.textContent = filteredTx.length;

    const txGroups = new Map();
    filteredTx.forEach(tx => {
        const key = tx.date || 'Без дати';
        if (!txGroups.has(key)) txGroups.set(key, []);
        txGroups.get(key).push(tx);
    });

    const txList = document.getElementById('transactions-list');
    txList.innerHTML = txGroups.size ? Array.from(txGroups.entries()).map(([dateStr, items]) => {
        const daySpent = roundMoney(
            items.filter(t => t.type === 'expense').reduce((sum, t) => sum + roundMoney(t.amount), 0)
        );
        const dayEarned = roundMoney(
            items.filter(t => t.type === 'income').reduce((sum, t) => sum + roundMoney(t.amount - (t.extraCosts || 0)), 0)
        );

        let dayTotalsHtml = '';
        if (dayEarned > 0) dayTotalsHtml += `<span class="text-success">+${dayEarned} ₴</span>`;
        if (daySpent > 0) dayTotalsHtml += `<span class="text-danger">-${daySpent} ₴</span>`;

        const itemsHtml = items.map(tx => {
            const cat = state.categories.find(c => c.id === tx.categoryId);
            const isBetweenWallets = tx.type === 'card_to_cash' || tx.type === 'cash_to_card';
            const walletLabel = isBetweenWallets
                ? 'Переказ між рахунками'
                : (tx.type === 'transfer_from_savings'
                    ? `На: ${tx.wallet === 'card' ? 'Картку' : 'Готівку'}`
                    : (tx.wallet === 'card' ? 'Картка' : 'Готівка'));
            const billTag = tx.billId ? ' • Платіж' : '';

            let amountHtml = '';
            if (tx.type === 'income') {
                const net = roundMoney(tx.amount - (tx.extraCosts || 0));
                amountHtml = `<span class="text-success">+${net} ₴</span>`;
            } else if (tx.type === 'transfer_to_savings') {
                amountHtml = `<span class="text-accent">У скарбничку: ${tx.amount} ₴</span>`;
            } else if (tx.type === 'transfer_from_savings') {
                amountHtml = `<span class="text-accent">Зі скарбнички: ${tx.amount} ₴</span>`;
            } else if (tx.type === 'card_to_cash') {
                amountHtml = `<span class="text-accent">Картка → Готівка: ${tx.amount} ₴</span>`;
            } else if (tx.type === 'cash_to_card') {
                amountHtml = `<span class="text-accent">Готівка → Картка: ${tx.amount} ₴</span>`;
            } else {
                amountHtml = `<span class="text-danger">-${tx.amount} ₴</span>`;
            }

            return `
                <div class="list-item">
                    <div class="list-item__left">
                        <span class="dot" style="background:${cat ? escapeHtml(cat.color) : '#888'}; width:10px; height:10px;"></span>
                        <div>
                            <strong>${escapeHtml(tx.title)}</strong>
                            <div class="muted" style="font-size:0.8rem;">${cat ? escapeHtml(cat.name) : 'Без категорії'} • ${walletLabel}${billTag}</div>
                        </div>
                    </div>
                    <div class="list-item__actions">
                        <div class="tx-amount">${amountHtml}</div>
                        <button class="delete-btn" onclick="openEditModal('transactions', ${tx.id})">✎</button>
                        <button class="delete-btn" onclick="deleteTransaction(${tx.id})">✕</button>
                    </div>
                </div>
            `;
        }).join('');

        return `
            <div class="tx-day-group">
                <div class="tx-day-header">
                    <span class="tx-day-title">${dateStr === 'Без дати' ? dateStr : formatHistoryDayLabel(dateStr)}</span>
                    <div class="tx-day-totals">${dayTotalsHtml}</div>
                </div>
                ${itemsHtml}
            </div>
        `;
    }).join('') : `<p class="muted">За вибраними фільтрами операцій не знайдено.</p>`;
}

function renderBills(yearMonth) {
    const [y, m] = yearMonth.split('-').map(Number);

    let totalBills = 0;
    let paidBills = 0;

    const billsHtml = state.bills.map(bill => {
        const paidTx = getBillPaymentTx(bill.id, yearMonth);
        const isPaid = Boolean(paidTx);
        const displayAmount = paidTx ? roundMoney(paidTx.amount) : roundMoney(bill.amount);
        totalBills = roundMoney(totalBills + displayAmount);
        if (isPaid) paidBills = roundMoney(paidBills + displayAmount);

        const cat = state.categories.find(c => c.id === bill.categoryId);
        const effDay = getEffectiveDueDay(bill.dueDay, y, m - 1);
        const dayHint = effDay !== Number(bill.dueDay)
            ? `До ${effDay}-го числа (замість ${bill.dueDay}-го)`
            : `До ${bill.dueDay}-го числа`;
        const walletLabel = (paidTx ? paidTx.wallet : bill.wallet) === 'cash' ? 'Готівка' : 'Картка';

        return `
            <div class="list-item ${isPaid ? 'is-done' : ''}">
                <div class="list-item__left">
                    <input type="checkbox" class="checkbox-custom" ${isPaid ? 'checked' : ''} onchange="toggleBillPaid(${bill.id}, '${yearMonth}')">
                    <span class="dot" style="background:${cat ? escapeHtml(cat.color) : '#fbbf24'}; width:10px; height:10px;"></span>
                    <div>
                        <strong>${escapeHtml(bill.title)}</strong>
                        <div class="muted" style="font-size:0.8rem;">${dayHint} • ${walletLabel}</div>
                    </div>
                </div>
                <div class="list-item__actions">
                    <strong class="tx-amount">${displayAmount} ₴</strong>
                    <button class="delete-btn" onclick="openEditModal('bills', ${bill.id})">✎</button>
                    <button class="delete-btn" onclick="deleteBill(${bill.id})">✕</button>
                </div>
            </div>
        `;
    }).join('');

    document.getElementById('bills-summary-badge').textContent = `Сплачено: ${paidBills} / ${totalBills} ₴`;
    const pct = totalBills > 0 ? Math.min(100, Math.round((paidBills / totalBills) * 100)) : 0;
    document.getElementById('bills-progress-fill').style.width = `${pct}%`;

    document.getElementById('bills-list').innerHTML = state.bills.length
        ? billsHtml
        : `<p class="muted">Додай перший регулярний платіж зліва.</p>`;
}

function renderPlans(yearMonth) {
    const today = getTodayStr();
    const [ty, tm, td] = today.split('-').map(Number);
    const weekEndStr = formatLocalDate(new Date(ty, tm - 1, td + 7));

    const filteredPlans = state.plans
        .filter(p => {
            if (planSearchQuery && !(p.title || '').toLowerCase().includes(planSearchQuery)) return false;
            if (activeHorizon === 'today') return p.date === today;
            if (activeHorizon === 'week') return Boolean(p.date && p.date >= today && p.date <= weekEndStr);
            if (activeHorizon === 'month') return Boolean(p.date && p.date.startsWith(yearMonth));
            return true;
        })
        .sort((a, b) => {
            if (a.done !== b.done) return Number(a.done) - Number(b.done);
            return (a.date || '9999-99-99').localeCompare(b.date || '9999-99-99');
        });

    document.getElementById('plans-list').innerHTML = filteredPlans.length ? filteredPlans.map(plan => {
        const cat = state.categories.find(c => c.id === plan.categoryId);
        return `
            <div class="list-item ${plan.done ? 'is-done' : ''}">
                <div class="list-item__left">
                    <input type="checkbox" class="checkbox-custom" ${plan.done ? 'checked' : ''} onchange="togglePlan(${plan.id})">
                    <span class="dot" style="background:${cat ? escapeHtml(cat.color) : '#c084fc'}; width:10px; height:10px;"></span>
                    <div>
                        <strong>${escapeHtml(plan.title)}</strong>
                        <div class="muted" style="font-size:0.8rem;">${plan.date ? escapeHtml(plan.date) : 'Без дати'}</div>
                    </div>
                </div>
                <div class="list-item__actions">
                    <button class="delete-btn" onclick="openEditModal('plans', ${plan.id})">✎</button>
                    <button class="delete-btn" onclick="deletePlan(${plan.id})">✕</button>
                </div>
            </div>
        `;
    }).join('') : `<p class="muted">На цей період задач поки немає.</p>`;
}

function renderShopping() {
    const sortedShop = [...state.shopping].sort((a, b) => Number(a.bought) - Number(b.bought));
    document.getElementById('shopping-list').innerHTML = sortedShop.length ? sortedShop.map(item => `
        <div class="list-item ${item.bought ? 'is-done' : ''}">
            <div class="list-item__left">
                <input type="checkbox" class="checkbox-custom" ${item.bought ? 'checked' : ''} onchange="toggleShop(${item.id})">
                <div>
                    <strong>${escapeHtml(item.title)}</strong>
                    ${item.estPrice > 0 ? `<div class="muted" style="font-size:0.8rem;">~${item.estPrice} ₴</div>` : ''}
                </div>
            </div>
            <div class="list-item__actions">
                ${item.charged
                    ? `<span class="muted" style="font-size:0.78rem;">Списано</span>`
                    : (!item.bought && item.estPrice > 0 ? `<button class="btn-mini" onclick="buyAndCharge(${item.id})">Списати у витрати</button>` : '')}
                <button class="delete-btn" onclick="openEditModal('shopping', ${item.id})">✎</button>
                <button class="delete-btn" onclick="deleteShop(${item.id})">✕</button>
            </div>
        </div>
    `).join('') : `<p class="muted">Список покупок порожній.</p>`;
}

function renderLocalBackups() {
    const container = document.getElementById('local-backups-list');
    if (!container) return;
    const backups = getLocalBackups();

    container.innerHTML = backups.length ? backups.map((b, idx) => `
        <div class="list-item">
            <div>
                <strong>${formatBackupTime(b.savedAt)}</strong>
                <div class="muted" style="font-size: 0.8rem;">Записів у зліпку: ${b.recordsCount}</div>
            </div>
            <button type="button" class="btn-mini" onclick="handleRestoreLocalBackup(${idx})">Відновити</button>
        </div>
    `).join('') : `<p class="muted">Автоматичні точки відновлення з’являться після першого збереження.</p>`;
}

function renderDayDetails(dateStr) {
    const titleEl = document.getElementById('selected-day-title');
    const boxEl = document.getElementById('day-details-box');
    const [y, m, dayNumber] = dateStr.split('-').map(Number);
    const yearMonth = dateStr.slice(0, 7);

    titleEl.textContent = `Огляд за ${dateStr}`;

    const dayTx = state.transactions.filter(t => t.date === dateStr);
    const dayPlans = state.plans.filter(p => p.date === dateStr);
    const dayBills = state.bills.filter(b => getEffectiveDueDay(b.dueDay, y, m - 1) === dayNumber);

    if (!dayTx.length && !dayPlans.length && !dayBills.length) {
        boxEl.innerHTML = `<p class="muted">На цю дату поки немає записів.</p>`;
        return;
    }

    let html = '<div style="display: flex; flex-direction: column; gap: 20px;">';

    if (dayPlans.length || dayBills.length) {
        const doneCount = dayPlans.filter(p => p.done).length
            + dayBills.filter(b => Boolean(getBillPaymentTx(b.id, yearMonth))).length;
        const totalTasks = dayPlans.length + dayBills.length;

        html += `
            <div>
                <div class="panel__header" style="margin-bottom: 10px;">
                    <span class="muted" style="font-weight: 600; font-size: 0.82rem; text-transform: uppercase; letter-spacing: 0.05em;">Плани та платежі</span>
                    <span class="badge" style="font-size: 0.78rem;">${doneCount} / ${totalTasks}</span>
                </div>
                <div class="items-list" style="max-height: none;">
        `;

        dayBills.forEach(b => {
            const paidTx = getBillPaymentTx(b.id, yearMonth);
            const isPaid = Boolean(paidTx);
            const displayAmount = paidTx ? roundMoney(paidTx.amount) : roundMoney(b.amount);
            html += `
                <div class="list-item ${isPaid ? 'is-done' : ''}" style="border-color: ${isPaid ? 'var(--border-color)' : 'var(--warning)'};">
                    <div class="list-item__left">
                        <input type="checkbox" class="checkbox-custom" ${isPaid ? 'checked' : ''} onchange="toggleBillPaid(${b.id}, '${yearMonth}')">
                        <div>
                            <strong>${escapeHtml(b.title)}</strong>
                            <div class="muted" style="font-size: 0.78rem;">${isPaid ? 'Сплачено цього місяця' : 'Обов’язковий платіж'}</div>
                        </div>
                    </div>
                    <strong class="tx-amount">${displayAmount} ₴</strong>
                </div>
            `;
        });

        dayPlans.forEach(p => {
            const cat = state.categories.find(c => c.id === p.categoryId);
            html += `
                <div class="list-item ${p.done ? 'is-done' : ''}">
                    <div class="list-item__left">
                        <input type="checkbox" class="checkbox-custom" ${p.done ? 'checked' : ''} onchange="togglePlan(${p.id})">
                        <span class="dot" style="background:${cat ? escapeHtml(cat.color) : '#c084fc'}; width:10px; height:10px;"></span>
                        <strong>${escapeHtml(p.title)}</strong>
                    </div>
                    <button class="delete-btn" onclick="openEditModal('plans', ${p.id})" title="Редагувати">✎</button>
                </div>
            `;
        });

        html += `</div></div>`;
    }

    if (dayTx.length) {
        const daySpent = roundMoney(
            dayTx.filter(t => t.type === 'expense').reduce((sum, t) => sum + roundMoney(t.amount), 0)
        );
        const dayEarned = roundMoney(
            dayTx.filter(t => t.type === 'income').reduce((sum, t) => sum + roundMoney(t.amount - (t.extraCosts || 0)), 0)
        );

        let summaryBadges = '';
        if (dayEarned > 0) summaryBadges += `<span class="text-success" style="font-weight: 600; font-size: 0.85rem;">+${dayEarned} ₴</span>`;
        if (daySpent > 0) summaryBadges += `<span class="text-danger" style="font-weight: 600; font-size: 0.85rem;">-${daySpent} ₴</span>`;

        html += `
            <div>
                <div class="panel__header" style="margin-bottom: 10px;">
                    <span class="muted" style="font-weight: 600; font-size: 0.82rem; text-transform: uppercase; letter-spacing: 0.05em;">Фінанси за день</span>
                    <div style="display: flex; gap: 10px;">${summaryBadges}</div>
                </div>
                <div class="items-list" style="max-height: none;">
        `;

        dayTx.forEach(tx => {
            const cat = state.categories.find(c => c.id === tx.categoryId);
            const walletText = (tx.type === 'card_to_cash' || tx.type === 'cash_to_card')
                ? 'Між рахунками'
                : (tx.wallet === 'cash' ? 'Готівка' : 'Картка');
            const billTag = tx.billId ? ' • Платіж' : '';

            let badgeHtml = '';
            if (tx.type === 'income') {
                const net = roundMoney(tx.amount - (tx.extraCosts || 0));
                badgeHtml = `<span class="text-success">+${net} ₴</span>`;
            } else if (tx.type === 'transfer_to_savings') {
                badgeHtml = `<span class="text-accent">У скарбничку: ${tx.amount} ₴</span>`;
            } else if (tx.type === 'transfer_from_savings') {
                badgeHtml = `<span class="text-accent">Зі скарбнички: ${tx.amount} ₴</span>`;
            } else if (tx.type === 'card_to_cash') {
                badgeHtml = `<span class="text-accent">Картка → Готівка: ${tx.amount} ₴</span>`;
            } else if (tx.type === 'cash_to_card') {
                badgeHtml = `<span class="text-accent">Готівка → Картка: ${tx.amount} ₴</span>`;
            } else {
                badgeHtml = `<span class="text-danger">-${roundMoney(tx.amount)} ₴</span>`;
            }

            html += `
                <div class="list-item">
                    <div class="list-item__left">
                        <span class="dot" style="background:${cat ? escapeHtml(cat.color) : '#888'}; width:10px; height:10px;"></span>
                        <div>
                            <strong>${escapeHtml(tx.title)}</strong>
                            <div class="muted" style="font-size: 0.78rem;">${cat ? escapeHtml(cat.name) : 'Без категорії'} • ${walletText}${billTag}</div>
                        </div>
                    </div>
                    <div class="list-item__actions">
                        <div class="tx-amount">${badgeHtml}</div>
                        <button class="delete-btn" onclick="openEditModal('transactions', ${tx.id})" title="Редагувати">✎</button>
                    </div>
                </div>
            `;
        });

        html += `</div></div>`;
    }

    html += '</div>';
    boxEl.innerHTML = html;
}

// --- 7. ГРУПОВІ ТА ПОВНІ ОНОВЛЕННЯ ІНТЕРФЕЙСУ ---
function updateSelectedDayViews() {
    const quickDateBadge = document.getElementById('quick-exp-date-badge');
    if (quickDateBadge) quickDateBadge.textContent = `На дату: ${selectedDate}`;
    renderCalendarView();
    renderDayDetails(selectedDate);
}

function updateFinanceViews() {
    const ym = getCurrentYearMonth();
    updateKPI(ym);
    renderCategoryAnalytics(ym);
    renderTransactions(ym);
    renderBills(ym);
    renderWalletsReconcile(ym);
    renderCalendarView();
    renderDayDetails(selectedDate);
    renderLocalBackups();
}

function updateBillsViews() {
    const ym = getCurrentYearMonth();
    updateKPI(ym);
    renderBills(ym);
    renderCategoryAnalytics(ym);
    renderTransactions(ym);
    renderWalletsReconcile(ym);
    renderCalendarView();
    renderDayDetails(selectedDate);
    renderLocalBackups();
}

function updatePlansViews() {
    renderPlans(getCurrentYearMonth());
    renderCalendarView();
    renderDayDetails(selectedDate);
    renderLocalBackups();
}

function updateShoppingViews() {
    renderShopping();
    renderLocalBackups();
}

export function refreshUI() {
    const yearMonth = getCurrentYearMonth();
    updateKPI(yearMonth);
    renderLegend();
    renderCategoriesAndSelects();
    renderWalletsReconcile(yearMonth);
    renderCategoryAnalytics(yearMonth);
    renderTransactions(yearMonth);
    renderBills(yearMonth);
    renderPlans(yearMonth);
    renderShopping();
    renderNotesBoard();
    renderLocalBackups();
    renderCalendarView();
    renderDayDetails(selectedDate);
}

// --- 8. МОДАЛЬНЕ ВІКНО РЕДАГУВАННЯ ---
const editModal = document.getElementById('edit-modal');
document.getElementById('close-modal-btn').addEventListener('click', () => editModal.close());
editModal.addEventListener('click', (e) => {
    if (e.target === editModal) editModal.close();
});

window.openEditModal = (collection, id) => {
    if (!guardSynced()) return;
    const item = state[collection].find(el => el.id === id);
    if (!item) return;

    document.getElementById('edit-collection').value = collection;
    document.getElementById('edit-id').value = id;
    document.getElementById('edit-title').value = item.title;

    const hasCategory = state.categories.some(c => c.id === item.categoryId);
    const missingCatOpt = !hasCategory && item.categoryId
        ? `<option value="${escapeHtml(item.categoryId)}" selected>Видалена категорія</option>`
        : '';

    document.getElementById('edit-category').innerHTML = missingCatOpt + state.categories
        .map(c => `<option value="${escapeHtml(c.id)}" ${c.id === item.categoryId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`)
        .join('');

    const moneyRow = document.getElementById('edit-money-row');
    const amountInput = document.getElementById('edit-amount');
    const extraWrap = document.getElementById('edit-extra-wrap');
    const dateWrap = document.getElementById('edit-date-wrap');
    const dateInput = document.getElementById('edit-date');
    const walletWrap = document.getElementById('edit-wallet-wrap');
    const walletSelect = document.getElementById('edit-wallet');

    dateInput.removeAttribute('min');
    dateInput.removeAttribute('max');

    if (collection === 'transactions') {
        moneyRow.style.display = 'flex';
        amountInput.required = true;
        amountInput.min = '0.01';
        amountInput.value = item.amount;

        extraWrap.style.display = item.type === 'income' ? 'block' : 'none';
        document.getElementById('edit-extra').value = item.extraCosts || 0;

        dateWrap.style.display = 'block';
        dateInput.type = 'date';
        dateInput.required = true;
        dateInput.value = item.date;

        const isBetweenWallets = item.type === 'card_to_cash' || item.type === 'cash_to_card';
        walletWrap.style.display = isBetweenWallets ? 'none' : 'block';
        walletSelect.value = item.wallet === 'cash' ? 'cash' : 'card';
    } else if (collection === 'bills') {
        moneyRow.style.display = 'flex';
        amountInput.required = true;
        amountInput.min = '0.01';
        amountInput.value = item.amount;
        extraWrap.style.display = 'none';

        dateWrap.style.display = 'block';
        dateInput.type = 'number';
        dateInput.required = true;
        dateInput.min = '1';
        dateInput.max = '31';
        dateInput.value = item.dueDay;

        walletWrap.style.display = 'block';
        walletSelect.value = item.wallet === 'cash' ? 'cash' : 'card';
    } else if (collection === 'plans') {
        moneyRow.style.display = 'none';
        amountInput.required = false;

        dateWrap.style.display = 'block';
        dateInput.type = 'date';
        dateInput.required = false;
        dateInput.value = item.date || '';

        walletWrap.style.display = 'none';
    } else if (collection === 'shopping') {
        moneyRow.style.display = 'flex';
        amountInput.required = false;
        amountInput.min = '0';
        amountInput.value = item.estPrice || 0;
        extraWrap.style.display = 'none';

        dateWrap.style.display = 'none';
        dateInput.required = false;
        walletWrap.style.display = 'none';
    }

    editModal.showModal();
};

document.getElementById('edit-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!guardSynced()) return;
    const collection = document.getElementById('edit-collection').value;
    const id = Number(document.getElementById('edit-id').value);
    const item = state[collection].find(el => el.id === id);
    if (!item) return;

    item.title = document.getElementById('edit-title').value.trim();
    item.categoryId = document.getElementById('edit-category').value;

    if (collection === 'transactions') {
        const amount = roundMoney(document.getElementById('edit-amount').value);
        if (amount <= 0) return;
        item.amount = amount;
        if (item.type === 'income') item.extraCosts = roundMoney(document.getElementById('edit-extra').value);
        item.date = document.getElementById('edit-date').value;
        if (item.type !== 'card_to_cash' && item.type !== 'cash_to_card') {
            item.wallet = document.getElementById('edit-wallet').value;
        }
    } else if (collection === 'bills') {
        const amount = roundMoney(document.getElementById('edit-amount').value);
        if (amount <= 0) return;
        item.amount = amount;
        item.dueDay = Math.min(31, Math.max(1, Number(document.getElementById('edit-date').value) || 1));
        item.wallet = document.getElementById('edit-wallet').value;
    } else if (collection === 'plans') {
        item.date = document.getElementById('edit-date').value;
    } else if (collection === 'shopping') {
        item.estPrice = roundMoney(document.getElementById('edit-amount').value);
    }

    editModal.close();
    upsertRecord(collection, item);
    updateByCollection(collection);
});

// --- 9. МОДАЛЬНЕ ВІКНО ЗВІРКИ ЗАЛИШКУ ---
const reconcileModal = document.getElementById('reconcile-modal');
const reconcileActualInput = document.getElementById('reconcile-actual');
const reconcileDiffPreview = document.getElementById('reconcile-diff-preview');
const WALLET_NAMES = { card: 'Картка', cash: 'Готівка', savings: 'Скарбничка' };
let reconcileDelta = 0;

document.getElementById('close-reconcile-btn').addEventListener('click', () => reconcileModal.close());
reconcileModal.addEventListener('click', (e) => {
    if (e.target === reconcileModal) reconcileModal.close();
});

window.openReconcileModal = (walletKey) => {
    if (!guardSynced()) return;
    const yearMonth = getCurrentYearMonth();
    const currentVal = calculateBalances(yearMonth)[walletKey];
    const initialVal = roundMoney(state.initialBalances[walletKey]);
    reconcileDelta = roundMoney(currentVal - initialVal);

    document.getElementById('reconcile-wallet').value = walletKey;
    document.getElementById('reconcile-modal-title').textContent = `Звірка: ${WALLET_NAMES[walletKey]}`;
    document.getElementById('reconcile-current-info').textContent = `Зараз пораховано у трекері: ${currentVal} ₴`;
    reconcileActualInput.value = currentVal;
    reconcileDiffPreview.textContent = `Стартовий залишок: ${initialVal} ₴`;

    reconcileModal.showModal();
    reconcileActualInput.select();
};

reconcileActualInput.addEventListener('input', () => {
    const walletKey = document.getElementById('reconcile-wallet').value;
    const currentVal = calculateBalances(getCurrentYearMonth())[walletKey];
    const actualVal = roundMoney(reconcileActualInput.value);
    const diff = roundMoney(actualVal - currentVal);
    const newInitial = roundMoney(actualVal - reconcileDelta);
    const sign = diff > 0 ? '+' : '';
    reconcileDiffPreview.textContent = `Коригування: ${sign}${diff} ₴ (стартовий залишок стане ${newInitial} ₴)`;
});

document.getElementById('reconcile-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!guardSynced()) return;
    const walletKey = document.getElementById('reconcile-wallet').value;
    const actualVal = roundMoney(reconcileActualInput.value);
    state.initialBalances[walletKey] = roundMoney(actualVal - reconcileDelta);

    reconcileModal.close();
    saveSettings();
    const ym = getCurrentYearMonth();
    updateKPI(ym);
    renderWalletsReconcile(ym);
    renderLocalBackups();
    showToast('Залишок оновлено');
});

// --- 10. ЕКСПОРТ, ІМПОРТ ТА ЛОКАЛЬНІ ТОЧКИ ВІДНОВЛЕННЯ ---
document.getElementById('export-backup-btn').addEventListener('click', () => {
    const blob = new Blob([exportStateJSON()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `my-space-backup-${getTodayStr()}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('Резервну копію завантажено');
});

const importFileInput = document.getElementById('import-file-input');
document.getElementById('import-backup-btn').addEventListener('click', () => {
    if (!guardSynced()) return;
    importFileInput.click();
});

importFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!confirm('Відновити дані з обраного файлу? Поточний стан буде замінено.')) return;

    try {
        const text = await file.text();
        await importStateJSON(text);
        refreshUI();
        showToast('Дані відновлено з файлу');
    } catch (err) {
        console.error(err);
        showToast('Помилка: файл пошкоджений або має невірний формат');
    }
});

window.handleRestoreLocalBackup = async (index) => {
    if (!guardSynced()) return;
    if (!confirm('Відкотити трекер до обраної точки відновлення?')) return;
    const ok = await restoreLocalBackup(index);
    if (ok) {
        refreshUI();
        showToast('Стан успішно відновлено');
    }
};

// --- 11. АВТОРИЗАЦІЯ ТА ЗАПУСК ХМАРНОЇ СИНХРОНІЗАЦІЇ ---
document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const errEl = document.getElementById('login-error');
    errEl.style.display = 'none';

    try {
        await loginUser(email, password);
    } catch (err) {
        console.error('Помилка Firebase:', err.code, err.message);
        errEl.textContent = `Помилка входу (${err.code}). Перевір дані.`;
        errEl.style.display = 'block';
    }
});

document.getElementById('logout-btn').addEventListener('click', () => {
    logoutUser();
    toggleMenu(false);
});

initNotesModule({
    guardSynced,
    showToast,
    deleteNote: (id) => deleteWithUndo('notes', id, 'Стікер'),
    onNotesChanged: () => renderLocalBackups()
});

initCloudSync(
    (user) => {
        document.getElementById('auth-screen').classList.toggle('hidden', Boolean(user));
    },
    () => {
        refreshUI();
    },
    (status, label) => {
        updateSyncIndicator(status, label);
    }
);