import { state, saveState, calculateBalances, roundMoney, initCloudSync, loginUser, logoutUser } from './state.js';
import { renderCalendar, renderLegend } from './calendar.js';

const now = new Date();
let currentYear = now.getFullYear();
let currentMonth = now.getMonth();
const todayStr = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
let selectedDate = todayStr;
let activeHorizon = 'today';
let planSearchQuery = '';
const yesterdayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
const yesterdayStr = `${yesterdayDate.getFullYear()}-${String(yesterdayDate.getMonth() + 1).padStart(2, '0')}-${String(yesterdayDate.getDate()).padStart(2, '0')}`;

let txSearchQuery = '';
let txFilterPeriod = 'all';
let txFilterType = 'all';
let txFilterCategory = 'all';

const MONTHS_GENITIVE = [
    'січня', 'лютого', 'березня', 'квітня', 'травня', 'червня',
    'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'
];
const WEEKDAYS_SHORT = ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

function formatHistoryDayLabel(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const baseLabel = `${d} ${MONTHS_GENITIVE[m - 1]} ${y}`;
    if (dateStr === todayStr) return `${baseLabel} • Сьогодні`;
    if (dateStr === yesterdayStr) return `${baseLabel} • Вчора`;
    return `${baseLabel} • ${WEEKDAYS_SHORT[dt.getDay()]}`;
}

document.getElementById('inc-date').value = todayStr;
document.getElementById('exp-date').value = todayStr;
document.getElementById('plan-date').value = todayStr;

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
document.getElementById('prev-month').addEventListener('click', () => {
    currentMonth--;
    if (currentMonth < 0) { currentMonth = 11; currentYear--; }
    refreshUI();
});

document.getElementById('next-month').addEventListener('click', () => {
    currentMonth++;
    if (currentMonth > 11) { currentMonth = 0; currentYear++; }
    refreshUI();
});

function setSelectedDate(newDateStr) {
    selectedDate = newDateStr;
    const [y, m] = newDateStr.split('-').map(Number);
    currentYear = y;
    currentMonth = m - 1;
    document.getElementById('inc-date').value = newDateStr;
    document.getElementById('exp-date').value = newDateStr;
    document.getElementById('plan-date').value = newDateStr;
    refreshUI();
}

function shiftSelectedDate(deltaDays) {
    const [y, m, d] = selectedDate.split('-').map(Number);
    const dt = new Date(y, m - 1, d + deltaDays);
    const nextStr = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    setSelectedDate(nextStr);
}

document.getElementById('prev-day-btn').addEventListener('click', () => shiftSelectedDate(-1));
document.getElementById('next-day-btn').addEventListener('click', () => shiftSelectedDate(1));
document.getElementById('today-day-btn').addEventListener('click', () => setSelectedDate(todayStr));

// --- 4. ОБРОБНИКИ ФОРМ ---
document.getElementById('quick-expense-form').addEventListener('submit', (e) => {
    e.preventDefault();
    state.transactions.unshift({
        id: Date.now(),
        date: selectedDate,
        type: 'expense',
        categoryId: document.getElementById('quick-exp-category').value,
        title: document.getElementById('quick-exp-title').value.trim(),
        amount: roundMoney(document.getElementById('quick-exp-amount').value),
        wallet: document.getElementById('quick-exp-wallet').value
    });
    e.target.reset();
    saveState();
    refreshUI();
});

document.getElementById('category-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('cat-name').value.trim();
    const color = document.getElementById('cat-color').value;
    if (!name) return;
    state.categories.push({ id: 'cat_' + Date.now(), name, color });
    e.target.reset();
    saveState();
    refreshUI();
});

