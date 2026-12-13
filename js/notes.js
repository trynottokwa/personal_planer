import { state, generateId, upsertRecord, saveManyRecords } from './state.js?v=9';

const NOTE_COLORS = ['yellow', 'lavender', 'pink', 'mint', 'peach', 'sky'];
const MONTHS_SHORT = ['січ', 'лют', 'бер', 'кві', 'тра', 'чер', 'лип', 'сер', 'вер', 'жов', 'лис', 'гру'];

let noteSearchQuery = '';
let noteColorFilter = 'all';
let isDraggingNote = false;
let deps = {
    guardSynced: () => true,
    showToast: () => {},
    deleteNote: () => {},
    onNotesChanged: () => {}
};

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

function formatNoteDate(ts) {
    if (!ts) return '';
    const dt = new Date(ts);
    if (Number.isNaN(dt.getTime())) return '';
    return `${dt.getDate()} ${MONTHS_SHORT[dt.getMonth()]}`;
}

function getNextCascadePosition() {
    const count = state.notes.length;
    const cols = 3;
    const col = count % cols;
    const row = Math.floor(count / cols);
    const jitterX = Math.round((Math.random() - 0.5) * 18);
    const jitterY = Math.round((Math.random() - 0.5) * 14);
    return {
        x: Math.max(18, 24 + col * 240 + jitterX),
        y: Math.max(24, 28 + row * 205 + jitterY)
    };
}

function getMaxZ() {
    return state.notes.reduce((max, n) => Math.max(max, Number(n.z) || 1), 1);
}

function updateBoardDimensions() {
    const board = document.getElementById('notes-board');
    if (!board) return;

    let maxRight = 820;
    let maxBottom = 560;

    state.notes.forEach(n => {
        const x = Number(n.x) || 24;
        const y = Number(n.y) || 24;
        maxRight = Math.max(maxRight, x + 260);
        maxBottom = Math.max(maxBottom, y + 250);
    });

    board.style.minWidth = `${maxRight}px`;
    board.style.minHeight = `${maxBottom}px`;
}

function setModalColor(color) {
    const valid = NOTE_COLORS.includes(color) ? color : 'yellow';
    const hidden = document.getElementById('note-color');
    if (hidden) hidden.value = valid;

    document.querySelectorAll('#note-color-picker .note-swatch').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.color === valid);
    });
}

function openNoteModal(noteId = null) {
    if (!deps.guardSynced()) return;
    const modal = document.getElementById('note-modal');
    const titleHeader = document.getElementById('note-modal-title');
    const idInput = document.getElementById('note-id');
    const titleInput = document.getElementById('note-title');
    const textInput = document.getElementById('note-text');

    if (noteId !== null) {
        const note = state.notes.find(n => n.id === noteId);
        if (!note) return;
        titleHeader.textContent = 'Редагувати стікер';
        idInput.value = String(note.id);
        titleInput.value = note.title || '';
        textInput.value = note.text || '';
        setModalColor(note.color || 'yellow');
    } else {
        titleHeader.textContent = 'Новий стікер';
        idInput.value = '';
        titleInput.value = '';
        textInput.value = '';
        const defaultColor = noteColorFilter !== 'all' ? noteColorFilter : 'yellow';
        setModalColor(defaultColor);
    }

    modal.showModal();
    setTimeout(() => textInput.focus(), 40);
}

async function tidyUpNotes() {
    if (!deps.guardSynced()) return;
    if (!state.notes.length) return;

    const viewport = document.getElementById('notes-board-viewport');
    const availableWidth = viewport ? Math.max(viewport.clientWidth - 32, 480) : 820;
    const colWidth = 236;
    const rowHeight = 205;
    const cols = Math.max(2, Math.min(4, Math.floor(availableWidth / colWidth)));

    const ordered = [...state.notes].sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        return Number(b.updatedAt || b.id) - Number(a.updatedAt || a.id);
    });

    const updated = ordered.map((note, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        return {
            ...note,
            x: 24 + col * colWidth,
            y: 28 + row * rowHeight,
            z: idx + 1
        };
    });

    await saveManyRecords('notes', updated);
    renderNotesBoard();
    deps.onNotesChanged?.();
    deps.showToast('Стікери акуратно розкладено');
}

