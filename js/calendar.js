import { state, getEffectiveDueDay } from './state.js?v=7';

const MONTH_NAMES = [
    'Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень',
    'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень'
];

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'];

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function renderLegend() {
    const legendBox = document.getElementById('calendar-legend');
    if (!legendBox) return;

    legendBox.innerHTML = state.categories
        .map(cat => `<span><i class="dot" style="background-color: ${escapeHtml(cat.color)}"></i> ${escapeHtml(cat.name)}</span>`)
        .join('');
}

export function renderCalendar(year, month, selectedDate, onSelectDate) {
    const grid = document.getElementById('calendar-grid');
    const monthLabel = document.getElementById('calendar-month-name');
    if (!grid || !monthLabel) return;

    monthLabel.textContent = `${MONTH_NAMES[month]} ${year}`;
    grid.innerHTML = '';

    WEEKDAYS.forEach(dayName => {
        const el = document.createElement('div');
        el.className = 'calendar-weekday';
        el.textContent = dayName;
        grid.appendChild(el);
    });

    const firstDayIndex = (new Date(year, month, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    for (let i = 0; i < firstDayIndex; i++) {
        const emptyCell = document.createElement('div');
        emptyCell.className = 'calendar-day empty';
        grid.appendChild(emptyCell);
    }

    for (let day = 1; day <= daysInMonth; day++) {
        const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'calendar-day';
        if (dateStr === selectedDate) cell.classList.add('selected');

        const dayDots = getDotsForDate(dateStr, day, year, month);

        cell.innerHTML = `
            <span>${day}</span>
            <div class="dots-row">
                ${dayDots.map(color => `<i class="dot" style="background-color: ${escapeHtml(color)}"></i>`).join('')}
            </div>
        `;

        cell.addEventListener('click', () => onSelectDate(dateStr));
        grid.appendChild(cell);
    }
}

function getDotsForDate(dateStr, dayNumber, year, month) {
    const colors = new Set();

    state.transactions.forEach(tx => {
        if (tx.date === dateStr) {
            const cat = state.categories.find(c => c.id === tx.categoryId);
            if (cat) colors.add(cat.color);
        }
    });

    state.plans.forEach(plan => {
        if (plan.date === dateStr) {
            const cat = state.categories.find(c => c.id === plan.categoryId);
            if (cat) colors.add(cat.color);
        }
    });

    state.bills.forEach(bill => {
        if (getEffectiveDueDay(bill.dueDay, year, month) === dayNumber) {
            const cat = state.categories.find(c => c.id === bill.categoryId);
            colors.add(cat ? cat.color : '#fbbf24');
        }
    });

    return Array.from(colors).slice(0, 4);
}