document.getElementById('income-form').addEventListener('submit', (e) => {
    e.preventDefault();
    state.transactions.unshift({
        id: Date.now(),
        date: document.getElementById('inc-date').value,
        type: 'income',
        categoryId: document.getElementById('inc-category').value,
        title: document.getElementById('inc-title').value.trim(),
        amount: roundMoney(document.getElementById('inc-amount').value),
        extraCosts: roundMoney(document.getElementById('inc-extra').value),
        wallet: document.getElementById('inc-wallet').value
    });
    e.target.reset();
    document.getElementById('inc-date').value = selectedDate;
    saveState();
    refreshUI();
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
    state.transactions.unshift({
        id: Date.now(),
        date: document.getElementById('exp-date').value,
        type: expTypeSelect.value,
        categoryId: document.getElementById('exp-category').value,
        title: document.getElementById('exp-title').value.trim(),
        amount: roundMoney(document.getElementById('exp-amount').value),
        wallet: expWalletSelect.value
    });
    e.target.reset();
    document.getElementById('exp-date').value = selectedDate;
    expTypeSelect.dispatchEvent(new Event('change'));
    saveState();
    refreshUI();
});

document.getElementById('bill-form').addEventListener('submit', (e) => {
    e.preventDefault();
    state.bills.push({
        id: Date.now(),
        title: document.getElementById('bill-title').value.trim(),
        amount: roundMoney(document.getElementById('bill-amount').value),
        dueDay: Number(document.getElementById('bill-day').value),
        categoryId: document.getElementById('bill-category').value,
        wallet: document.getElementById('bill-wallet').value,
        paidMonths: []
    });
    e.target.reset();
    saveState();
    refreshUI();
});

document.querySelectorAll('.horizon-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.horizon-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        activeHorizon = btn.dataset.horizon;
        refreshUI();
    });
});

document.getElementById('plan-form').addEventListener('submit', (e) => {
    e.preventDefault();
    state.plans.unshift({
        id: Date.now(),
        horizon: activeHorizon,
        title: document.getElementById('plan-title').value.trim(),
        date: document.getElementById('plan-date').value || '',
        categoryId: document.getElementById('plan-category').value,
        done: false
    });
    e.target.reset();
    document.getElementById('plan-date').value = selectedDate;
    saveState();
    refreshUI();
});

document.getElementById('plan-search').addEventListener('input', (e) => {
    planSearchQuery = e.target.value.trim().toLowerCase();
    refreshUI();
});

document.getElementById('tx-search').addEventListener('input', (e) => {
    txSearchQuery = e.target.value.trim().toLowerCase();
    refreshUI();
});

document.getElementById('tx-filter-period').addEventListener('change', (e) => {
    txFilterPeriod = e.target.value;
    refreshUI();
});

document.getElementById('tx-filter-type').addEventListener('change', (e) => {
    txFilterType = e.target.value;
    refreshUI();
});

document.getElementById('tx-filter-category').addEventListener('change', (e) => {
    txFilterCategory = e.target.value;
    refreshUI();
});

document.getElementById('shopping-form').addEventListener('submit', (e) => {
    e.preventDefault();
    state.shopping.unshift({
        id: Date.now(),
        horizon: activeHorizon,
        title: document.getElementById('shop-title').value.trim(),
        estPrice: roundMoney(document.getElementById('shop-price').value),
        categoryId: document.getElementById('shop-category').value,
        bought: false
    });
    e.target.reset();
    saveState();
    refreshUI();
});

// --- 5. ДІЇ З ЕЛЕМЕНТАМИ ---
window.deleteCategory = (id) => {
    state.categories = state.categories.filter(c => c.id !== id);
    saveState(); refreshUI();
};

window.deleteTransaction = (id) => {
    state.transactions = state.transactions.filter(t => t.id !== id);
    saveState(); refreshUI();
};

window.deleteBill = (id) => {
    state.bills = state.bills.filter(b => b.id !== id);
    saveState(); refreshUI();
};

window.toggleBillPaid = (id, yearMonth) => {
    const bill = state.bills.find(b => b.id === id);
    if (!bill) return;
    if (!bill.paidMonths) bill.paidMonths = [];
    if (bill.paidMonths.includes(yearMonth)) {
        bill.paidMonths = bill.paidMonths.filter(m => m !== yearMonth);
    } else {
        bill.paidMonths.push(yearMonth);
    }
    saveState(); refreshUI();
};

window.togglePlan = (id) => {
    const p = state.plans.find(item => item.id === id);
    if (p) p.done = !p.done;
    saveState(); refreshUI();
};