export function renderNotesBoard() {
    if (isDraggingNote) return;

    const board = document.getElementById('notes-board');
    const countBadge = document.getElementById('notes-count-badge');
    if (!board) return;

    const filtered = state.notes.filter(note => {
        if (noteColorFilter !== 'all' && (note.color || 'yellow') !== noteColorFilter) return false;
        if (noteSearchQuery) {
            const hay = `${note.title || ''} ${note.text || ''}`.toLowerCase();
            if (!hay.includes(noteSearchQuery)) return false;
        }
        return true;
    });

    if (countBadge) countBadge.textContent = String(filtered.length);
    updateBoardDimensions();

    if (!filtered.length) {
        const msg = state.notes.length
            ? 'За вибраним фільтром стікерів не знайдено.'
            : 'Дошка порожня. Натисни «+ Новий стікер», щоб приклеїти першу нотатку.';
        board.innerHTML = `<div class="notes-empty muted">${msg}</div>`;
        return;
    }

    board.innerHTML = filtered.map((note, idx) => {
        const color = NOTE_COLORS.includes(note.color) ? note.color : 'yellow';
        const x = Number.isFinite(Number(note.x)) ? Number(note.x) : 24 + (idx % 3) * 236;
        const y = Number.isFinite(Number(note.y)) ? Number(note.y) : 28 + Math.floor(idx / 3) * 205;
        const rot = Number.isFinite(Number(note.rot)) ? Number(note.rot) : 0;
        const z = (note.pinned ? 1000 : 0) + (Number(note.z) || idx + 1);
        const dateLabel = formatNoteDate(note.updatedAt || note.id);

        return `
            <article
                class="sticky-note sticky-note--${color} ${note.pinned ? 'is-pinned' : ''}"
                data-id="${note.id}"
                style="left: ${x}px; top: ${y}px; z-index: ${z}; --rot: ${rot}deg;"
            >
                <div class="sticky-note__bar" title="Потягни, щоб перемістити">
                    <span class="sticky-note__grip" aria-hidden="true">⋮⋮</span>
                    <div class="sticky-note__actions">
                        <button type="button" class="sticky-btn ${note.pinned ? 'is-active' : ''}" data-action="pin" title="${note.pinned ? 'Відкріпити' : 'Закріпити зверху'}">★</button>
                        <button type="button" class="sticky-btn" data-action="edit" title="Редагувати">✎</button>
                        <button type="button" class="sticky-btn sticky-btn--danger" data-action="delete" title="Видалити">✕</button>
                    </div>
                </div>
                ${note.title ? `<h3 class="sticky-note__title">${escapeHtml(note.title)}</h3>` : ''}
                <div class="sticky-note__text">${escapeHtml(note.text || '')}</div>
                ${dateLabel ? `<div class="sticky-note__meta">${dateLabel}</div>` : ''}
            </article>
        `;
    }).join('');
}