window.deletePlan = (id) => {
    state.plans = state.plans.filter(item => item.id !== id);
    saveState(); refreshUI();
};

window.toggleShop = (id) => {
    const s = state.shopping.find(item => item.id === id);
    if (s) s.bought = !s.bought;
    saveState(); refreshUI();
};

window.deleteShop = (id) => {
    state.shopping = state.shopping.filter(item => item.id !== id);
    saveState(); refreshUI();
};

window.buyAndCharge = (id) => {
    const item = state.shopping.find(s => s.id === id);
    if (!item) return;
    item.bought = true;
    if (item.estPrice > 0) {
        state.transactions.unshift({
            id: Date.now(),
            date: todayStr,
            type: 'expense',
            categoryId: item.categoryId,
            title: `Покупка: ${item.title}`,
            amount: roundMoney(item.estPrice),
            wallet: 'card'
        });
    }
    saveState();
    refreshUI();
};

// --- 6. РЕНДЕР УСІХ СПИСКІВ ---
function renderAllLists(yearMonth) {
    const optionsHtml = state.categories
        .map(c => `<option value="${c.id}">${c.name}</option>`)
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

    document.getElementById('categories-list').innerHTML = state.categories.map(c => `
        <div class="list-item">
            <div class="list-item__left">
                <span class="dot" style="background:${c.color}; width:12px; height:12px;"></span>
                <strong>${c.name}</strong>
            </div>
            <button class="delete-btn" onclick="deleteCategory('${c.id}')">✕</button>
        </div>
    `).join('');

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

    const txCatFilterEl = document.getElementById('tx-filter-category');
    if (txCatFilterEl) {
        const prevCatFilter = txCatFilterEl.value;
        txCatFilterEl.innerHTML = `<option value="all">Усі категорії</option>${optionsHtml}`;
        if (prevCatFilter === 'all' || state.categories.some(c => c.id === prevCatFilter)) {
            txCatFilterEl.value = prevCatFilter;
        }
    }

    const filteredTx = state.transactions
        .filter(tx => {
            if (txFilterPeriod === 'month' && !tx.date.startsWith(yearMonth)) return false;
            if (txSearchQuery && !tx.title.toLowerCase().includes(txSearchQuery)) return false;
            if (txFilterCategory !== 'all' && tx.categoryId !== txFilterCategory) return false;
            if (txFilterType === 'expense' && tx.type !== 'expense') return false;
            if (txFilterType === 'income' && tx.type !== 'income') return false;
            if (txFilterType === 'transfers' && (tx.type === 'expense' || tx.type === 'income')) return false;
            return true;
        })
        .sort((a, b) => {
            const dateCmp = b.date.localeCompare(a.date);
            return dateCmp !== 0 ? dateCmp : b.id - a.id;
        });

    const txCountBadge = document.getElementById('tx-count-badge');
    if (txCountBadge) txCountBadge.textContent = filteredTx.length;

    const txGroups = new Map();
    filteredTx.forEach(tx => {
        if (!txGroups.has(tx.date)) txGroups.set(tx.date, []);
        txGroups.get(tx.date).push(tx);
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
                        <span class="dot" style="background:${cat ? cat.color : '#888'}; width:10px; height:10px;"></span>
                        <div>
                            <strong>${tx.title}</strong>
                            <div class="muted" style="font-size:0.8rem;">${cat ? cat.name : 'Без категорії'} • ${walletLabel}</div>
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
                    <span class="tx-day-title">${formatHistoryDayLabel(dateStr)}</span>
                    <div class="tx-day-totals">${dayTotalsHtml}</div>
                </div>
                ${itemsHtml}
            </div>
        `;
    }).join('') : `<p class="muted">За вибраними фільтрами операцій не знайдено.</p>`;

    const totalBills = roundMoney(state.bills.reduce((sum, b) => sum + b.amount, 0));
    const paidBills = roundMoney(
        state.bills
            .filter(b => b.paidMonths && b.paidMonths.includes(yearMonth))
            .reduce((sum, b) => sum + b.amount, 0)
    );

    document.getElementById('bills-summary-badge').textContent = `Сплачено: ${paidBills} / ${totalBills} ₴`;
    const pct = totalBills > 0 ? Math.min(100, Math.round((paidBills / totalBills) * 100)) : 0;
    document.getElementById('bills-progress-fill').style.width = `${pct}%`;

    document.getElementById('bills-list').innerHTML = state.bills.length ? state.bills.map(bill => {
        const isPaid = bill.paidMonths && bill.paidMonths.includes(yearMonth);
        const cat = state.categories.find(c => c.id === bill.categoryId);
        return `
            <div class="list-item ${isPaid ? 'is-done' : ''}">
                <div class="list-item__left">
                    <input type="checkbox" class="checkbox-custom" ${isPaid ? 'checked' : ''} onchange="toggleBillPaid(${bill.id}, '${yearMonth}')">
                    <span class="dot" style="background:${cat ? cat.color : '#fbbf24'}; width:10px; height:10px;"></span>
                    <div>
                        <strong>${bill.title}</strong>
                        <div class="muted" style="font-size:0.8rem;">До ${bill.dueDay}-го числа • ${bill.wallet === 'cash' ? 'Готівка' : 'Картка'}</div>
                    </div>
                </div>
                <div class="list-item__left">
                    <strong>${bill.amount} ₴</strong>
                    <button class="delete-btn" onclick="openEditModal('bills', ${bill.id})">✎</button>
                    <button class="delete-btn" onclick="deleteBill(${bill.id})">✕</button>
                </div>
            </div>
        `;
    }).join('') : `<p class="muted">Додай перший регулярний платіж зліва.</p>`;

    const [ty, tm, td] = todayStr.split('-').map(Number);
    const weekEndDate = new Date(ty, tm - 1, td + 7);
    const weekEndStr = `${weekEndDate.getFullYear()}-${String(weekEndDate.getMonth() + 1).padStart(2, '0')}-${String(weekEndDate.getDate()).padStart(2, '0')}`;

    const filteredPlans = state.plans
        .filter(p => {
            if (planSearchQuery && !p.title.toLowerCase().includes(planSearchQuery)) return false;
            if (activeHorizon === 'today') return p.date === todayStr;
            if (activeHorizon === 'week') return Boolean(p.date && p.date >= todayStr && p.date <= weekEndStr);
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
                    <span class="dot" style="background:${cat ? cat.color : '#c084fc'}; width:10px; height:10px;"></span>
                    <div>
                        <strong>${plan.title}</strong>
                        <div class="muted" style="font-size:0.8rem;">${plan.date ? plan.date : 'Без дати'}</div>
                    </div>
                </div>
                <div>
                    <button class="delete-btn" onclick="openEditModal('plans', ${plan.id})">✎</button>
                    <button class="delete-btn" onclick="deletePlan(${plan.id})">✕</button>
                </div>
            </div>
        `;
    }).join('') : `<p class="muted">На цей період задач поки немає.</p>`;

    const sortedShop = [...state.shopping].sort((a, b) => Number(a.bought) - Number(b.bought));
    document.getElementById('shopping-list').innerHTML = sortedShop.length ? sortedShop.map(item => `
        <div class="list-item ${item.bought ? 'is-done' : ''}">
            <div class="list-item__left">
                <input type="checkbox" class="checkbox-custom" ${item.bought ? 'checked' : ''} onchange="toggleShop(${item.id})">
                <div>
                    <strong>${item.title}</strong>
                    ${item.estPrice > 0 ? `<div class="muted" style="font-size:0.8rem;">~${item.estPrice} ₴</div>` : ''}
                </div>
            </div>
            <div class="list-item__left">
                ${!item.bought && item.estPrice > 0 ? `<button class="btn-mini" onclick="buyAndCharge(${item.id})">Списати у витрати</button>` : ''}
                <button class="delete-btn" onclick="openEditModal('shopping', ${item.id})">✎</button>
                <button class="delete-btn" onclick="deleteShop(${item.id})">✕</button>
            </div>
        </div>
    `).join('') : `<p class="muted">Список покупок порожній.</p>`;
}

function renderDayDetails(dateStr) {
    const titleEl = document.getElementById('selected-day-title');
    const boxEl = document.getElementById('day-details-box');
    const dayNumber = Number(dateStr.split('-')[2]);
    const yearMonth = dateStr.slice(0, 7);

    titleEl.textContent = `Огляд за ${dateStr}`;

    const dayTx = state.transactions.filter(t => t.date === dateStr);
    const dayPlans = state.plans.filter(p => p.date === dateStr);
    const dayBills = state.bills.filter(b => Number(b.dueDay) === dayNumber);

    if (!dayTx.length && !dayPlans.length && !dayBills.length) {
        boxEl.innerHTML = `<p class="muted">На цю дату поки немає записів.</p>`;
        return;
    }

    let html = '<div style="display: flex; flex-direction: column; gap: 20px;">';

    if (dayPlans.length || dayBills.length) {
        const doneCount = dayPlans.filter(p => p.done).length + dayBills.filter(b => b.paidMonths?.includes(yearMonth)).length;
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
            const isPaid = b.paidMonths && b.paidMonths.includes(yearMonth);
            html += `
                <div class="list-item ${isPaid ? 'is-done' : ''}" style="border-color: ${isPaid ? 'var(--border-color)' : 'var(--warning)'};">
                    <div class="list-item__left">
                        <input type="checkbox" class="checkbox-custom" ${isPaid ? 'checked' : ''} onchange="toggleBillPaid(${b.id}, '${yearMonth}')">
                        <div>
                            <strong>${b.title}</strong>
                            <div class="muted" style="font-size: 0.78rem;">${isPaid ? 'Сплачено цього місяця' : 'Обов’язковий платіж'}</div>
                        </div>
                    </div>
                    <strong>${b.amount} ₴</strong>
                </div>
            `;
        });

        dayPlans.forEach(p => {
            const cat = state.categories.find(c => c.id === p.categoryId);
            html += `
                <div class="list-item ${p.done ? 'is-done' : ''}">
                    <div class="list-item__left">
                        <input type="checkbox" class="checkbox-custom" ${p.done ? 'checked' : ''} onchange="togglePlan(${p.id})">
                        <span class="dot" style="background:${cat ? cat.color : '#c084fc'}; width:10px; height:10px;"></span>
                        <strong>${p.title}</strong>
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
                        <span class="dot" style="background:${cat ? cat.color : '#888'}; width:10px; height:10px;"></span>
                        <div>
                            <strong>${tx.title}</strong>
                            <div class="muted" style="font-size: 0.78rem;">${cat ? cat.name : 'Без категорії'} • ${walletText}</div>
                        </div>
                    </div>
                    <div class="list-item__left">
                        ${badgeHtml}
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

// --- 7. ГОЛОВНЕ ОНОВЛЕННЯ ІНТЕРФЕЙСУ ---
export function refreshUI() {
    const yearMonth = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
    document.getElementById('current-date-subtitle').textContent = yearMonth;

    const balances = calculateBalances(yearMonth);
    document.getElementById('balance-card').textContent = `${balances.card} ₴`;
    document.getElementById('balance-cash').textContent = `${balances.cash} ₴`;
    document.getElementById('balance-savings').textContent = `${balances.savings} ₴`;
    document.getElementById('net-profit').textContent = `${balances.netProfit} ₴`;

    renderLegend();
    renderAllLists(yearMonth);
    renderCalendar(currentYear, currentMonth, selectedDate, (newDate) => {
        selectedDate = newDate;
        document.getElementById('inc-date').value = newDate;
        document.getElementById('exp-date').value = newDate;
        document.getElementById('plan-date').value = newDate;
        refreshUI();
    });
    renderDayDetails(selectedDate);
}

// --- 8. МОДАЛЬНЕ ВІКНО РЕДАГУВАННЯ ---
const editModal = document.getElementById('edit-modal');
document.getElementById('close-modal-btn').addEventListener('click', () => editModal.close());
editModal.addEventListener('click', (e) => {
    if (e.target === editModal) editModal.close();
});

window.openEditModal = (collection, id) => {
    const item = state[collection].find(el => el.id === id);
    if (!item) return;

    document.getElementById('edit-collection').value = collection;
    document.getElementById('edit-id').value = id;
    document.getElementById('edit-title').value = item.title;

    document.getElementById('edit-category').innerHTML = state.categories
        .map(c => `<option value="${c.id}" ${c.id === item.categoryId ? 'selected' : ''}>${c.name}</option>`)
        .join('');

    const moneyRow = document.getElementById('edit-money-row');
    const extraWrap = document.getElementById('edit-extra-wrap');
    const dateWrap = document.getElementById('edit-date-wrap');
    const dateInput = document.getElementById('edit-date');

    if (collection === 'transactions') {
        moneyRow.style.display = 'flex';
        document.getElementById('edit-amount').value = item.amount;
        extraWrap.style.display = item.type === 'income' ? 'block' : 'none';
        document.getElementById('edit-extra').value = item.extraCosts || 0;
        dateWrap.style.display = 'block';
        dateInput.type = 'date';
        dateInput.value = item.date;
    } else if (collection === 'bills') {
        moneyRow.style.display = 'flex';
        extraWrap.style.display = 'none';
        document.getElementById('edit-amount').value = item.amount;
        dateWrap.style.display = 'block';
        dateInput.type = 'number';
        dateInput.value = item.dueDay;
    } else if (collection === 'plans') {
        moneyRow.style.display = 'none';
        dateWrap.style.display = 'block';
        dateInput.type = 'date';
        dateInput.value = item.date || '';
    } else if (collection === 'shopping') {
        moneyRow.style.display = 'flex';
        extraWrap.style.display = 'none';
        document.getElementById('edit-amount').value = item.estPrice || 0;
        dateWrap.style.display = 'none';
    }

    editModal.showModal();
};

document.getElementById('edit-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const collection = document.getElementById('edit-collection').value;
    const id = Number(document.getElementById('edit-id').value);
    const item = state[collection].find(el => el.id === id);
    if (!item) return;

    item.title = document.getElementById('edit-title').value.trim();
    item.categoryId = document.getElementById('edit-category').value;

    if (collection === 'transactions') {
        item.amount = roundMoney(document.getElementById('edit-amount').value);
        if (item.type === 'income') item.extraCosts = roundMoney(document.getElementById('edit-extra').value);
        item.date = document.getElementById('edit-date').value;
    } else if (collection === 'bills') {
        item.amount = roundMoney(document.getElementById('edit-amount').value);
        item.dueDay = Number(document.getElementById('edit-date').value);
    } else if (collection === 'plans') {
        item.date = document.getElementById('edit-date').value;
    } else if (collection === 'shopping') {
        item.estPrice = roundMoney(document.getElementById('edit-amount').value);
    }

    editModal.close();
    saveState();
    refreshUI();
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
    const yearMonth = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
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
    const yearMonth = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
    const currentVal = calculateBalances(yearMonth)[walletKey];
    const actualVal = roundMoney(reconcileActualInput.value);
    const diff = roundMoney(actualVal - currentVal);
    const newInitial = roundMoney(actualVal - reconcileDelta);
    const sign = diff > 0 ? '+' : '';
    reconcileDiffPreview.textContent = `Коригування: ${sign}${diff} ₴ (стартовий залишок стане ${newInitial} ₴)`;
});

document.getElementById('reconcile-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const walletKey = document.getElementById('reconcile-wallet').value;
    const actualVal = roundMoney(reconcileActualInput.value);
    state.initialBalances[walletKey] = roundMoney(actualVal - reconcileDelta);

    reconcileModal.close();
    saveState();
    refreshUI();
});

// --- 10. АВТОРИЗАЦІЯ ТА ЗАПУСК ХМАРНОЇ СИНХРОНІЗАЦІЇ ---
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

initCloudSync(
    (user) => {
        document.getElementById('auth-screen').classList.toggle('hidden', Boolean(user));
    },
    () => {
        refreshUI();
    }
);