export function initNotesModule(callbacks = {}) {
    deps = { ...deps, ...callbacks };

    const board = document.getElementById('notes-board');
    const modal = document.getElementById('note-modal');
    const form = document.getElementById('note-form');
    if (!board || !modal || !form) return;

    document.getElementById('add-note-btn')?.addEventListener('click', () => openNoteModal(null));
    document.getElementById('tidy-notes-btn')?.addEventListener('click', () => tidyUpNotes());
    document.getElementById('close-note-modal-btn')?.addEventListener('click', () => modal.close());

    modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.close();
    });

    document.querySelectorAll('#note-color-picker .note-swatch').forEach(btn => {
        btn.addEventListener('click', () => setModalColor(btn.dataset.color));
    });

    document.querySelectorAll('#notes-color-filter .note-filter-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('#notes-color-filter .note-filter-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            noteColorFilter = btn.dataset.color || 'all';
            renderNotesBoard();
        });
    });

    document.getElementById('notes-search')?.addEventListener('input', debounce((e) => {
        noteSearchQuery = e.target.value.trim().toLowerCase();
        renderNotesBoard();
    }, 180));

    form.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!deps.guardSynced()) return;

        const idVal = document.getElementById('note-id').value;
        const title = document.getElementById('note-title').value.trim();
        const text = document.getElementById('note-text').value.trim();
        const color = document.getElementById('note-color').value || 'yellow';

        if (!title && !text) {
            deps.showToast('Додай заголовок або текст стікера');
            return;
        }

        let writePromise = null;

        if (idVal) {
            const existing = state.notes.find(n => n.id === Number(idVal));
            if (existing) {
                const updated = {
                    ...existing,
                    title,
                    text,
                    color,
                    updatedAt: Date.now()
                };
                writePromise = upsertRecord('notes', updated);
            }
        } else {
            const pos = getNextCascadePosition();
            const rot = Number(((Math.random() - 0.5) * 3.4).toFixed(2));
            const created = {
                id: generateId(),
                title,
                text,
                color,
                x: pos.x,
                y: pos.y,
                z: getMaxZ() + 1,
                rot,
                pinned: false,
                updatedAt: Date.now()
            };
            writePromise = upsertRecord('notes', created);
        }

        modal.close();
        renderNotesBoard();
        deps.onNotesChanged?.();

        if (writePromise) {
            writePromise.then((res) => {
                if (res && !res.ok) {
                    deps.showToast(`Помилка збереження стікера (${res.reason})`);
                }
            });
        }
    });

    // Кнопки на картках (закріпити / редагувати / видалити)
    board.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const card = btn.closest('.sticky-note');
        if (!card) return;
        const id = Number(card.dataset.id);
        const action = btn.dataset.action;

        if (action === 'edit') {
            openNoteModal(id);
        } else if (action === 'delete') {
            deps.deleteNote(id);
        } else if (action === 'pin') {
            if (!deps.guardSynced()) return;
            const note = state.notes.find(n => n.id === id);
            if (!note) return;
            note.pinned = !note.pinned;
            note.z = getMaxZ() + 1;
            upsertRecord('notes', note);
            renderNotesBoard();
            deps.onNotesChanged?.();
        }
    });

    // Подвійний клік на ПК відкриває редагування
    board.addEventListener('dblclick', (e) => {
        if (e.target.closest('button')) return;
        const card = e.target.closest('.sticky-note');
        if (!card) return;
        openNoteModal(Number(card.dataset.id));
    });

    // Вільне перетягування (миша — за всю картку, сенсор — за верхню смужку)
    // Забороняємо стандартне перетягування браузера
    board.addEventListener('dragstart', (e) => {
        if (e.target.closest('.sticky-note')) e.preventDefault();
    });

    // Вільне перетягування за будь-яку частину стікера (ПК і телефон)
    board.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;

        const card = e.target.closest('.sticky-note');
        if (!card) return;
        if (e.target.closest('button')) return;
        if (!deps.guardSynced()) return;

        const note = state.notes.find(n => String(n.id) === String(card.dataset.id));
        if (!note) return;

        const activePointerId = e.pointerId;
        isDraggingNote = true;

        const maxZ = getMaxZ();
        const nextZ = (Number(note.z) || 1) < maxZ ? maxZ + 1 : (Number(note.z) || 1);
        const startMouseX = e.clientX;
        const startMouseY = e.clientY;
        const startX = Number.isFinite(Number(note.x)) ? Number(note.x) : (parseFloat(card.style.left) || 16);
        const startY = Number.isFinite(Number(note.y)) ? Number(note.y) : (parseFloat(card.style.top) || 20);

        let curX = startX;
        let curY = startY;
        let moved = false;

        card.classList.add('is-dragging');
        card.style.zIndex = String((note.pinned ? 1000 : 0) + nextZ);

        const onMove = (ev) => {
            if (ev.pointerId !== activePointerId) return;
            const dx = ev.clientX - startMouseX;
            const dy = ev.clientY - startMouseY;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
            curX = Math.max(8, Math.round(startX + dx));
            curY = Math.max(8, Math.round(startY + dy));
            card.style.left = `${curX}px`;
            card.style.top = `${curY}px`;
        };

        const onEnd = (ev) => {
            if (ev.pointerId !== activePointerId) return;
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onEnd);
            window.removeEventListener('pointercancel', onEnd);
            card.classList.remove('is-dragging');
            isDraggingNote = false;

            if (moved || nextZ !== Number(note.z)) {
                note.x = curX;
                note.y = curY;
                note.z = nextZ;
                upsertRecord('notes', note);
                updateBoardDimensions();
                deps.onNotesChanged?.();
            }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onEnd);
        window.addEventListener('pointercancel', onEnd);
    });
}